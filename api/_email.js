// api/_email.js — Email helper via Resend
const RESEND_KEY = process.env.RESEND_API_KEY;
const FROM_ADDR = 'noreply@pazque.com';
const FROM = 'Pazque <' + FROM_ADDR + '>';

// Remitente visible. Para los mails que recibe el CLIENTE de una distribuidora
// (carrito, reactivación, cobranzas, reposición, comprobante), mostramos el nombre
// de ESA distribuidora → white-label en la bandeja de entrada, manteniendo el
// dominio pazque.com (SPF/DKIM intactos, sin costo, sin Resend Pro). El sufijo
// "(vía Pazque)" es honesto y evita que parezca spoofing/phishing. Sin fromName
// (mails internos o Pazque→distribuidora) → remitente global "Pazque".
// Se sanitiza el display name: fuera comillas/ángulos/backslash/saltos de línea
// (rompen el header From), y se recorta para no desbordar.
function buildFrom(fromName) {
  if (!fromName) return FROM;
  const clean = String(fromName).replace(/["\\<>\r\n]/g, '').trim().slice(0, 60);
  return clean ? '"' + clean + ' (vía Pazque)" <' + FROM_ADDR + '>' : FROM;
}

// HTML-escape para valores interpolados en los templates. Sin esto, un nombre de
// cliente o producto con "<script>"/HTML se inyecta en el email del admin (XSS
// almacenado en el cliente de correo). Todo dato controlado por el usuario pasa por acá.
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ¿Es un email con pinta válida? (para no mandar un reply_to roto a Resend).
const EMAIL_OK = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());

export async function sendEmail({ to, subject, html, attachments, fromName, replyTo }) {
  if (!RESEND_KEY) {
    console.warn('[email] RESEND_API_KEY not configured — skipping email');
    return null;
  }
  // reply_to por-org: cuando el cliente responde (p.ej. a una cobranza) la
  // respuesta va al buzón del DISTRIBUIDOR, no al noreply muerto de Pazque.
  // Solo si es un email válido; si no, se omite (comportamiento histórico).
  const reply = EMAIL_OK(replyTo) ? String(replyTo).trim() : null;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: buildFrom(fromName), to, subject, html,
        ...(reply ? { reply_to: reply } : {}),
        ...(attachments ? { attachments } : {}),
      }),
    });
    if (!r.ok) {
      const err = await r.text();
      console.error('[email] send failed:', err);
      return null;
    }
    return await r.json();
  } catch (e) {
    console.error('[email] error:', e.message);
    return null;
  }
}

export const templates = {
  // Mail al DISTRIBUIDOR con el pedido nuevo. Dos variantes de cuerpo, por-org:
  //
  //  • RESUMEN (por defecto, como siempre): tabla corta producto / cant / subtotal +
  //    totales. Es lo que reciben TODAS las orgs salvo que pidan lo contrario.
  //  • DETALLADO (extra.detallado = true): calca la MISMA orden de compra que el PDF
  //    adjunto — encabezado con Nº de orden y fecha, bloque fiscal del cliente (razón
  //    social, RUT, dirección/horario/zona, condición de pago) y la tabla con código,
  //    precio base, descuento por línea, precio unitario y subtotal. Lo pidió Eric
  //    para SU org; se prende con el flag brandcfg.mailPedidoDetallado (NO hardcode:
  //    cualquier org que ponga el flag lo recibe). La duplicación con el PDF en los
  //    clientes de correo que auto-previsualizan adjuntos es asumida a propósito.
  //
  // En ambos casos los totales calcan la factura legal (DGI): flete como una línea
  // más, IVA EXACTO por tasa (10%/22%) y TOTAL redondeado a peso entero (… ,00).
  //
  // extra (opcional): {
  //   detallado:bool, lineas, cliente, subtotal, descuentoTotal, ivaPorTasa:{10:n,22:n},
  //   envioCosto, envioMetodo, nroOrden, fecha, notas
  // }  — el modo detallado sin `lineas` cae a la tabla resumen (compat).
  nuevoPedido: (clienteNombre, items, total, empresa, currencySymbol, extra = {}) => {
    const sym = esc(currencySymbol || '$');
    const money2 = (n) => sym + ' ' + (Number(n) || 0).toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const fechaStr = (() => {
      try { return new Date(extra.fecha || Date.now()).toLocaleDateString('es-UY', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
      catch { return ''; }
    })();
    const condPagoLabel = (c) => ({ contado: 'Contado', credito_15: 'Crédito 15 días', credito_30: 'Crédito 30 días', credito_60: 'Crédito 60 días', credito_90: 'Crédito 90 días' }[c] || '');

    const lineas = Array.isArray(extra.lineas) && extra.lineas.length ? extra.lineas : null;
    const subtotalMerc = extra.subtotal != null
      ? Number(extra.subtotal)
      : (lineas || items || []).reduce((s, it) => s + Number(it.subtotal || 0), 0);
    const envio = Math.max(0, Number(extra.envioCosto) || 0);
    const subtotalConEnvio = subtotalMerc + envio;
    const totalRed = Math.round(Number(total || 0));
    const porTasa = (extra.ivaPorTasa && typeof extra.ivaPorTasa === 'object' && Object.keys(extra.ivaPorTasa).length) ? extra.ivaPorTasa : null;
    const rates = porTasa ? Object.keys(porTasa).map(Number).filter(r => r > 0).sort((a, b) => a - b) : [];
    const ivaUnico = Math.round((Number(total || 0) - subtotalConEnvio) * 100) / 100;
    const descuentoTotal = Number(extra.descuentoTotal) || 0;
    const envioLabel = 'Envío' + (extra.envioMetodo ? ' — ' + esc(extra.envioMetodo) : '');

    const filaTot = (label, val, strong = false) =>
      `<div style="display:flex;justify-content:space-between;margin-bottom:${strong ? 0 : 4}px${strong ? ';font-size:16px;font-weight:700;color:#1a1a18' : ''}"><span>${label}</span><span>${val}</span></div>`;

    // Bloque fiscal del cliente (sólo las filas que tienen dato), igual que el PDF.
    const cli = extra.cliente || {};
    const cliRow = (label, val) => val
      ? `<tr><td style="padding:3px 0;color:#6a6a68;white-space:nowrap;vertical-align:top">${esc(label)}</td><td style="padding:3px 0 3px 12px;color:#1a1a18;font-weight:600">${esc(val)}</td></tr>`
      : '';
    const dir = [cli.direccion, cli.ciudad].filter(Boolean).join(', ');
    const hor = (cli.horarioDesde && cli.horarioHasta) ? (cli.horarioDesde + ' a ' + cli.horarioHasta) : '';
    const clienteBloque = `
        <div style="margin:0 0 20px">
          <div style="font-size:11px;font-weight:700;letter-spacing:.5px;color:#059669;margin:0 0 4px">CLIENTE</div>
          <div style="font-size:15px;font-weight:700;color:#1a1a18;margin:0 0 6px">${esc(cli.nombre || clienteNombre || '-')}</div>
          <table style="border-collapse:collapse;font-size:13px">
            ${cliRow('Razón social', cli.razonSocial)}
            ${cliRow('Código', cli.codigo)}
            ${cliRow('RUT', cli.rut)}
            ${cliRow('Dirección de entrega', dir)}
            ${cliRow('Medio de entrega', extra.envioMetodo)}
            ${cliRow('Horario de entrega', hor)}
            ${cliRow('Zona', cli.zonaEntrega)}
            ${cliRow('Condición de pago', condPagoLabel(cli.condPago))}
          </table>
        </div>`;

    // Tabla DETALLADA (modo Eric): Código propio · Producto · Cant (con total kg/lt
    // APILADO debajo) · P. base · Dto · Subtotal. SIN P. unit (se deduce del subtotal).
    // Celdas alineadas arriba: si un nombre envuelve a 2 renglones, la fila no se descuadra.
    const th = (txt, align = 'left') => `<th style="padding:8px 4px;text-align:${align};font-size:11px;color:#6a6a68;font-weight:700;text-transform:uppercase;letter-spacing:.3px">${txt}</th>`;
    const td = (txt, align = 'left', opts = '') => `<td style="padding:9px 4px;text-align:${align};vertical-align:top;${opts}">${txt}</td>`;
    const MEDIDA_OK = (u) => /^(kg|kgs|g|gr|grs|lt|lts|l|litro|litros|ml|cc)$/i.test(String(u || '').trim());
    const cantCell = (l) => {
      const q = `${esc(l.qty || 0)} ${esc(l.unidad || 'u')}`;
      const pesoKg = Number(l.pesoKg) || 0;
      const medida = String(l.medida || '').trim();
      if (MEDIDA_OK(medida) && pesoKg > 0) {
        const tot = pesoKg * (Number(l.qty) || 0);
        const totStr = Number.isInteger(tot) ? tot : tot.toLocaleString('es-UY', { maximumFractionDigits: 2 });
        return `${q}<div style="color:#9a9a98;font-size:11px;margin-top:2px">${totStr} ${esc(medida.toLowerCase())}</div>`;
      }
      return q;
    };
    const tablaDetallada = `
        <table style="width:100%;border-collapse:collapse;font-size:12px;color:#1a1a18">
          <thead><tr style="border-bottom:2px solid #efefeb">
            ${th('Código')}${th('Producto')}${th('Cant', 'right')}${th('P. base', 'right')}${th('Dto', 'right')}${th('Subtotal', 'right')}
          </tr></thead>
          <tbody>
            ${(lineas || []).map(l => {
              const base = Number(l.precioBase) || 0;
              const unit = Number(l.precioUnit) || 0;
              const dto = base > 0 && unit < base ? Math.round((base - unit) / base * 100) : 0;
              return `<tr style="border-bottom:1px solid #f4f4f0">
                ${td(l.codigo ? `<span style="color:#6a6a68;font-weight:600">${esc(l.codigo)}</span>` : '<span style="color:#c9c9c5">—</span>', 'left', 'white-space:nowrap')}
                ${td(esc(l.nombre || ''))}
                ${td(cantCell(l), 'right', 'color:#6a6a68;white-space:nowrap')}
                ${td(base ? money2(base) : '-', 'right', 'white-space:nowrap')}
                ${td(dto > 0 ? '<span style="color:#059669;font-weight:700">-' + dto + '%</span>' : '-', 'right')}
                ${td('<strong>' + money2(l.subtotal) + '</strong>', 'right', 'white-space:nowrap')}
              </tr>`;
            }).join('')}
            ${envio > 0 ? `<tr style="border-bottom:1px solid #f4f4f0">
              ${td('<span style="color:#c9c9c5">—</span>')}${td(envioLabel)}${td('1', 'right', 'color:#6a6a68')}${td('-', 'right')}${td('-', 'right')}${td('<strong>' + money2(envio) + '</strong>', 'right', 'white-space:nowrap')}
            </tr>` : ''}
          </tbody>
        </table>`;

    // Tabla RESUMEN (modo por defecto, como estaba): producto / cant / subtotal desde items.
    const tablaResumen = `
        <table style="width:100%;border-collapse:collapse;font-size:14px;color:#1a1a18">
          <thead><tr style="border-bottom:2px solid #efefeb;text-align:left">
            <th style="padding:8px 0">Producto</th><th style="padding:8px 0;text-align:center">Cant.</th><th style="padding:8px 0;text-align:right">Subtotal</th>
          </tr></thead>
          <tbody>
            ${(items || []).map(it => `<tr style="border-bottom:1px solid #f4f4f0">
              <td style="padding:8px 0">${esc(it.nombre || it.productName || '')}</td>
              <td style="padding:8px 0;text-align:center">${esc(it.cantidad || it.qty || 0)} ${esc(it.unidad || it.unit || '')}</td>
              <td style="padding:8px 0;text-align:right">${money2(it.subtotal || 0)}</td>
            </tr>`).join('')}
            ${envio > 0 ? `<tr style="border-bottom:1px solid #f4f4f0">
              <td style="padding:8px 0">${envioLabel}</td><td style="padding:8px 0;text-align:center">1</td><td style="padding:8px 0;text-align:right">${money2(envio)}</td>
            </tr>` : ''}
          </tbody>
        </table>`;

    // Totales. El detallado agrega la línea de Descuento; el resumen no (como estaba).
    const totalesHtml = (conDescuento) => `
        <div style="margin-top:16px;padding-top:12px;border-top:2px solid #efefeb;font-size:14px;color:#4b4b48;text-align:right">
          ${filaTot('Subtotal', money2(subtotalConEnvio))}
          ${conDescuento && descuentoTotal > 0 ? filaTot('Descuento', '-' + money2(descuentoTotal)) : ''}
          ${porTasa && rates.length
            ? rates.map(r => filaTot('IVA ' + r + '%', money2(porTasa[r]))).join('')
            : filaTot('IVA', money2(ivaUnico))}
          <div style="border-top:1px solid #e8e8e0;margin-top:6px;padding-top:6px">${filaTot('Total', money2(totalRed), true)}</div>
        </div>`;

    const btnYFooter = `
        <a href="https://pazque.com/app/portal" style="display:inline-block;margin-top:24px;padding:12px 28px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px">
          Ver pedido en Pazque
        </a>
        <p style="font-size:12px;color:#9a9a98;margin-top:28px">Pazque - Notificacion automatica de pedido.</p>`;

    // DETALLADO: calca la orden de compra del PDF (encabezado + cliente + tabla + obs).
    const htmlDetallado = `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:600px;margin:0 auto;padding:32px 24px">
        <table style="width:100%;border-collapse:collapse;margin:0 0 6px">
          <tr>
            <td style="vertical-align:top"><div style="font-size:20px;font-weight:700;color:#1a1a18">${esc(empresa || 'Pazque')}</div><div style="font-size:12px;color:#6a6a68;margin-top:2px">Orden de compra</div></td>
            <td style="vertical-align:top;text-align:right">${extra.nroOrden ? `<div style="font-size:14px;font-weight:700;color:#1a1a18">N ${esc(extra.nroOrden)}</div>` : ''}${fechaStr ? `<div style="font-size:12px;color:#6a6a68;margin-top:2px">Fecha: ${fechaStr}</div>` : ''}</td>
          </tr>
        </table>
        <div style="border-top:2px solid #059669;margin:0 0 20px"></div>
        <h1 style="font-size:18px;font-weight:700;color:#1a1a18;margin:0 0 16px">Nuevo pedido recibido</h1>
        ${clienteBloque}
        ${lineas ? tablaDetallada : tablaResumen}
        ${totalesHtml(true)}
        ${extra.notas ? `<div style="margin-top:18px"><div style="font-size:11px;font-weight:700;letter-spacing:.5px;color:#6a6a68;margin:0 0 4px">OBSERVACIONES</div><div style="font-size:13px;color:#1a1a18;white-space:pre-wrap">${esc(extra.notas)}</div></div>` : ''}
        ${btnYFooter}
      </div>`;

    // RESUMEN: el cuerpo histórico (lo que reciben todas las orgs por defecto).
    const htmlResumen = `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:560px;margin:0 auto;padding:32px 24px">
        <h1 style="font-size:20px;font-weight:700;color:#1a1a18;margin:0 0 4px">Nuevo pedido recibido</h1>
        <p style="font-size:14px;color:#6a6a68;margin:0 0 20px">Cliente: <strong>${esc(clienteNombre)}</strong></p>
        ${tablaResumen}
        ${totalesHtml(false)}
        ${btnYFooter}
      </div>`;

    return {
      subject: 'Nuevo pedido de ' + clienteNombre + ' - ' + (empresa || 'Pazque'),
      html: extra.detallado ? htmlDetallado : htmlResumen,
    };
  },

  // Mail al DISTRIBUIDOR cuando un prospecto deja sus datos en el portal
  // (captación Camino B). Incluye la fuente de campaña (utm/fbclid) para saber
  // de qué anuncio llegó. Lo envía api/lead.js best-effort a order_notify_email.
  nuevoProspecto: (lead, empresa) => {
    const fuente = [lead.utm_source, lead.utm_campaign].filter(Boolean).join(' · ')
      || (lead.fbclid ? 'Meta Ads' : (lead.gclid ? 'Google Ads' : (lead.referrer || 'Directo')));
    const row = (label, val) => val
      ? `<tr><td style="padding:6px 0;color:#6a6a68;width:120px">${esc(label)}</td><td style="padding:6px 0;color:#1a1a18;font-weight:600">${esc(val)}</td></tr>`
      : '';
    return {
      subject: 'Nuevo prospecto: ' + (lead.nombre || 'sin nombre') + ' — ' + (empresa || 'Pazque'),
      html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px">
        <h1 style="font-size:20px;font-weight:700;color:#1a1a18;margin:0 0 4px">Nuevo prospecto interesado</h1>
        <p style="font-size:13px;color:#6a6a68;margin:0 0 20px">Alguien pidió acceso desde tu portal.</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          ${row('Nombre', lead.nombre)}
          ${row('WhatsApp', lead.tel)}
          ${row('Comercio', lead.comercio)}
          ${row('Ciudad', lead.ciudad)}
          ${row('Mensaje', lead.mensaje)}
          ${row('Fuente', fuente)}
        </table>
        <a href="https://wa.me/${esc(String(lead.tel || '').replace(/\D/g,''))}" style="display:inline-block;margin-top:24px;padding:12px 28px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px">
          Escribirle por WhatsApp
        </a>
        <p style="font-size:12px;color:#9a9a98;margin-top:28px">Aprobalo desde Pazque → Prospectos para crearlo como cliente. Notificación automática de Pazque.</p>
      </div>`,
    };
  },

  // Mail a FEDERICO cuando una distribuidora deja sus datos en la landing de
  // Pazque pidiendo una demo (embudo PROPIO, api/demo-request.js). Incluye la
  // fuente de campaña para medir de qué anuncio vino. Distinto de nuevoProspecto
  // (que va al distribuidor por los compradores de SU portal).
  nuevoLeadPazque: (lead) => {
    const fuente = [lead.utm_source, lead.utm_campaign].filter(Boolean).join(' · ')
      || (lead.fbclid ? 'Meta Ads' : (lead.gclid ? 'Google Ads' : (lead.referrer || 'Directo')));
    const row = (label, val) => val
      ? `<tr><td style="padding:6px 0;color:#6a6a68;width:120px">${esc(label)}</td><td style="padding:6px 0;color:#1a1a18;font-weight:600">${esc(val)}</td></tr>`
      : '';
    const waBtn = lead.tel
      ? `<a href="https://wa.me/${esc(String(lead.tel).replace(/\D/g,''))}" style="display:inline-block;margin-top:24px;margin-right:8px;padding:12px 24px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px">Escribir por WhatsApp</a>`
      : '';
    const mailBtn = lead.email
      ? `<a href="mailto:${esc(lead.email)}" style="display:inline-block;margin-top:24px;padding:12px 24px;background:#1a1a18;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px">Responder por email</a>`
      : '';
    return {
      subject: 'Nueva distribuidora interesada: ' + (lead.empresa || lead.nombre || 'sin nombre'),
      html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px">
        <h1 style="font-size:20px;font-weight:700;color:#1a1a18;margin:0 0 4px">Nueva distribuidora interesada en Pazque</h1>
        <p style="font-size:13px;color:#6a6a68;margin:0 0 20px">Dejó sus datos desde la landing pidiendo una demo.</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          ${row('Nombre', lead.nombre)}
          ${row('Distribuidora', lead.empresa)}
          ${row('Email', lead.email)}
          ${row('WhatsApp', lead.tel)}
          ${row('Rubro', lead.rubro)}
          ${row('Mensaje', lead.mensaje)}
          ${row('Fuente', fuente)}
        </table>
        <div>${waBtn}${mailBtn}</div>
        <p style="font-size:12px;color:#9a9a98;margin-top:28px">Prospecto propio de Pazque. Guardado para seguimiento. Aviso automático.</p>
      </div>`,
    };
  },

  // Código de acceso a la consola de DUEÑO (/owner). Login sin contraseña:
  // Federico pide entrar, le llega este código de 6 dígitos, lo pega y queda
  // con sesión. Enviado por api/owner.js SOLO al mail de dueño configurado.
  ownerLoginCode: (code, minutes = 10) => ({
    subject: 'Tu código para entrar a Pazque: ' + code,
    html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:440px;margin:0 auto;padding:32px 24px">
        <div style="display:inline-block;background:#eef7ee;color:#059669;font-size:12px;font-weight:600;padding:4px 12px;border-radius:50px;margin-bottom:16px">Pazque</div>
        <h1 style="font-size:20px;font-weight:700;color:#1a1a18;margin:0 0 6px">Tu código de acceso</h1>
        <p style="font-size:14px;color:#6a6a68;margin:0 0 20px">Ingresalo para entrar a tu panel. Vence en ${esc(minutes)} minutos.</p>
        <div style="font-size:36px;font-weight:700;letter-spacing:8px;color:#1a1a18;background:#fafaf9;border:1px solid #e8e8e6;border-radius:12px;padding:18px;text-align:center">${esc(code)}</div>
        <p style="font-size:12px;color:#9a9a98;margin-top:24px">Si no fuiste vos, ignorá este mail: nadie puede entrar sin este código. Aviso automático de Pazque.</p>
      </div>`,
  }),

  // Mail al CLIENTE con su comprobante de pedido adjunto en PDF. Distinto del
  // nuevoPedido (que va a la casilla del distribuidor): éste lo pide el cliente
  // desde el portal tras confirmar, para tener su orden en PDF en su bandeja.
  comprobanteCliente: (empresa, ref, total) => ({
    subject: 'Tu comprobante de pedido ' + ref + ' — ' + (empresa || 'Pazque'),
    html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px">
        <h1 style="font-size:20px;font-weight:700;color:#1a1a18;margin:0 0 6px">Comprobante de tu pedido</h1>
        <p style="font-size:14px;color:#4b4b48;line-height:1.6;margin:0 0 16px">
          ¡Gracias por tu pedido en <strong>${esc(empresa || 'Pazque')}</strong>!
          Adjuntamos tu orden de compra <strong>${esc(ref)}</strong> en PDF.
        </p>
        <div style="background:#f7f7f4;border-radius:10px;padding:14px 18px;font-size:14px;color:#1a1a18">
          <div style="display:flex;justify-content:space-between"><span style="color:#6a6a68">Orden</span><strong>${esc(ref)}</strong></div>
          <div style="display:flex;justify-content:space-between;margin-top:6px"><span style="color:#6a6a68">Total</span><strong>$ ${Math.round(Number(total || 0))}</strong></div>
        </div>
        <p style="font-size:12px;color:#9a9a98;margin-top:28px">Pazque — Comprobante generado automáticamente. El detalle completo está en el PDF adjunto.</p>
      </div>`,
  }),

  welcome: (empresa) => ({
    subject: 'Bienvenido a Pazque',
    html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:500px;margin:0 auto;padding:32px 24px">
        <img src="https://pazque.com/pazque-logo.png" alt="Pazque" style="height:28px;margin-bottom:24px" />
        <h1 style="font-size:22px;font-weight:700;color:#1a1a18;margin:0 0 12px">¡Bienvenido a Pazque!</h1>
        <p style="font-size:15px;color:#4b4b48;line-height:1.6;margin:0 0 16px">
          Tu cuenta para <strong>${esc(empresa)}</strong> está lista. Tienes 14 días gratis para probar todas las funcionalidades.
        </p>
        <a href="https://pazque.com/app" style="display:inline-block;padding:12px 28px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px">
          Empezar ahora →
        </a>
        <p style="font-size:12px;color:#9a9a98;margin-top:32px">
          ¿Dudas? Escríbenos a contacto@pazque.com
        </p>
      </div>`,
  }),

  paymentConfirmed: (empresa, amount) => ({
    subject: 'Pago confirmado — Pazque',
    html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:500px;margin:0 auto;padding:32px 24px">
        <img src="https://pazque.com/pazque-logo.png" alt="Pazque" style="height:28px;margin-bottom:24px" />
        <h1 style="font-size:22px;font-weight:700;color:#1a1a18;margin:0 0 12px">¡Pago recibido!</h1>
        <p style="font-size:15px;color:#4b4b48;line-height:1.6;margin:0 0 16px">
          Confirmamos tu pago de <strong>$${esc(amount)}</strong> para <strong>${esc(empresa)}</strong>. Tu suscripción está activa.
        </p>
        <a href="https://pazque.com/app" style="display:inline-block;padding:12px 28px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px">
          Ir a Pazque →
        </a>
        <p style="font-size:12px;color:#9a9a98;margin-top:32px">
          Podés ver y gestionar tu plan en Configuración → Plan.
        </p>
      </div>`,
  }),

  // Recordatorio de carrito abandonado al CLIENTE del portal B2B. Lo dispara
  // cron-carrito-abandonado.js cuando el cliente dejó productos sin confirmar.
  // stage: 1 = primer aviso (~4h), 2 = segundo aviso (~24h, más insistente).
  carritoAbandonado: ({ empresa, nombre, lineCount, portalUrl, logoUrl, stage }) => ({
    subject: stage >= 2
      ? `¿Seguís con tu pedido? Tu carrito te espera — ${empresa || 'Pazque'}`
      : `Dejaste productos en tu carrito 🛒 — ${empresa || 'Pazque'}`,
    html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px">
        ${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(empresa || '')}" style="height:36px;max-width:180px;object-fit:contain;margin-bottom:24px" />` : ''}
        <h1 style="font-size:21px;font-weight:700;color:#1a1a18;margin:0 0 10px">
          ${stage >= 2 ? 'Tu carrito sigue esperándote' : 'Te quedaron productos en el carrito'}
        </h1>
        <p style="font-size:15px;color:#4b4b48;line-height:1.6;margin:0 0 8px">
          Hola ${esc(nombre || '')}, dejaste <strong>${esc(lineCount)} ${Number(lineCount) === 1 ? 'producto' : 'productos'}</strong> en tu carrito en <strong>${esc(empresa || 'el portal')}</strong> y todavía no confirmaste el pedido.
        </p>
        <p style="font-size:15px;color:#4b4b48;line-height:1.6;margin:0 0 20px">
          ${stage >= 2
            ? 'Cuando quieras lo retomás — está guardado tal cual lo dejaste.'
            : 'Confirmalo en un toque, está guardado tal cual lo dejaste.'}
        </p>
        <a href="${esc(portalUrl)}" style="display:inline-block;padding:13px 30px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px">
          Ver mi carrito →
        </a>
        <p style="font-size:12px;color:#9a9a98;margin-top:28px;line-height:1.5">
          Si ya hiciste el pedido, ignorá este mensaje. Recordatorio automático de ${esc(empresa || 'Pazque')}.
        </p>
      </div>`,
  }),

  // Recordatorio de REPOSICIÓN (lo dispara cron-reposicion.js). Se le manda al
  // comprador que se atrasó respecto de SU propio ritmo de pedidos. `productos`
  // es un array de nombres (lo que suele pedir); `dias` es cuántos hace que no
  // pide. El valor es "reponé lo de siempre en un toque", no un push genérico.
  reposicion: ({ empresa, nombre, productos = [], dias, portalUrl, logoUrl }) => {
    const lista = (productos || []).slice(0, 4);
    const itemsHtml = lista.length
      ? `<ul style="margin:0 0 20px;padding-left:18px;color:#4b4b48;font-size:15px;line-height:1.7">
           ${lista.map(p => `<li>${esc(p)}</li>`).join('')}
         </ul>`
      : '';
    return {
      subject: `¿Reponés lo de siempre? — ${empresa || 'Pazque'}`,
      html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px">
        ${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(empresa || '')}" style="height:36px;max-width:180px;object-fit:contain;margin-bottom:24px" />` : ''}
        <h1 style="font-size:21px;font-weight:700;color:#1a1a18;margin:0 0 10px">
          ¿Te hace falta reponer?
        </h1>
        <p style="font-size:15px;color:#4b4b48;line-height:1.6;margin:0 0 ${itemsHtml ? '14px' : '20px'}">
          Hola ${esc(nombre || '')}, ${dias ? `hace <strong>${esc(dias)} días</strong> que no hacés un pedido en ` : 'queremos facilitarte el próximo pedido en '}<strong>${esc(empresa || 'el portal')}</strong>.${lista.length ? ' Lo que solés pedir:' : ''}
        </p>
        ${itemsHtml}
        <a href="${esc(portalUrl)}" style="display:inline-block;padding:13px 30px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px">
          Reponer en un toque →
        </a>
        <p style="font-size:12px;color:#9a9a98;margin-top:28px;line-height:1.5">
          Si no lo necesitás ahora, ignorá este mensaje. Recordatorio automático de ${esc(empresa || 'Pazque')}.
        </p>
      </div>`,
    };
  },

  // Recordatorio de COBRANZA al comprador con facturas vencidas (lo dispara
  // cron-cobranzas.js). Tono profesional y respetuoso: es plata que el comprador
  // le debe a la distribuidora, no un push de venta. `facturas` es un array de
  // { numero, saldo, diasVencida } y `totalDeuda` la suma pendiente. El canal es
  // el email de cobranza/administración del cliente (o su email general).
  cobranzas: ({ empresa, nombre, facturas = [], totalDeuda, simbolo = '$', portalUrl, logoUrl }) => {
    const lista = (facturas || []).slice(0, 8);
    const fmt = n => `${esc(simbolo)} ${Math.round(Number(n || 0)).toLocaleString('es-UY')}`;
    const filas = lista.map(f => `
      <tr style="border-bottom:1px solid #f4f4f0">
        <td style="padding:8px 0;color:#1a1a18">${esc(f.numero || 'Factura')}</td>
        <td style="padding:8px 0;text-align:center;color:#b42318">${esc(f.diasVencida)} días</td>
        <td style="padding:8px 0;text-align:right;color:#1a1a18;font-weight:600">${fmt(f.saldo)}</td>
      </tr>`).join('');
    return {
      subject: `Recordatorio de pago — ${empresa || 'Pazque'}`,
      html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px">
        ${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(empresa || '')}" style="height:36px;max-width:180px;object-fit:contain;margin-bottom:24px" />` : ''}
        <h1 style="font-size:21px;font-weight:700;color:#1a1a18;margin:0 0 10px">Tenés pagos pendientes</h1>
        <p style="font-size:15px;color:#4b4b48;line-height:1.6;margin:0 0 16px">
          Hola ${esc(nombre || '')}, te escribimos de <strong>${esc(empresa || 'tu proveedor')}</strong> para recordarte
          que tenés ${lista.length === 1 ? 'una factura vencida' : `<strong>${lista.length} facturas vencidas</strong>`}.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:14px;margin:0 0 8px">
          <thead>
            <tr style="border-bottom:2px solid #efefeb;text-align:left;color:#6a6a68;font-size:12px">
              <th style="padding:6px 0">Factura</th>
              <th style="padding:6px 0;text-align:center">Vencida hace</th>
              <th style="padding:6px 0;text-align:right">Saldo</th>
            </tr>
          </thead>
          <tbody>${filas}</tbody>
        </table>
        <div style="text-align:right;font-size:16px;font-weight:700;color:#1a1a18;border-top:2px solid #efefeb;padding-top:10px;margin-bottom:22px">
          Total adeudado: ${fmt(totalDeuda)}
        </div>
        ${portalUrl ? `<a href="${esc(portalUrl)}" style="display:inline-block;padding:13px 30px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px">
          Ver mi estado de cuenta →
        </a>` : ''}
        <p style="font-size:12px;color:#9a9a98;margin-top:28px;line-height:1.5">
          Si ya hiciste el pago, ignorá este mensaje — puede cruzarse con la acreditación. Recordatorio automático de ${esc(empresa || 'Pazque')}.
        </p>
      </div>`,
    };
  },

  // Recordatorio de REACTIVACIÓN al comprador que dejó de comprar (churn, lo
  // dispara cron-reactivacion.js). Distinto de reposición (ése es por ritmo, a
  // un comprador activo que se atrasó): acá el comprador lleva MUCHO sin pedir y
  // el objetivo es recuperarlo antes de perderlo. `productos` es lo que solía pedir.
  // No detallamos cuántos días lleva sin pedir: no aporta y hace sentir juzgado.
  reactivacion: ({ empresa, nombre, productos = [], portalUrl, logoUrl }) => {
    const lista = (productos || []).slice(0, 4);
    const itemsHtml = lista.length
      ? `<ul style="margin:0 0 20px;padding-left:18px;color:#4b4b48;font-size:15px;line-height:1.7">
           ${lista.map(p => `<li>${esc(p)}</li>`).join('')}
         </ul>`
      : '';
    return {
      subject: `Hace rato no te vemos 👋 — ${empresa || 'Pazque'}`,
      html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px">
        ${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(empresa || '')}" style="height:36px;max-width:180px;object-fit:contain;margin-bottom:24px" />` : ''}
        <h1 style="font-size:21px;font-weight:700;color:#1a1a18;margin:0 0 10px">¿Todo bien? Te extrañamos</h1>
        <p style="font-size:15px;color:#4b4b48;line-height:1.6;margin:0 0 ${itemsHtml ? '14px' : '20px'}">
          Hola ${esc(nombre || '')}, hace tiempo que no te vemos por <strong>${esc(empresa || 'el portal')}</strong>.
          Mirá las novedades y pedí en un toque.${lista.length ? ' Lo que solías pedir:' : ''}
        </p>
        ${itemsHtml}
        <a href="${esc(portalUrl)}" style="display:inline-block;padding:13px 30px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px">
          Volver a comprar →
        </a>
        <p style="font-size:12px;color:#9a9a98;margin-top:28px;line-height:1.5">
          Si ya no lo necesitás, ignorá este mensaje. Recordatorio automático de ${esc(empresa || 'Pazque')}.
        </p>
      </div>`,
    };
  },

  trialExpiring: (empresa, daysLeft) => ({
    subject: daysLeft <= 1 ? 'Tu prueba de Pazque vence hoy' : `Te quedan ${daysLeft} días de prueba — Pazque`,
    html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:500px;margin:0 auto;padding:32px 24px">
        <img src="https://pazque.com/pazque-logo.png" alt="Pazque" style="height:28px;margin-bottom:24px" />
        <h1 style="font-size:22px;font-weight:700;color:#1a1a18;margin:0 0 12px">
          ${daysLeft <= 1 ? 'Tu prueba vence hoy' : 'Te quedan ' + daysLeft + ' días de prueba'}
        </h1>
        <p style="font-size:15px;color:#4b4b48;line-height:1.6;margin:0 0 16px">
          Tu período de prueba en Pazque para <strong>${esc(empresa)}</strong> ${daysLeft <= 1 ? 'vence hoy' : 'vence en ' + Number(daysLeft) + ' días'}.
          Suscribite para seguir usando la plataforma sin interrupciones.
        </p>
        <a href="https://pazque.com/app" style="display:inline-block;padding:12px 28px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px">
          Suscribirme →
        </a>
        <p style="font-size:13px;color:#6a6a68;margin-top:16px">
          Plan: $5.990/mes los primeros 3 meses.
        </p>
        <p style="font-size:12px;color:#9a9a98;margin-top:24px">
          Tus datos están seguros. Si no te suscribís, tu cuenta se pausa pero no se elimina.
        </p>
      </div>`,
  }),

  // Acompañamiento de ACTIVACIÓN (product-led growth). Lo dispara
  // cron-activacion.js a las orgs en prueba que todavía NO cargaron catálogo
  // (ningún producto con precio de venta). Secuencia corta de 3 avisos; el
  // agente para apenas la org carga su primer producto.
  //
  // REGLA DURA (self-serve): NUNCA prometer que nosotros armamos el portal o
  // cargamos los productos. El valor es que lo hace la distribuidora sola, en
  // minutos. Todo el copy es "cargás vos", nunca "te lo cargamos".
  //
  // stage: 1 = primer día ("cargá tu primer producto"),
  //        2 = ~3 días (importar lista de Excel, el camino rápido),
  //        3 = ~7 días (último aviso + ayuda humana si la necesita).
  // Cada paso lleva a un deep-link distinto del panel: addUrl (cargar a mano un
  // producto), importUrl (importar la lista de Excel), appUrl (home del panel).
  activacion: ({ empresa, stage, appUrl, importUrl, addUrl }) => {
    const paso1 = {
      subject: `Tu portal de ${empresa || 'tu distribuidora'} está a un producto de arrancar`,
      titulo: 'Cargá tu primer producto',
      cuerpo: `Ya tenés tu cuenta lista para <strong>${esc(empresa || 'tu distribuidora')}</strong>. El siguiente paso lo hacés vos en un minuto: cargá un producto con su precio y tu portal queda listo para que tus clientes pidan.`,
      cta: 'Cargar mi primer producto →',
      url: addUrl || appUrl,
      extra: 'Empezá con uno solo para verlo funcionando. Después sumás el resto cuando quieras.',
    };
    const paso2 = {
      subject: `¿Tenés tu lista en Excel? Subila y armá tu catálogo en 2 minutos`,
      titulo: 'Importá tu lista de precios',
      cuerpo: `Si ya tenés tus productos en una planilla de Excel, no hace falta cargarlos de a uno: subís el archivo y Pazque arma el catálogo por vos en un par de minutos. Lo hacés desde el importador, sin ayuda de nadie.`,
      cta: 'Importar mi lista de Excel →',
      url: importUrl || appUrl,
      extra: 'Funciona con tu propia lista o con nuestra plantilla. Vos la subís, el sistema la carga.',
    };
    const paso3 = {
      subject: `¿Seguimos con ${empresa || 'tu portal'}? Te damos una mano`,
      titulo: 'Estamos para ayudarte a arrancar',
      cuerpo: `Vimos que todavía no cargaste tu catálogo en <strong>${esc(empresa || 'tu cuenta')}</strong>. Es el único paso que falta para que tus clientes empiecen a pedirte online. Si algo te trabó, respondé este mail o escribinos a contacto@pazque.com y te orientamos para que lo cargues vos mismo, rápido.`,
      cta: 'Entrar y cargar mi catálogo →',
      url: appUrl,
      extra: 'Tu prueba sigue activa. Cuando cargues tu primer producto, dejás de recibir estos recordatorios.',
    };
    const s = stage >= 3 ? paso3 : stage === 2 ? paso2 : paso1;
    return {
      subject: s.subject,
      html: `
      <div style="font-family:'Inter',system-ui,sans-serif;max-width:500px;margin:0 auto;padding:32px 24px">
        <img src="https://pazque.com/pazque-logo.png" alt="Pazque" style="height:28px;margin-bottom:24px" />
        <h1 style="font-size:22px;font-weight:700;color:#1a1a18;margin:0 0 12px">${esc(s.titulo)}</h1>
        <p style="font-size:15px;color:#4b4b48;line-height:1.6;margin:0 0 20px">${s.cuerpo}</p>
        <a href="${esc(s.url)}" style="display:inline-block;padding:12px 28px;background:#059669;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px">
          ${esc(s.cta)}
        </a>
        <p style="font-size:13px;color:#6a6a68;line-height:1.6;margin:20px 0 0">${esc(s.extra)}</p>
        <p style="font-size:12px;color:#9a9a98;margin-top:28px">
          Pazque — Acompañamiento de tu prueba. Si ya cargaste tu catálogo, ignorá este mensaje.
        </p>
      </div>`,
    };
  },
};
