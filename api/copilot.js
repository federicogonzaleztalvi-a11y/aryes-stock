// api/copilot.js — Pazque AI con tool-use SERVER-SIDE (Fase 0 del asistente móvil).
// ----------------------------------------------------------------------------
// El copiloto deja de recibir los datos volcados desde el browser: acá, en el
// servidor, resuelve el usuario (org + rol) desde su access_token y ejecuta las
// herramientas consultando Supabase SCOPEADO por org (y por vendedor si el rol es
// vendedor). Así escala a cualquier tamaño y habilita la superficie móvil, sin
// bajar miles de filas al cel. Molde de lectura: api/sales-analytics.js.
//
// POST /api/copilot  { messages:[{role,content}] }  ->  { text }
//
// Fuentes reales (verificadas): clients, ventas, products. invoices existe pero
// hoy está vacía (facturación aparte) -> las tools de deuda devuelven 0, honesto.
// No hay tabla de cobros.

import { setCorsHeaders } from './_cors.js';

const SB_URL  = process.env.SUPABASE_URL;
const SB_ANON = process.env.SUPABASE_ANON_KEY;
const SB_SVC  = process.env.SUPABASE_SERVICE_ROLE_KEY;
const KEY     = SB_SVC || SB_ANON; // mismo fallback que catalogo.js / sales-analytics.js
const ANTHROPIC_KEY = process.env.ANTHROPIC_KEY;

// ── Rate limit (sliding window por usuario, en memoria de la instancia) ─────────
const WINDOW_MS = 60_000, MAX_CALLS = 12, MAX_STORE = 500;
const rl = new Map();
function limited(id){
  const now = Date.now(), start = now - WINDOW_MS;
  if (!rl.has(id) && rl.size >= MAX_STORE) rl.delete(rl.keys().next().value);
  const ts = (rl.get(id) || []).filter(t => t > start);
  if (ts.length >= MAX_CALLS) return true;
  ts.push(now); rl.set(id, ts); return false;
}

// ── Auth: access_token -> { org, role, email, name } ───────────────────────────
async function resolveUser(req){
  const h = req.headers['authorization'] || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return null;
  const uRes = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: KEY, Authorization: 'Bearer ' + token } });
  if (!uRes.ok) return null;
  const email = (await uRes.json())?.email;
  if (!email) return null;
  const r = await fetch(
    `${SB_URL}/rest/v1/users?email=eq.${encodeURIComponent(email)}&select=role,org_id,name&limit=1`,
    { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, Accept: 'application/json' } }
  );
  if (!r.ok) return null;
  const u = (await r.json())?.[0];
  if (!u || !u.org_id) return null;
  return { org: String(u.org_id), role: u.role || 'operador', email, name: u.name || '' };
}

// ── Lectura Supabase paginada (Range) ──────────────────────────────────────────
async function sbFetch(path){
  const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, Accept: 'application/json' };
  const out = []; let from = 0; const PAGE = 1000;
  for (;;) {
    const r = await fetch(`${SB_URL}/rest/v1/${path}`, { headers: { ...H, Range: `${from}-${from + PAGE - 1}`, 'Range-Unit': 'items' } });
    if (!r.ok) throw new Error(path.split('?')[0] + ': ' + (await r.text()).slice(0, 200));
    const rows = await r.json();
    out.push(...rows);
    if (rows.length < PAGE || from > 60000) break;
    from += PAGE;
  }
  return out;
}

// Scope del vendedor: sólo su cartera (vendedor_id = su email, estándar del sistema).
const vFilter = ctx => ctx.role === 'vendedor' ? `&vendedor_id=eq.${encodeURIComponent(ctx.email)}` : '';

// Loaders cacheados por request (no recargar la misma tabla entre tools).
function makeCache(ctx){
  const c = {};
  const once = (k, fn) => (c[k] = c[k] || fn());
  return {
    clients:  () => once('clients',  () => sbFetch(`clients?org_id=eq.${ctx.org}${vFilter(ctx)}&select=id,name,type,ciudad,phone,cond_pago,limite_credito,lista_id,vendedor_id,rut,codigo,contacto,email`)),
    ventas:   () => once('ventas',   () => sbFetch(`ventas?org_id=eq.${ctx.org}${vFilter(ctx)}&select=id,cliente_id,cliente_nombre,items,total,estado,creado_en,vendedor_id`)),
    products: () => once('products', () => sbFetch(`products?org_id=eq.${ctx.org}&select=uuid,name,stock,min_stock,unit_cost,precio_venta,brand,category,unit`)),
    invoices: () => once('invoices', () => sbFetch(`invoices?org_id=eq.${ctx.org}&select=cliente_id,cliente_nombre,total,saldo_pendiente,status,fecha_venc`)),
    listas:   () => once('listas',   () => sbFetch(`price_lists?org_id=eq.${ctx.org}&select=id,nombre`)),
  };
}

// ── Helpers de cálculo (misma lógica que el copiloto client-side) ───────────────
const DEUDA = ['emitida', 'cobrado_parcial'];
const saldo = f => Number(f.saldo_pendiente || f.total || 0);
function deudaPorCliId(invs){ const m = {}; (invs||[]).forEach(f => { if (!DEUDA.includes(f.status)) return; const k = f.cliente_id || f.cliente_nombre || '?'; m[k] = (m[k]||0) + saldo(f); }); return m; }
function ultimaCompra(vs){ const m = {}; (vs||[]).forEach(v => { if (v.estado === 'cancelada' || !v.cliente_id) return; const d = v.creado_en || ''; if (!m[v.cliente_id] || d > m[v.cliente_id]) m[v.cliente_id] = d; }); return m; }
function inRange(d, desde, hasta){ if (!d) return false; const s = String(d).slice(0,10); if (desde && s < desde) return false; if (hasta && s > hasta) return false; return true; }
const r2 = n => Math.round(n * 100) / 100;

// ── Ejecutor de herramientas (server-side) ──────────────────────────────────────
async function runTool(name, input, cache){
  input = input || {};
  const hoy = new Date().toISOString().slice(0,10), mes = hoy.slice(0,7);
  try {
    if (name === 'kpis_generales') {
      const [products, ventas, invoices] = await Promise.all([cache.products(), cache.ventas(), cache.invoices()]);
      const clients = await cache.clients();
      const zero = products.filter(p => Number(p.stock) === 0), low = products.filter(p => Number(p.stock) <= Number(p.min_stock));
      const vMes = ventas.filter(v => v.estado !== 'cancelada' && (v.creado_en||'').startsWith(mes));
      const vHoy = ventas.filter(v => v.estado !== 'cancelada' && (v.creado_en||'').startsWith(hoy));
      const dM = deudaPorCliId(invoices);
      const venc = invoices.filter(f => DEUDA.includes(f.status) && f.fecha_venc && new Date(f.fecha_venc) < new Date());
      return { productos_total: products.length, en_cero: zero.length, bajo_minimo: low.length, clientes_total: clients.length,
        ventas_hoy_monto: r2(vHoy.reduce((s,v)=>s+Number(v.total||0),0)), ventas_hoy_cant: vHoy.length,
        ventas_mes_monto: r2(vMes.reduce((s,v)=>s+Number(v.total||0),0)), ventas_mes_cant: vMes.length,
        pedidos_pendientes: ventas.filter(v => v.estado === 'pendiente').length,
        deuda_total: r2(Object.values(dM).reduce((s,x)=>s+x,0)), facturas_vencidas: venc.length, monto_vencido: r2(venc.reduce((s,f)=>s+saldo(f),0)) };
    }
    if (name === 'buscar_clientes') {
      const [clients, invoices, ventas, listas] = await Promise.all([cache.clients(), cache.invoices(), cache.ventas(), cache.listas()]);
      const q = String(input.query||'').toLowerCase().trim(), lim = Math.min(Number(input.limit)||20, 60);
      const dM = deudaPorCliId(invoices), uM = ultimaCompra(ventas);
      const nombreLista = id => (listas.find(l => l.id === id)||{}).nombre || (id||'');
      let res = clients.filter(c => !q || [c.name, c.rut, c.ciudad, c.contacto, c.email, c.codigo].some(f => String(f||'').toLowerCase().includes(q)));
      if (input.con_deuda) res = res.filter(c => (dM[c.id]||0) > 0);
      const total = res.length;
      res = res.slice(0, lim).map(c => ({ id: c.id, nombre: c.name, tipo: c.type, ciudad: c.ciudad, telefono: c.phone,
        cond_pago: c.cond_pago, limite_credito: c.limite_credito, lista: nombreLista(c.lista_id), vendedor_id: c.vendedor_id||'',
        deuda: r2(dM[c.id]||0), ultima_compra: uM[c.id]||null }));
      return { total_encontrados: total, mostrados: res.length, clientes: res };
    }
    if (name === 'resumen_deuda') {
      const invoices = await cache.invoices();
      const min = Number(input.min)||0, top = Math.min(Number(input.top)||20, 60), now = new Date();
      let fs = invoices.filter(f => DEUDA.includes(f.status));
      if (input.solo_vencidas) fs = fs.filter(f => f.fecha_venc && new Date(f.fecha_venc) < now);
      const porCli = {}; fs.forEach(f => { const k = f.cliente_nombre || f.cliente_id || '?'; porCli[k] = (porCli[k]||0) + saldo(f); });
      const top_deudores = Object.entries(porCli).filter(e => e[1] >= min).sort((a,b)=>b[1]-a[1]).slice(0, top).map(e => ({ cliente: e[0], deuda: r2(e[1]) }));
      const venc = invoices.filter(f => DEUDA.includes(f.status) && f.fecha_venc && new Date(f.fecha_venc) < now);
      return { deuda_total: r2(fs.reduce((s,f)=>s+saldo(f),0)), facturas_con_saldo: fs.length, facturas_vencidas: venc.length,
        monto_vencido: r2(venc.reduce((s,f)=>s+saldo(f),0)), top_deudores,
        nota: invoices.length === 0 ? 'No hay facturas cargadas en el sistema todavia (facturacion no activa).' : undefined };
    }
    if (name === 'ventas_resumen') {
      const ventas = await cache.ventas();
      const top = Math.min(Number(input.top)||20, 60), agr = input.agrupar_por || 'mes';
      let vs = ventas.filter(v => v.estado !== 'cancelada');
      if (input.desde || input.hasta) vs = vs.filter(v => inRange(v.creado_en, input.desde, input.hasta));
      const g = {};
      if (agr === 'cliente') vs.forEach(v => { const k = v.cliente_nombre || '?'; g[k] = (g[k]||0) + Number(v.total||0); });
      else if (agr === 'producto') vs.forEach(v => (v.items||[]).forEach(it => { const k = it.nombre || '?'; g[k] = (g[k]||0) + Number(it.cantidad||0) * Number(it.precioUnit||0); }));
      else vs.forEach(v => { const k = String(v.creado_en||'').slice(0,7) || '?'; g[k] = (g[k]||0) + Number(v.total||0); });
      const detalle = Object.entries(g).sort((a,b)=>b[1]-a[1]).slice(0, top).map(e => ({ clave: e[0], monto: r2(e[1]) }));
      return { cantidad_ventas: vs.length, total_monto: r2(vs.reduce((s,v)=>s+Number(v.total||0),0)), agrupado_por: agr, detalle };
    }
    if (name === 'productos_mas_vendidos') {
      const ventas = await cache.ventas();
      const top = Math.min(Number(input.top)||15, 50), por = input.por === 'importe' ? 'importe' : 'cantidad';
      let vs = ventas.filter(v => v.estado !== 'cancelada');
      if (input.desde || input.hasta) vs = vs.filter(v => inRange(v.creado_en, input.desde, input.hasta));
      const acc = {}; vs.forEach(v => (v.items||[]).forEach(it => { const k = it.nombre || '?'; acc[k] = (acc[k]||0) + (por === 'importe' ? Number(it.cantidad||0)*Number(it.precioUnit||0) : Number(it.cantidad||0)); }));
      const ranking = Object.entries(acc).sort((a,b)=>b[1]-a[1]).slice(0, top).map(e => { const o = { producto: e[0] }; o[por] = r2(e[1]); return o; });
      return { criterio: por, ranking };
    }
    if (name === 'stock_estado') {
      const products = await cache.products();
      const filtro = input.filtro || 'todos', q = String(input.query||'').toLowerCase().trim(), lim = Math.min(Number(input.limit)||40, 80);
      let ps = products;
      if (filtro === 'cero') ps = ps.filter(p => Number(p.stock) === 0);
      else if (filtro === 'bajo_minimo') ps = ps.filter(p => Number(p.stock) <= Number(p.min_stock));
      if (q) ps = ps.filter(p => [p.name, p.brand, p.category].some(f => String(f||'').toLowerCase().includes(q)));
      const total = ps.length;
      const lista = ps.slice(0, lim).map(p => ({ nombre: p.name, marca: p.brand, categoria: p.category, stock: p.stock, minimo: p.min_stock, precio: p.precio_venta, costo: p.unit_cost, unidad: p.unit }));
      return { total_encontrados: total, mostrados: lista.length, productos: lista };
    }
    if (name === 'clientes_inactivos') {
      const [clients, ventas, invoices] = await Promise.all([cache.clients(), cache.ventas(), cache.invoices()]);
      const dias = Number(input.dias)||30, lim = Math.min(Number(input.limit)||30, 60);
      const uM = ultimaCompra(ventas), dM = deudaPorCliId(invoices), now = Date.now();
      const res = clients.map(c => { const u = uM[c.id]; const dsin = u ? Math.floor((now - new Date(u).getTime()) / 86400000) : null;
        return { id: c.id, nombre: c.name, ultima_compra: u||null, dias_sin_comprar: dsin, deuda: r2(dM[c.id]||0) }; })
        .filter(x => x.dias_sin_comprar === null || x.dias_sin_comprar >= dias)
        .sort((a,b)=>(b.dias_sin_comprar||99999)-(a.dias_sin_comprar||99999)).slice(0, lim);
      return { dias_umbral: dias, total: res.length, clientes: res };
    }
    if (name === 'rentabilidad') {
      const [products, ventas] = await Promise.all([cache.products(), cache.ventas()]);
      const por = input.por || 'global', top = Math.min(Number(input.top)||15, 50);
      const costMap = {}; products.forEach(p => { const c = Number(p.unit_cost||0); costMap[p.uuid] = c; costMap[p.name] = c; });
      let vs = ventas.filter(v => v.estado !== 'cancelada');
      if (input.desde || input.hasta) vs = vs.filter(v => inRange(v.creado_en, input.desde, input.hasta));
      const rev = it => Number(it.cantidad||0) * Number(it.precioUnit||0);
      const cost = it => { let c = Number(it.costoUnit||0); if (!c) c = Number(costMap[it.productoId] || costMap[it.nombre] || 0); return c * Number(it.cantidad||0); };
      const hayCostos = products.some(p => Number(p.unit_cost||0) > 0);
      if (por === 'producto' || por === 'cliente') {
        const acc = {}; vs.forEach(v => (v.items||[]).forEach(it => { const k = por === 'cliente' ? (v.cliente_nombre||'?') : (it.nombre||'?'); if (!acc[k]) acc[k] = { ingreso: 0, costo: 0 }; acc[k].ingreso += rev(it); acc[k].costo += cost(it); }));
        const detalle = Object.entries(acc).map(e => { const m = e[1].ingreso - e[1].costo; return { clave: e[0], ingreso: Math.round(e[1].ingreso), margen: Math.round(m), margen_pct: e[1].ingreso ? r2(m/e[1].ingreso*100) : null }; }).sort((a,b)=>b.margen-a.margen).slice(0, top);
        return { agrupado_por: por, con_costo_cargado: hayCostos, detalle };
      }
      let ing = 0, cos = 0; vs.forEach(v => (v.items||[]).forEach(it => { ing += rev(it); cos += cost(it); }));
      return { ingreso_total: Math.round(ing), costo_total: Math.round(cos), margen_total: Math.round(ing-cos), margen_pct: ing ? r2((ing-cos)/ing*100) : null,
        aviso: cos === 0 ? 'No hay costos cargados en los productos, no se puede calcular el margen con precision.' : undefined };
    }
    return { error: 'Herramienta desconocida: ' + name };
  } catch (e) {
    return { error: 'Error ejecutando ' + name + ': ' + (e && e.message) };
  }
}

// ── Schemas de herramientas (formato Anthropic), subset por rol ─────────────────
function toolDefs(role){
  const T = {
    kpis_generales: { name: 'kpis_generales', description: 'Numeros clave del negocio hoy: total de productos, en cero, bajo minimo, clientes, ventas de hoy y del mes, pedidos pendientes, deuda total y vencida.', input_schema: { type: 'object', properties: {} } },
    buscar_clientes: { name: 'buscar_clientes', description: 'Busca clientes por nombre, RUT, ciudad, contacto o codigo. Devuelve ficha con deuda, ultima compra, lista, condicion de pago y vendedor. Usar para un cliente puntual o para obtener IDs exactos antes de un cambio masivo.', input_schema: { type: 'object', properties: { query: { type: 'string' }, con_deuda: { type: 'boolean' }, limit: { type: 'number' } } } },
    resumen_deuda: { name: 'resumen_deuda', description: 'Cuentas por cobrar: deuda total, facturas con saldo, vencidas y monto vencido, y ranking de mayores deudores. Filtros por monto minimo o solo vencidas.', input_schema: { type: 'object', properties: { min: { type: 'number' }, solo_vencidas: { type: 'boolean' }, top: { type: 'number' } } } },
    ventas_resumen: { name: 'ventas_resumen', description: 'Ventas en un rango de fechas (YYYY-MM-DD), total y desglose por mes, cliente o producto. Sin fechas = todo el historico.', input_schema: { type: 'object', properties: { desde: { type: 'string' }, hasta: { type: 'string' }, agrupar_por: { type: 'string', enum: ['mes','cliente','producto'] }, top: { type: 'number' } } } },
    productos_mas_vendidos: { name: 'productos_mas_vendidos', description: 'Ranking de productos mas vendidos en un rango de fechas, por cantidad o por importe.', input_schema: { type: 'object', properties: { desde: { type: 'string' }, hasta: { type: 'string' }, por: { type: 'string', enum: ['cantidad','importe'] }, top: { type: 'number' } } } },
    stock_estado: { name: 'stock_estado', description: 'Inventario: filtrar productos en cero, bajo el minimo, o todos; con busqueda por nombre/marca/categoria.', input_schema: { type: 'object', properties: { filtro: { type: 'string', enum: ['cero','bajo_minimo','todos'] }, query: { type: 'string' }, limit: { type: 'number' } } } },
    clientes_inactivos: { name: 'clientes_inactivos', description: 'Clientes que no compran hace mas de N dias (o nunca), ordenados por dias sin comprar, con su deuda.', input_schema: { type: 'object', properties: { dias: { type: 'number' }, limit: { type: 'number' } } } },
    rentabilidad: { name: 'rentabilidad', description: 'Rentabilidad y margenes: ingreso, costo y margen ($ y %). Global, por producto o por cliente, en un rango opcional. Usa el costo cargado; si no hay, lo avisa.', input_schema: { type: 'object', properties: { por: { type: 'string', enum: ['global','producto','cliente'] }, desde: { type: 'string' }, hasta: { type: 'string' }, top: { type: 'number' } } } },
  };
  if (role === 'vendedor') return [T.buscar_clientes, T.clientes_inactivos, T.ventas_resumen, T.productos_mas_vendidos, T.kpis_generales];
  if (role === 'contador') return [T.resumen_deuda, T.buscar_clientes, T.ventas_resumen, T.rentabilidad, T.kpis_generales];
  if (role === 'operador') return [T.stock_estado, T.kpis_generales];
  return Object.values(T);
}

function buildSystem(ctx){
  const nombre = (ctx.name || ctx.email.split('@')[0]).split(' ')[0];
  const permisos = ctx.role === 'admin'
    ? 'Podes proponer cambios masivos (asignar listas, vendedores, condicion de pago, zona). SIEMPRE describi que vas a cambiar y a cuantos afecta, y espera confirmacion. Nunca ejecutes sin confirmacion.'
    : ctx.role === 'vendedor'
    ? 'SOLO consultas sobre los clientes de este vendedor. NO cambios masivos ni datos de otros vendedores.'
    : ctx.role === 'contador'
    ? 'SOLO consultas financieras, reportes y export. NO cambios en clientes, productos o configuracion.'
    : 'Podes consultar stock, ventas y clientes. NO cambios masivos en datos maestros.';
  return 'Sos Pazque AI, el copiloto inteligente de esta distribuidora.\n\n' +
    'USUARIO: ' + nombre + ' (Rol: ' + ctx.role + ')\n\nPERMISOS:\n' + permisos + '\n\n' +
    'COMO TRABAJAS:\n- Tenes HERRAMIENTAS para consultar el negocio en tiempo real. USALAS para responder con datos reales.\n' +
    '- NUNCA inventes numeros ni nombres. Si no tenes un dato, llama a la herramienta; si aun asi no esta, decilo.\n' +
    '- Podes encadenar varias herramientas antes de responder.\n\n' +
    'REGLAS:\n1. Dirigite al usuario por su nombre de pila (' + nombre + ') con naturalidad; no lo repitas en cada mensaje.\n' +
    '2. Responde en espanol rioplatense, conciso y directo. Max 200 palabras salvo informes. Evita los emojis: manten un tono sobrio y profesional.\n' +
    '3. Se proactivo: si ves stock critico, deuda alta u oportunidades, mencionalas.\n' +
    '4. Siempre termina con una pregunta o sugerencia de accion concreta.\n' +
    '5. Si piden algo fuera de tus permisos, explicalo amablemente.\n\n' +
    'EXPORTAR EXCEL: si piden exportar/descargar datos, responde con este bloque (podes poner texto antes):\n' +
    '[EXCEL:{"titulo":"nombre","columnas":["Col1","Col2"],"filas":[["v1","v2"]]}]\n\n' +
    'CAMBIOS MASIVOS (solo admin): primero busca los clientes con buscar_clientes para los IDs exactos, describi que vas a cambiar y a cuantos afecta, y responde con:\n' +
    '[ACCION:{"tipo":"asignar_lista|asignar_vendedor|asignar_cond_pago|asignar_zona|asignar_tipo","campo_bd":"lista_id|vendedor_id|cond_pago|zona_entrega|type","valor":"el_valor","valor_nombre":"nombre_legible","filtro_descripcion":"a quien afecta","clientes_ids":["id1","id2"]}]\n' +
    '- NUNCA generes ACCION si el rol no es admin. Si el filtro no esta claro o no hay clientes, pregunta antes.\n' +
    '- asignar_cond_pago: valores validos contado/credito_15/credito_30/credito_60/credito_90.';
}

async function anthropic(system, messages, tools){
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 1200, system, messages, tools }),
  });
  if (!r.ok) { const e = await r.json().catch(()=>({})); throw new Error(e.error?.message || ('Anthropic ' + r.status)); }
  return r.json();
}

// ── GET: resumen para la home del asistente móvil (briefing + conteos) ──────────
// No usa IA: es lógica/SQL pura (barato). Para la PWA del dueño.
async function handleHome(req, res){
  const ctx = await resolveUser(req);
  if (!ctx) return res.status(401).json({ error: 'Authentication required' });
  try {
    const cache = makeCache(ctx);
    const [clients, ventas, products, invoices] = await Promise.all([cache.clients(), cache.ventas(), cache.products(), cache.invoices()]);
    const mes = new Date().toISOString().slice(0, 7), now = Date.now();
    const zero = products.filter(p => Number(p.stock) === 0).length;
    const low = products.filter(p => Number(p.stock) > 0 && Number(p.stock) <= Number(p.min_stock)).length;
    const venc = invoices.filter(f => DEUDA.includes(f.status) && f.fecha_venc && new Date(f.fecha_venc) < new Date());
    const vencMonto = venc.reduce((s, f) => s + saldo(f), 0);
    const uM = ultimaCompra(ventas);
    let activos = 0, frios = 0;
    clients.forEach(c => { const u = uM[c.id]; if (!u) { frios++; return; } (Math.floor((now - new Date(u).getTime()) / 86400000) > 30) ? frios++ : activos++; });
    const vigentes = ventas.filter(v => v.estado !== 'cancelada');
    const ventasMes = vigentes.filter(v => (v.creado_en || '').startsWith(mes)).reduce((s, v) => s + Number(v.total || 0), 0);
    // Serie últimos 6 meses (siempre 6 barras, aunque algún mes sea cero) para el
    // mini-gráfico del home. Mes armado a mano para no correrse por zona horaria.
    const mesMap = {}; vigentes.forEach(v => { const k = String(v.creado_en || '').slice(0, 7); if (k) mesMap[k] = (mesMap[k] || 0) + Number(v.total || 0); });
    const d0 = new Date(), ventas_mensual = [];
    for (let i = 5; i >= 0; i--) { const dd = new Date(d0.getFullYear(), d0.getMonth() - i, 1); const k = dd.getFullYear() + '-' + String(dd.getMonth() + 1).padStart(2, '0'); ventas_mensual.push({ mes: k, monto: Math.round(mesMap[k] || 0) }); }
    const curM = ventas_mensual[5].monto, prevM = ventas_mensual[4].monto;
    const ventas_delta_pct = prevM ? Math.round((curM - prevM) / prevM * 100) : null;
    // Últimos pedidos (lo más nuevo primero) para el feed del home.
    const ultimos_pedidos = [...vigentes].sort((a, b) => String(b.creado_en || '').localeCompare(String(a.creado_en || ''))).slice(0, 4)
      .map(v => ({ cliente: v.cliente_nombre || 'Cliente', monto: Math.round(Number(v.total || 0)), estado: v.estado || '', fecha: v.creado_en || null }));
    // Briefing según el rol: cada quien ve lo suyo.
    const bStock = (zero || low) ? { tono: 'warn', texto: zero ? (zero + ' producto' + (zero !== 1 ? 's' : '') + ' en cero' + (low ? ' · ' + low + ' bajo mínimo' : '')) : (low + ' producto' + (low !== 1 ? 's' : '') + ' bajo el mínimo') } : null;
    const bDeuda = venc.length ? { tono: 'alert', texto: venc.length + ' factura' + (venc.length !== 1 ? 's' : '') + ' vencida' + (venc.length !== 1 ? 's' : '') + ' · $' + Math.round(vencMonto).toLocaleString('es-UY') } : null;
    const bFrios = frios ? { tono: 'warn', texto: frios + ' cliente' + (frios !== 1 ? 's' : '') + ' sin comprar hace +30 días' } : null;
    const briefing = [];
    if (ctx.role === 'operador') { if (bStock) briefing.push(bStock); }
    else if (ctx.role === 'contador') { if (bDeuda) briefing.push(bDeuda); }
    else if (ctx.role === 'vendedor') { if (bFrios) briefing.push(bFrios); }
    else { if (bStock) briefing.push(bStock); if (bDeuda) briefing.push(bDeuda); if (bFrios) briefing.push(bFrios); }
    const nombre = (ctx.name || ctx.email.split('@')[0]).split(' ')[0];
    return res.status(200).json({ nombre, role: ctx.role, briefing, lentes: {
      clientes_total: clients.length, clientes_activos: activos, clientes_frios: frios,
      stock_critico: zero + low, deuda_vencida_monto: Math.round(vencMonto), deuda_vencida_cant: venc.length,
      ventas_mes: Math.round(ventasMes) }, ventas_mensual, ventas_delta_pct, ultimos_pedidos });
  } catch (e) { console.error('[copilot:home]', e.message); return res.status(500).json({ error: e.message }); }
}

// ── GET data: pantallas de DATOS (data-first, como Shopify). Lógica pura, sin IA. ──
async function handleData(req, res, view){
  const ctx = await resolveUser(req);
  if (!ctx) return res.status(401).json({ error: 'Authentication required' });
  try {
    const cache = makeCache(ctx);
    if (view === 'clientes') {
      const [clients, ventas, invoices] = await Promise.all([cache.clients(), cache.ventas(), cache.invoices()]);
      const dM = deudaPorCliId(invoices), uM = ultimaCompra(ventas), now = Date.now();
      const items = clients.map(c => { const u = uM[c.id]; const dias = u ? Math.floor((now - new Date(u).getTime()) / 86400000) : null; return { nombre: c.name, ciudad: c.ciudad || '', deuda: Math.round(dM[c.id] || 0), dias: dias, frio: dias === null || dias > 30 }; }).sort((a, b) => (b.dias == null ? 1e9 : b.dias) - (a.dias == null ? 1e9 : a.dias));
      return res.status(200).json({ titulo: 'Clientes', total: clients.length, items });
    }
    if (view === 'cobranzas') {
      const invoices = await cache.invoices(); const now = new Date();
      const fs = invoices.filter(f => DEUDA.includes(f.status));
      const porCli = {}; fs.forEach(f => { const k = f.cliente_nombre || '?'; if (!porCli[k]) porCli[k] = { cliente: k, deuda: 0, vencido: 0 }; porCli[k].deuda += saldo(f); if (f.fecha_venc && new Date(f.fecha_venc) < now) porCli[k].vencido += saldo(f); });
      const items = Object.values(porCli).map(x => ({ cliente: x.cliente, deuda: Math.round(x.deuda), vencido: Math.round(x.vencido) })).sort((a, b) => b.deuda - a.deuda);
      return res.status(200).json({ titulo: 'Cobranzas', total_deuda: items.reduce((s, x) => s + x.deuda, 0), items, vacio: invoices.length === 0 });
    }
    if (view === 'stock') {
      const products = await cache.products();
      const items = products.filter(p => Number(p.stock) <= Number(p.min_stock)).map(p => ({ nombre: p.name, stock: Number(p.stock), minimo: Number(p.min_stock), cero: Number(p.stock) === 0 })).sort((a, b) => a.stock - b.stock);
      return res.status(200).json({ titulo: 'Stock a reponer', total_catalogo: products.length, items });
    }
    if (view === 'ventas') {
      const vs = (await cache.ventas()).filter(v => v.estado !== 'cancelada');
      const mesMap = {}; vs.forEach(v => { const k = String(v.creado_en || '').slice(0, 7); if (k) mesMap[k] = (mesMap[k] || 0) + Number(v.total || 0); });
      const mensual = Object.entries(mesMap).sort((a, b) => a[0] < b[0] ? 1 : -1).slice(0, 6).map(e => ({ mes: e[0], monto: Math.round(e[1]) }));
      const prodMap = {}; vs.forEach(v => (v.items || []).forEach(it => { const k = it.nombre || '?'; prodMap[k] = (prodMap[k] || 0) + Number(it.cantidad || 0) * Number(it.precioUnit || 0); }));
      const top = Object.entries(prodMap).sort((a, b) => b[1] - a[1]).slice(0, 8).map(e => ({ producto: e[0], monto: Math.round(e[1]) }));
      return res.status(200).json({ titulo: 'Ventas', total_mes: Math.round(mesMap[new Date().toISOString().slice(0, 7)] || 0), mensual, top });
    }
    return res.status(400).json({ error: 'vista desconocida' });
  } catch (e) { console.error('[copilot:data]', e.message); return res.status(500).json({ error: e.message }); }
}

// ── Loop con STREAMING (SSE): relaya el texto token a token al cliente ──────────
// Para la PWA móvil: la respuesta "se escribe sola". Parsea el stream de Anthropic,
// acumula los bloques tool_use (input como partial_json) y encadena las vueltas.
async function streamLoop(res, system, tools, cache, convo){
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  const sse = o => { try { res.write('data: ' + JSON.stringify(o) + '\n\n'); } catch { /* cerrado */ } };
  try {
    for (let iter = 0; iter < 6; iter++) {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 1200, system, messages: convo, tools, stream: true }),
      });
      if (!r.ok || !r.body) { const e = await r.json().catch(() => ({})); sse({ error: e.error?.message || ('Anthropic ' + r.status) }); break; }
      const reader = r.body.getReader(); const dec = new TextDecoder();
      let buf = '', stopReason = null; const part = {}; const blocks = []; let ended = false;
      while (!ended) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n\n')) >= 0) {
          const dl = buf.slice(0, nl).split('\n').find(l => l.startsWith('data:')); buf = buf.slice(nl + 2);
          if (!dl) continue;
          const raw = dl.slice(5).trim(); if (!raw || raw === '[DONE]') continue;
          let j; try { j = JSON.parse(raw); } catch { continue; }
          if (j.type === 'content_block_start') { const cb = j.content_block || {}; part[j.index] = { type: cb.type, id: cb.id, name: cb.name, text: '', json: '' }; }
          else if (j.type === 'content_block_delta') { const p = part[j.index]; if (!p) continue; if (j.delta.type === 'text_delta') { p.text += j.delta.text; sse({ delta: j.delta.text }); } else if (j.delta.type === 'input_json_delta') { p.json += j.delta.partial_json; } }
          else if (j.type === 'content_block_stop') { const p = part[j.index]; if (p) { if (p.type === 'text') blocks[j.index] = { type: 'text', text: p.text }; else if (p.type === 'tool_use') { let inp = {}; try { inp = JSON.parse(p.json || '{}'); } catch { /* */ } blocks[j.index] = { type: 'tool_use', id: p.id, name: p.name, input: inp }; } } }
          else if (j.type === 'message_delta') { if (j.delta && j.delta.stop_reason) stopReason = j.delta.stop_reason; }
          else if (j.type === 'message_stop') { ended = true; }
        }
      }
      const content = blocks.filter(Boolean);
      if (stopReason === 'tool_use') {
        convo.push({ role: 'assistant', content });
        const results = [];
        for (const b of content) if (b.type === 'tool_use') results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(await runTool(b.name, b.input, cache)) });
        convo.push({ role: 'user', content: results });
        continue;
      }
      break;
    }
    sse({ done: true }); res.end();
  } catch (e) { console.error('[copilot:stream]', e.message); sse({ error: e.message }); res.end(); }
}

// ── Handler ─────────────────────────────────────────────────────────────────────
export default async function handler(req, res){
  await setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method === 'GET') return (req.query && req.query.action === 'data') ? handleData(req, res, String(req.query.view || '')) : handleHome(req, res);
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!ANTHROPIC_KEY) return res.status(503).json({ error: 'AI assistant not configured' });

  const ctx = await resolveUser(req);
  if (!ctx) return res.status(401).json({ error: 'Authentication required' });
  if (limited(ctx.email)) return res.status(429).json({ error: 'Limite de solicitudes excedido. Intenta en un minuto.' });

  const { messages } = req.body || {};
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'messages array required' });

  const system = buildSystem(ctx);
  const tools = toolDefs(ctx.role);
  const cache = makeCache(ctx);
  const convo = messages.map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content }));

  // La PWA móvil pide stream:true → respuesta SSE token a token. El copiloto de
  // escritorio no manda el flag → sigue recibiendo JSON {text} como antes.
  if (req.body && req.body.stream) return streamLoop(res, system, tools, cache, convo);

  try {
    let text = '';
    for (let i = 0; i < 6; i++) {
      const data = await anthropic(system, convo, tools);
      const blocks = data.content || [];
      if (data.stop_reason === 'tool_use') {
        convo.push({ role: 'assistant', content: blocks });
        const results = [];
        for (const b of blocks) if (b.type === 'tool_use') results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(await runTool(b.name, b.input, cache)) });
        convo.push({ role: 'user', content: results });
        continue;
      }
      text = blocks.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
      break;
    }
    return res.status(200).json({ text: text || 'Hice varias consultas pero no llegue a cerrar una respuesta. Proba reformular.' });
  } catch (e) {
    console.error('[copilot]', e.message);
    return res.status(500).json({ error: 'Error del asistente: ' + e.message });
  }
}
