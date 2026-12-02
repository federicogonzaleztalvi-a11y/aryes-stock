// ── AsistentePage — "Pazque en el bolsillo" (Fase 1 del asistente móvil) ───────
// Superficie MÓVIL del dueño, separada del admin desktop pesado. No baja datos al
// navegador: la home la sirve GET /api/copilot?action=home (briefing + conteos,
// server-side) y el chat usa POST /api/copilot (tool-use en el backend, Fase 0).
// Reusa la sesión admin (localStorage 'aryes-session'); si no hay, login propio.
import React, { useState, useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import { SB_URL, SKEY } from '../lib/constants.js';

// El flujo de "pasar pedido" es el MISMO que usa el vendedor (mintea sesión de
// portal y reusa el catálogo/carrito/motor del cliente). Lo cargamos perezoso
// para no engordar el bundle del asistente cuando el admin no pasa pedidos.
const PedidoCliente = lazy(() => import('./VendedorPage.jsx').then(m => ({ default: m.PedidoCliente })));

const G = '#059669';
const SANS = "'Inter', system-ui, -apple-system, sans-serif";

// Meses cortos en español para el mini-gráfico (YYYY-MM → "dic").
const MES_ABBR = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const mesCorto = k => MES_ABBR[Math.max(0, (Number(String(k).slice(5, 7)) || 1) - 1)];
function hace(iso) {
  if (!iso) return '';
  const d = new Date(iso), now = new Date(), min = Math.floor((now - d) / 60000);
  if (min < 1) return 'recién'; if (min < 60) return 'hace ' + min + ' min';
  if (d.toDateString() === now.toDateString()) return 'hoy ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'ayer';
  return d.toLocaleDateString('es-UY', { day: '2-digit', month: '2-digit' });
}
function estadoPedido(e) {
  if (e === 'entregada') return { t: 'Entregado', c: '#8a8a86' };
  if (e === 'en_ruta') return { t: 'En camino', c: '#8a8a86' };
  if (e === 'confirmada' || e === 'importada') return { t: 'Confirmado', c: '#1a8a3c' };
  if (e === 'cancelada') return { t: 'Cancelado', c: '#c0392b' };
  return { t: 'Pendiente', c: '#b9770e' };
}
const inStandalone = () => { try { return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true; } catch { return false; } };
const isIOS = () => { try { return /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream; } catch { return false; } };

function loadSession() { try { return JSON.parse(localStorage.getItem('aryes-session') || 'null'); } catch { return null; } }
function tokenOf(s) { return (s && s.access_token) || ''; }

// Web Push: la clave VAPID viene en base64url y pushManager la quiere como Uint8Array.
function urlB64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const base = (b64 + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base); const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}
const PUSH_SUPPORTED = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// ── Markdown mínimo → HTML (negritas, títulos, listas, tablas, blockquote) ──────
function mdEsc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function mdInline(s) { return s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>'); }
function md(text) {
  const lines = mdEsc(text || '').split('\n'); let html = '', i = 0, ul = false;
  const close = () => { if (ul) { html += '</ul>'; ul = false; } };
  const row = r => r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim());
  while (i < lines.length) {
    const ln = lines[i];
    if (/^\s*\|.*\|\s*$/.test(ln) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      close(); html += '<table><thead><tr>' + row(ln).map(c => '<th>' + mdInline(c) + '</th>').join('') + '</tr></thead><tbody>'; i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { html += '<tr>' + row(lines[i]).map(c => '<td>' + mdInline(c) + '</td>').join('') + '</tr>'; i++; }
      html += '</tbody></table>'; continue;
    }
    const h = ln.match(/^\s*#{1,4}\s+(.*)$/); if (h) { close(); html += '<h4>' + mdInline(h[1]) + '</h4>'; i++; continue; }
    const bq = ln.match(/^\s*>\s?(.*)$/); if (bq) { close(); html += '<div class="bq">' + mdInline(bq[1]) + '</div>'; i++; continue; }
    const li = ln.match(/^\s*[-*•]\s+(.*)$/); if (li) { if (!ul) { html += '<ul>'; ul = true; } html += '<li>' + mdInline(li[1]) + '</li>'; i++; continue; }
    if (ln.trim() === '---') { close(); html += '<hr/>'; i++; continue; }
    if (ln.trim() === '') { close(); i++; continue; }
    close(); html += '<p>' + mdInline(ln) + '</p>'; i++;
  }
  close(); return html;
}
const CSS = `
*{box-sizing:border-box}
.pz-md p{margin:0 0 7px}.pz-md p:last-child{margin-bottom:0}
.pz-md h4{font-size:13px;font-weight:600;margin:9px 0 4px}
.pz-md ul{margin:4px 0 7px;padding-left:18px}.pz-md li{margin:2px 0}
.pz-md strong{font-weight:600}.pz-md em{font-style:italic}
.pz-md table{border-collapse:collapse;width:100%;margin:6px 0;font-size:13px}
.pz-md th,.pz-md td{border:1px solid #e2e2de;padding:4px 7px;text-align:left}
.pz-md td:last-child,.pz-md th:last-child{white-space:nowrap;text-align:right}
.pz-md th{background:#efefec;font-weight:600}
.pz-md code{background:#eceae6;padding:1px 4px;border-radius:4px;font-size:12px}
.pz-md .bq{border-left:3px solid #d8d8d4;padding:2px 0 2px 9px;margin:5px 0;color:#55554f}
.pz-md hr{border:none;border-top:1px solid #e2e2de;margin:8px 0}
@keyframes pzb{0%,80%,100%{opacity:.3}40%{opacity:1}}
.sk{background:linear-gradient(90deg,#edece9 25%,#f6f6f3 50%,#edece9 75%);background-size:200% 100%;animation:shim 1.3s ease infinite;border-radius:6px;display:inline-block}
@keyframes shim{to{background-position:-200% 0}}
`;

// ── Íconos SVG (reemplazan emojis: crisp y consistentes, nivel Shopify) ─────────
const ICONS = {
  spark: 'M12 3l1.5 5.5L19 10l-5.5 1.5L12 17l-1.5-5.5L5 10l5.5-1.5z',
  chevron: 'M9 6l6 6l-6 6',
  back: 'M15 6l-6 6l6 6',
  cash: 'M12 1v22 M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
  box: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z M3.3 7l8.7 5l8.7-5 M12 22V12',
  users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8a4 4 0 0 0 0 8 M23 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75',
  chart: 'M18 20V10 M12 20V4 M6 20v-6',
  cart: 'M9 21a1 1 0 1 0 0-2a1 1 0 0 0 0 2z M20 21a1 1 0 1 0 0-2a1 1 0 0 0 0 2z M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6',
  clipboard: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2 M9 2h6a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z',
  alert: 'M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z M12 9v4 M12 17h.01',
  mic: 'M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z M19 10v2a7 7 0 0 1-14 0v-2 M12 19v4 M8 23h8',
  stop: 'M7 7h10v10H7z',
  up: 'M12 19V5 M5 12l7-7l7 7',
  vol: 'M11 5L6 9H2v6h4l5 4V5z M15.5 8.5a5 5 0 0 1 0 7 M19.5 5a9 9 0 0 1 0 14',
  voloff: 'M11 5L6 9H2v6h4l5 4V5z M22 9l-6 6 M16 9l6 6',
  home: 'M3 9l9-7l9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M9 22V12h6v10',
  receipt: 'M4 2v20l2-1.5L8 22l2-1.5L12 22l2-1.5L16 22l2-1.5L20 22V2l-2 1.5L16 2l-2 1.5L12 2l-2 1.5L8 2L6 3.5z M8 7h8 M8 11h8 M8 15h5',
  plus: 'M12 5v14 M5 12h14',
  install: 'M12 3v12 M8 11l4 4l4-4 M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
  search: 'M11 19a8 8 0 1 0 0-16a8 8 0 0 0 0 16z M21 21l-4.3-4.3',
};
const Ic = ({ n, s = 22, c = 'currentColor', sw = 1.8 }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, display: 'block' }}><path d={ICONS[n] || ''} /></svg>
);

// ── Login propio (grant password → guarda 'aryes-session') ──────────────────────
function Login({ onLogin }) {
  const [email, setEmail] = useState(''); const [pass, setPass] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!email || !pass || busy) return; setBusy(true); setErr('');
    try {
      const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST', headers: { apikey: SKEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password: pass }),
      });
      const d = await r.json();
      if (!r.ok || !d.access_token) { setErr('Email o contraseña incorrectos.'); setBusy(false); return; }
      const sess = { access_token: d.access_token, refresh_token: d.refresh_token, email: d.user?.email || email.trim(), expires_at: Date.now() + (d.expires_in || 3600) * 1000 };
      try { localStorage.setItem('aryes-session', JSON.stringify(sess)); } catch { /* storage */ }
      onLogin(sess);
    } catch { setErr('No se pudo conectar. Probá de nuevo.'); setBusy(false); }
  };
  return (
    <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '24px', fontFamily: SANS, background: '#f4f4f1' }}>
      <div style={{ fontFamily: 'Georgia, serif', fontSize: 30, fontWeight: 700, color: G, letterSpacing: 2, textAlign: 'center', marginBottom: 4 }}>PAZQUE</div>
      <div style={{ fontSize: 13, color: '#6a6a68', textAlign: 'center', marginBottom: 28 }}>Tu asistente de negocio</div>
      <input value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" type="email" autoCapitalize="none" autoCorrect="off"
        style={{ width: '100%', padding: '14px 15px', fontSize: 16, border: '1px solid #e2e2de', borderRadius: 12, marginBottom: 10, outline: 'none' }} />
      <input value={pass} onChange={e => setPass(e.target.value)} onKeyDown={e => e.key === 'Enter' && submit()} placeholder="Contraseña" type="password"
        style={{ width: '100%', padding: '14px 15px', fontSize: 16, border: '1px solid #e2e2de', borderRadius: 12, marginBottom: 14, outline: 'none' }} />
      {err && <div style={{ color: '#c0392b', fontSize: 13, marginBottom: 12, textAlign: 'center' }}>{err}</div>}
      <button onClick={submit} disabled={busy} style={{ width: '100%', padding: '15px', fontSize: 16, fontWeight: 600, color: '#fff', background: G, border: 'none', borderRadius: 12, cursor: 'pointer', opacity: busy ? .6 : 1 }}>
        {busy ? 'Ingresando…' : 'Ingresar'}
      </button>
    </div>
  );
}

// Lentes por ROL: cada quien ve sus accesos. El dueño ve todo; el vendedor su
// cartera + pasar pedido; el contador cobranzas; el operador stock/depósito.
function lentesFor(role, L, fmt) {
  const cob = { k: 'cobranzas', view: 'cobranzas', icon: 'cash', label: 'Cobranzas', q: '¿Quiénes me deben y cuánto es mi deuda vencida?', metric: L.deuda_vencida_cant ? fmt(L.deuda_vencida_monto) : 'Al día', hint: L.deuda_vencida_cant ? L.deuda_vencida_cant + ' vencidas' : 'sin vencidos' };
  const stock = { k: 'stock', view: 'stock', icon: 'box', label: 'Stock', q: '¿Qué productos tengo en cero o bajo el mínimo?', metric: L.stock_critico ? String(L.stock_critico) : 'OK', hint: L.stock_critico ? 'para reponer' : 'en orden' };
  const clientes = { k: 'clientes', view: 'clientes', icon: 'users', label: 'Clientes', q: '¿Qué clientes se enfriaron y cuáles son mis mejores clientes?', metric: String(L.clientes_total || 0), hint: (L.clientes_frios || 0) + ' fríos' };
  const ventas = { k: 'ventas', view: 'ventas', icon: 'chart', label: 'Ventas', q: '¿Cómo vengo de ventas este mes y cuáles son mis más vendidos?', metric: L.ventas_mes ? fmt(L.ventas_mes) : '—', hint: 'este mes' };
  if (role === 'vendedor') return [
    { k: 'cartera', view: 'clientes', icon: 'users', label: 'Mi cartera', q: '¿Qué clientes tengo y cuáles se enfriaron?', metric: String(L.clientes_total || 0), hint: 'clientes' },
    { k: 'visitar', view: 'clientes', icon: 'alert', label: 'Para visitar', q: '¿A qué clientes de mi cartera debería visitar o llamar hoy?', metric: String(L.clientes_frios || 0), hint: 'sin comprar' },
    { k: 'misventas', view: 'ventas', icon: 'chart', label: 'Mis ventas', q: '¿Cómo vengo de ventas este mes y qué vendí más?', metric: L.ventas_mes ? fmt(L.ventas_mes) : '—', hint: 'este mes' },
    { k: 'pedido', icon: 'cart', label: 'Pasar pedido', link: '/vendedor', hint: 'nuevo pedido' },
  ];
  if (role === 'contador') return [cob,
    { k: 'venc', view: 'cobranzas', icon: 'alert', label: 'Vencimientos', q: '¿Qué facturas vencen esta semana?', metric: String(L.deuda_vencida_cant || 0), hint: 'vencidas' },
    ventas, clientes];
  if (role === 'operador') return [stock,
    { k: 'pedidos', icon: 'clipboard', label: 'Pedidos', q: '¿Qué pedidos tengo pendientes de preparar?', hint: 'a preparar' },
    { k: 'repo', view: 'stock', icon: 'box', label: 'Reposición', q: '¿Qué productos debería reponer según su ritmo de venta?', metric: L.stock_critico ? String(L.stock_critico) : 'OK', hint: 'a reponer' }];
  return [cob, stock, clientes, ventas];
}

// ── Pantallas de DATOS (filas tipo Shopify) ────────────────────────────────────
function Empty({ t }) { return <div style={{ color: '#8a8a86', fontSize: 14, textAlign: 'center', padding: '32px 16px', lineHeight: 1.5 }}>{t}</div>; }
function DataSkeleton() {
  return <div>{[0, 1, 2, 3, 4].map(i => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0', borderTop: i ? '0.5px solid #f0f0ee' : 'none' }}><span className="sk" style={{ width: '45%', height: 13 }} /><span className="sk" style={{ width: 54, height: 13 }} /></div>)}</div>;
}
function DRow({ i, left, sub, right, rc, dot }) {
  return <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 0', borderTop: i ? '0.5px solid #f0f0ee' : 'none' }}>
    {dot && <span style={{ width: 8, height: 8, borderRadius: '50%', background: dot, flexShrink: 0 }} />}
    <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 14.5, fontWeight: 500, color: '#1a1a18', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{left}</div>{sub && <div style={{ fontSize: 12.5, color: '#8a8a86' }}>{sub}</div>}</div>
    {right != null && <div style={{ fontSize: 14, fontWeight: 500, color: rc || '#1a1a18', whiteSpace: 'nowrap' }}>{right}</div>}
  </div>;
}
function DataBody({ view, d, fmt }) {
  if (view === 'clientes') {
    if (!d.items.length) return <Empty t="Todavía no hay clientes cargados." />;
    return <div>{d.items.map((c, i) => <DRow key={i} i={i} left={c.nombre} sub={c.ciudad} dot={c.frio ? '#b9770e' : '#1a8a3c'} right={c.deuda > 0 ? fmt(c.deuda) : (c.dias == null ? 'nunca compró' : 'hace ' + c.dias + 'd')} rc={c.deuda > 0 ? '#c0392b' : '#8a8a86'} />)}</div>;
  }
  if (view === 'cobranzas') {
    if (d.vacio) return <Empty t="La facturación todavía no está activa, así que no hay cuentas por cobrar registradas." />;
    if (!d.items.length) return <Empty t="Sin deuda — la cartera está al día." />;
    return <div><div style={{ background: '#fbecec', borderRadius: 12, padding: '12px 14px', marginBottom: 12 }}><div style={{ fontSize: 12.5, color: '#8a8a86' }}>Deuda total</div><div style={{ fontSize: 22, fontWeight: 600, color: '#c0392b' }}>{fmt(d.total_deuda)}</div></div>{d.items.map((x, i) => <DRow key={i} i={i} left={x.cliente} sub={x.vencido > 0 ? fmt(x.vencido) + ' vencido' : null} right={fmt(x.deuda)} rc="#c0392b" />)}</div>;
  }
  if (view === 'stock') {
    if (!d.items.length) return <Empty t={'Todo en orden — ningún producto bajo el mínimo. ' + d.total_catalogo + ' productos en catálogo.'} />;
    return <div>{d.items.map((p, i) => <DRow key={i} i={i} left={p.nombre} dot={p.cero ? '#c0392b' : '#b9770e'} right={'stock ' + p.stock + ' / min ' + p.minimo} rc={p.cero ? '#c0392b' : '#b9770e'} />)}</div>;
  }
  if (view === 'ventas') {
    const maxM = Math.max(1, ...(d.mensual || []).map(m => m.monto));
    return <div>
      <div style={{ background: '#eaf5ef', borderRadius: 12, padding: '12px 14px', marginBottom: 14 }}><div style={{ fontSize: 12.5, color: '#8a8a86' }}>Ventas de este mes</div><div style={{ fontSize: 22, fontWeight: 600 }}>{fmt(d.total_mes)}</div></div>
      <div style={{ fontSize: 12, fontWeight: 600, color: '#8a8a86', letterSpacing: .2, marginBottom: 6 }}>POR MES</div>
      {(d.mensual || []).map((m, i) => <div key={i} style={{ padding: '7px 0', borderTop: i ? '0.5px solid #f0f0ee' : 'none' }}><div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, marginBottom: 4 }}><span>{m.mes}</span><span style={{ fontWeight: 500 }}>{fmt(m.monto)}</span></div><div style={{ height: 5, borderRadius: 3, background: '#edece9' }}><div style={{ width: Math.round(m.monto / maxM * 100) + '%', height: '100%', borderRadius: 3, background: G }} /></div></div>)}
      {(d.top || []).length > 0 && <><div style={{ fontSize: 12, fontWeight: 600, color: '#8a8a86', letterSpacing: .2, margin: '16px 0 6px' }}>MÁS VENDIDOS</div>{d.top.map((p, i) => <DRow key={i} i={i} left={p.producto} right={fmt(p.monto)} />)}</>}
    </div>;
  }
  return null;
}

// ── Banner "Instalar app" — MISMO diseño que el e-commerce (/pedidos): franja
// verde arriba + modal de pasos en iPhone. Genérico por-org (marca de la org).
function InstallBanner({ brandNombre }) {
  const [deferred, setDeferred] = useState(() => { try { return window.__pwaInstallEvt || null; } catch { return null; } });
  const [iosHelp, setIosHelp] = useState(false);
  const [dismissed, setDismissed] = useState(() => { try { return localStorage.getItem('pazque-movil-install-dismissed') === '1'; } catch { return false; } });
  const ios = isIOS();
  useEffect(() => {
    const onPrompt = e => { e.preventDefault(); setDeferred(e); };
    const onInstalled = () => { setDeferred(null); setDismissed(true); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled); };
  }, []);
  const cerrar = () => { setDismissed(true); try { localStorage.setItem('pazque-movil-install-dismissed', '1'); } catch { /* */ } };
  const instalar = async () => { if (deferred) { deferred.prompt(); try { await deferred.userChoice; } catch { /* */ } setDeferred(null); cerrar(); } else if (ios) setIosHelp(true); };
  if (inStandalone() || dismissed) return null;
  if (!deferred && !ios) return null; // en desktop no se anuncia la app (igual que el portal)
  const marca = brandNombre ? 'de ' + brandNombre : '';
  return (
    <>
      <div style={{ background: '#f0fdf4', borderBottom: '1px solid #bbf7d0', padding: '8px 16px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, fontFamily: SANS }}>
        <span style={{ fontSize: 13, color: '#166534', fontWeight: 500, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Ic n="install" s={16} c="#166534" /> Instalá la app {marca} en tu celular
        </span>
        <button onClick={instalar} style={{ fontSize: 12, fontWeight: 700, color: '#fff', background: G, border: 'none', borderRadius: 7, padding: '5px 14px', cursor: 'pointer', fontFamily: SANS, flexShrink: 0 }}>Instalar</button>
        <button onClick={cerrar} aria-label="Cerrar" style={{ fontSize: 18, lineHeight: 1, color: '#6a6a68', background: 'transparent', border: 'none', cursor: 'pointer', padding: '0 4px', flexShrink: 0 }}>×</button>
      </div>
      {iosHelp && (
        <div onClick={() => setIosHelp(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 9999, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', fontFamily: SANS }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: '16px 16px 0 0', padding: '24px 22px 32px', width: '100%', maxWidth: 460, boxShadow: '0 -8px 40px rgba(0,0,0,.2)' }}>
            <div style={{ fontSize: 17, fontWeight: 700, color: '#1a1a18', marginBottom: 14 }}>Instalar la app en tu iPhone</div>
            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 14, color: '#3a3a32', lineHeight: 1.9 }}>
              <li>Tocá el botón <strong>Compartir</strong> <span style={{ display: 'inline-flex', verticalAlign: 'middle' }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#166534" strokeWidth="2"><path d="M12 16V4M8 8l4-4 4 4" /><path d="M5 12v7a1 1 0 001 1h12a1 1 0 001-1v-7" /></svg></span> (abajo, en Safari)</li>
              <li>Deslizá y elegí <strong>"Agregar a inicio"</strong></li>
              <li>Tocá <strong>"Agregar"</strong> arriba a la derecha</li>
            </ol>
            <button onClick={() => setIosHelp(false)} style={{ marginTop: 22, width: '100%', padding: '12px 0', background: G, color: '#fff', border: 'none', borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: SANS }}>Entendido</button>
          </div>
        </div>
      )}
    </>
  );
}

function AsistentePage({ injectedSession, onExit } = {}) {
  const [session, setSession] = useState(() => injectedSession || loadSession());
  // En la app única la sesión la maneja el shell: al expirar (401) salimos vía onExit;
  // en modo standalone (/asistente) seguimos mostrando el login propio.
  const exit = useCallback(() => { if (onExit) onExit(); else setSession(null); }, [onExit]);
  const [home, setHome] = useState(null);
  const [view, setView] = useState('home'); // 'home' | 'chat'
  const token = tokenOf(session);
  const chatKey = 'pazque-asistente-chat:' + (session?.email || 'anon');
  const [msgs, setMsgs] = useState(() => { try { const s = localStorage.getItem('pazque-asistente-chat:' + (loadSession()?.email || 'anon')); return s ? JSON.parse(s) : []; } catch { return []; } });
  const [input, setInput] = useState(''); const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [dataView, setDataView] = useState(null); const [data, setData] = useState(null); const [dataBusy, setDataBusy] = useState(false);
  const [speak, setSpeak] = useState(() => { try { return localStorage.getItem('pazque-asistente-voz') === '1'; } catch { return false; } });
  // Push proactivo: 'idle' (ofrecer) | 'on' (suscripto) | 'denied' | 'busy' | 'err' | null (no soportado/ya resuelto)
  const [push, setPush] = useState(() => {
    if (!PUSH_SUPPORTED) return null;
    try { if (Notification.permission === 'denied') return 'denied'; if (localStorage.getItem('pazque-asistente-push') === '1') return 'on'; } catch { /* */ }
    return Notification.permission === 'granted' ? 'idle' : 'idle';
  });
  // Marca de la org (nombre) para el banner de instalar — "Instalá la app de <marca>".
  const [brandName, setBrandName] = useState('');
  // Pasar pedido (admin): selector de clientes de la org → reusa PedidoCliente.
  const [clientes, setClientes] = useState(null);
  const [cliQuery, setCliQuery] = useState('');
  const [pedidoCliente, setPedidoCliente] = useState(null);
  const endRef = useRef(null); const recRef = useRef(null);
  const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  const TTS = typeof window !== 'undefined' && 'speechSynthesis' in window;
  // Leer la respuesta en voz (manos-libres). Saca el markdown antes de hablar.
  const readAloud = (t) => { try { const plain = String(t).replace(/\[[^\]]*\]/g, '').replace(/[*#`>_|]/g, '').replace(/\n+/g, '. ').replace(/\s+/g, ' ').trim(); if (!plain) return; window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(plain); u.lang = 'es-AR'; u.rate = 1.05; window.speechSynthesis.speak(u); } catch { /* */ } };
  const toggleSpeak = () => { setSpeak(v => { const nv = !v; try { localStorage.setItem('pazque-asistente-voz', nv ? '1' : '0'); } catch { /* */ } if (!nv && TTS) { try { window.speechSynthesis.cancel(); } catch { /* */ } } return nv; }); };

  const loadHome = useCallback(async () => {
    if (!token) return;
    try {
      const r = await fetch('/api/copilot?action=home', { headers: { Authorization: 'Bearer ' + token } });
      if (r.status === 401) { exit(); return; }
      const d = await r.json(); if (r.ok) setHome(d);
    } catch { /* red */ }
  }, [token, exit]);
  useEffect(() => { loadHome(); }, [loadHome]);
  // Nombre de la marca (del manifest por-org) para el banner de instalar.
  useEffect(() => {
    let org = session?.org || session?.orgId;
    try { if (!org) org = new URLSearchParams(window.location.search).get('org'); } catch { /* */ }
    if (!org) return undefined;
    let cancel = false;
    fetch('/api/manifest?app=movil&org=' + encodeURIComponent(org)).then(r => r.json())
      .then(m => { if (!cancel && m?.name && !/^pazque$/i.test(m.name)) setBrandName(m.name); }).catch(() => {});
    return () => { cancel = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Carga perezosa de los clientes de la org para el selector de "Nuevo pedido".
  const loadClientes = useCallback(async () => {
    if (!token) return;
    try {
      const r = await fetch('/api/vendedor?action=clients', { headers: { Authorization: 'Bearer ' + token } });
      if (r.status === 401) { exit(); return; }
      const d = await r.json(); if (r.ok) setClientes(Array.isArray(d.clients) ? d.clients : []);
      else setClientes([]);
    } catch { setClientes([]); }
  }, [token, exit]);
  const openPedido = () => { setView('pedido'); if (clientes == null) loadClientes(); };
  useEffect(() => { try { localStorage.setItem(chatKey, JSON.stringify(msgs.slice(-40))); } catch { /* storage */ } }, [msgs, chatKey]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, view]);

  const send = async (txt) => {
    const text = (txt || input).trim(); if (!text || busy) return;
    setInput(''); const base = [...msgs, { r: 'u', t: text }]; setMsgs(base); setBusy(true);
    let started = false, acc = '';
    const paint = () => setMsgs(p => { if (!started) { started = true; return [...p, { r: 'a', t: acc }]; } const q = p.slice(); q[q.length - 1] = { r: 'a', t: acc }; return q; });
    const fail = m => setMsgs(p => { if (!started) return [...p, { r: 'a', t: m }]; const q = p.slice(); q[q.length - 1] = { r: 'a', t: m }; return q; });
    try {
      const r = await fetch('/api/copilot', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ messages: base.map(m => ({ role: m.r === 'u' ? 'user' : 'assistant', content: m.t })), stream: true }) });
      if (r.status === 401) { fail('Tu sesión expiró. Volvé a ingresar.'); setBusy(false); setTimeout(() => exit(), 1200); return; }
      if (!r.ok || !r.body) { fail('No me pude conectar. Probá de nuevo.'); setBusy(false); return; }
      const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '', err = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n\n')) >= 0) {
          const dl = buf.slice(0, nl).split('\n').find(l => l.startsWith('data:')); buf = buf.slice(nl + 2);
          if (!dl) continue;
          let j; try { j = JSON.parse(dl.slice(5).trim()); } catch { continue; }
          if (j.delta) { acc += j.delta; paint(); } else if (j.error) { err = j.error; }
        }
      }
      if (!acc) fail(err ? 'No me pude conectar. Probá de nuevo.' : 'No pude procesar la respuesta.');
      else { const clean = acc.replace(/\[EXCEL:[\s\S]*?\]/g, '_(para exportar a Excel, usá Pazque en la computadora)_').replace(/\[ACCION:[\s\S]*?\]/g, '').trim();
        setMsgs(p => { const q = p.slice(); q[q.length - 1] = { r: 'a', t: clean || 'No pude procesar la respuesta.' }; return q; });
        if (speak && TTS && clean) readAloud(clean); }
    } catch { fail('Error de conexión. Verificá tu internet.'); }
    finally { setBusy(false); }
  };
  const openChat = (q) => { setView('chat'); if (q) setTimeout(() => send(q), 60); };
  // Abre una PANTALLA DE DATOS (data-first). La IA queda como ayudante aparte.
  const openData = async (v) => {
    setDataView(v); setData(null); setDataBusy(true); setView('data');
    try { const r = await fetch('/api/copilot?action=data&view=' + v, { headers: { Authorization: 'Bearer ' + token } });
      if (r.status === 401) { exit(); return; } const d = await r.json(); if (r.ok) setData(d); }
    catch { /* red */ } finally { setDataBusy(false); }
  };
  // Voz: dictado por Web Speech API (español rioplatense). Al terminar, envía solo.
  const toggleVoice = () => {
    if (!SR) return;
    if (listening) { try { recRef.current && recRef.current.stop(); } catch { /* */ } setListening(false); return; }
    try {
      const rec = new SR(); recRef.current = rec;
      rec.lang = 'es-AR'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
      let fin = '';
      rec.onresult = (e) => { let t = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const tr = e.results[i][0].transcript; t += tr; if (e.results[i].isFinal) fin += tr; } setInput(fin || t); };
      rec.onerror = () => setListening(false);
      rec.onend = () => { setListening(false); const txt = fin.trim(); if (txt) send(txt); };
      setListening(true); rec.start();
    } catch { setListening(false); }
  };

  // Activar avisos: pide permiso, se suscribe a Web Push y guarda la suscripción
  // (el backend deriva org+rol del token → cron-asistente-push le empuja lo del día).
  const enablePush = async () => {
    if (!PUSH_SUPPORTED || !token) return;
    setPush('busy');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setPush(perm === 'denied' ? 'denied' : 'idle'); return; }
      const reg = await navigator.serviceWorker.ready;
      const kr = await fetch('/api/push?action=vapid-key');
      if (!kr.ok) { setPush('err'); return; }
      const { publicKey } = await kr.json();
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(publicKey) });
      const sr = await fetch('/api/push?action=subscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ subscription: sub.toJSON ? sub.toJSON() : sub }),
      });
      if (!sr.ok) { setPush('err'); return; }
      try { localStorage.setItem('pazque-asistente-push', '1'); } catch { /* */ }
      setPush('on');
    } catch { setPush('err'); }
  };

  if (!session) return (<><style>{CSS}</style><Login onLogin={s => { setSession(s); }} /></>);

  const S = {
    page: { minHeight: '100dvh', background: '#f4f4f1', fontFamily: SANS, color: '#1a1a18', maxWidth: 520, margin: '0 auto', display: 'flex', flexDirection: 'column' },
    head: { display: 'flex', alignItems: 'center', gap: 11, padding: 'max(16px, env(safe-area-inset-top)) 16px 12px' },
    av: { width: 40, height: 40, borderRadius: '50%', background: G, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600, fontSize: 17, flexShrink: 0 },
    card: { background: '#fff', borderRadius: 16, margin: '0 16px 14px', padding: '14px 16px', border: '0.5px solid #ececea' },
  };
  const nombre = home?.nombre || (session.email || '').split('@')[0];
  const L = home?.lentes || {};
  const fmt = n => '$' + Number(n || 0).toLocaleString('es-UY');
  const role = home?.role || session.role || '';
  const isAdmin = role === 'admin';

  // Barra inferior (criterio Shopify): Inicio · [por rol] · Clientes · Pazque AI.
  const navItems = () => {
    const inicio = { key: 'inicio', label: 'Inicio', icon: 'home', on: () => setView('home') };
    const clientes = { key: 'clientes', label: 'Clientes', icon: 'users', on: () => openData('clientes') };
    const ai = { key: 'ai', label: 'Pazque AI', icon: 'spark', on: () => openChat() };
    let mid;
    if (isAdmin) mid = { key: 'pedidos', label: 'Pedidos', icon: 'receipt', on: openPedido };
    else if (role === 'contador') mid = { key: 'cobranzas', label: 'Cobranzas', icon: 'cash', on: () => openData('cobranzas') };
    else if (role === 'operador') mid = { key: 'stock', label: 'Stock', icon: 'box', on: () => openData('stock') };
    else mid = { key: 'ventas', label: 'Ventas', icon: 'chart', on: () => openData('ventas') };
    return [inicio, mid, clientes, ai];
  };
  const activeNav = view === 'home' ? 'inicio' : view === 'chat' ? 'ai' : view === 'pedido' ? 'pedidos' : (view === 'data' ? dataView : '');
  const BottomNav = () => (
    <div style={{ display: 'flex', borderTop: '0.5px solid #ececea', background: '#fff', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      {navItems().map(it => { const act = it.key === activeNav; return (
        <button key={it.key} onClick={it.on} aria-label={it.label} style={{ flex: 1, background: 'none', border: 'none', cursor: 'pointer', padding: '9px 0 10px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, fontFamily: SANS }}>
          <Ic n={it.icon} s={21} c={act ? G : '#b4b4b2'} />
          <span style={{ fontSize: 10.5, color: act ? G : '#8a8a86' }}>{it.label}</span>
        </button>
      ); })}
    </div>
  );

  // ── Vista CHAT ──────────────────────────────────────────────────────────────
  if (view === 'chat') {
    return (
      <>
        <style>{CSS}</style>
        <div style={{ ...S.page, height: '100dvh' }}>
          <div style={{ ...S.head, borderBottom: '0.5px solid #ececea', paddingBottom: 12 }}>
            <button onClick={() => { if (TTS) { try { window.speechSynthesis.cancel(); } catch { /* */ } } setView('home'); }} aria-label="Volver" style={{ background: 'none', border: 'none', color: G, cursor: 'pointer', padding: 4, lineHeight: 1 }}><Ic n="back" s={22} c={G} /></button>
            <div style={{ fontWeight: 600, fontSize: 16, flex: 1 }}>Pazque AI</div>
            {TTS && <button onClick={toggleSpeak} aria-label={speak ? 'Silenciar' : 'Leer en voz alta'} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}>{speak ? <Ic n="vol" s={19} c={G} /> : <Ic n="voloff" s={19} c="#b4b4b2" />}</button>}
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '14px 16px 6px', display: 'flex', flexDirection: 'column', gap: 11 }}>
            {msgs.length === 0 && <div style={{ color: '#9a9a98', fontSize: 14, textAlign: 'center', marginTop: 20 }}>Preguntame lo que necesites de tu negocio.</div>}
            {msgs.map((m, i) => (
              <div key={i} style={{ alignSelf: m.r === 'u' ? 'flex-end' : 'flex-start', maxWidth: '88%' }}>
                <div className={m.r === 'a' ? 'pz-md' : ''} style={{ padding: '11px 14px', borderRadius: m.r === 'u' ? '18px 18px 5px 18px' : '5px 18px 18px 18px', background: m.r === 'u' ? G : '#fff', color: m.r === 'u' ? '#fff' : '#1a1a18', fontSize: 15, lineHeight: 1.55, border: m.r === 'a' ? '0.5px solid #ececea' : 'none', whiteSpace: m.r === 'u' ? 'pre-wrap' : 'normal', wordBreak: 'break-word' }}
                  {...(m.r === 'a' ? { dangerouslySetInnerHTML: { __html: md(m.t) } } : {})}>{m.r === 'a' ? undefined : m.t}</div>
              </div>
            ))}
            {busy && (msgs.length === 0 || msgs[msgs.length - 1].r !== 'a') && <div style={{ alignSelf: 'flex-start', padding: '12px 16px', background: '#fff', borderRadius: '5px 18px 18px 18px', border: '0.5px solid #ececea', display: 'flex', gap: 5 }}>
              {[0, 1, 2].map(j => <span key={j} style={{ width: 7, height: 7, borderRadius: '50%', background: '#b4b4b2', animation: `pzb 1.2s ${j * 0.2}s infinite` }} />)}</div>}
            <div ref={endRef} />
          </div>
          <div style={{ display: 'flex', gap: 9, padding: '10px 14px calc(14px + env(safe-area-inset-bottom))', borderTop: '0.5px solid #ececea', background: '#f4f4f1', alignItems: 'center' }}>
            <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} placeholder={listening ? 'Escuchando…' : 'Preguntá a Pazque AI…'}
              style={{ flex: 1, padding: '12px 15px', fontSize: 16, border: '0.5px solid #e2e2de', borderRadius: 22, outline: 'none', background: '#fff' }} />
            {SR && <button onClick={toggleVoice} aria-label={listening ? 'Detener dictado' : 'Dictar'} style={{ width: 44, height: 44, borderRadius: '50%', background: listening ? '#c0392b' : '#fff', border: '0.5px solid #e2e2de', cursor: 'pointer', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{listening ? <Ic n="stop" s={16} c="#fff" /> : <Ic n="mic" s={18} c={G} />}</button>}
            <button onClick={() => send()} disabled={busy} aria-label="Enviar" style={{ width: 44, height: 44, borderRadius: '50%', background: G, border: 'none', cursor: 'pointer', flexShrink: 0, opacity: busy ? .5 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Ic n="up" s={20} c="#fff" /></button>
          </div>
        </div>
      </>
    );
  }

  // ── Vista DATOS (data-first; la IA queda como ayudante abajo, no el único camino) ──
  if (view === 'data') {
    const askQ = { clientes: 'Analizá mis clientes: a quién priorizar y por qué.', cobranzas: '¿A quién le cobro primero y cómo lo encaro?', stock: '¿Qué conviene reponer y cuánto, según el ritmo de venta?', ventas: '¿Cómo vengo de ventas y qué puedo mejorar?' }[dataView] || '';
    return (
      <>
        <style>{CSS}</style>
        <div style={{ ...S.page, height: '100dvh' }}>
          <div style={{ ...S.head, borderBottom: '0.5px solid #ececea', paddingBottom: 12 }}>
            <button onClick={() => setView('home')} aria-label="Volver" style={{ background: 'none', border: 'none', color: G, cursor: 'pointer', padding: 4 }}><Ic n="back" s={22} c={G} /></button>
            <div style={{ fontWeight: 600, fontSize: 16, flex: 1 }}>{data?.titulo || ' '}</div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
            {dataBusy || !data ? <DataSkeleton /> : <DataBody view={dataView} d={data} fmt={fmt} />}
          </div>
          <div style={{ padding: '10px 16px 12px', borderTop: '0.5px solid #ececea' }}>
            <button onClick={() => openChat(askQ)} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, background: '#eaf5ef', color: G, border: 'none', borderRadius: 22, padding: 12, fontSize: 14.5, fontWeight: 600, cursor: 'pointer', fontFamily: SANS }}>
              <Ic n="spark" s={16} c={G} /> Preguntale a Pazque AI
            </button>
          </div>
          <BottomNav />
        </div>
      </>
    );
  }

  // ── Vista PEDIDO (admin pasa pedidos: elige cliente → flujo real del vendedor) ──
  if (view === 'pedido') {
    if (pedidoCliente) {
      return (
        <>
          <style>{CSS}</style>
          <Suspense fallback={<div style={{ minHeight: '100dvh', background: '#f4f4f1', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ width: 28, height: 28, border: '3px solid ' + G, borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin .8s linear infinite' }} /><style>{'@keyframes spin{to{transform:rotate(360deg)}}'}</style></div>}>
            <PedidoCliente session={session} cliente={pedidoCliente} onBack={() => setPedidoCliente(null)} />
          </Suspense>
        </>
      );
    }
    const q = cliQuery.trim().toLowerCase();
    const list = (clientes || []).filter(c => !q || [c.name, c.codigo, c.ciudad].some(f => String(f || '').toLowerCase().includes(q)));
    return (
      <>
        <style>{CSS}</style>
        <div style={{ ...S.page, height: '100dvh' }}>
          <div style={{ ...S.head, borderBottom: '0.5px solid #ececea', paddingBottom: 12 }}>
            <div style={{ fontWeight: 600, fontSize: 16, flex: 1 }}>Nuevo pedido</div>
          </div>
          <div style={{ padding: '12px 16px 0' }}>
            <div style={{ fontSize: 13, color: '#8a8a86', marginBottom: 10 }}>Elegí el cliente para armar el pedido.</div>
            <div style={{ position: 'relative' }}>
              <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', display: 'flex' }}><Ic n="search" s={17} c="#b4b4b2" /></span>
              <input value={cliQuery} onChange={e => setCliQuery(e.target.value)} placeholder="Buscar cliente…" style={{ width: '100%', padding: '11px 12px 11px 38px', fontSize: 16, border: '0.5px solid #e2e2de', borderRadius: 12, outline: 'none', background: '#fff' }} />
            </div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px 16px 12px' }}>
            {clientes == null ? <DataSkeleton />
              : list.length === 0 ? <Empty t={q ? 'Ningún cliente coincide con la búsqueda.' : 'Todavía no hay clientes cargados.'} />
              : list.map((c, i) => (
                <div key={c.id} onClick={() => setPedidoCliente(c)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 0', borderTop: i ? '0.5px solid #f0f0ee' : 'none', cursor: 'pointer' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14.5, fontWeight: 500, color: '#1a1a18', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</div>
                    {(c.ciudad || c.codigo) && <div style={{ fontSize: 12.5, color: '#8a8a86' }}>{[c.codigo, c.ciudad].filter(Boolean).join(' · ')}</div>}
                  </div>
                  <Ic n="chevron" s={16} c="#c3c3c0" />
                </div>
              ))}
          </div>
          <BottomNav />
        </div>
      </>
    );
  }

  // ── Vista HOME (rediseño nivel Shopify: densa, accionable, barra inferior) ──────
  const tono = t => t === 'alert' ? '#c0392b' : t === 'warn' ? '#b9770e' : '#1a8a3c';
  const serie = home?.ventas_mensual || [];
  const maxSerie = Math.max(1, ...serie.map(m => m.monto));
  const delta = home?.ventas_delta_pct;
  const pedidos = home?.ultimos_pedidos || [];
  const tiles = lentesFor(role, L, fmt).filter(l => !l.link && !(isAdmin && l.k === 'ventas'));
  return (
    <>
      <style>{CSS}</style>
      <div style={{ ...S.page, height: '100dvh' }}>
        <InstallBanner brandNombre={brandName} />
        <div style={{ ...S.head, paddingBottom: 12, borderBottom: '0.5px solid #ececea' }}>
          <div style={S.av}>{(nombre[0] || 'P').toUpperCase()}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 16.5 }}>Hola, {nombre}</div>
            <div style={{ fontSize: 12.5, color: '#6a6a68', textTransform: 'capitalize' }}>{role || ''}</div>
          </div>
          {onExit && <button onClick={exit} style={{ background: 'none', border: '0.5px solid #e2e2de', borderRadius: 16, padding: '6px 13px', fontSize: 12.5, color: '#6a6a68', cursor: 'pointer', fontFamily: SANS, flexShrink: 0 }}>Salir</button>}
        </div>

        <div style={{ flex: 1, overflowY: 'auto' }}>
          <div style={{ ...S.card, marginTop: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: '#8a8a86', letterSpacing: .2, marginBottom: 10 }}>
              <Ic n="spark" s={14} c={G} /> Para atender hoy
            </div>
            {!home ? <div><div className="sk" style={{ width: '70%', height: 13, marginBottom: 9 }} /><div className="sk" style={{ width: '45%', height: 13 }} /></div>
              : (home.briefing || []).length === 0 ? <div style={{ color: '#1a8a3c', fontSize: 14 }}>Todo en orden por ahora.</div>
              : home.briefing.map((b, i) => (
                <div key={i} onClick={() => openChat('Contame más sobre: ' + b.texto)} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '8px 0', borderTop: i ? '0.5px solid #f0f0ee' : 'none', cursor: 'pointer' }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: tono(b.tono), flexShrink: 0 }} />
                  <span style={{ fontSize: 14.5, flex: 1 }} dangerouslySetInnerHTML={{ __html: md(b.texto).replace(/^<p>|<\/p>$/g, '') }} />
                  <Ic n="chevron" s={16} c="#c3c3c0" />
                </div>
              ))}
          </div>

          {(push === 'idle' || push === 'busy' || push === 'err') && (
            <div style={{ ...S.card, display: 'flex', alignItems: 'center', gap: 12 }}>
              <Ic n="spark" s={18} c={G} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>Avisos en el celular</div>
                <div style={{ fontSize: 12, color: '#8a8a86', marginTop: 1 }}>{push === 'err' ? 'No se pudo activar. Probá de nuevo.' : 'Te empujo lo importante del día.'}</div>
              </div>
              <button onClick={enablePush} disabled={push === 'busy'} style={{ background: G, color: '#fff', border: 'none', borderRadius: 18, padding: '8px 15px', fontSize: 13, fontWeight: 600, cursor: push === 'busy' ? 'default' : 'pointer', opacity: push === 'busy' ? .5 : 1, fontFamily: SANS, flexShrink: 0 }}>{push === 'busy' ? 'Activando…' : 'Activar'}</button>
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, padding: '0 16px 14px' }}>
            {isAdmin && (
              <button onClick={openPedido} style={{ flex: 1, background: G, color: '#fff', border: 'none', borderRadius: 14, padding: 13, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, cursor: 'pointer', fontFamily: SANS }}>
                <Ic n="plus" s={21} c="#fff" /><span style={{ fontSize: 13, fontWeight: 600 }}>Nuevo pedido</span>
              </button>
            )}
            <button onClick={() => openChat()} style={{ flex: 1, background: '#fff', color: '#1a1a18', border: '0.5px solid #ececea', borderRadius: 14, padding: 13, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, cursor: 'pointer', fontFamily: SANS }}>
              <Ic n="spark" s={21} c={G} /><span style={{ fontSize: 13, fontWeight: 600 }}>Preguntar a Pazque AI</span>
            </button>
          </div>

          {isAdmin && (
            <div style={S.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                <span style={{ fontSize: 12, color: '#8a8a86' }}>Ventas del mes</span>
                {home && delta != null && <span style={{ fontSize: 12, color: delta >= 0 ? '#1a8a3c' : '#c0392b' }}>{delta >= 0 ? '+' : ''}{delta}% vs. mes pasado</span>}
              </div>
              <div style={{ fontSize: 24, fontWeight: 600, lineHeight: 1, marginBottom: 12 }}>{home ? fmt(L.ventas_mes) : <span className="sk" style={{ display: 'inline-block', width: 120, height: 22 }} />}</div>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 56 }}>
                {(serie.length ? serie : [0, 1, 2, 3, 4, 5].map(() => ({ mes: '', monto: 0 }))).map((m, i) => { const last = i === serie.length - 1; const h = Math.round(m.monto / maxSerie * 44) + 2; return (
                  <div key={i} onClick={() => openData('ventas')} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                    <div style={{ width: '100%', height: h, background: last ? G : '#dcdcd8', borderRadius: 4 }} />
                    <span style={{ fontSize: 10, color: last ? G : '#b4b4b2' }}>{m.mes ? mesCorto(m.mes) : ''}</span>
                  </div>
                ); })}
              </div>
            </div>
          )}

          {isAdmin && (
            <div style={S.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
                <span style={{ fontSize: 12, color: '#8a8a86' }}>Últimos pedidos</span>
                <span onClick={openPedido} style={{ fontSize: 12, color: G, cursor: 'pointer' }}>Nuevo</span>
              </div>
              {!home ? <DataSkeleton />
                : pedidos.length === 0 ? <div style={{ fontSize: 13.5, color: '#8a8a86', padding: '10px 0' }}>Todavía no hay pedidos.</div>
                : pedidos.map((p, i) => { const em = estadoPedido(p.estado); return (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '9px 0', borderTop: i ? '0.5px solid #f0f0ee' : 'none' }}>
                    <div style={{ minWidth: 0 }}><div style={{ fontSize: 13.5, color: '#1a1a18', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.cliente}</div><div style={{ fontSize: 11.5, color: '#b4b4b2' }}>{hace(p.fecha)}</div></div>
                    <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: 10 }}><div style={{ fontSize: 13.5, fontWeight: 500 }}>{fmt(p.monto)}</div><span style={{ fontSize: 11, color: em.c }}>{em.t}</span></div>
                  </div>
                ); })}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: '0 16px 16px' }}>
            {tiles.map(l => (
              <button key={l.k} onClick={() => l.view ? openData(l.view) : openChat(l.q)} style={{ textAlign: 'left', background: '#fff', border: '0.5px solid #ececea', borderRadius: 14, padding: '13px 14px', cursor: 'pointer', fontFamily: SANS }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#6a6a68' }}>{l.label}</span>
                  <Ic n={l.icon} s={17} c="#c3c3c0" />
                </div>
                {l.metric != null
                  ? <div style={{ fontSize: 21, fontWeight: 600, color: '#1a1a18', marginTop: 10, lineHeight: 1.1 }}>{home ? l.metric : <span className="sk" style={{ display: 'inline-block', width: 56, height: 19 }} />}</div>
                  : <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 6, color: G, fontSize: 14.5, fontWeight: 600 }}>Abrir <Ic n="chevron" s={15} c={G} /></div>}
                <div style={{ fontSize: 12, color: '#8a8a86', marginTop: 2 }}>{home ? l.hint : ''}</div>
              </button>
            ))}
          </div>
        </div>

        <BottomNav />
      </div>
    </>
  );
}

export default AsistentePage;
