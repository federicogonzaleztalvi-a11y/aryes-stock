// api/cron-asistente-push.js — PUSH PROACTIVO AL DUEÑO (Pazque en el bolsillo).
// ----------------------------------------------------------------------------
// El asistente móvil (/asistente) ya le muestra al dueño "lo que hay que atender
// hoy" cuando lo abre. Esto lo EMPUJA: una vez al día, si hay algo accionable,
// le llega un push al cel aunque no haya abierto la app. Canal PROPIO (Web Push,
// sin riesgo de Meta), a la PWA que el dueño instaló.
//
// Qué manda: UNA sola cosa — la más importante del día (igual criterio que el
// briefing del home y el jefe de gabinete: "la única cosa", no una lista). Orden
// de prioridad: deuda vencida > stock en cero > stock bajo > clientes fríos.
//
// Candados (como el resto de la familia de agentes):
//   • Apagado por defecto: sólo corre si ASISTENTE_PUSH_ENABLED === 'true'.
//   • Sólo orgs que tienen al menos una suscripción de admin (el dueño se suscribió
//     desde el asistente). Si nadie se suscribió, no hace nada.
//   • Anti-spam: dedup por firma de la situación (no por el texto) + enfriamiento.
//     Si la situación no cambió, no repite el mismo aviso cada mañana: espera
//     RESEND_DAYS. Si cambió, avisa (respetando un gap mínimo de 12h).
//   • Honesto: si no hay nada accionable, NO manda nada (no "todo en orden").
//
// Auth por CRON_SECRET, como todos los crons. Reusa la tabla push_subscriptions
// (role='admin') y las claves VAPID ya configuradas en Vercel.
// ----------------------------------------------------------------------------
import webpush from 'web-push';

const SB_URL      = process.env.SUPABASE_URL;
const SB_SVC      = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
const CRON_SECRET = process.env.CRON_SECRET;
const ENABLED     = process.env.ASISTENTE_PUSH_ENABLED === 'true';

const VAPID_PUBLIC  = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:hola@pazque.com';

const H     = { apikey: SB_SVC, Authorization: 'Bearer ' + SB_SVC, Accept: 'application/json' };
const HJSON = { ...H, 'Content-Type': 'application/json' };

const DAY = 24 * 60 * 60 * 1000;
const RESEND_DAYS = 3;        // misma situación: no repetir el aviso antes de 3 días
const MIN_GAP_MS  = 12 * 60 * 60 * 1000; // gap mínimo entre pushes aunque cambie la situación
const DEUDA = ['emitida', 'cobrado_parcial'];

// Lectura paginada por Range (mismo molde que copilot.js).
async function sbFetch(path) {
  const out = []; let from = 0; const PAGE = 1000;
  for (;;) {
    const r = await fetch(`${SB_URL}/rest/v1/${path}`, { headers: { ...H, Range: `${from}-${from + PAGE - 1}`, 'Range-Unit': 'items' } });
    if (!r.ok) throw new Error(path.split('?')[0] + ': ' + r.status);
    const rows = await r.json();
    out.push(...rows);
    if (rows.length < PAGE || from > 60000) break;
    from += PAGE;
  }
  return out;
}

const saldo = f => Number(f.saldo_pendiente || f.total || 0);

// Calcula la "única cosa" accionable de una org. Devuelve { firma, titulo, texto } o null.
async function briefOrg(orgId) {
  const [products, invoices, ventas, clients] = await Promise.all([
    sbFetch(`products?org_id=eq.${encodeURIComponent(orgId)}&select=stock,min_stock`),
    sbFetch(`invoices?org_id=eq.${encodeURIComponent(orgId)}&select=total,saldo_pendiente,status,fecha_venc`),
    sbFetch(`ventas?org_id=eq.${encodeURIComponent(orgId)}&select=cliente_id,creado_en,estado`),
    sbFetch(`clients?org_id=eq.${encodeURIComponent(orgId)}&select=id`),
  ]);

  const zero = products.filter(p => Number(p.stock) === 0).length;
  const low  = products.filter(p => Number(p.stock) > 0 && Number(p.stock) <= Number(p.min_stock)).length;

  const now = Date.now();
  const venc = invoices.filter(f => DEUDA.includes(f.status) && f.fecha_venc && new Date(f.fecha_venc) < new Date());
  const vencMonto = venc.reduce((s, f) => s + saldo(f), 0);

  // Última compra por cliente → fríos (>30 días o nunca).
  const ult = {};
  ventas.forEach(v => { if (v.estado === 'cancelada' || !v.cliente_id) return; const d = v.creado_en || ''; if (!ult[v.cliente_id] || d > ult[v.cliente_id]) ult[v.cliente_id] = d; });
  let frios = 0;
  clients.forEach(c => { const u = ult[c.id]; if (!u) { frios++; return; } if (Math.floor((now - new Date(u).getTime()) / DAY) > 30) frios++; });

  // Firma de la situación (para dedup): cambia sólo si cambian los conteos clave.
  const firma = `v${venc.length}|z${zero}|l${low}|f${frios}`;

  // Prioridad: deuda vencida > stock en cero > stock bajo > clientes fríos.
  if (venc.length) return { firma, titulo: 'Cobranzas', texto: `${venc.length} factura${venc.length !== 1 ? 's' : ''} vencida${venc.length !== 1 ? 's' : ''} · $${Math.round(vencMonto).toLocaleString('es-UY')}` };
  if (zero)        return { firma, titulo: 'Stock', texto: `${zero} producto${zero !== 1 ? 's' : ''} sin stock${low ? ` · ${low} bajo mínimo` : ''}` };
  if (low)         return { firma, titulo: 'Stock', texto: `${low} producto${low !== 1 ? 's' : ''} bajo el mínimo` };
  if (frios)       return { firma, titulo: 'Clientes', texto: `${frios} cliente${frios !== 1 ? 's' : ''} sin comprar hace +30 días` };
  return null; // nada accionable → no se manda nada
}

// Estado de dedup por org (app_config key='asistente_push'): { firma, at }.
async function getState(orgId) {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/app_config?key=eq.asistente_push&org_id=eq.${encodeURIComponent(orgId)}&select=id,value&limit=1`, { headers: H });
    if (r.ok) { const rows = await r.json(); if (rows?.[0]) return { id: rows[0].id, ...(rows[0].value || {}) }; }
  } catch { /* sin estado previo */ }
  return null;
}
async function saveState(orgId, prev, firma) {
  const value = { firma, at: Date.now() };
  if (prev?.id) {
    await fetch(`${SB_URL}/rest/v1/app_config?id=eq.${encodeURIComponent(prev.id)}`, { method: 'PATCH', headers: { ...HJSON, Prefer: 'return=minimal' }, body: JSON.stringify({ value }) }).catch(() => {});
  } else {
    await fetch(`${SB_URL}/rest/v1/app_config`, { method: 'POST', headers: { ...HJSON, Prefer: 'return=minimal' }, body: JSON.stringify({ key: 'asistente_push', org_id: orgId, value }) }).catch(() => {});
  }
}

export default async function handler(req, res) {
  if (req.headers.authorization !== 'Bearer ' + CRON_SECRET) return res.status(401).json({ error: 'Unauthorized' });
  if (!ENABLED) return res.status(200).json({ ok: true, skipped: 'ASISTENTE_PUSH_ENABLED!=true' });
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return res.status(200).json({ ok: true, skipped: 'VAPID not configured' });

  // 1) Suscripciones de admin (el dueño) agrupadas por org.
  let subs = [];
  try { subs = await sbFetch(`push_subscriptions?role=eq.admin&select=id,org_id,endpoint,p256dh,auth`); }
  catch (e) { return res.status(500).json({ error: 'subs: ' + e.message }); }
  const porOrg = new Map();
  for (const s of subs) { if (!s.org_id || !s.endpoint) continue; if (!porOrg.has(s.org_id)) porOrg.set(s.org_id, []); porOrg.get(s.org_id).push(s); }
  if (porOrg.size === 0) return res.status(200).json({ ok: true, orgs: 0, sent: 0 });

  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
  const now = Date.now();
  let sent = 0, skipped = 0, evaluated = 0;
  const errores = [];

  for (const [orgId, orgSubs] of porOrg) {
    evaluated++;
    let brief = null;
    try { brief = await briefOrg(orgId); } catch (e) { errores.push(`brief ${orgId}: ${e.message}`); continue; }
    if (!brief) { skipped++; continue; } // nada accionable

    // Dedup / enfriamiento.
    const prev = await getState(orgId);
    if (prev?.at) {
      const edad = now - prev.at;
      if (edad < MIN_GAP_MS) { skipped++; continue; }                       // gap mínimo global
      if (prev.firma === brief.firma && edad < RESEND_DAYS * DAY) { skipped++; continue; } // misma situación, muy reciente
    }

    // Enviar a todas las suscripciones de admin de la org.
    const payload = JSON.stringify({ title: brief.titulo + ' · hoy', body: brief.texto, url: '/asistente', tag: 'pazque-brief' });
    let okAny = false;
    await Promise.allSettled(orgSubs.map(async sub => {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload);
        okAny = true;
      } catch (err) {
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          await fetch(`${SB_URL}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(sub.id)}`, { method: 'DELETE', headers: { apikey: SB_SVC, Authorization: 'Bearer ' + SB_SVC } }).catch(() => {});
        }
      }
    }));

    if (okAny) { await saveState(orgId, prev, brief.firma); sent++; }
    else skipped++;
  }

  return res.status(200).json({ ok: true, orgs: porOrg.size, evaluated, sent, skipped, ...(errores.length ? { errores } : {}) });
}
