// api/perfil.js — datos de facturación/entrega que el CLIENTE completa en su
// propio checkout (self-service). Scopeado SIEMPRE por la sesión de portal: sólo
// lee/escribe la fila del cliente de ESA sesión (cliente_id + org_id del token,
// nunca del body) → sin IDOR / cross-tenant.
//
// NUNCA toca cond_pago, límite de crédito, lista ni vendedor: esos los define el
// distribuidor (Eric), no el cliente. Sólo la whitelist CAMPOS.
//
//   GET  /api/perfil           → { perfil: { ...campos actuales } }
//   POST /api/perfil  { campo } → guarda sólo los campos de la whitelist

import { getBearerToken, validatePortalSession } from './_session.js';

const SB_URL  = process.env.SUPABASE_URL;
const SB_SVC  = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SB_ANON = process.env.SUPABASE_ANON_KEY;

// Campos que el cliente PUEDE ver/editar de su propia ficha. Todo lo demás queda
// fuera (cond_pago, limite_credito, lista_id, vendedor_id, org_id, activo, …).
const CAMPOS = [
  'razon_social', 'rut', 'email_facturacion', 'direccion_fiscal',
  'address', 'ciudad', 'zona_entrega', 'dias_recepcion',
  'horario_desde', 'horario_hasta', 'notas_entrega',
  'contacto', 'celular', 'telefono_cobranza', 'email_cobranza',
];

function clean(v, max) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  // ANON key (pública, válida) para las RPCs SECURITY DEFINER del portal; no
  // depende de la service-role key (que puede estar rota/rechazada por el gateway).
  const key = SB_ANON;
  if (!SB_URL || !key) return res.status(500).json({ error: 'Server misconfigured' });

  const session = await validatePortalSession(getBearerToken(req));
  if (!session || !session.cliente_id) return res.status(401).json({ error: 'Sesión inválida' });

  const cid = encodeURIComponent(session.cliente_id);
  const org = encodeURIComponent(session.org_id);
  const H   = { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' };

  // ── GET: datos actuales (para prefilear el checkout) ───────────────────────
  // Vía RPC SECURITY DEFINER `portal_get_profile`: la lectura directa de clients
  // corría con RLS → devolvía vacío si la clave no era service-role (el prefill
  // no cargaba). La RPC valida el token adentro y devuelve {perfil, tienePedidos}
  // scopeado a ese cliente, sin depender de la key.
  if (req.method === 'GET') {
    try {
      const r = await fetch(`${SB_URL}/rest/v1/rpc/portal_get_profile`, {
        method: 'POST',
        headers: { ...H, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: getBearerToken(req) }),
      });
      const out = r.ok ? await r.json() : null;
      // tienePedidos default true = no bloqueamos el checkout ante la duda.
      if (!out || out.invalid) return res.status(200).json({ perfil: {}, tienePedidos: true });
      return res.status(200).json({ perfil: out.perfil || {}, tienePedidos: out.tienePedidos !== false });
    } catch { return res.status(502).json({ error: 'Database error' }); }
  }

  // ── POST: guardar sólo los campos de la whitelist ──────────────────────────
  if (req.method === 'POST') {
    const body = req.body || {};
    const patch = {};
    for (const k of CAMPOS) {
      if (!(k in body)) continue;
      const v = clean(body[k], k === 'notas_entrega' ? 500 : 300);
      // NUNCA escribimos null: hay columnas NOT NULL (email_cobranza,
      // telefono_cobranza) y pisar un dato con null daba 23502 y rompía TODO el
      // guardado. Sólo persistimos lo que el cliente efectivamente completó; un
      // campo vacío se deja como está (no se borra lo que ya había).
      if (v !== null) patch[k] = v;
    }
    if (Object.keys(patch).length === 0) return res.status(400).json({ error: 'Nada para guardar' });
    try {
      // Guardamos vía RPC SECURITY DEFINER (portal_save_profile). Un PATCH directo
      // a `clients` fallaba cuando la función corre con rol anon (anon no tiene
      // grant de UPDATE en clients). La RPC corre con permisos del dueño, re-valida
      // el token adentro (sin IDOR) y sólo toca columnas de la whitelist.
      const callSave = () => fetch(`${SB_URL}/rest/v1/rpc/portal_save_profile`, {
        method: 'POST',
        headers: { ...H, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: getBearerToken(req), p_patch: patch }),
      });
      let r = await callSave();
      // Reintento único ante un 5xx transitorio del gateway de Supabase (la causa
      // más probable del 502 esporádico al confirmar): un segundo intento salva el
      // caso sin que el comprador vea el error ni pierda el pedido.
      if (!r.ok && r.status >= 500) r = await callSave();
      if (!r.ok) {
        // Dejamos el status + cuerpo reales en los logs de Vercel para diagnosticar
        // si vuelve a fallar (hoy el 502 era opaco: no sabíamos qué devolvía la RPC).
        const detail = await r.text().catch(() => '');
        console.error('[perfil] portal_save_profile fallo', r.status, String(detail).slice(0, 300));
        return res.status(502).json({ error: 'No se pudieron guardar los datos' });
      }
      const out = await r.json().catch(() => null);
      if (out === 'invalid_session') return res.status(401).json({ error: 'Sesión inválida' });
      // Fase C — auto-landing: si el comprador declaró si tiene RUT o no, lo
      // asignamos solo al grupo mapeado en la config de la org (la RPC sólo lo
      // hace si el cliente aún no tiene grupo → no pisa lo que asignó el
      // distribuidor). Best-effort: no bloquea el guardado del perfil si falla.
      if (typeof body.tieneRut === 'boolean') {
        try {
          await fetch(`${SB_URL}/rest/v1/rpc/portal_apply_grupo`, {
            method: 'POST',
            headers: { ...H, 'Content-Type': 'application/json' },
            body: JSON.stringify({ p_token: getBearerToken(req), p_tiene_rut: body.tieneRut }),
          });
        } catch { /* best-effort: el grupo se puede asignar luego a mano */ }
      }
      return res.status(200).json({ ok: true });
    } catch { return res.status(502).json({ error: 'Database error' }); }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
