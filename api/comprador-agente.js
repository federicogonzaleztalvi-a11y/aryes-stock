// api/comprador-agente.js — Agente del COMPRADOR (Capa 2, Fase A).
// ============================================================================
// Asistente conversacional dentro del portal del cliente (/pedidos). El comprador
// habla en lenguaje natural ("reponé lo de siempre y sumá 3 cajas de Chantilly") y
// el agente ARMA el pedido por él. Reusa las piezas que ya existen como herramientas:
//   - getCatalogoCliente  → catálogo con los precios de ESE cliente
//   - interpretarPedido   → texto libre → líneas (expande "lo de siempre")
//   - getUltimoPedido     → el último pedido, para reponer
//
// REGLA DE ORO: el agente PROPONE, el humano CONFIRMA. Este endpoint nunca crea el
// pedido — devuelve una propuesta de líneas; el cliente las agrega al carrito y
// confirma en el checkout de siempre (createB2BOrder). Cero auto-compra.
//
// Molde del loop de tool-use: api/copilot.js (el copiloto del dueño).
// Identidad por sesión de portal (OTP), derivada del token — nunca del body (IDOR).
//
// POST /api/comprador-agente
//   body:    { messages:[{role:'user'|'assistant', content:string}] }
//   headers: Authorization: Bearer <portal_session_token>
//   → 200 { text, propuesta:{ lineas, sinPrecio, ambiguos, sinMatch } }
//
// Gate: brandcfg.asistenteCompra === true (opt-in por-org, default apagado).
// ============================================================================

import { setCorsHeaders } from './_cors.js';
import { getBearerToken, validatePortalSession } from './_session.js';
import { getCatalogoCliente } from './_catalog.js';
import { interpretarPedido } from './_wa-interpret.js';
import { getUltimoPedido } from './_ultimo-pedido.js';
import { fichaProducto } from './_ficha.js';

const ANTHROPIC_KEY = process.env.ANTHROPIC_KEY;

// Rate limit: máx 15 turnos por cliente por minuto (cada turno puede gastar 1-2
// llamadas a Claude). Suficiente para una conversación real; freno para abuso.
const WINDOW_MS = 60_000, MAX_CALLS = 15, MAX_STORE = 500;
const rl = new Map();
function limited(id) {
  const now = Date.now(), start = now - WINDOW_MS;
  if (!rl.has(id) && rl.size >= MAX_STORE) rl.delete(rl.keys().next().value);
  const ts = (rl.get(id) || []).filter(t => t > start);
  if (ts.length >= MAX_CALLS) return true;
  ts.push(now); rl.set(id, ts); return false;
}

// ── Herramientas (formato Anthropic) ────────────────────────────────────────────
const TOOLS = [
  {
    name: 'buscar_productos',
    description: 'Busca productos en el catálogo del cliente por nombre, marca o categoría. Usala cuando el cliente pregunta si hay algo o quiere ver opciones. Devuelve id, nombre, marca, categoría, unidad y precio del cliente.',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'texto a buscar' }, limit: { type: 'number' } }, required: ['query'] },
  },
  {
    name: 'armar_pedido',
    description: 'Convierte un pedido en lenguaje natural en líneas de carrito, con los precios de este cliente. Entiende cantidades, cajas y "lo de siempre"/"lo del último pedido" (lo expande al último pedido real del cliente). Usala SOLO cuando el cliente pide CANTIDADES para comprar ("mandame 3 cajas de X", "sumá Y", "reponé lo de siempre") — NUNCA para una pregunta o duda sobre un producto (para eso está detalle_producto). Devuelve lineas (lo que entendió), ambiguos (varias opciones posibles), sinPrecio y sinMatch (no encontrados).',
    input_schema: { type: 'object', properties: { texto: { type: 'string', description: 'el pedido del cliente, tal cual lo dijo' } }, required: ['texto'] },
  },
  {
    name: 'detalle_producto',
    description: 'Devuelve la FICHA de un producto del catálogo del cliente para responder dudas de pre-venta: presentación (unidad y peso), código, precio del cliente, stock disponible, descripción y atributos (ficha técnica: ingredientes, gluten, origen, etc., SOLO si el distribuidor los cargó). Usala para "¿de cuánto viene?", "¿qué código tiene?", "¿cuánto sale?", "¿hay stock?", "¿tiene gluten?". Puede devolver varios candidatos si el nombre es genérico. Para gluten/alérgenos/ingredientes: respondé SOLO si aparece en atributos; si no está, decí que no lo tenés confirmado — nunca lo deduzcas del nombre.',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'nombre, marca o código del producto sobre el que pregunta' } }, required: ['query'] },
  },
  {
    name: 'historial_del_cliente',
    description: 'Devuelve el ÚLTIMO pedido real de este cliente: los productos con su cantidad típica y su precio. Usala cuando el cliente dice "lo de siempre"/"lo del último pedido" y querés mostrarle QUÉ incluye antes de armarlo, o para sugerir de forma proactiva reponer lo habitual ("¿te repongo las 12 de harina como la última vez?"). Devuelve hayHistorial:false si el cliente todavía no tiene pedidos — en ese caso no inventes qué compra.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
];

const SYSTEM = (nombre) =>
  'Sos el asistente de compras de esta distribuidora, dentro del portal del cliente. ' +
  'Ayudás a ' + (nombre || 'el cliente') + ' a armar su pedido mayorista y a resolver dudas sobre los productos.\n\n' +
  'CÓMO TRABAJÁS:\n' +
  '- Tenés HERRAMIENTAS que leen los datos reales de este cliente. USALAS siempre; nunca inventes productos, precios, stock, códigos ni datos de ficha.\n' +
  '- PRIMERO decidí qué tipo de mensaje es, y elegí la herramienta por eso:\n' +
  '    • Es una PREGUNTA o pide un DATO de un producto ("¿de cuánto viene?", "¿cuánto sale?"/precio, "¿hay stock?", "¿qué código?", "¿tiene gluten?", presentación, ingredientes) → detalle_producto. Una pregunta NUNCA va a armar_pedido, aunque nombre un producto.\n' +
  '    • Pide CANTIDADES para comprar ("mandame 3 cajas de X", "quiero/sumá Y", "reponé lo de siempre", "lo del último pedido y sumá Z") → armar_pedido con el texto tal cual.\n' +
  '    • Pregunta si TENÉS algo o quiere ver opciones ("¿tenés tal cosa?", "¿qué coberturas hay?") → buscar_productos.\n' +
  '    • Si dudás entre preguntar un dato y pedir para comprar, tratalo como DUDA: usá detalle_producto.\n' +
  '- Podés encadenar varias herramientas antes de responder.\n\n' +
  'REGLA DE ORO DEL PEDIDO: vos ARMÁS el pedido; el cliente lo CONFIRMA. NUNCA digas que el pedido quedó hecho/enviado/confirmado, ni que "está en el carrito" o "lo agregué": todavía NO lo está — queda listo en el panel para que el cliente lo revise y lo agregue él tocando el botón.\n\n' +
  'MEMORIA DEL CLIENTE: tenés historial_del_cliente, que te da su último pedido real (productos y cantidades típicas). Usalo para ser útil y proactivo como el mejor vendedor: si el cliente dice "lo de siempre" podés mostrarle qué incluye antes de armarlo; si viene a reponer o saluda sin saber qué pedir, podés ofrecerle repetir lo habitual con las cantidades de la última vez ("la última vez llevaste 12 de harina y 6 de X, ¿te lo repongo?"). Ofrecé y preguntá — no lo armes solo. Si hayHistorial es false, no supongas qué compra ni lo menciones.\n\n' +
  'GLUTEN / ALÉRGENOS / INGREDIENTES (importante): respondé SOLO si el dato aparece en los "atributos" que devuelve detalle_producto. Si no está, NO lo deduzcas del nombre ni lo inventes: decí con honestidad que no lo tenés confirmado y que lo consultás con el equipo.\n\n' +
  'CUANDO HAY DUDAS EN EL PEDIDO:\n' +
  '- Si armar_pedido devuelve "ambiguos", mostrá las opciones y preguntá cuál quiere. No elijas por él.\n' +
  '- Si algo quedó en "sinMatch" o "sinPrecio", avisalo con honestidad (no lo inventes).\n\n' +
  'FORMATO DE RESPUESTA:\n' +
  '- Si ARMASTE un pedido (usaste armar_pedido): NO repitas el pedido ni pongas tablas, listas, precios, totales ni markdown (ni |, *, #) — el panel ya muestra el detalle y el botón para agregar. Tu texto es UNA sola frase corta y cálida que avisa que lo armaste e invita a revisarlo abajo y sumar algo más. Ej.: "Listo, te armé el pedido acá abajo — revisalo y agregalo cuando quieras. ¿Sumás algo más?". Si hubo ambiguos/sinMatch/sinPrecio, sumá una línea breve.\n' +
  '- Si RESPONDÉS UNA DUDA (no armaste pedido): dala clara y corta, con el dato concreto (presentación, precio, stock, etc.) en 1-2 frases, sin tablas ni markdown. Si hay varios candidatos, nombralos y preguntá a cuál se refiere.\n' +
  'Español rioplatense, sin emojis.';

// Ejecuta una herramienta. `cache` trae el catálogo y el último pedido (una sola
// carga por request). `collected` acumula la propuesta para devolver al front.
async function runTool(name, input, cache, collected) {
  input = input || {};
  const { items } = await cache.catalogo();
  if (name === 'buscar_productos') {
    const q = String(input.query || '').toLowerCase().trim();
    const lim = Math.min(Number(input.limit) || 15, 30);
    const hit = items.filter(p => !q || [p.nombre, p.marca, p.categoria].some(f => String(f || '').toLowerCase().includes(q)));
    return {
      total: hit.length,
      productos: hit.slice(0, lim).map(p => ({ id: p.id, nombre: p.nombre, marca: p.marca, categoria: p.categoria, unidad: p.unidad, precio: p.precio })),
    };
  }
  if (name === 'detalle_producto') {
    const q = String(input.query || '').trim();
    if (!q) return { matches: [] };
    return fichaProducto(items, q, { limit: 3 });
  }
  if (name === 'historial_del_cliente') {
    const ultimo = await cache.habituales();               // [{ productId, qtyTipica }]
    if (!Array.isArray(ultimo) || !ultimo.length) return { hayHistorial: false, ultimoPedido: [] };
    const byId = new Map(items.map(p => [String(p.id), p]));
    const lineas = ultimo
      .map(u => { const p = byId.get(String(u.productId)); return p ? { nombre: p.nombre, marca: p.marca, unidad: p.unidad, qtyTipica: u.qtyTipica, precio: p.precio } : null; })
      .filter(Boolean);
    return { hayHistorial: lineas.length > 0, ultimoPedido: lineas };
  }
  if (name === 'armar_pedido') {
    const texto = String(input.texto || '').trim();
    if (!texto) return { lineas: [], sinPrecio: [], ambiguos: [], sinMatch: [] };
    const habituales = await cache.habituales();
    const r = await interpretarPedido({ texto, catalogo: items, habituales });
    if (!r.ok) return { error: r.error || 'no_se_pudo_interpretar' };
    // Acumular la propuesta (sumando cantidades de líneas repetidas).
    for (const l of (r.lineas || [])) {
      const key = l.productId || l.nombre;
      const prev = collected.lineasMap.get(key);
      if (prev) prev.qty = (Number(prev.qty) || 0) + (Number(l.qty) || 0);
      else collected.lineasMap.set(key, { ...l });
    }
    collected.sinPrecio = r.sinPrecio || [];
    collected.ambiguos = r.ambiguos || [];
    collected.sinMatch = r.sinMatch || [];
    return { lineas: r.lineas, sinPrecio: r.sinPrecio, ambiguos: r.ambiguos, sinMatch: r.sinMatch };
  }
  return { error: 'Herramienta desconocida: ' + name };
}

async function anthropic(system, messages) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01' },
    // temperature baja: el ruteo de herramientas (duda vs pedido) debe ser estable,
    // no al azar. El calor en la redacción no compensa enrutar mal.
    body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 900, temperature: 0.2, system, messages, tools: TOOLS }),
  });
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error?.message || ('Anthropic ' + r.status)); }
  return r.json();
}

export default async function handler(req, res) {
  await setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!ANTHROPIC_KEY) return res.status(503).json({ error: 'Asistente no configurado' });

  // ── Sesión requerida: precios del cliente = dato privado del tenant (IDOR) ──
  const session = await validatePortalSession(getBearerToken(req));
  if (!session) return res.status(401).json({ error: 'Sesión requerida' });
  const org = String(session.org_id || '').replace(/[^a-z0-9_-]/gi, '');
  const clienteId = String(session.cliente_id || '');
  const clienteNombre = String(session.cliente_nombre || session.nombre || '').trim();
  if (!org || !clienteId) return res.status(401).json({ error: 'Sesión inválida' });
  if (limited(clienteId)) return res.status(429).json({ error: 'Demasiadas solicitudes. Esperá un momento.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const messages = Array.isArray(body?.messages) ? body.messages : null;
  if (!messages || !messages.length) return res.status(400).json({ error: 'messages array required' });
  if (messages.length > 40) messages.splice(0, messages.length - 40); // acota el contexto

  // ── Cache por request: catálogo (con gate) + último pedido ──────────────────
  let _catalogo = null, _habituales = null;
  const cache = {
    catalogo: () => (_catalogo = _catalogo || getCatalogoCliente({ org, clienteId })),
    habituales: async () => {
      if (_habituales) return _habituales;
      try { _habituales = await getUltimoPedido({ org, clienteId }); }
      catch { _habituales = []; }
      return _habituales;
    },
  };

  // Gate: la org tiene que haber habilitado el asistente (opt-in, default off).
  let portalCfg;
  try { ({ portalCfg } = await cache.catalogo()); }
  catch (e) { console.error('[comprador-agente] catálogo falló:', e.message); return res.status(502).json({ error: 'Database error' }); }
  if (portalCfg?.asistenteCompra !== true) return res.status(403).json({ error: 'asistente_no_habilitado' });
  if (portalCfg?.portalCatalogo === false) return res.status(403).json({ error: 'catalogo_apagado' });

  const collected = { lineasMap: new Map(), sinPrecio: [], ambiguos: [], sinMatch: [] };
  const convo = messages.map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content }));
  const system = SYSTEM(clienteNombre);

  try {
    let text = '';
    for (let i = 0; i < 5; i++) {
      const data = await anthropic(system, convo);
      const blocks = data.content || [];
      if (data.stop_reason === 'tool_use') {
        convo.push({ role: 'assistant', content: blocks });
        const results = [];
        for (const b of blocks) {
          if (b.type === 'tool_use') {
            results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(await runTool(b.name, b.input, cache, collected)) });
          }
        }
        convo.push({ role: 'user', content: results });
        continue;
      }
      text = blocks.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
      break;
    }

    const lineas = Array.from(collected.lineasMap.values());
    return res.status(200).json({
      text: text || 'No llegué a cerrar una respuesta. ¿Probás de nuevo?',
      propuesta: { lineas, sinPrecio: collected.sinPrecio, ambiguos: collected.ambiguos, sinMatch: collected.sinMatch },
    });
  } catch (e) {
    console.error('[comprador-agente]', e.message);
    return res.status(500).json({ error: 'Error del asistente: ' + e.message });
  }
}
