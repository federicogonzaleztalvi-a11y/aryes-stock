// api/_create-order.js — núcleo compartido de creación de pedido B2B
// ============================================================================
// Quién lo usa:
//   - api/pedido.js      → portal web (identidad por sesión de portal)
//   - api/whatsapp.js    → bot de pedidos (identidad por teléfono)  [futuro]
//
// Por qué existe:
//   El cierre de un pedido (anomalías → RPC atómico → push → mail con PDF) tiene
//   que ser IDÉNTICO venga del portal o del bot: mismo pedido, mismo mail, mismo
//   PDF, misma idempotencia. Antes vivía inline en api/pedido.js. Extraído acá
//   para reusarlo sin duplicar y sin que las dos rutas se desincronicen.
//
// Contrato:
//   createB2BOrder({ org, clienteId, clienteNombre, clienteTel, items, total,
//                    notas, idempotencyKey }) → Promise<Result>
//
//   NO toca req/res. Devuelve un objeto y el caller decide cómo responderlo
//   (HTTP en el portal, mensaje de WhatsApp en el bot).
//
//   Éxito:   { ok: true,  orderId, idempotent?: boolean }
//   Fallo:   { ok: false, code, ...detalles }
//     code = 'invalid_client'      → cliente_id no es UUID (no se puede pedir)
//     code = 'insufficient_stock'  → { productId, available, nombre }
//     code = 'product_not_found'
//     code = 'unreachable'         → RPC inalcanzable (red/5xx persistente)
//     code = 'rpc_error'           → fallo no clasificado del RPC
// ============================================================================

import webpush from 'web-push';
import { log } from './_log.js';
import { sendEmail, templates } from './_email.js';
import { generarOrdenPDF } from './_pedido-pdf.js';
import { buildLineas, sumLineas, mapClienteFiscal, ivaPorTasa } from './_pedido-data.js';
// Fix #4: revalidación de precio server-side. Fuente de verdad = catálogo del
// cliente (getCatalogoCliente) + misma matemática del carrito (_pricing.js).
import { getCatalogoCliente } from './_catalog.js';
import { calcLinea, calcTotales } from './_pricing.js';
import { getTaxConfig } from '../src/lib/taxConfig.js';

const SB_URL  = process.env.SUPABASE_URL;
const SB_ANON = process.env.SUPABASE_ANON_KEY;
const SB_SVC  = process.env.SUPABASE_SERVICE_ROLE_KEY;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Crea un pedido B2B de forma atómica y dispara notificaciones (push + mail).
 * La identidad del cliente ya viene resuelta y verificada por el caller.
 */
export async function createB2BOrder({
  org,
  clienteId,
  clienteNombre = '',
  clienteTel = '',
  items = [],
  total = 0,
  notas = '',
  idempotencyKey = null,
  fechaEntrega = null,
  envioMetodo = null,
  envioTipo = null,
  envioDestino = null,
  envioCosto = 0,
  viaVendedor = false,
  cargadoPor = null,
}) {
  const envioCostoNum = Math.max(0, Number(envioCosto) || 0);
  // El RPC tipa p_cliente_id como UUID. Un cliente con id no-UUID (filas legacy o
  // de test cuyo clients.id es string) hace que Postgres tire 22P02, que antes
  // emergía como un 502 opaco. Lo detectamos acá y devolvemos un código claro.
  if (!UUID_RE.test(clienteId || '')) {
    log.error('create-order', 'cliente_id no es UUID — no se puede crear pedido', { clienteId, org });
    return { ok: false, code: 'invalid_client' };
  }

  // Pre-generamos el ID del pedido (se usa como reference_id de las reservas).
  const orderId = crypto.randomUUID();

  const rpcHeaders = {
    apikey:          SB_SVC || SB_ANON,
    Authorization:  `Bearer ${SB_SVC || SB_ANON}`,
    'Content-Type': 'application/json',
    Accept:         'application/json',
  };

  // ── Detección de anomalías — marca pedidos inusuales para revisión admin ───
  let requiere_revision = false;
  let anomaly_reasons = [];
  try {
    const histRes = await fetch(
      SB_URL + '/rest/v1/b2b_orders?cliente_id=eq.' + clienteId + '&org_id=eq.' + org + '&order=creado_en.desc&limit=10&select=items,total',
      { headers: { apikey: SB_SVC || SB_ANON, Authorization: 'Bearer ' + (SB_SVC || SB_ANON), Accept: 'application/json' } }
    );
    if (histRes.ok) {
      const history = await histRes.json();
      if (history && history.length >= 2) {
        var avgTotal = history.reduce(function(s, o) { return s + Number(o.total || 0); }, 0) / history.length;
        if (Number(total) > avgTotal * 3 && avgTotal > 0) {
          requiere_revision = true;
          anomaly_reasons.push('Total $' + Number(total).toFixed(0) + ' es ' + Math.round(Number(total)/avgTotal) + 'x el promedio ($' + Math.round(avgTotal) + ')');
        }
        var histQty = {};
        history.forEach(function(o) { (o.items || []).forEach(function(it) {
          var k = it.productId || it.productoId || '';
          if (!histQty[k]) histQty[k] = [];
          histQty[k].push(Number(it.qty || it.cantidad || 0));
        }); });
        items.forEach(function(it) {
          var k = it.productId || '';
          var qty = Number(it.qty || it.cantidad || 0);
          if (histQty[k] && histQty[k].length >= 2) {
            var avgQty = histQty[k].reduce(function(s,v){return s+v;},0) / histQty[k].length;
            if (qty > avgQty * 3 && avgQty > 0) {
              requiere_revision = true;
              anomaly_reasons.push((it.nombre || k) + ': ' + qty + ' unidades (promedio: ' + Math.round(avgQty) + ')');
            }
          }
        });
      } else if (history.length === 0 && Number(total) > 500) {
        requiere_revision = true;
        anomaly_reasons.push('Primer pedido del cliente con total alto: $' + Number(total).toFixed(0));
      }
    }
  } catch (anomalyErr) {
    // No fatal — seguimos sin chequeo de anomalías
    log.warn('create-order', 'anomaly check failed (non-fatal)', { error: anomalyErr.message });
  }

  // ── Revalidación de precio server-side (Fix #4, modo revisión NO bloqueante) ─
  // El cliente NO es fuente de verdad de precios. Recalculamos el total con la
  // MISMA matemática del carrito pero sobre el catálogo del server (precios reales
  // del cliente). Si el total del body no coincide más allá de una tolerancia por
  // redondeo, NO rechazamos el pedido — lo marcamos requiere_revision para que el
  // admin lo mire antes de confirmar. Así nunca bloqueamos un pedido legítimo por
  // un centavo de redondeo, pero un total manipulado queda flagueado. Fail-safe:
  // ante cualquier fallo (o item no matcheado), no flaguea ni bloquea.
  try {
    const cat  = await getCatalogoCliente({ org, clienteId });
    const byId = new Map((cat.items || []).map((p) => [String(p.id), p]));
    const lineas = [];
    let faltantes = 0;
    for (const it of items) {
      const pid = String(it.productId || it.productoId || it.id || '');
      const qty = Number(it.qty != null ? it.qty : it.cantidad) || 0;
      const prod = byId.get(pid);
      if (!prod || qty <= 0) { faltantes++; continue; }
      lineas.push(calcLinea(prod, qty));
    }
    // Solo evaluamos si TODOS los items matchearon el catálogo. Si falta alguno,
    // no podemos afirmar divergencia con certeza → lo dejamos pasar sin flaguear.
    if (lineas.length && faltantes === 0) {
      // El costo de envío (flete fijo de agencia) es parte del total cobrado pero
      // NO sale del catálogo, así que lo sumamos acá antes de comparar. Es NETO y lleva
      // IVA 22% (mismo criterio que el carrito), así que sumamos flete + su IVA. Si no,
      // cada pedido con envío quedaría marcado como total que no coincide.
      const envioIvaNum = Math.round(envioCostoNum * 22) / 100;
      const totalReal = calcTotales(lineas).total + envioCostoNum + envioIvaNum;
      const totalBody = Number(total) || 0;
      const tol = Math.max(1, totalReal * 0.005);   // $1 o 0.5%, el mayor
      if (Math.abs(totalReal - totalBody) > tol) {
        requiere_revision = true;
        anomaly_reasons.push(
          'Total informado ($' + totalBody.toFixed(2) + ') no coincide con el catálogo ($' + totalReal.toFixed(2) + ')'
        );
        log.warn('create-order', 'price mismatch (flagged for review, not blocked)', {
          org, clienteId, totalBody, totalReal,
        });
      }
    }
  } catch (priceErr) {
    // No fatal — si falla la recarga del catálogo, no bloqueamos ni flagueamos.
    log.warn('create-order', 'price revalidation failed (non-fatal)', { error: priceErr.message });
  }

  // ── Enforcement de stock: atado al toggle self-service "Controlo inventario" ─
  // El RPC valida reservas leyendo `qty` de cada item, pero el portal manda
  // `cantidad` → sin remapeo la validación queda muerta (lee qty=null → CONTINUE
  // → no valida ni reserva, pero SÍ inserta el pedido). El remapeo cantidad→qty
  // solo ocurre cuando la org CONTROLA inventario, es decir cuando el admin prendió
  // el toggle "Controlo inventario" en Configuración → organizations.no_controla_stock
  // = false. Con el toggle apagado (no_controla_stock = true, y también el default
  // seguro para orgs nuevas), los items van tal cual → el RPC sigue siendo no-op →
  // pedidos nunca se bloquean por stock. Una sola perilla, la misma que ve el
  // distribuidor. Fail-safe: ante duda NO enforced (no bloquea pedidos).
  let enforceStock = false;
  try {
    const orgRes = await fetch(
      SB_URL + '/rest/v1/organizations?id=eq.' + org + '&select=no_controla_stock',
      { headers: { apikey: SB_SVC || SB_ANON, Authorization: 'Bearer ' + (SB_SVC || SB_ANON), Accept: 'application/json' } }
    );
    if (orgRes.ok) {
      const rows = await orgRes.json();
      // Enforce SOLO si la org controla inventario de forma explícita (flag === false).
      // NULL/ausente o true → no enforced (fail-safe).
      enforceStock = rows && rows[0] && rows[0].no_controla_stock === false;
    }
  } catch (flagErr) {
    // No fatal — ante duda NO enforced (fail-safe: no bloquea pedidos).
    log.warn('create-order', 'no_controla_stock flag fetch failed (non-fatal, off)', { error: flagErr.message, org });
  }

  // Remap cantidad→qty SOLO si la org controla inventario. El RPC valida `qty` y
  // `productId`; el portal manda `cantidad` + `productId`. Preservamos las claves
  // originales (spread) para no romper el guardado del pedido ni el mail/PDF.
  const rpcItems = enforceStock
    ? items.map((it) => ({
        ...it,
        productId: it.productId || it.productoId || it.id,
        qty: Number(it.qty != null ? it.qty : it.cantidad) || 0,
      }))
    : items;

  // ── RPC atómico: create_b2b_order_with_reservations ────────────────────────
  // Valida stock disponible de TODOS los items, crea TODAS las reservas e inserta
  // el pedido — todo en una transacción Postgres. Si un item no alcanza → rollback
  // completo, sin estado parcial.
  const rpcPayload = JSON.stringify({
    p_order_id:        orderId,
    p_org_id:          org,
    p_cliente_id:      clienteId,
    p_cliente_nombre:  clienteNombre,
    p_cliente_tel:     clienteTel,
    p_items:           rpcItems,
    p_total:           Number(total) || 0,
    p_notas:           notas || '',
    p_idempotency_key: idempotencyKey || null,
    p_ttl_hours:       6,
  });

  // Leemos el body como TEXT una vez, con reintentos ante fallos transitorios
  // (throw de red o 5xx upstream como statement timeout o pool agotado en un
  // pico). Backoff corto para darle aire al pool. Reintentar SOLO es seguro con
  // idempotencyKey: si el primer intento commiteó pero se perdió la respuesta, el
  // retry pega contra el check de idempotencia y devuelve el pedido existente en
  // vez de duplicar. Sin key NO reintentamos (una respuesta perdida duplicaría).
  const rpcUrl    = `${SB_URL}/rest/v1/rpc/create_b2b_order_with_reservations`;
  const canRetry  = !!idempotencyKey;
  const MAX_TRIES = canRetry ? 3 : 1;
  const BACKOFF   = [300, 800];
  const sleep     = (ms) => new Promise((r) => setTimeout(r, ms));
  let rpcRes   = null;
  let rpcText  = '';
  let rpcThrew = null;
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const isLast = attempt === MAX_TRIES - 1;
    try {
      rpcRes   = await fetch(rpcUrl, { method: 'POST', headers: rpcHeaders, body: rpcPayload });
      rpcText  = await rpcRes.text();
      rpcThrew = null;
      if (rpcRes.status >= 500 && !isLast) {
        log.warn('create-order', 'RPC transient upstream error — retrying', { status: rpcRes.status, attempt });
        await sleep(BACKOFF[attempt] || 800);
        continue;
      }
      break;
    } catch (netErr) {
      rpcThrew = netErr;
      log.warn('create-order', 'RPC network error', { attempt, error: netErr.message });
      if (!isLast) { await sleep(BACKOFF[attempt] || 800); continue; }
    }
  }

  if (rpcThrew || !rpcRes) {
    log.error('create-order', 'RPC unreachable', { error: rpcThrew?.message });
    return { ok: false, code: 'unreachable' };
  }

  let rpcBody = null;
  try { rpcBody = rpcText ? JSON.parse(rpcText) : null; } catch { /* body upstream no-JSON */ }

  if (!rpcRes.ok) {
    const errMsg = rpcBody?.message || rpcBody?.details || rpcText || '';

    if (errMsg.includes('item_insufficient:')) {
      // Formato: 'item_insufficient:{productId}:{available}:{requested}'
      const parts     = errMsg.split(':');
      const productId = parts[1] || '';
      const available = parts[2] || '0';
      const itemMatch = items.find(i => i.productId === productId);
      const nombre    = itemMatch?.nombre || productId;
      log.warn('create-order', 'insufficient stock', { productId, available });
      return { ok: false, code: 'insufficient_stock', productId, available: Number(available), nombre };
    }

    if (errMsg.includes('product_not_found')) {
      log.warn('create-order', 'product not found in RPC', { errMsg });
      return { ok: false, code: 'product_not_found' };
    }

    // Hit idempotente — el pedido ya existe
    if (rpcBody?.idempotent) {
      log.info('create-order', 'idempotent hit', { orderId: rpcBody.orderId });
      return { ok: true, orderId: rpcBody.orderId, idempotent: true };
    }

    log.error('create-order', 'RPC error', {
      status:  rpcRes.status,
      code:    rpcBody?.code || null,
      errMsg,
      rawBody: rpcText ? rpcText.slice(0, 800) : '(empty)',
    });
    return { ok: false, code: 'rpc_error' };
  }

  const result = rpcBody || {};

  if (result?.idempotent) {
    log.info('create-order', 'idempotent hit via RPC', { orderId: result.orderId });
    return { ok: true, orderId: result.orderId, idempotent: true };
  }

  const finalOrderId = result.orderId || orderId;
  log.info('create-order', 'order created with reservations', {
    orderId: finalOrderId, org, clienteId, items: items.length, total,
  });

  // ── Fecha de entrega estimada/elegida (best-effort, no fatal) ──────────────
  // El RPC no la conoce; la guardamos con un PATCH aparte. Si falla, el pedido ya
  // está creado y no lo invalidamos — sólo quedaría sin fecha en el comprobante.
  if (fechaEntrega) {
    try {
      await fetch(SB_URL + '/rest/v1/b2b_orders?id=eq.' + finalOrderId, {
        method: 'PATCH',
        headers: { apikey: SB_SVC || SB_ANON, Authorization: 'Bearer ' + (SB_SVC || SB_ANON), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ fecha_entrega_estimada: fechaEntrega }),
      });
    } catch (feErr) {
      log.warn('create-order', 'fecha_entrega patch failed (non-fatal)', { error: feErr.message });
    }
  }

  // ── Envío (best-effort, no fatal) ─────────────────────────────────────────
  // Método / destino / costo elegidos en el checkout. El RPC no los conoce; los
  // guardamos con un PATCH aparte para que Eric sepa cómo despachar y el flete ya
  // quede reflejado (el costo además está sumado en el total del pedido).
  if (envioMetodo || envioDestino || envioCostoNum > 0) {
    try {
      await fetch(SB_URL + '/rest/v1/b2b_orders?id=eq.' + finalOrderId, {
        method: 'PATCH',
        headers: { apikey: SB_SVC || SB_ANON, Authorization: 'Bearer ' + (SB_SVC || SB_ANON), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({
          envio_metodo:  envioMetodo || null,
          envio_destino: envioDestino || null,
          envio_costo:   envioCostoNum,
        }),
      });
    } catch (envErr) {
      log.warn('create-order', 'envio patch failed (non-fatal)', { error: envErr.message });
    }
  }

  // ── Atribución de vendedor (best-effort, no fatal) ─────────────────────────
  // Si el pedido lo cargó un vendedor EN NOMBRE del cliente, dejamos su nombre en
  // el pedido para que Eric vea "cargado por X" en el panel del portal. Si falla,
  // el pedido ya está creado y no lo invalidamos — sólo quedaría sin atribución.
  if (cargadoPor) {
    try {
      await fetch(SB_URL + '/rest/v1/b2b_orders?id=eq.' + finalOrderId, {
        method: 'PATCH',
        headers: { apikey: SB_SVC || SB_ANON, Authorization: 'Bearer ' + (SB_SVC || SB_ANON), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ cargado_por: cargadoPor }),
      });
    } catch (cpErr) {
      log.warn('create-order', 'cargado_por patch failed (non-fatal)', { error: cpErr.message });
    }
  }

  // ── Notificaciones (no fatales) — se hace best-effort, no afecta el ok ─────
  await notifyOrder({
    org, clienteId, clienteNombre, items, total, notas,
    orderId: finalOrderId, requiere_revision, anomaly_reasons,
    envioCosto: envioCostoNum, envioMetodo, viaVendedor,
  });

  return { ok: true, orderId: finalOrderId };
}

/**
 * Efectos secundarios post-pedido: marca de anomalías + push al admin + mail con
 * PDF a la casilla de la org. Todo best-effort; un fallo acá nunca invalida el
 * pedido ya commiteado.
 */
async function notifyOrder({ org, clienteId, clienteNombre, items, total, notas, orderId, requiere_revision, anomaly_reasons, envioCosto = 0, envioMetodo = '', viaVendedor = false }) {
  // Patch de flags de anomalía si se detectaron
  if (requiere_revision) {
    await fetch(SB_URL + '/rest/v1/b2b_orders?id=eq.' + orderId, {
      method: 'PATCH',
      headers: { apikey: SB_SVC || SB_ANON, Authorization: 'Bearer ' + (SB_SVC || SB_ANON), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ requiere_revision: true, anomaly_reasons: anomaly_reasons }),
    }).catch(function() {});
    log.info('create-order', 'anomaly detected', { orderId, reasons: anomaly_reasons });
  }

  // ── Push al admin de la org ───────────────────────────────────────────────
  try {
    const pushSubs = await fetch(
      // vendedor_id=is.null → sólo staff/admin (y compradores), NO los vendedores:
      // ellos reciben su propio push dirigido (abajo), no el genérico de la org.
      SB_URL + '/rest/v1/push_subscriptions?org_id=eq.' + encodeURIComponent(org) + '&vendedor_id=is.null&limit=20',
      { headers: { apikey: SB_SVC || SB_ANON, Authorization: 'Bearer ' + (SB_SVC || SB_ANON), Accept: 'application/json' } }
    );
    if (pushSubs.ok) {
      const subs = await pushSubs.json();
      if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
        webpush.setVapidDetails(
          process.env.VAPID_SUBJECT || 'mailto:hola@pazque.com',
          process.env.VAPID_PUBLIC_KEY,
          process.env.VAPID_PRIVATE_KEY
        );
        const payload = JSON.stringify({
          title: 'Nuevo pedido B2B',
          body: (clienteNombre || 'Un cliente') + ' hizo un pedido por $' + Number(total).toFixed(0),
          icon: '/pazque-logo.png',
          tag: 'b2b-order-' + orderId,
          url: '/app/pedidos',
        });
        await Promise.allSettled(
          subs.map(sub => {
            try {
              // push_subscriptions guarda los campos PLANOS (endpoint/p256dh/auth).
              // Reconstruimos el shape que espera web-push igual que api/push.js.
              const subscription = { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } };
              return webpush.sendNotification(subscription, payload);
            } catch { return Promise.resolve(); }
          })
        );
        log.info('create-order', 'push sent', { org, subs: subs.length });
      }
    }
  } catch (pushErr) {
    log.warn('create-order', 'push notification failed (non-fatal)', { error: pushErr.message });
  }

  // ── Push al VENDEDOR del cliente ──────────────────────────────────────────
  // Sólo cuando el pedido lo hizo el CLIENTE por su cuenta (viaVendedor=false):
  // le avisamos al vendedor que atiende a ese cliente. Resolvemos el vendedor por
  // clients.vendedor_id y lo normalizamos a su email (los clientes pueden quedar
  // asignados por email/username/nombre). Best-effort total: nunca invalida el pedido.
  if (!viaVendedor && process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    try {
      const H = { apikey: SB_SVC || SB_ANON, Authorization: 'Bearer ' + (SB_SVC || SB_ANON), Accept: 'application/json' };
      const cvRes = await fetch(
        SB_URL + '/rest/v1/clients?id=eq.' + encodeURIComponent(clienteId) + '&select=vendedor_id&limit=1', { headers: H }
      );
      const vendRaw = cvRes.ok ? (await cvRes.json())?.[0]?.vendedor_id : null;
      if (vendRaw) {
        const keys = new Set([String(vendRaw)]);
        if (!String(vendRaw).includes('@')) {
          const q = '"' + String(vendRaw).replace(/"/g, '""') + '"';
          const uRes = await fetch(
            SB_URL + '/rest/v1/users?or=(username.eq.' + encodeURIComponent(q) + ',name.eq.' + encodeURIComponent(q) + ')&select=email&limit=1',
            { headers: H }
          );
          const em = uRes.ok ? (await uRes.json())?.[0]?.email : null;
          if (em) keys.add(em);
        }
        const inList = 'in.(' + [...keys].map(k => '"' + String(k).replace(/"/g, '""') + '"').join(',') + ')';
        const vsRes = await fetch(
          SB_URL + '/rest/v1/push_subscriptions?org_id=eq.' + encodeURIComponent(org) +
          '&vendedor_id=' + encodeURIComponent(inList) + '&limit=20', { headers: H }
        );
        const vsubs = vsRes.ok ? await vsRes.json() : [];
        if (Array.isArray(vsubs) && vsubs.length) {
          webpush.setVapidDetails(
            process.env.VAPID_SUBJECT || 'mailto:hola@pazque.com',
            process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY
          );
          const vpayload = JSON.stringify({
            title: 'Nuevo pedido de ' + (clienteNombre || 'un cliente'),
            body: 'Pedido por $' + Number(total).toFixed(0) + ' · tocá para verlo',
            icon: '/pazque-logo.png',
            tag: 'vend-order-' + orderId,
            url: '/vendedor',
          });
          await Promise.allSettled(vsubs.map(sub => {
            try { return webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, vpayload); }
            catch { return Promise.resolve(); }
          }));
          log.info('create-order', 'vendor push sent', { org, orderId, subs: vsubs.length });
        }
      }
    } catch (vErr) {
      log.warn('create-order', 'vendor push failed (non-fatal)', { error: vErr.message });
    }
  }

  // ── Mail a la org (best-effort) — reusa sendOrderEmail, la misma lógica que
  //    usa la pestaña Ventas (api/notify-venta), para que ambos flujos no se
  //    desincronicen en formato de mail / PDF.
  try {
    await sendOrderEmail({ org, clienteId, clienteNombre, items, total, notas, orderId, envioCosto, envioMetodo });
  } catch (mailErr) {
    log.warn('create-order', 'order email failed (non-fatal)', { error: mailErr.message });
  }
}

/**
 * Envía el mail de "nuevo pedido" (con la orden en PDF adjunta) a la casilla de
 * notificaciones de la org, o a `toOverride` si se pasa una casilla válida.
 * Usado por el portal (vía notifyOrder) y por la pestaña Ventas admin (vía
 * api/notify-venta). Best-effort: el caller envuelve en try/catch.
 *
 * @returns {{ ok: boolean, to?: string, reason?: string }}
 */
export async function sendOrderEmail({ org, clienteId, clienteNombre, items, total, notas, orderId, toOverride, envioCosto = 0, envioMetodo = '' }) {
  const envioCostoE = Math.max(0, Number(envioCosto) || 0);
  const k = SB_SVC || SB_ANON;
  const hdr = { headers: { apikey: k, Authorization: 'Bearer ' + k, Accept: 'application/json' } };

  const orgRes = await fetch(
    SB_URL + '/rest/v1/organizations?id=eq.' + encodeURIComponent(org) + '&select=order_notify_email,name',
    hdr
  );
  let notifyEmail = null;
  let empresa = 'Pazque';
  if (orgRes.ok) {
    const orgRows = await orgRes.json();
    notifyEmail = orgRows?.[0]?.order_notify_email || null;
    empresa = orgRows?.[0]?.name || 'Pazque';
  }

  // Destino: el override del admin (si es un mail válido) tiene prioridad; si no,
  // la casilla configurada de la org. Sin ningún destino → no se manda nada.
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const override = String(toOverride || '').trim();
  const dest = (override && EMAIL_RE.test(override)) ? override : notifyEmail;
  if (!dest) return { ok: false, reason: 'no_destination' };

  // Símbolo de moneda según el país de la org (brandcfg.tax_country). Así el mail y
  // el PDF salen en la moneda correcta (S/ Perú, ₲ Paraguay, etc.). Best-effort: si
  // no hay país configurado cae a '$' (UYU, comportamiento histórico).
  let currencySymbol = '$';
  // Flag por-org: cuerpo del mail de pedido DETALLADO (calca la orden del PDF) en
  // vez del resumen histórico. Opt-in por brandcfg.mailPedidoDetallado (lo pidió Eric
  // para su org). Default false → todas las demás orgs quedan como estaban. Sin hardcode.
  let mailPedidoDetallado = false;
  try {
    const cfgRes = await fetch(
      SB_URL + '/rest/v1/app_config?key=eq.brandcfg&org_id=eq.' + encodeURIComponent(org) + '&select=value&limit=1',
      hdr
    );
    if (cfgRes.ok) {
      const cfgRows = await cfgRes.json();
      currencySymbol = getTaxConfig(cfgRows?.[0]?.value?.tax_country).currencySymbol || '$';
      mailPedidoDetallado = cfgRows?.[0]?.value?.mailPedidoDetallado === true;
    }
  } catch { /* símbolo por defecto */ }
  // Precios base + TASA de IVA por producto (para desglosar 10%/22% y armar las
  // líneas). Best-effort: si falla, el mail/PDF salen sin desglose por tasa.
  const ids = (items || []).map(i => i.id || i.productId || i.productoId).filter(Boolean);
  let baseMap = {};
  const ivaMap = {};
  if (ids.length) {
    try {
      const prRes = await fetch(SB_URL + '/rest/v1/products?uuid=in.(' + ids.map(encodeURIComponent).join(',') + ')&select=uuid,precio_venta,codigo,iva_rate,peso_kg,unit', hdr);
      if (prRes.ok) (await prRes.json()).forEach(p => {
        baseMap[p.uuid] = { precio: Number(p.precio_venta) || 0, codigo: p.codigo || '', pesoKg: Number(p.peso_kg) || 0, medida: p.unit || '' };
        ivaMap[p.uuid] = p.iva_rate != null ? Number(p.iva_rate) : 0;
      });
    } catch { /* sin desglose por tasa */ }
  }
  const lineas = buildLineas(items, baseMap);
  const { subtotal, descuentoTotal } = sumLineas(lineas);
  const porTasa = ivaPorTasa(items, ivaMap, envioCostoE);
  const iva = Math.round((Number(total) - envioCostoE - subtotal) * 100) / 100;
  const nroOrden = 'OC-' + String(orderId).slice(0, 8).toUpperCase();
  const fechaISO = new Date().toISOString();

  // Datos fiscales del cliente para el encabezado. Los usan POR IGUAL el cuerpo del
  // mail y el PDF adjunto (misma orden de compra, sin dos versiones). Best-effort:
  // si la consulta falla, el mail/PDF salen sin el bloque fiscal, pero el aviso sale.
  let clienteFiscal = mapClienteFiscal({}, clienteNombre);
  try {
    const cliRes = await fetch(SB_URL + '/rest/v1/clients?id=eq.' + encodeURIComponent(clienteId || '') + '&select=name,razon_social,codigo,rut,address,ciudad,horario_desde,horario_hasta,zona_entrega,cond_pago&limit=1', hdr);
    if (cliRes.ok) { const cli = (await cliRes.json())[0]; if (cli) clienteFiscal = mapClienteFiscal(cli, clienteNombre); }
  } catch { /* sin bloque fiscal */ }

  // El cuerpo del mail calca la orden del PDF: l\u00edneas con c\u00f3digo/precio/descuento,
  // bloque fiscal del cliente, N\u00ba de orden y fecha. Gen\u00e9rico por-org.
  const tpl = templates.nuevoPedido(clienteNombre || 'Cliente', items, total, empresa, currencySymbol, {
    detallado: mailPedidoDetallado,
    ivaPorTasa: porTasa, envioCosto: envioCostoE, envioMetodo: envioMetodo || '', subtotal,
    lineas, cliente: clienteFiscal, descuentoTotal, nroOrden, fecha: fechaISO, notas: notas || '',
  });

  // Genera orden de compra en PDF (uso interno) y adjunta. Si falla, el mail va igual.
  let attachments;
  try {
    const pdfBuf = await generarOrdenPDF({
      nroOrden,
      fecha: fechaISO,
      empresa, currencySymbol,
      variante: mailPedidoDetallado ? 'detallada' : 'simple',
      cliente: clienteFiscal,
      lineas, subtotal, descuentoTotal, iva, ivaPorTasa: porTasa, total: Number(total) || 0,
      envioCosto: envioCostoE, envioMetodo: envioMetodo || '',
      notas: notas || '',
    });
    const nombreLimpio = (clienteNombre || 'cliente').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9]/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'').slice(0,30);
    attachments = [{ filename: 'orden-' + nombreLimpio + '-' + nroOrden + '.pdf', content: pdfBuf.toString('base64') }];
  } catch (pdfErr) {
    log.warn('order-email', 'pdf generation failed (non-fatal)', { error: pdfErr.message });
  }

  await sendEmail({ to: dest, subject: tpl.subject, html: tpl.html, attachments });
  log.info('order-email', 'sent', { org, to: dest, pdf: !!attachments });
  return { ok: true, to: dest };
}
