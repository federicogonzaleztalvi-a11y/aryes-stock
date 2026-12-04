// Public catalog API — no auth required from client side.
import { setCorsHeaders } from './_cors.js';
import { getBearerToken, validatePortalSession } from './_session.js';
// Núcleo compartido de resolución de precios (misma fuente de verdad que el bot WhatsApp).
import { getCatalogoCliente } from './_catalog.js';
// Gate de acceso por-org (trial vencido pasada la gracia → portal en pausa).
import { checkOrgAccess } from './_access.js';
// Config de impuesto/moneda por país (misma fuente que usa Config → Marca).
import { getTaxConfig } from '../src/lib/taxConfig.js';

// Símbolo de moneda de la org a partir de su país (brandcfg.tax_country, ej 'UY'→$,
// 'PE'→S/, 'PY'→₲). Si no hay país configurado cae a '$' (comportamiento histórico UYU).
function currencySymbolFromCfg(portalCfg) {
  try { return getTaxConfig(portalCfg?.tax_country).currencySymbol || '$'; }
  catch { return '$'; }
}

// PRIVATE mode (?cliente=) requires a valid portal session. org_id and cliente_id
// are derived from the validated session — query params are IGNORED for that path
// to prevent IDOR / cross-tenant data access.

// GET /api/catalogo?org=aryes              — all products (public catalog)
// GET /api/catalogo?org=aryes&cliente=UUID — products with client's prices applied

const SB_URL  = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

// ── Rate limiting: max 60 requests per IP per 1 min ──
const _rl_cat = new Map();
function _checkRate_cat(ip) {
  const now = Date.now();
  const entry = _rl_cat.get(ip) || [];
  const recent = entry.filter(t => now - t < 60000);
  if (recent.length >= 60) return false;
  recent.push(now);
  _rl_cat.set(ip, recent);
  return true;
}
function setHeaders(res, extra = {}) {
  setCorsHeaders({ headers: {} }, res);
  Object.entries(extra).forEach(([k, v]) => res.setHeader(k, v));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    setHeaders(res);
    return res.status(200).end();
  }
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const _ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (!_checkRate_cat(_ip)) return res.status(429).json({ error: 'Demasiadas solicitudes. Esperá un momento.' });

  if (!SB_KEY)              return res.status(500).json({ error: 'Server misconfigured' });

  let org        = (req.query.org      || 'aryes').replace(/[^a-z0-9_-]/gi, '');
  const reqCliente = (req.query.cliente || '').replace(/[^a-z0-9_-]/gi, '');

  // PRIVATE mode: a ?cliente= request asks for negotiated prices + purchase-based
  // recommendations — both are tenant-private data. Require a valid portal session
  // and DERIVE identity from it. Never trust the query param (IDOR defense).
  let clienteId = '';
  let sessionExpiresAt = null;  // sesión deslizante: la fecha (quizá renovada) vuelve al cliente
  if (reqCliente) {
    const session = await validatePortalSession(getBearerToken(req));
    if (!session) {
      setHeaders(res);
      return res.status(401).json({ error: 'Sesión requerida para ver precios personalizados' });
    }
    // Override query identity with the authenticated session's identity.
    clienteId = String(session.cliente_id || '');
    org       = String(session.org_id || org).replace(/[^a-z0-9_-]/gi, '');
    sessionExpiresAt = session.expires_at || null;
    if (!clienteId) {
      setHeaders(res);
      return res.status(401).json({ error: 'Sesión inválida' });
    }
  }

  // ── Gate de acceso (Fix #2/#3): si la org tiene el trial vencido pasada la
  // gracia, el portal queda "en pausa" — se devuelve catálogo vacío con la
  // bandera para que el front muestre el aviso. NO se borra nada: la org y su
  // data siguen intactas; reactivar es volver el status a 'active'. Fail-safe:
  // ante cualquier duda checkOrgAccess devuelve ok:true y no corta.
  const _access = await checkOrgAccess(org);
  if (!_access.ok) {
    setHeaders(res);
    return res.status(200).json({
      items: [], categorias: [], org,
      portalDisabled: true,
      servicioSuspendido: true,
      motivo: _access.reason || 'sin_acceso',
    });
  }

  try {
    // ── Carga del catálogo + precios via núcleo compartido (misma fuente que el bot) ──
    let catalogo;
    try {
      catalogo = await getCatalogoCliente({ org, clienteId });
    } catch (e) {
      console.error('[catalogo] load failed:', e.message);
      return res.status(502).json({ error: 'Database error' });
    }
    const { items, categorias, categoriasArbol, hasLista, descGlobal, horarioDesde, horarioHasta, portalActivo, portalCfg } = catalogo;

    // ── Métodos de envío efectivos (Fase A — grupos de cliente) ───────────────
    // Resolución cliente > grupo > org: el valor propio del cliente (su ficha)
    // SIEMPRE gana; si no tiene, hereda los del grupo; si tampoco, ve todos ([]).
    // Sólo en modo privado (clienteId). Best-effort: ante cualquier error queda []
    // (ve todos) → nunca rompe el checkout. El front lo usa fresco en cada carga,
    // así asignar/mover un cliente de grupo surte efecto en la próxima apertura.
    let envioMetodosEff = [];
    let envioMetodoDefaultEff = null;   // método pre-seleccionado por defecto (lo carga la org en la ficha)
    let envioDestinoDefaultEff = null;  // destino de agencia pre-cargado (localidad/sucursal)
    let clienteNombreEff = null;        // nombre FRESCO del cliente (la sesión puede estar vieja si lo editaron)
    if (clienteId) {
      try {
        const _cliR = await fetch(
          `${SB_URL}/rest/v1/clients?id=eq.${encodeURIComponent(clienteId)}&select=name,envio_metodos,envio_metodo_default,envio_destino_default,grupo_id&limit=1`,
          { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, Accept: 'application/json' } }
        );
        const _cli = _cliR.ok ? (await _cliR.json())[0] : null;
        envioMetodoDefaultEff = _cli?.envio_metodo_default || null;
        envioDestinoDefaultEff = _cli?.envio_destino_default || null;
        clienteNombreEff = _cli?.name || null;
        const _propios = Array.isArray(_cli?.envio_metodos) ? _cli.envio_metodos : [];
        if (_propios.length) {
          envioMetodosEff = _propios;                          // el cliente manda
        } else if (_cli?.grupo_id) {
          const _grupos = Array.isArray(portalCfg?.gruposCliente) ? portalCfg.gruposCliente : [];
          const _g = _grupos.find(g => g && g.id === _cli.grupo_id);
          if (_g && Array.isArray(_g.envioMetodos) && _g.envioMetodos.length) {
            envioMetodosEff = _g.envioMetodos;                 // hereda del grupo
          }
        }
      } catch { /* best-effort: [] = ve todos, nunca rompe el checkout */ }
    }

    setHeaders(res, { 'Cache-Control': clienteId
      ? 'private, max-age=60'                          // personalized — don't cache in CDN
      : 'public, s-maxage=60, stale-while-revalidate=300' });

    // If catalog is disabled globally, return empty
    if (portalCfg.portalCatalogo === false) {
      setHeaders(res);
      return res.status(200).json({
        items: [], categorias: [], org,
        portalDisabled: true,
        portalCfg,
      });
    }

    // ── Modo público (visitante sin sesión) ────────────────────────────────────
    // Sin clienteId = nadie logueado. Solo mostramos el catálogo abierto si la org
    // habilitó `catalogoPublico`. Si está apagado (default), el front debe pedir
    // login/acceso: devolvemos vacío con requiereLogin. Server-authoritative: la
    // decisión NO depende del navegador. Si está encendido, entregamos el catálogo
    // pero SIN precios ni descuentos (se ganan al iniciar sesión).
    if (!clienteId) {
      if (portalCfg.catalogoPublico !== true) {
        setHeaders(res);
        return res.status(200).json({
          items: [], categorias: [], org,
          requiereLogin: true,
          portalCfg,
        });
      }
      const itemsPublicos = items.map(p => {
        const q = { ...p, precio: 0, precioBase: 0, volume_tiers: [], descuento_caja: 0 };
        delete q.descGlobal; delete q.reglasV2;
        return q;
      });
      setHeaders(res);
      return res.status(200).json({
        items: itemsPublicos, categorias, categoriasArbol, org,
        publico: true,
        portalCfg,
        currencySymbol: currencySymbolFromCfg(portalCfg),
      });
    }

    // ── Cross-sell recommendations (only when clienteId is provided) ──────────
    let recommended = [];
    let buyAgain = [];
    let coBuy = {};
    let social = {};  // id -> { c: nº clientes distintos, best: bool } (prueba social real)
    if (clienteId) {
      let allOrders = [];
      try {
        const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY || SB_KEY;
        const svcHeaders = { apikey: svcKey, Authorization: 'Bearer ' + svcKey, Accept: 'application/json' };

        // Margen por producto — SOLO para desempatar recomendaciones igual de
        // relevantes. La relevancia (cuántos clientes parecidos lo compran) manda;
        // el margen es un nudge sutil entre productos con la misma relevancia.
        // Vive solo en el server: nunca se manda el costo/margen al navegador del
        // cliente (revelaría los márgenes del distribuidor). Si no hay costo
        // cargado (Eric no controla inventario), el margen queda neutro (0) y no
        // penaliza al producto.
        var margenPct = {};  // uuid -> margen 0..1
        try {
          const costRes = await fetch(
            SB_URL + '/rest/v1/products?org_id=eq.' + org + '&select=uuid,unit_cost,precio_venta',
            { headers: svcHeaders }
          );
          if (costRes.ok) {
            (await costRes.json()).forEach(function(p) {
              const venta = Number(p.precio_venta) || 0;
              const costo = Number(p.unit_cost) || 0;
              margenPct[p.uuid] = (venta > 0 && costo > 0 && costo < venta)
                ? (venta - costo) / venta
                : 0;
            });
          }
        } catch { /* margen neutro si falla */ }

        // Historial de compras del cliente para "Volver a pedir". Combina dos
        // fuentes para que aparezca apenas el cliente hace su primer pedido por
        // el portal, sin esperar a que el admin lo importe a ventas:
        //   - ventas       (pedidos ya importados/confirmados desde el admin)
        //   - b2b_orders   (pedidos hechos por el cliente desde el portal)
        // Los items de ventas usan { productoId }; los de b2b_orders usan
        // { productId }. Normalizamos a productoId para tratarlos igual.
        const [myVentasRes, myPortalRes] = await Promise.all([
          fetch(
            SB_URL + '/rest/v1/ventas?cliente_id=eq.' + clienteId + '&estado=neq.cancelada&select=items&limit=50',
            { headers: svcHeaders }
          ),
          fetch(
            SB_URL + '/rest/v1/b2b_orders?cliente_id=eq.' + clienteId + '&estado=neq.cancelada&select=items&limit=50',
            { headers: svcHeaders }
          ),
        ]);
        const myPurchased = new Set();
        const myFreq = {};  // productoId -> nº de pedidos que lo incluyen
        const normItems = function(arr) {
          return (arr || []).map(function(o) {
            return { items: (o.items || []).map(function(it) {
              return { productoId: it.productoId || it.productId || '' };
            }) };
          });
        };
        let myOrders = [];
        if (myVentasRes.ok) myOrders = myOrders.concat(normItems(await myVentasRes.json()));
        if (myPortalRes.ok) myOrders = myOrders.concat(normItems(await myPortalRes.json()));
        allOrders = allOrders.concat(myOrders);
        myOrders.forEach(function(v) {
          (v.items || []).forEach(function(it) {
            if (it.productoId) {
              myPurchased.add(it.productoId);
              myFreq[it.productoId] = (myFreq[it.productoId] || 0) + 1;
            }
          });
        });

        // "Volver a pedir": productos propios más pedidos, que sigan en el catálogo actual
        buyAgain = Object.entries(myFreq)
          .sort(function(a, b) { return b[1] - a[1]; })
          .map(function(e) { return items.find(function(p) { return p.id === e[0]; }); })
          .filter(Boolean)
          .slice(0, 8)
          .map(function(p) {
            return { id: p.id, nombre: p.nombre, precio: p.precio, unidad: p.unidad, categoria: p.categoria, iva_rate: p.iva_rate };
          });

        // Pedidos de OTROS clientes de la org, para "Recomendado para vos".
        // Igual que arriba, combinamos ventas + b2b_orders (pedidos del portal)
        // para que las recomendaciones reflejen la actividad real del portal y no
        // sólo lo que el admin importó. Normalizamos productId→productoId.
        const [otherVentasRes, otherPortalRes] = await Promise.all([
          fetch(
            SB_URL + '/rest/v1/ventas?org_id=eq.' + org + '&cliente_id=neq.' + clienteId + '&estado=neq.cancelada&select=items,cliente_id&order=creado_en.desc&limit=100',
            { headers: svcHeaders }
          ),
          fetch(
            SB_URL + '/rest/v1/b2b_orders?org_id=eq.' + org + '&cliente_id=neq.' + clienteId + '&estado=neq.cancelada&select=items,cliente_id&order=creado_en.desc&limit=100',
            { headers: svcHeaders }
          ),
        ]);
        const normOther = function(arr) {
          return (arr || []).map(function(o) {
            return { cliente_id: o.cliente_id, items: (o.items || []).map(function(it) {
              return { productoId: it.productoId || it.productId || '' };
            }) };
          });
        };
        let otherOrders = [];
        if (otherVentasRes.ok) otherOrders = otherOrders.concat(normOther(await otherVentasRes.json()));
        if (otherPortalRes.ok) otherOrders = otherOrders.concat(normOther(await otherPortalRes.json()));
        if (otherOrders.length) {
          allOrders = allOrders.concat(otherOrders);
          // Count how many OTHER clients buy each product
          var prodClients = {};  // productId -> Set of clienteIds
          otherOrders.forEach(function(v) {
            (v.items || []).forEach(function(it) {
              if (it.productoId && !myPurchased.has(it.productoId)) {
                if (!prodClients[it.productoId]) prodClients[it.productoId] = new Set();
                prodClients[it.productoId].add(v.cliente_id);
              }
            });
          });

          // Orden: relevancia primero (cuántos clientes parecidos lo compran),
          // y SOLO ante empate de relevancia, el de mayor margen. Así el portal
          // nunca empuja lo más caro por sobre lo que el cliente realmente lleva;
          // el margen apenas elige entre productos igual de relevantes.
          var ranked = Object.entries(prodClients)
            .map(function(e) { return { id: e[0], clientCount: e[1].size }; })
            .sort(function(a, b) {
              if (b.clientCount !== a.clientCount) return b.clientCount - a.clientCount;
              return (margenPct[b.id] || 0) - (margenPct[a.id] || 0);
            })
            .slice(0, 6);

          // Match with catalog items to get full product data
          ranked.forEach(function(r) {
            var match = items.find(function(p) { return p.id === r.id; });
            if (match) {
              recommended.push({
                id: match.id,
                nombre: match.nombre,
                precio: match.precio,
                unidad: match.unidad,
                categoria: match.categoria,
                marca: match.marca,
                clientCount: r.clientCount,
                reason: r.clientCount + ' cliente' + (r.clientCount > 1 ? 's' : '') + ' similar' + (r.clientCount > 1 ? 'es' : '') + ' lo compra' + (r.clientCount > 1 ? 'n' : '')
              });
            }
          });
        }

        // ── Co-ocurrencia: "quien compra X también lleva Y" ──────────────────
        // Sobre todos los pedidos vistos (propios + del resto de la org), cuenta
        // qué productos aparecen juntos en el mismo pedido. El portal lo usa en
        // el carrito para sugerir complementos según lo que el cliente ya cargó.
        const catalogIds = new Set(items.map(function(p) { return p.id; }));
        const coMap = {};  // a -> { b: vecesJuntos }
        allOrders.forEach(function(v) {
          const ids = Array.from(new Set((v.items || [])
            .map(function(it) { return it.productoId; })
            .filter(Boolean)));
          for (let i = 0; i < ids.length; i++) {
            for (let j = i + 1; j < ids.length; j++) {
              const a = ids[i], b = ids[j];
              (coMap[a] || (coMap[a] = {}))[b] = (coMap[a][b] || 0) + 1;
              (coMap[b] || (coMap[b] = {}))[a] = (coMap[b][a] || 0) + 1;
            }
          }
        });
        Object.keys(coMap).forEach(function(a) {
          if (!catalogIds.has(a)) return;
          const ranked = Object.entries(coMap[a])
            .filter(function(e) { return catalogIds.has(e[0]); })
            .sort(function(x, y) { return y[1] - x[1]; })
            .slice(0, 6)
            .map(function(e) { return e[0]; });
          if (ranked.length) coBuy[a] = ranked;
        });

        // ── Prueba social (badges "Más pedido" / "N clientes lo piden") ──────
        // TODO real, cero humo: se cuenta sobre los MISMOS pedidos ya traídos
        // (propios + del resto de la org), así no agrega ni una query a Supabase.
        //   socClients[id] = clientes DISTINTOS que lo pidieron (prueba social real)
        //   socOrders[id]  = en cuántos pedidos aparece (para el bestseller)
        // Los pedidos propios (myOrders) no traían cliente_id porque todos son de
        // este cliente; los etiquetamos con clienteId para contarlos como 1 comprador.
        const socialOrders = otherOrders.concat(
          myOrders.map(function(o) { return { cliente_id: clienteId, items: o.items }; })
        );
        const socClients = {};  // id -> Set(clienteId)
        const socOrders  = {};  // id -> nº de pedidos
        socialOrders.forEach(function(v) {
          const ids = Array.from(new Set((v.items || [])
            .map(function(it) { return it.productoId; })
            .filter(function(id) { return id && catalogIds.has(id); })));
          ids.forEach(function(id) {
            (socClients[id] || (socClients[id] = new Set())).add(v.cliente_id);
            socOrders[id] = (socOrders[id] || 0) + 1;
          });
        });
        // Bestsellers: los más pedidos de la org (mínimo 2 pedidos para que sea
        // señal y no un caso aislado). Top 10 → badge "Más pedido".
        const bestSet = new Set(
          Object.entries(socOrders)
            .filter(function(e) { return e[1] >= 2; })
            .sort(function(a, b) { return b[1] - a[1]; })
            .slice(0, 10)
            .map(function(e) { return e[0]; })
        );
        // Sólo emitimos badge cuando hay señal real: es bestseller, o lo piden ≥3
        // clientes distintos. Debajo de eso NO es prueba social (sería ruido).
        Object.keys(socClients).forEach(function(id) {
          const c = socClients[id].size;
          const isBest = bestSet.has(id);
          if (isBest || c >= 3) social[id] = { c: c, best: isBest };
        });
      } catch (recErr) {
        console.error('[catalogo] Recommendation error (non-fatal):', recErr.message);
        // Non-fatal — continue without recommendations
      }
    }

    return res.status(200).json({
      items,
      categorias,
      categoriasArbol,
      org,
      clienteId: clienteId || null,
      recommended,
      buyAgain,
      coBuy,
      social,
      hasLista,
      descGlobal,
      horarioDesde,
      horarioHasta,
      portalActivo,
      portalCfg,
      currencySymbol: currencySymbolFromCfg(portalCfg),
      envioMetodos: envioMetodosEff,   // Fase A: métodos de envío efectivos (cliente > grupo)
      envioMetodoDefault: envioMetodoDefaultEff,   // método pre-seleccionado por defecto en el checkout
      envioDestinoDefault: envioDestinoDefaultEff, // destino de agencia pre-cargado
      clienteNombre: clienteNombreEff,             // nombre fresco (evita mostrar uno viejo si editaron la ficha)

      sessionExpiresAt,   // sesión deslizante: el cliente actualiza su copia local
    });

  } catch (err) {
    console.error('[catalogo] Error:', err);
    return res.status(500).json({ error: 'Internal error' });
  }
}
