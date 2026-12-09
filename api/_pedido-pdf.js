import PDFDocument from 'pdfkit';

const VERDE = '#059669';
const GRIS = '#6a6a68';
const OSCURO = '#1a1a18';
const LINEA = '#e5e5e1';

function money(sym, n) {
  return (sym || '$') + ' ' + (Number(n) || 0).toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// Monto SIN decimales — para el TOTAL de la orden/factura (criterio de Eric: el
// total final queda redondeado a peso entero). Las líneas y el subtotal siguen
// con 2 decimales (money); el ajuste va en la línea "Redondeo".
function moneyInt(sym, n) {
  return (sym || '$') + ' ' + Math.round(Number(n) || 0).toLocaleString('es-UY', { maximumFractionDigits: 0 });
}
function fecha(iso) {
  try { return new Date(iso || Date.now()).toLocaleDateString('es-UY', { day:'2-digit', month:'2-digit', year:'numeric' }); }
  catch { return ''; }
}
function condPagoLabel(c) {
  const map = { contado:'Contado', credito_15:'Credito 15 dias', credito_30:'Credito 30 dias', credito_60:'Credito 60 dias', credito_90:'Credito 90 dias' };
  return map[c] || c || '-';
}

export function generarOrdenPDF(data) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 48 });
      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const sym = data.currencySymbol || '$';
      const pageW = doc.page.width - 96;
      const left = 48;
      const right = left + pageW;

      doc.fillColor(OSCURO).fontSize(20).font('Helvetica-Bold').text(data.empresa || 'Pazque', left, 48);
      doc.fillColor(GRIS).fontSize(9).font('Helvetica').text(data.titulo || 'Orden de compra', left, 74);
      doc.fillColor(OSCURO).fontSize(11).font('Helvetica-Bold').text('N ' + (data.nroOrden || '-'), left, 48, { width: pageW, align: 'right' });
      doc.fillColor(GRIS).fontSize(9).font('Helvetica').text('Fecha: ' + fecha(data.fecha), left, 66, { width: pageW, align: 'right' });
      doc.moveTo(left, 96).lineTo(right, 96).strokeColor(VERDE).lineWidth(2).stroke();

      let y = 112;
      const c = data.cliente || {};
      doc.fillColor(VERDE).fontSize(10).font('Helvetica-Bold').text('CLIENTE', left, y);
      y += 16;
      doc.fillColor(OSCURO).fontSize(12).font('Helvetica-Bold').text(c.nombre || '-', left, y);
      y += 18;
      doc.fontSize(9).font('Helvetica').fillColor(GRIS);
      const fila = (label, val) => {
        if (!val) return;
        doc.font('Helvetica-Bold').fillColor(GRIS).text(label + ': ', left, y, { continued: true });
        doc.font('Helvetica').fillColor(OSCURO).text(String(val));
        y += 14;
      };
      fila('Razon social', c.razonSocial);
      fila('Codigo', c.codigo);
      fila('RUT', c.rut);
      const dir = [c.direccion, c.ciudad].filter(Boolean).join(', ');
      fila('Direccion de entrega', dir);
      const hor = (c.horarioDesde && c.horarioHasta) ? (c.horarioDesde + ' a ' + c.horarioHasta) : '';
      fila('Horario de entrega', hor);
      fila('Zona', c.zonaEntrega);
      fila('Entrega estimada', data.entregaEstimada);
      fila('Condicion de pago', condPagoLabel(c.condPago));

      y += 8;
      doc.moveTo(left, y).lineTo(right, y).strokeColor(LINEA).lineWidth(1).stroke();
      y += 14;

      const cols = { prod: left, cant: left+210, base: left+270, dto: left+340, unit: left+390, sub: left+460 };
      doc.fontSize(8).font('Helvetica-Bold').fillColor(GRIS);
      doc.text('PRODUCTO', cols.prod, y);
      doc.text('CANT', cols.cant, y, { width: 50, align: 'right' });
      doc.text('P. BASE', cols.base, y, { width: 60, align: 'right' });
      doc.text('DTO', cols.dto, y, { width: 40, align: 'right' });
      doc.text('P. UNIT', cols.unit, y, { width: 60, align: 'right' });
      doc.text('SUBTOTAL', cols.sub, y, { width: 51, align: 'right' });
      y += 14;
      doc.moveTo(left, y).lineTo(right, y).strokeColor(LINEA).lineWidth(1).stroke();
      y += 8;

      (data.lineas || []).forEach(l => {
        if (y > doc.page.height - 180) { doc.addPage(); y = 48; }
        const base = Number(l.precioBase) || 0;
        const unit = Number(l.precioUnit) || 0;
        const dtoPct = base > 0 && unit < base ? Math.round((base - unit) / base * 100) : 0;
        // Código ANTES de la descripción, en la misma línea: "<codigo>  Nombre".
        // El código va en negrita gris y el nombre en oscuro; envuelven juntos
        // dentro de la columna PRODUCTO (continued mantiene el flujo inline).
        doc.fontSize(9);
        if (l.codigo) {
          doc.font('Helvetica-Bold').fillColor(GRIS).text(l.codigo + '  ', cols.prod, y, { width: 200, continued: true });
          doc.font('Helvetica').fillColor(OSCURO).text(l.nombre || '');
        } else {
          doc.font('Helvetica').fillColor(OSCURO).text(l.nombre || '', cols.prod, y, { width: 200 });
        }
        doc.fillColor(GRIS).text((l.qty || 0) + ' ' + (l.unidad || ''), cols.cant, y, { width: 50, align: 'right' });
        doc.text(base ? money(sym, base) : '-', cols.base, y, { width: 60, align: 'right' });
        if (dtoPct > 0) doc.fillColor(VERDE).font('Helvetica-Bold').text('-' + dtoPct + '%', cols.dto, y, { width: 40, align: 'right' });
        else doc.fillColor(GRIS).font('Helvetica').text('-', cols.dto, y, { width: 40, align: 'right' });
        doc.fillColor(OSCURO).font('Helvetica').text(money(sym, unit), cols.unit, y, { width: 60, align: 'right' });
        doc.font('Helvetica-Bold').text(money(sym, l.subtotal), cols.sub, y, { width: 51, align: 'right' });
        const txtLinea = (l.codigo ? l.codigo + '  ' : '') + (l.nombre || '');
        const h = doc.heightOfString(txtLinea, { width: 200 });
        y += Math.max(h, 12) + 6;
      });

      // Flete (agencia / DAC) como una línea MÁS al final de los productos: entra
      // en el subtotal y así el IVA se calcula sobre el total, mercadería + flete
      // (criterio de Eric). Su IVA ya viene dentro de data.iva (ivaMerc + ivaFlete).
      const envioCostoPdf = Number(data.envioCosto) || 0;
      if (envioCostoPdf > 0) {
        if (y > doc.page.height - 180) { doc.addPage(); y = 48; }
        const nomEnvio = 'Envío' + (data.envioMetodo ? ' — ' + data.envioMetodo : '')
          + (data.envioDestino ? ' (' + data.envioDestino + ')' : '');
        doc.fontSize(9).font('Helvetica').fillColor(OSCURO).text(nomEnvio, cols.prod, y, { width: 200 });
        doc.fillColor(GRIS).text('1', cols.cant, y, { width: 50, align: 'right' });
        doc.text('-', cols.base, y, { width: 60, align: 'right' });
        doc.text('-', cols.dto, y, { width: 40, align: 'right' });
        doc.fillColor(OSCURO).text(money(sym, envioCostoPdf), cols.unit, y, { width: 60, align: 'right' });
        doc.font('Helvetica-Bold').text(money(sym, envioCostoPdf), cols.sub, y, { width: 51, align: 'right' });
        const h = doc.heightOfString(nomEnvio, { width: 200 });
        y += Math.max(h, 12) + 6;
      }

      doc.moveTo(left, y).lineTo(right, y).strokeColor(LINEA).lineWidth(1).stroke();
      y += 14;

      const labelX = left + 300;
      const labelW = 100;
      const valX = left + 405;
      const valW = right - valX;
      const totRow = (label, val, opts = {}) => {
        const { bold = false, color = GRIS, prefix = '' } = opts;
        doc.fontSize(bold ? 12 : 10).font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor(color);
        doc.text(label, labelX, y, { width: labelW, align: 'right' });
        doc.fillColor(bold ? OSCURO : color).text(prefix + money(sym, val), valX, y, { width: valW, align: 'right' });
        y += bold ? 22 : 17;
      };
      // Subtotal = mercadería + flete (el flete ya figura como línea arriba). El IVA
      // se desglosa POR TASA (10% / 22%) cuando viene data.ivaPorTasa; si no, cae a
      // una sola línea "IVA" (data.iva). El TOTAL es el autoritativo (data.total,
      // lo que paga el cliente) redondeado a peso entero; el ajuste va en "Redondeo",
      // así Subtotal + IVA (cada tasa) + Redondeo = TOTAL, siempre al centavo.
      const subtotalConEnvio = (Number(data.subtotal) || 0) + envioCostoPdf;
      const porTasa = data.ivaPorTasa && typeof data.ivaPorTasa === 'object' ? data.ivaPorTasa : null;
      const ratesOrden = porTasa ? Object.keys(porTasa).map(Number).filter(r => r > 0).sort((a, b) => a - b) : [];
      const ivaMostrado = porTasa
        ? ratesOrden.reduce((s, r) => s + (Number(porTasa[r]) || 0), 0)
        : (Number(data.iva) || 0);
      const totalExacto = (data.total != null ? Number(data.total) : (subtotalConEnvio + ivaMostrado));
      const totalRedondeado = Math.round(totalExacto);
      const redondeo = Math.round((totalRedondeado - subtotalConEnvio - ivaMostrado) * 100) / 100;
      totRow('Subtotal', subtotalConEnvio);
      if (Number(data.descuentoTotal) > 0) totRow('Descuento', data.descuentoTotal, { color: VERDE, prefix: '-' });
      if (porTasa && ratesOrden.length) {
        ratesOrden.forEach(r => totRow('IVA ' + r + '%', porTasa[r]));
      } else {
        totRow('IVA', ivaMostrado);
      }
      if (redondeo !== 0) totRow('Redondeo', Math.abs(redondeo), { prefix: redondeo > 0 ? '+' : '-' });
      doc.moveTo(labelX, y + 2).lineTo(right, y + 2).strokeColor(VERDE).lineWidth(1.5).stroke();
      y += 10;
      // TOTAL sin decimales (redondeado). Se arma a mano para usar moneyInt.
      doc.fontSize(12).font('Helvetica-Bold').fillColor(OSCURO);
      doc.text('TOTAL', labelX, y, { width: labelW, align: 'right' });
      doc.text(moneyInt(sym, totalRedondeado), valX, y, { width: valW, align: 'right' });
      y += 22;

      if (data.notas) {
        y += 14;
        doc.fontSize(9).font('Helvetica-Bold').fillColor(GRIS).text('Observaciones', left, y);
        y += 14;
        doc.font('Helvetica').fillColor(OSCURO).text(data.notas, left, y, { width: pageW });
      }

      // Footer / atribución Pazque. Si viene footerLink + footerUrl, "Pazque" se
      // renderiza como link clickeable (verde de marca, subrayado) — el comprador que
      // abre el PDF puede tocar y llegar a pazque.com. Se centra a mano porque es una
      // línea con tramos de distinto color/estilo (continued no centra bien un mix).
      const fy = doc.page.height - 60;
      doc.fontSize(8).font('Helvetica');
      if (data.footerLink && data.footerUrl) {
        const pre = data.footerPre || '';
        const post = ' · ' + fecha(data.fecha);
        const totalW = doc.widthOfString(pre) + doc.widthOfString(data.footerLink) + doc.widthOfString(post);
        const startX = left + (pageW - totalW) / 2;
        doc.fillColor('#9a9a98').text(pre, startX, fy, { continued: true, lineBreak: false });
        doc.fillColor(VERDE).text(data.footerLink, { continued: true, link: data.footerUrl, underline: false });
        doc.fillColor('#9a9a98').text(post, { continued: false, link: null, underline: false });
      } else {
        doc.fillColor('#9a9a98')
           .text((data.footer || 'Documento interno generado por Pazque') + ' - ' + fecha(data.fecha), left, fy, { width: pageW, align: 'center' });
      }

      doc.end();
    } catch (err) { reject(err); }
  });
}
