// api/pedido.js — B2B portal order endpoint
// SECURITY: validates portal session token
// ATP: calls create_b2b_order_with_reservations RPC (atomic)
//   - validates available_stock for all items
//   - creates all reservations
//   - inserts b2b_order
//   - all in one Postgres transaction (all-or-nothing)
// INTERNAL OPS: unaffected — VentasTab / create_venta unchanged

import { checkRateLimit } from './_rate-limit.js';
import { log, withObservability } from './_log.js';
import { setCorsHeaders } from './_cors.js';
import { generarOrdenPDF } from './_pedido-pdf.js';
import { buildLineas, sumLineas, mapClienteFiscal, ivaPorTasa } from './_pedido-data.js';
import { sendEmail, templates } from './_email.js';
// Formateo de la fecha de entrega para el comprobante (misma lógica pura que el
// portal → el cliente ve la MISMA fecha en el checkout y en el PDF).
import { formatFechaLargaCap } from '../src/lib/delivery.js';

// "YYYY-MM-DD" → texto "Jueves 21 de agosto". Construimos el Date con partes
// LOCALES (no new Date(iso), que interpreta UTC y puede correr un día según el TZ).
function fechaEntregaLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return '';
  return formatFechaLargaCap(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}
// Núcleo compartido de creación de pedido (mismo cierre para portal y bot WhatsApp).
import { createB2BOrder } from './_create-order.js';
// SECURITY (A3): usar la validación compartida que además exige revoked=false.
// La copia local no chequeaba `revoked`, así un token revocado (logout / baja de
// cliente) seguía autenticando hasta expirar por TTL.
import { validatePortalSession } from './_session.js';
// Gate de acceso por-org (trial vencido pasada la gracia → no se toman pedidos).
import { checkOrgAccess } from './_access.js';
import { getTaxConfig } from '../src/lib/taxConfig.js';


const SB_URL  = process.env.SUPABASE_URL;
const SB_ANON = process.env.SUPABASE_ANON_KEY;
const SB_SVC  = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Símbolo de moneda de la org según su país (brandcfg.tax_country). Para el PDF del
// comprobante/vista previa. Best-effort: sin país → '$' (UYU, histórico).
async function orgCurrencySymbol(orgId, hdr) {
  try {
    const r = await fetch(
      SB_URL + '/rest/v1/app_config?key=eq.brandcfg&org_id=eq.' + encodeURIComponent(orgId) + '&select=value&limit=1',
      hdr
    );
    if (r.ok) return getTaxConfig((await r.json())?.[0]?.value?.tax_country).currencySymbol || '$';
  } catch { /* símbolo por defecto */ }
  return '$';
}

// ¿La org usa el layout detallado de orden (columna Código, total kg/lt, sin P.Unit)?
// Mismo flag que el mail al distribuidor (brandcfg.mailPedidoDetallado) → así el
// comprobante que descarga el cliente queda consistente con la orden del distribuidor.
// Opt-in por-org (hoy solo Eric); default false = layout histórico. Best-effort.
async function orgMailDetallado(orgId, hdr) {
  try {
    const r = await fetch(
      SB_URL + '/rest/v1/app_config?key=eq.brandcfg&org_id=eq.' + encodeURIComponent(orgId) + '&select=value&limit=1',
      hdr
    );
    if (r.ok) return (await r.json())?.[0]?.value?.mailPedidoDetallado === true;
  } catch { /* default: layout simple */ }
  return false;
}

const CORS = {
  'Access-Control-Allow-Origin':  process.env.APP_URL || 'https://pazque.com',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};


// Construye el PDF del comprobante de un pedido YA guardado. Reusado por la
// descarga (GET ?action=comprobante) y el envío por mail (POST ?action=email-comprobante),
// para que el documento sea idéntico en ambos caminos.
// SECURITY: el cliente sólo accede a SUS pedidos (cliente_id + org_id de la sesión).
// Devuelve null si el pedido no existe / no es del cliente; lanza ante fallo de red.
async function buildComprobantePdf(session, orderId) {
  // ANON key (pública, válida) para la RPC SECURITY DEFINER; no depende de la
  // service-role. (hdr se usa abajo para orgCurrencySymbol, también anon.)
  const key = SB_ANON;
  const hdr = { headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' } };
  // Datos vía RPC SECURITY DEFINER `portal_comprobante_data` (valida el token y
  // trae pedido + empresa + datos fiscales + precios base, scopeado al cliente).
  // Antes eran 4 lecturas REST directas que, con rol anon (service-role key sin
  // efecto), volvían vacías por RLS → el comprobante fallaba. Así NO depende de la key.
  const dRes = await fetch(`${SB_URL}/rest/v1/rpc/portal_comprobante_data`, {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ p_token: session.token, p_order_id: orderId }),
  });
  if (!dRes.ok) throw new Error('order_fetch_failed');
  const data = await dRes.json();
  if (!data || data.invalid || data.notfound) return null;
  const pedido = data.pedido;
  const orderItems = pedido.items || [];
  const empresa = data.empresa || 'Pazque';
  const cli = data.cliente || {};
  // precios base (del RPC)
  const baseMap = {};
  const ivaMap = {};
  (data.productos || []).forEach(p => {
    baseMap[p.uuid] = { precio: Number(p.precio_venta) || 0, codigo: p.codigo || '', pesoKg: Number(p.peso_kg) || 0, medida: p.unit || '' };
    if (p.iva_rate != null) ivaMap[p.uuid] = Number(p.iva_rate);
  });
  // Si la RPC no trajo iva_rate, lo buscamos por REST (para desglosar 10%/22%).
  if (!Object.keys(ivaMap).length) {
    const ids = orderItems.map(i => i.id || i.productId || i.productoId).filter(Boolean);
    if (ids.length) {
      try {
        const prRes = await fetch(SB_URL + '/rest/v1/products?uuid=in.(' + ids.map(encodeURIComponent).join(',') + ')&select=uuid,iva_rate', hdr);
        if (prRes.ok) (await prRes.json()).forEach(p => { ivaMap[p.uuid] = p.iva_rate != null ? Number(p.iva_rate) : 0; });
      } catch { /* sin desglose por tasa */ }
    }
  }
  const lineas = buildLineas(orderItems, baseMap);
  const { subtotal, descuentoTotal } = sumLineas(lineas);
  const total = Number(pedido.total) || subtotal;
  // El envío (flete de agencia) es NETO: su IVA 22% forma parte del total y debe quedar
  // dentro de la línea de IVA. Restamos solo el neto del flete, así IVA = IVA mercadería
  // + IVA flete; el flete neto se muestra como línea aparte.
  const envioCosto = Number(pedido.envio_costo) || 0;
  const iva = Math.round((total - envioCosto - subtotal) * 100) / 100;
  const porTasa = ivaPorTasa(orderItems, ivaMap, envioCosto);
  const ref = 'OC-' + String(orderId).slice(0, 8).toUpperCase();
  const currencySymbol = await orgCurrencySymbol(session.org_id, hdr);
  const detallado = await orgMailDetallado(session.org_id, hdr);
  const pdfBuf = await generarOrdenPDF({
    titulo: 'Comprobante de pedido',
    footerPre: 'Comprobante generado con ',
    footerLink: 'Pazque',
    footerUrl: 'https://pazque.com/?utm_source=comprobante&utm_medium=pdf&utm_campaign=' + encodeURIComponent(session.org_id || 'portal'),
    variante: detallado ? 'detallada' : 'simple',
    nroOrden: ref,
    fecha: pedido.creado_en || new Date().toISOString(),
    empresa, currencySymbol,
    cliente: mapClienteFiscal(cli),
    entregaEstimada: fechaEntregaLabel(pedido.fecha_entrega_estimada),
    lineas, subtotal, descuentoTotal, iva, ivaPorTasa: porTasa, total,
    envioCosto, envioMetodo: pedido.envio_metodo || '', envioDestino: pedido.envio_destino || '',
    notas: pedido.notas || '',
  });
  return { pdfBuf, ref, empresa, total, filename: 'comprobante-' + ref + '.pdf' };
}

// Genera el PDF de una orden AÚN NO guardada (descarga desde la vista previa,
// antes de confirmar). Enriquece los items del carrito con precios base + datos
// fiscales del cliente, igual que el mail de pedido. No persiste nada.
// SECURITY: usa cliente_id/org_id de la sesión, nunca del body.
async function buildPreviewPdf(session, items, notas, total, envioCosto = 0, envioMetodo = '') {
  const key = SB_SVC || SB_ANON;
  const hdr = { headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' } };
  const orgRes = await fetch(SB_URL + '/rest/v1/organizations?id=eq.' + encodeURIComponent(session.org_id) + '&select=name', hdr);
  const empresa = (orgRes.ok ? (await orgRes.json())[0]?.name : '') || 'Pazque';
  const cliRes = await fetch(SB_URL + '/rest/v1/clients?id=eq.' + encodeURIComponent(session.cliente_id) + '&select=name,razon_social,codigo,rut,address,ciudad,horario_desde,horario_hasta,zona_entrega,cond_pago&limit=1', hdr);
  const cli = (cliRes.ok ? (await cliRes.json())[0] : null) || {};
  const ids = (items || []).map(i => i.id || i.productId).filter(Boolean);
  let baseMap = {};
  const ivaMap = {};
  if (ids.length) {
    const prRes = await fetch(SB_URL + '/rest/v1/products?uuid=in.(' + ids.map(encodeURIComponent).join(',') + ')&select=uuid,precio_venta,codigo,iva_rate,peso_kg,unit', hdr);
    if (prRes.ok) (await prRes.json()).forEach(p => {
      baseMap[p.uuid] = { precio: Number(p.precio_venta) || 0, codigo: p.codigo || '', pesoKg: Number(p.peso_kg) || 0, medida: p.unit || '' };
      ivaMap[p.uuid] = p.iva_rate != null ? Number(p.iva_rate) : 0;
    });
  }
  const lineas = buildLineas(items, baseMap);
  const { subtotal, descuentoTotal } = sumLineas(lineas);
  const tot = Number(total) || subtotal;
  const envioC = Math.max(0, Number(envioCosto) || 0);
  const iva = Math.round((tot - envioC - subtotal) * 100) / 100;
  const porTasa = ivaPorTasa(items, ivaMap, envioC);
  const currencySymbol = await orgCurrencySymbol(session.org_id, hdr);
  const detallado = await orgMailDetallado(session.org_id, hdr);
  const pdfBuf = await generarOrdenPDF({
    titulo: 'Orden de compra (vista previa)',
    footerPre: 'Vista previa generada con ',
    footerLink: 'Pazque',
    footerUrl: 'https://pazque.com/?utm_source=comprobante&utm_medium=pdf&utm_campaign=' + encodeURIComponent(session.org_id || 'portal'),
    variante: detallado ? 'detallada' : 'simple',
    nroOrden: 'VISTA PREVIA',
    fecha: new Date().toISOString(),
    empresa, currencySymbol,
    cliente: mapClienteFiscal(cli),
    lineas, subtotal, descuentoTotal, iva, ivaPorTasa: porTasa, total: tot,
    envioCosto: envioC, envioMetodo: envioMetodo || '',
    notas: notas || '',
  });
  return { pdfBuf, empresa, filename: 'orden-vista-previa.pdf' };
}

async function handler(req, res) {
  await setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!SB_URL || !SB_ANON)    return res.status(500).json({ error: 'Server misconfigured' });
  const _ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (!(await checkRateLimit('pedido:' + _ip, 60, 10))) return res.status(429).json({ error: 'Demasiadas solicitudes. Esperá un momento.' });


  // ── GET /api/pedido?action=pendientes — lista pedidos B2B pendientes (operador) ──
  // BUG HISTÓRICO: este bloque hacía `if (action !== 'pendientes') return 401`, lo
  // que TAPABA a los otros GET (historial, comprobante) → el portal del cliente
  // recibía "No autorizado" antes de llegar a su handler. Ahora el bloque sólo
  // corre para action=pendientes; los demás GET siguen de largo a su handler.
  if (req.method === 'GET' && req.query?.action === 'pendientes') {
    // Require auth — derive org from authenticated user
    const authH = req.headers['authorization'] || '';
    const userToken = authH.startsWith('Bearer ') ? authH.slice(7) : null;
    if (!userToken) return res.status(401).json({ error: 'No autenticado' });
    const userRes = await fetch(SB_URL + '/auth/v1/user', { headers: { apikey: SB_SVC, Authorization: 'Bearer ' + userToken } });
    if (!userRes.ok) return res.status(401).json({ error: 'Sesion invalida' });
    const userData = await userRes.json();
    const userMeta = userData?.user_metadata || userData?.raw_user_meta_data || {};
    const org = userMeta.org_id;
    if (!org) return res.status(403).json({ error: 'Usuario sin organización' });
    const key = SB_SVC || SB_ANON;
    const r = await fetch(
      `${SB_URL}/rest/v1/b2b_orders?org_id=eq.${encodeURIComponent(org)}&estado=eq.pendiente&order=creado_en.desc&limit=50`,
      { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' } }
    );
    if (!r.ok) return res.status(500).json({ error: 'Error al obtener pedidos' });
    

    return res.status(200).json({ ok: true, pedidos: await r.json() });
  }

  // ── GET /api/pedido?action=historial — historial del cliente autenticado ──
  if (req.method === 'GET') {
    const action = req.query?.action;
    if (action === 'historial') {
      const authHeader = req.headers['authorization'] || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
      const session = await validatePortalSession(token);
      if (!session) return res.status(401).json({ error: 'Sesión inválida' });
      // RPC SECURITY DEFINER con la ANON key (pública, válida): valida el token y
      // devuelve los pedidos del cliente, sin depender de la service-role key.
      const key = SB_ANON;
      const r = await fetch(
        `${SB_URL}/rest/v1/rpc/portal_historial`,
        {
          method: 'POST',
          headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ p_token: token }),
        }
      );
      if (!r.ok) return res.status(500).json({ error: 'Error al obtener historial' });
      

    return res.status(200).json({ ok: true, pedidos: await r.json() });
    }

    // ── GET ?action=comprobante&orderId=X — PDF descargable del pedido (cliente) ──
    if (action === 'comprobante') {
      const authHeader = req.headers['authorization'] || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
      const session = await validatePortalSession(token);
      if (!session) return res.status(401).json({ error: 'Sesión inválida' });
      const orderId = req.query?.orderId;
      if (!orderId) return res.status(400).json({ error: 'orderId requerido' });
      try {
        const built = await buildComprobantePdf(session, orderId);
        if (!built) return res.status(404).json({ error: 'Pedido no encontrado' });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename="' + built.filename + '"');
        return res.status(200).send(built.pdfBuf);
      } catch (pdfErr) {
        log.warn('pedido', 'comprobante pdf failed', { error: pdfErr.message });
        return res.status(500).json({ error: 'No se pudo generar el comprobante' });
      }
    }

    return res.status(400).json({ error: 'action requerida' });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // ── POST ?action=preview-pdf — PDF de la orden ANTES de confirmar (descarga) ──
  if (req.query?.action === 'preview-pdf') {
    const authHeaderP = req.headers['authorization'] || '';
    const tokenP = authHeaderP.startsWith('Bearer ') ? authHeaderP.slice(7) : null;
    const sessionP = await validatePortalSession(tokenP);
    if (!sessionP) return res.status(401).json({ error: 'Sesión inválida' });
    const { items = [], notas = '', total = 0, envioCosto = 0, envioMetodo = '' } = req.body || {};
    if (!items.length) return res.status(400).json({ error: 'El pedido no tiene productos' });
    try {
      const built = await buildPreviewPdf(sessionP, items, notas, total, envioCosto, String(envioMetodo || '').slice(0, 80));
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="' + built.filename + '"');
      return res.status(200).send(built.pdfBuf);
    } catch (e) {
      log.warn('pedido', 'preview-pdf failed', { error: e.message });
      return res.status(500).json({ error: 'No se pudo generar la vista previa' });
    }
  }

  // ── POST ?action=email-comprobante — envía el comprobante por mail al cliente ──
  // Lo dispara el cliente desde el portal tras confirmar; manda a una casilla que
  // él elige. Reusa el MISMO PDF que la descarga (buildComprobantePdf).
  if (req.query?.action === 'email-comprobante') {
    const authHeaderE = req.headers['authorization'] || '';
    const tokenE = authHeaderE.startsWith('Bearer ') ? authHeaderE.slice(7) : null;
    const sessionE = await validatePortalSession(tokenE);
    if (!sessionE) return res.status(401).json({ error: 'Sesión inválida' });
    const { orderId, to } = req.body || {};
    if (!orderId) return res.status(400).json({ error: 'orderId requerido' });
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const dest = String(to || '').trim();
    if (!EMAIL_RE.test(dest)) return res.status(400).json({ error: 'Email inválido' });
    try {
      const built = await buildComprobantePdf(sessionE, orderId);
      if (!built) return res.status(404).json({ error: 'Pedido no encontrado' });
      const tpl = templates.comprobanteCliente(built.empresa, built.ref, built.total);
      const sent = await sendEmail({
        to: dest, fromName: built.empresa, subject: tpl.subject, html: tpl.html,
        attachments: [{ filename: built.filename, content: built.pdfBuf.toString('base64') }],
      });
      if (!sent) return res.status(502).json({ error: 'No se pudo enviar el email. Revisá la dirección e intentá de nuevo.' });
      log.info('pedido', 'comprobante emailed', { orderId, to: dest });
      return res.status(200).json({ ok: true });
    } catch (e) {
      log.warn('pedido', 'email-comprobante failed', { error: e.message });
      return res.status(500).json({ error: 'No se pudo enviar el comprobante' });
    }
  }

  // ── POST /api/pedido?action=confirmar — confirmar pedido B2B → venta (operador) ──
  const actionConfirm = req.query?.action;
  if (actionConfirm === 'confirmar') {
    // POST confirmar — require auth, derive org from user
    const authHC = req.headers['authorization'] || '';
    const userTokenC = authHC.startsWith('Bearer ') ? authHC.slice(7) : null;
    if (!userTokenC) return res.status(401).json({ error: 'No autenticado' });
    const userResC = await fetch(SB_URL + '/auth/v1/user', { headers: { apikey: SB_SVC, Authorization: 'Bearer ' + userTokenC } });
    if (!userResC.ok) return res.status(401).json({ error: 'Sesion invalida' });
    const userDataC = await userResC.json();
    const userMetaC = userDataC?.user_metadata || userDataC?.raw_user_meta_data || {};
    const org = userMetaC.org_id;
    if (!org) return res.status(403).json({ error: 'Usuario sin organización' });

    // SECURITY: confirmar un pedido (genera venta y muta stock) es acción de
    // operación — sólo admin/operador. Un vendedor no debería confirmarlos.
    let roleC = userMetaC.role || null;
    if (!roleC && userDataC?.email) {
      const roleRes = await fetch(
        `${SB_URL}/rest/v1/users?email=eq.${encodeURIComponent(userDataC.email)}&select=role&limit=1`,
        { headers: { apikey: SB_SVC, Authorization: 'Bearer ' + SB_SVC, Accept: 'application/json' } }
      );
      if (roleRes.ok) { const rows = await roleRes.json(); roleC = rows?.[0]?.role || null; }
    }
    if (!['admin', 'operador'].includes(roleC))
      return res.status(403).json({ error: 'No autorizado: requiere rol operador o admin' });

    const { orderId, operador = 'admin' } = req.body || {};
    if (!orderId) return res.status(400).json({ error: 'orderId requerido' });
    const key = SB_SVC || SB_ANON;
    const orderRes = await fetch(
      `${SB_URL}/rest/v1/b2b_orders?id=eq.${orderId}&org_id=eq.${encodeURIComponent(org)}&limit=1`,
      { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' } }
    );
    const orders = await orderRes.json();
    if (!orders?.length) return res.status(404).json({ error: 'Pedido no encontrado' });
    const pedido = orders[0];
    if (pedido.estado !== 'pendiente')
      return res.status(409).json({ error: `Pedido ya en estado: ${pedido.estado}` });
    const nroRes = await fetch(`${SB_URL}/rest/v1/rpc/next_nro_venta`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const nroVenta = nroRes.ok ? await nroRes.json() : `V-B2B-${Date.now()}`;
    const itemsVenta = (pedido.items || []).map(item => ({
      productId:   item.id         || '',
      productName: item.nombre     || '',
      qty:         item.cantidad   || 0,
      unit:        item.unidad     || 'un',
      unitPrice:   item.precioUnit || 0,
      subtotal:    item.subtotal   || 0,
    }));
    const ventaId = crypto.randomUUID();
    const now = new Date().toISOString();
    await fetch(`${SB_URL}/rest/v1/b2b_orders?id=eq.${orderId}`, {
      method: 'PATCH',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ estado: 'confirmada', confirmado_en: now, confirmado_por: operador }),
    });
    log.info('pedido', 'b2b confirmado', { orderId, nroVenta, cliente: pedido.cliente_nombre });

    // Push al comprador (modelo Amazon: "tu pedido fue confirmado"). Best-effort,
    // no bloquea ni rompe la confirmación si falla. Solo le llega si instaló el
    // portal como app y activó notificaciones.
    if (pedido.cliente_id) {
      try {
        const { pushToClient } = await import('./_push.js');
        await pushToClient({
          orgId: org, clientId: pedido.cliente_id,
          title: 'Pedido confirmado ✅',
          body: `Confirmamos tu pedido ${nroVenta}. Ya lo estamos preparando.`,
          url: '/pedidos?org=' + encodeURIComponent(org),
          tag: 'pedido-' + orderId,
        });
      } catch { /* push best-effort */ }
    }

    return res.status(200).json({ ok: true, venta: {
      id: ventaId, nroVenta,
      clientId: pedido.cliente_id || '', clientName: pedido.cliente_nombre,
      clientTel: pedido.cliente_tel || '', items: itemsVenta,
      total: pedido.total, estado: 'confirmada',
      origen: 'b2b_portal', b2bOrderId: pedido.id,
      date: now, createdAt: now,
    }});
  }

  // ── 1. Authenticate ───────────────────────────────────────────────────────
  const authHeader    = req.headers['authorization'] || '';
  const token         = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const portalSession = await validatePortalSession(token);

  if (!portalSession) {
    log.warn('pedido', 'unauthorized — invalid or missing session token');
    return res.status(401).json({ error: 'Sesión inválida. Iniciá sesión nuevamente.' });
  }

  // ── 2. Parse body ─────────────────────────────────────────────────────────
  const {
    items          = [],
    total          = 0,
    notas          = '',
    idempotencyKey = null,
  } = req.body || {};

  if (!items.length) {
    return res.status(400).json({ error: 'El pedido no tiene productos' });
  }

  // Fecha de entrega estimada/elegida (opcional). El front la manda como ISO
  // "YYYY-MM-DD"; validamos el formato acá y descartamos cualquier otra cosa para
  // no persistir basura. Si no viene o es inválida → null (pedido sin fecha).
  const _fe = String(req.body?.fecha_entrega_estimada || '').trim();
  const fechaEntrega = /^\d{4}-\d{2}-\d{2}$/.test(_fe) ? _fe : null;

  // Envío (opcional): método elegido + destino + costo. Saneamos: strings con tope
  // de largo y costo numérico >= 0. El costo se REVALIDA en _create-order (se suma
  // al total del catálogo antes de comparar), así no se puede inflar desde el body.
  const envioMetodo  = String(req.body?.envioMetodo  || '').slice(0, 80)  || null;
  const envioTipo    = String(req.body?.envioTipo    || '').slice(0, 24)  || null;
  const envioDestino = String(req.body?.envioDestino || '').slice(0, 200) || null;
  const envioCosto   = Math.max(0, Number(req.body?.envioCosto) || 0);

  // Identity from validated server-side session — never trust the body
  const org           = portalSession.org_id;
  const clienteId     = portalSession.cliente_id;
  const clienteTel    = portalSession.tel;
  const clienteNombre = (req.body?.clienteNombre || '').substring(0, 100);

  // ── Gate de acceso (Fix #2/#3): si la org tiene el trial vencido pasada la
  // gracia, no se toman pedidos nuevos. NO se borra ni cancela nada existente;
  // es solo un portón. Fail-safe: ante duda checkOrgAccess devuelve ok:true.
  const _access = await checkOrgAccess(org);
  if (!_access.ok) {
    log.warn('pedido', 'org sin acceso — pedido bloqueado', { org, reason: _access.reason });
    return res.status(402).json({
      error: 'Este portal está en pausa temporalmente. Escribinos para reactivarlo.',
      code: 'org_no_access',
    });
  }

  // ── 3. Crear el pedido vía núcleo compartido ─────────────────────────────
  // createB2BOrder hace: validación de UUID + detección de anomalías + RPC
  // atómico (con reintentos idempotentes) + push + mail con PDF. Devuelve un
  // resultado estructurado que mapeamos a HTTP acá. El bot de WhatsApp llamará a
  // la MISMA función y mapeará el resultado a un mensaje.
  const result = await createB2BOrder({
    org, clienteId, clienteNombre, clienteTel,
    items, total, notas, idempotencyKey, fechaEntrega,
    envioMetodo, envioTipo, envioDestino, envioCosto,
    viaVendedor: portalSession.via_vendedor === true,
    cargadoPor: portalSession.via_vendedor === true ? (portalSession.vendedor_nombre || null) : null,
  });

  if (!result.ok) {
    switch (result.code) {
      case 'invalid_client':
        return res.status(400).json({ error: 'Tu cuenta no está habilitada para pedidos. Cerrá sesión y volvé a entrar.' });
      case 'insufficient_stock':
        return res.status(409).json({
          error:     `Stock insuficiente para: ${result.nombre}. Disponible: ${result.available}. Actualizá tu pedido.`,
          productId: result.productId,
          available: result.available,
        });
      case 'product_not_found':
        return res.status(404).json({ error: 'Uno o más productos no fueron encontrados.' });
      case 'unreachable':
        return res.status(502).json({ error: 'No pudimos conectar con el servidor. Intentá de nuevo en unos segundos.' });
      default:
        return res.status(502).json({ error: 'Error al procesar el pedido. Intentá de nuevo.' });
    }
  }

  return res.status(200).json({ ok: true, orderId: result.orderId, ...(result.idempotent ? { idempotent: true } : {}) });
}

export default withObservability('pedido', handler);
