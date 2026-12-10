// api/_pedido-data.js — Armado PURO del payload de la orden de compra (PDF/mail).
// Sin pdfkit, sin red, sin DOM: sólo da forma a los datos del pedido que luego
// consume generarOrdenPDF. Antes esta lógica estaba COPIADA en 3 lugares
// (api/pedido.js comprobante + vista previa, api/_create-order.js email), así
// que un bug en el fallback de precio base había que arreglarlo 3 veces.
// Acá vive una sola vez y se testea de verdad (_pedido-data.test.js).

// Resuelve el id del producto sea cual sea la forma del item (portal, bot, admin).
const pid = (i) => i.id || i.productId || i.productoId;

// Mapea los items del carrito a las líneas del PDF.
// baseMap[uuid] = { precio, codigo } viene de products (precio_venta + codigo).
// precioBase cae al precioUnit si el producto no está en baseMap (sin lista).
//
// Caja cerrada: si un item trae `tramos` (más de uno), lo desglosamos en una
// línea por tramo — las unidades a precio distribuidor y las sueltas van en
// filas separadas, igual que el carrito, en vez de un único % promedio. El
// stock/reserva no se toca: eso usa la cantidad total del item, no los tramos.
export function buildLineas(items, baseMap = {}) {
  const out = [];
  (items || []).forEach((i) => {
    const id = pid(i);
    // Código de la línea: en productos con variantes (sabores/colores) el código
    // real es el SKU de la variante elegida (el producto padre suele no tener
    // código propio). El portal/bot manda `variantSku` por línea; cae al código
    // del producto cuando no es una variante.
    const codigo = i.variantSku || i.variant_sku || baseMap[id]?.codigo || '';
    // Peso/volumen por unidad (products.peso_kg) y su unidad de medida
    // (products.unit: kg/lt/un…). Sirven para mostrar el total en kg/lt del
    // producto en el pedido (qty × pesoKg) en el layout detallado. Opcionales.
    const pesoKg = Number(baseMap[id]?.pesoKg) || 0;
    const medida = baseMap[id]?.medida || '';
    const nombre = i.nombre || i.productName || '';
    const unidad = i.unidad || i.unit || '';
    const unitBlended = Number(i.precioUnit) || 0;
    const precioBase = (baseMap[id]?.precio) || unitBlended;
    const tramos = Array.isArray(i.tramos) ? i.tramos : [];

    if (tramos.length > 1) {
      tramos.forEach((t) => {
        const q = Number(t.unidades) || 0;
        const unit = Number(t.precioUnit) || 0;
        out.push({
          codigo, pesoKg, medida,
          nombre: nombre + (t.distribuidor ? ' (caja cerrada)' : ''),
          unidad, qty: q, precioBase, precioUnit: unit,
          subtotal: Math.round(unit * q * 100) / 100,
        });
      });
      return;
    }

    const qty = Number(i.cantidad || i.qty) || 0;
    out.push({
      codigo, pesoKg, medida, nombre, unidad, qty, precioBase,
      precioUnit: unitBlended,
      subtotal: Number(i.subtotal) || (unitBlended * qty),
    });
  });
  return out;
}

// Subtotal (mercadería) y descuento total a partir de las líneas ya armadas.
// El IVA/total NO se calculan acá: divergen entre comprobante y vista previa
// (distinto fallback de total), así que se dejan en cada call-site.
export function sumLineas(lineas) {
  const subtotal = lineas.reduce((a, l) => a + l.subtotal, 0);
  const descuentoTotal = lineas.reduce((a, l) => a + Math.max(0, (l.precioBase - l.precioUnit) * l.qty), 0);
  return { subtotal, descuentoTotal };
}

// IVA desglosado POR TASA (10%, 22%, …) para la orden/factura y el mail. Para cada
// item: su neto (subtotal de línea) × su tasa (ivaMap[uuid], en %). El flete (envío
// NETO) tributa 22% y se suma al tramo 22%. Redondeo por tasa (criterio de factura),
// así cada fila de IVA es la real de esa tasa. Devuelve { 10: n, 22: n, … } en pesos.
export function ivaPorTasa(items, ivaMap = {}, envioCosto = 0) {
  const pidOf = (i) => i.id || i.productId || i.productoId;
  const netoPorTasa = {};
  (items || []).forEach((i) => {
    const rate = Number(ivaMap[pidOf(i)] != null ? ivaMap[pidOf(i)] : 0) || 0;
    if (rate <= 0) return;
    netoPorTasa[rate] = (netoPorTasa[rate] || 0) + (Number(i.subtotal) || 0);
  });
  const env = Math.max(0, Number(envioCosto) || 0);
  if (env > 0) netoPorTasa[22] = (netoPorTasa[22] || 0) + env; // flete: IVA 22%
  const out = {};
  for (const r of Object.keys(netoPorTasa)) {
    out[r] = Math.round(netoPorTasa[r] * Number(r)) / 100; // neto × (tasa/100), a 2 decimales
  }
  return out;
}

// Datos fiscales del cliente para el encabezado del PDF.
// fallbackNombre cubre el caso del email (usa el nombre del pedido si el
// cliente no trae name); en el comprobante se omite y queda cli.name tal cual.
export function mapClienteFiscal(cli = {}, fallbackNombre) {
  return {
    nombre: cli.name || fallbackNombre,
    razonSocial: cli.razon_social,
    codigo: cli.codigo,
    rut: cli.rut,
    direccion: cli.address,
    ciudad: cli.ciudad,
    horarioDesde: cli.horario_desde,
    horarioHasta: cli.horario_hasta,
    zonaEntrega: cli.zona_entrega,
    condPago: cli.cond_pago,
  };
}
