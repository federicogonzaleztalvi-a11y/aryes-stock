// api/_ficha.js — ficha de producto para responder dudas (núcleo compartido, puro)
// ============================================================================
// El asistente de compra no solo arma pedidos: también responde dudas de
// pre-venta ("¿de cuánto viene?", "¿qué código tiene?", "¿hay stock?", "¿tiene
// gluten?"). Esta función PURA resuelve UN producto (o los pocos candidatos) del
// catálogo del cliente y devuelve su ficha, SIEMPRE desde el dato real — nunca
// inventa. La usa la herramienta `detalle_producto` del agente (api/comprador-
// agente.js); al ser pura y sin red, se puede testear sin llamar a Claude.
//
// Principio (igual que el resto del asistente): el dato sale del catálogo. Para
// gluten/alérgenos/ingredientes, SOLO hay respuesta si está cargado en
// `atributos` (ficha técnica flexible del producto). Si no está, la ficha lo
// deja vacío y el prompt del agente responde "no lo tengo confirmado" — nunca
// deduce del nombre.
//
// Contrato:
//   fichaProducto(items, query, { limit? }) → { matches: [Ficha] }
//     items: catálogo del cliente (de getCatalogoCliente)
//     query: lo que el cliente nombró (nombre, marca o código)
//   Ficha: { id, nombre, marca, categoria, presentacion, unidad, codigo,
//            precio, hay_precio, stock_disponible, hay_stock, descripcion,
//            atributos:[{k,v}] }
// ============================================================================

// Normaliza para matchear: minúsculas, sin acentos, sin espacios de más.
function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Palabras vacías que no aportan al match (artículos, preposiciones, conectores).
// Permiten que "cacao en polvo" matchee "Cacao Polvo" ignorando el "en".
const STOP = new Set(['de', 'en', 'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'y', 'o', 'u', 'por', 'con', 'para', 'del', 'al', 'lo', 'sin', 'su']);

// Tokens significativos de una query normalizada (≥2 chars, sin stopwords).
function tokens(q) {
  return q.split(' ').filter((t) => t.length >= 2 && !STOP.has(t));
}

function toFicha(p) {
  const peso = Number(p.peso_kg) > 0 ? ` · ${p.peso_kg} kg` : '';
  const unidad = p.unidad || 'un';
  const precio = Number(p.precio) || 0;
  const stock = Number(p.available_stock != null ? p.available_stock : p.stock) || 0;
  return {
    id: p.id,
    nombre: p.nombre,
    marca: p.marca || '',
    categoria: p.categoria || '',
    presentacion: `${unidad}${peso}`,
    unidad,
    codigo: p.codigo || '',
    precio,
    hay_precio: precio > 0,
    stock_disponible: stock,
    hay_stock: stock > 0,
    descripcion: p.descripcion || '',
    // Ficha técnica flexible (gluten/ingredientes/origen si el distribuidor los
    // cargó). [] = no hay dato cargado → el agente responde "no lo tengo confirmado".
    atributos: Array.isArray(p.atributos) ? p.atributos : [],
  };
}

/**
 * Resuelve la ficha de un producto a partir de lo que el cliente nombró.
 * Devuelve hasta `limit` candidatos, el más relevante primero. Si hay un match
 * exacto por código, gana ese solo. Si no hay ninguno, matches:[].
 */
export function fichaProducto(items, query, { limit = 3 } = {}) {
  const lista = Array.isArray(items) ? items : [];
  const q = norm(query);
  if (!q || lista.length === 0) return { matches: [] };

  // 1) Match exacto por código → es inequívoco, devolvemos solo ese.
  const porCodigo = lista.find((p) => p.codigo && norm(p.codigo) === q);
  if (porCodigo) return { matches: [toFicha(porCodigo)] };

  // 2) Scoring por nombre/marca/código. Combina substring (orden exacto) con
  //    cobertura de tokens (tolera orden distinto y palabras intercaladas como
  //    "en" en "cacao en polvo" → "Cacao Polvo").
  const qTokens = tokens(q);
  const scored = [];
  for (const p of lista) {
    const nombre = norm(p.nombre);
    const marca = norm(p.marca);
    const codigo = norm(p.codigo);
    // Texto buscable: nombre + marca + categoría (para la cobertura de tokens).
    const hay = norm(`${p.nombre} ${p.marca} ${p.categoria}`);
    let score = 0;
    if (nombre === q) score = 100;
    else if (nombre.startsWith(q)) score = 60;
    else if (nombre.includes(q)) score = 40;
    else if (q.includes(nombre) && nombre.length >= 3) score = 35;
    // Cobertura de tokens: cuántas palabras significativas de la query aparecen.
    if (score < 40 && qTokens.length) {
      const matched = qTokens.filter((t) => hay.includes(t)).length;
      const cov = matched / qTokens.length;
      // ≥60% de las palabras presentes → match razonable (0.6→44 … 1.0→60).
      if (cov >= 0.6) score = Math.max(score, Math.round(20 + cov * 40));
    }
    if (marca && (marca === q || marca.includes(q) || q.includes(marca))) score += 10;
    if (codigo && codigo.includes(q)) score += 15;
    if (score > 0) scored.push({ p, score, len: nombre.length });
  }
  scored.sort((a, b) => b.score - a.score || a.len - b.len);
  return { matches: scored.slice(0, Math.max(1, limit)).map((s) => toFicha(s.p)) };
}
