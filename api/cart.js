// api/cart.js — Carrito persistente del portal B2B (cross-device).
// Permite que un cliente arranque el pedido en la compu y lo siga en el cel.
// Guarda SÓLO cantidades por producto (jsonb); los precios se recalculan del
// catálogo fresco al abrir el carrito.
//
// Auth: igual que historial.js — se valida el token de sesión contra
// portal_sessions y se derivan org_id + cliente_id DEL SERVIDOR (nunca del
// query). La tabla portal_carts tiene RLS service-only, así que un cliente no
// puede leer ni pisar el carrito de otro: todo pasa por esta función.
//
// GET  /api/cart           → { items: {...} }   (carrito guardado del cliente)
// POST /api/cart  {items}  → { ok: true }       (upsert del carrito)

import { log, withObservability } from './_log.js';
import { setCorsHeaders } from './_cors.js';

const SB_URL  = process.env.SUPABASE_URL;
const SB_ANON = process.env.SUPABASE_ANON_KEY;

// ── Rate limiting: max 60 requests por IP por minuto ──
// (el guardado va con debounce en el cliente, así que 60/min sobra de margen)
const _rl_cart = new Map();
function _checkRate_cart(ip) {
  const now = Date.now();
  const entry = _rl_cart.get(ip) || [];
  const recent = entry.filter(t => now - t < 60000);
  if (recent.length >= 60) return false;
  recent.push(now);
  _rl_cart.set(ip, recent);
  return true;
}

// Sanea el carrito: objeto plano { "clave": entero>0 }. Descarta basura y
// limita el tamaño para que nadie meta un payload gigante.
function sanitizeItems(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  let n = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (n >= 500) break;                       // tope defensivo de líneas
    const key = String(k).slice(0, 200);
    const qty = Math.floor(Number(v));
    if (key && Number.isFinite(qty) && qty > 0 && qty <= 100000) {
      out[key] = qty;
      n++;
    }
  }
  return out;
}

// ¿Dos carritos tienen exactamente el mismo contenido? Ambos son objetos planos
// { clave: cantidad } ya saneados (enteros). Lo usamos para distinguir un cambio
// real del cliente de un re-guardado pasivo (ej. al adoptar el carrito de otro
// dispositivo al abrir el portal), que NO debe reiniciar los recordatorios.
function sameItems(a, b) {
  const ka = Object.keys(a || {});
  const kb = Object.keys(b || {});
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (a[k] !== b[k]) return false;
  return true;
}

async function handler(req, res) {
  await setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const _ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (!_checkRate_cart(_ip)) return res.status(429).json({ error: 'Demasiadas solicitudes. Esperá un momento.' });

  if (!SB_URL || !SB_ANON) {
    log.fatal('cart', 'missing env vars', { hasSbUrl: !!SB_URL, hasSbAnon: !!SB_ANON });
    return res.status(503).json({ error: 'Servicio temporalmente no disponible' });
  }

  // Sesión REQUERIDA — validar token y derivar org + cliente de la sesión
  const authHeader = req.headers['authorization'] || '';
  const sessionToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!sessionToken) return res.status(401).json({ error: 'No autenticado' });

  const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY || SB_ANON;
  const svcH = { apikey: svcKey, Authorization: 'Bearer ' + svcKey, Accept: 'application/json' };

  const sessRes = await fetch(
    `${SB_URL}/rest/v1/portal_sessions?token=eq.${encodeURIComponent(sessionToken)}&expires_at=gte.${new Date().toISOString()}&revoked=eq.false&select=org_id,cliente_id&limit=1`,
    { headers: svcH }
  );
  if (!sessRes.ok) return res.status(401).json({ error: 'Sesión inválida' });
  const sessions = await sessRes.json();
  if (!sessions?.length) return res.status(401).json({ error: 'Sesión expirada. Iniciá sesión nuevamente.' });

  const org = sessions[0].org_id;
  const clienteId = sessions[0].cliente_id;
  if (!clienteId) return res.status(400).json({ error: 'Cliente no identificado en la sesión' });

  // ── GET: devolver el carrito guardado del cliente ──
  if (req.method === 'GET') {
    const r = await fetch(
      `${SB_URL}/rest/v1/portal_carts?org_id=eq.${encodeURIComponent(org)}&client_id=eq.${encodeURIComponent(clienteId)}&select=items&limit=1`,
      { headers: svcH }
    );
    if (!r.ok) {
      const err = await r.text();
      log.error('cart', 'get db error', { status: r.status, org, body: err.substring(0, 200) });
      return res.status(502).json({ error: 'Error al cargar el carrito' });
    }
    const rows = await r.json();
    const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
    // exists distingue "fila vacía" (el pedido se confirmó → carrito limpiado, es
    // autoritativo) de "no hay fila" (nunca se sincronizó → el cliente debería
    // conservar su carrito local). Sin esto, un carrito vacío en el server se
    // re-llenaba desde el localStorage del cliente (fantasma tras confirmar).
    return res.status(200).json({ items: row?.items || {}, exists: !!row });
  }

  // ── POST: upsert del carrito ──
  const items = sanitizeItems(req.body?.items);

  // ¿El cliente REALMENTE cambió el carrito, o es un re-guardado pasivo? El portal
  // re-guarda el carrito también al ADOPTARLO de otro dispositivo (sin que el
  // cliente toque nada). Si reiniciáramos el ciclo de recordatorios en cada POST,
  // con sólo abrir el portal se re-armaba "aviso 1" cada 4h → spam (hasta 5
  // mensajes al mismo cliente). Por eso leemos el carrito guardado y, si es
  // idéntico, no tocamos nada (ni updated_at ni reminder_stage): un no-op no es
  // "tocar el carrito". (Ver cron-carrito-abandonado.js)
  let prevItems = null;
  let clearedItems = null;
  let clearedAt = null;
  try {
    const prevRes = await fetch(
      `${SB_URL}/rest/v1/portal_carts?org_id=eq.${encodeURIComponent(org)}&client_id=eq.${encodeURIComponent(clienteId)}&select=items,cleared_items,cleared_at&limit=1`,
      { headers: svcH }
    );
    if (prevRes.ok) {
      const prevRows = await prevRes.json();
      const r0 = Array.isArray(prevRows) && prevRows[0] ? prevRows[0] : null;
      prevItems    = r0 ? (r0.items || {}) : {};
      clearedItems = r0 ? r0.cleared_items : null;
      clearedAt    = r0 ? r0.cleared_at : null;
    }
  } catch { /* si falla la lectura, seguimos y tratamos como cambio (lado seguro) */ }

  const nowCount = Object.keys(items).length;

  // ── TOMBSTONE: no dejar resucitar un carrito recién limpiado ──
  // Cuando el carrito se limpia (confirmar pedido, o limpieza manual) guardamos
  // QUÉ se limpió (cleared_items) y CUÁNDO (cleared_at). Un cliente en código
  // viejo re-sube su localStorage al cargar el portal; si eso es EXACTAMENTE lo
  // que limpiamos, el carrito guardado sigue vacío, y estamos dentro de la
  // ventana, lo ignoramos → el carrito queda vacío (no revive el fantasma). Un
  // carrito distinto (reconstruir, editar, agregar algo nuevo) SÍ se acepta y
  // borra el tombstone, así reordenar sigue funcionando. Es la red del lado
  // servidor para los dispositivos que todavía no tomaron la versión nueva.
  const TOMBSTONE_TTL_MS = 12 * 3600 * 1000;
  if (
    prevItems !== null &&
    nowCount > 0 &&
    Object.keys(prevItems).length === 0 &&
    clearedItems && clearedAt &&
    (Date.now() - new Date(clearedAt).getTime()) < TOMBSTONE_TTL_MS &&
    sameItems(sanitizeItems(clearedItems), items)
  ) {
    log.info('cart', 'tombstone block', { org, client: clienteId, n: nowCount });
    return res.status(200).json({ ok: true, blocked: 'tombstone' });
  }

  if (prevItems !== null && sameItems(prevItems, items)) {
    return res.status(200).json({ ok: true, unchanged: true });
  }

  const row = {
    org_id: org,
    client_id: clienteId,
    items,
    updated_at: new Date().toISOString(),
  };

  // Gestión del tombstone en el upsert (merge-duplicates: las columnas que NO
  // mandamos conservan su valor en la fila existente).
  if (nowCount === 0) {
    // Limpieza: recordar lo que se limpió. Si ya venía vacío, conservar el
    // tombstone previo (no pisarlo con null).
    if (prevItems && Object.keys(prevItems).length > 0) {
      row.cleared_items = prevItems;
      row.cleared_at = new Date().toISOString();
    }
  } else {
    // Carrito real nuevo/distinto aceptado → borrar el tombstone.
    row.cleared_items = null;
    row.cleared_at = null;
  }

  // Recordatorio UNA SOLA VEZ por carrito (decisión de Federico): el aviso se
  // arma sólo cuando arranca una sesión nueva (carrito que pasa de VACÍO a con
  // items) o cuando se vacía. Editar un carrito que ya tenía items NO lo re-arma,
  // así un cliente que sigue tocando el carrito sin comprar no recibe un aviso
  // por día. El ciclo se reinicia (reminded_at=null) sólo en esos dos casos; en
  // una edición común no tocamos reminder_stage ni reminded_at (el cron, con
  // reminded_at ya seteado, no vuelve a mandar). Si no pudimos leer el carrito
  // previo (prevItems null) NO reiniciamos: lado seguro anti-spam.
  const prevCount = prevItems ? Object.keys(prevItems).length : 0;
  const prevKnown = prevItems !== null;
  if (nowCount === 0 || (prevKnown && prevCount === 0 && nowCount > 0)) {
    row.reminder_stage = 0;
    row.reminded_at = null;
  }

  // Upsert por (org_id, client_id) — resolution=merge-duplicates pisa la fila.
  const up = await fetch(
    `${SB_URL}/rest/v1/portal_carts?on_conflict=org_id,client_id`,
    {
      method: 'POST',
      headers: {
        ...svcH,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(row),
    }
  );

  if (!up.ok) {
    const err = await up.text();
    log.error('cart', 'upsert db error', { status: up.status, org, body: err.substring(0, 200) });
    return res.status(502).json({ error: 'Error al guardar el carrito' });
  }

  return res.status(200).json({ ok: true });
}

export default withObservability('cart', handler);
