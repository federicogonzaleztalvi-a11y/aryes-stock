// ── AsistentePage — "Pazque en el bolsillo" (Fase 1 del asistente móvil) ───────
// Superficie MÓVIL del dueño, separada del admin desktop pesado. No baja datos al
// navegador: la home la sirve GET /api/copilot?action=home (briefing + conteos,
// server-side) y el chat usa POST /api/copilot (tool-use en el backend, Fase 0).
// Reusa la sesión admin (localStorage 'aryes-session'); si no hay, login propio.
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { SB_URL, SKEY } from '../lib/constants.js';

const G = '#059669';
const SANS = "'Inter', system-ui, -apple-system, sans-serif";

function loadSession() { try { return JSON.parse(localStorage.getItem('aryes-session') || 'null'); } catch { return null; } }
function tokenOf(s) { return (s && s.access_token) || ''; }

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
`;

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

const LENTES = [
  { k: 'cobranzas', icon: '💰', label: 'Cobranzas', q: '¿Quiénes me deben y cuánto es mi deuda vencida?' },
  { k: 'stock', icon: '📦', label: 'Stock', q: '¿Qué productos tengo en cero o bajo el mínimo?' },
  { k: 'clientes', icon: '👥', label: 'Clientes', q: '¿Qué clientes se enfriaron y cuáles son mis mejores clientes?' },
  { k: 'ventas', icon: '📈', label: 'Ventas', q: '¿Cómo vengo de ventas este mes y cuáles son mis productos más vendidos?' },
];

function AsistentePage() {
  const [session, setSession] = useState(loadSession);
  const [home, setHome] = useState(null);
  const [view, setView] = useState('home'); // 'home' | 'chat'
  const token = tokenOf(session);
  const chatKey = 'pazque-asistente-chat:' + (session?.email || 'anon');
  const [msgs, setMsgs] = useState(() => { try { const s = localStorage.getItem('pazque-asistente-chat:' + (loadSession()?.email || 'anon')); return s ? JSON.parse(s) : []; } catch { return []; } });
  const [input, setInput] = useState(''); const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(() => { try { return localStorage.getItem('pazque-asistente-voz') === '1'; } catch { return false; } });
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
      if (r.status === 401) { setSession(null); return; }
      const d = await r.json(); if (r.ok) setHome(d);
    } catch { /* red */ }
  }, [token]);
  useEffect(() => { loadHome(); }, [loadHome]);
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
      if (r.status === 401) { fail('Tu sesión expiró. Volvé a ingresar.'); setBusy(false); setTimeout(() => setSession(null), 1200); return; }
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

  // ── Vista CHAT ──────────────────────────────────────────────────────────────
  if (view === 'chat') {
    return (
      <>
        <style>{CSS}</style>
        <div style={{ ...S.page, height: '100dvh' }}>
          <div style={{ ...S.head, borderBottom: '0.5px solid #ececea', paddingBottom: 12 }}>
            <button onClick={() => { if (TTS) { try { window.speechSynthesis.cancel(); } catch { /* */ } } setView('home'); }} aria-label="Volver" style={{ background: 'none', border: 'none', fontSize: 24, color: G, cursor: 'pointer', padding: 0, lineHeight: 1 }}>‹</button>
            <div style={{ fontWeight: 600, fontSize: 16, flex: 1 }}>Pazque AI</div>
            {TTS && <button onClick={toggleSpeak} aria-label={speak ? 'Silenciar' : 'Leer en voz alta'} style={{ background: 'none', border: 'none', fontSize: 19, cursor: 'pointer', color: speak ? G : '#b4b4b2', padding: 0 }}>{speak ? '🔊' : '🔇'}</button>}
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
            {SR && <button onClick={toggleVoice} aria-label={listening ? 'Detener dictado' : 'Dictar'} style={{ width: 44, height: 44, borderRadius: '50%', background: listening ? '#c0392b' : '#fff', color: listening ? '#fff' : G, border: '0.5px solid #e2e2de', fontSize: 18, cursor: 'pointer', flexShrink: 0 }}>{listening ? '■' : '🎤'}</button>}
            <button onClick={() => send()} disabled={busy} aria-label="Enviar" style={{ width: 44, height: 44, borderRadius: '50%', background: G, color: '#fff', border: 'none', fontSize: 20, cursor: 'pointer', flexShrink: 0, opacity: busy ? .5 : 1 }}>↑</button>
          </div>
        </div>
      </>
    );
  }

  // ── Vista HOME ────────────────────────────────────────────────────────────────
  const tono = t => t === 'alert' ? '#c0392b' : t === 'warn' ? '#b9770e' : '#1a8a3c';
  return (
    <>
      <style>{CSS}</style>
      <div style={S.page}>
        <div style={S.head}>
          <div style={S.av}>{(nombre[0] || 'P').toUpperCase()}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 17 }}>Hola {nombre}</div>
            <div style={{ fontSize: 12.5, color: '#6a6a68', textTransform: 'capitalize' }}>{home?.role || ''}</div>
          </div>
        </div>

        <div style={S.card}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: G, marginBottom: 10 }}>
            <span>✦</span> Pazque AI · para atender hoy
          </div>
          {!home ? <div style={{ color: '#9a9a98', fontSize: 14 }}>Mirando tu negocio…</div>
            : (home.briefing || []).length === 0 ? <div style={{ color: '#1a8a3c', fontSize: 14 }}>✓ Todo en orden por ahora.</div>
            : home.briefing.map((b, i) => (
              <div key={i} onClick={() => openChat('Contame más sobre: ' + b.texto)} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '8px 0', borderTop: i ? '0.5px solid #f0f0ee' : 'none', cursor: 'pointer' }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: tono(b.tono), flexShrink: 0 }} />
                <span style={{ fontSize: 14.5, flex: 1 }} dangerouslySetInnerHTML={{ __html: md(b.texto).replace(/^<p>|<\/p>$/g, '') }} />
                <span style={{ color: '#c3c3c0', fontSize: 18 }}>›</span>
              </div>
            ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: '0 16px 14px' }}>
          {LENTES.map(l => {
            const sub = l.k === 'cobranzas' ? (L.deuda_vencida_cant ? fmt(L.deuda_vencida_monto) + ' vencido' : 'al día')
              : l.k === 'stock' ? (L.stock_critico ? L.stock_critico + ' para reponer' : 'en orden')
              : l.k === 'clientes' ? ((L.clientes_activos || 0) + ' activos · ' + (L.clientes_frios || 0) + ' fríos')
              : (L.ventas_mes ? fmt(L.ventas_mes) + ' este mes' : 'este mes');
            return (
              <button key={l.k} onClick={() => openChat(l.q)} style={{ textAlign: 'left', background: '#fff', border: '0.5px solid #ececea', borderRadius: 14, padding: '13px 14px', cursor: 'pointer', fontFamily: SANS }}>
                <div style={{ fontSize: 20 }}>{l.icon}</div>
                <div style={{ fontSize: 14.5, fontWeight: 600, marginTop: 6 }}>{l.label}</div>
                <div style={{ fontSize: 12.5, color: '#6a6a68', marginTop: 1 }}>{home ? sub : '…'}</div>
              </button>
            );
          })}
        </div>

        <div style={{ marginTop: 'auto', padding: '8px 16px calc(18px + env(safe-area-inset-bottom))' }}>
          <button onClick={() => openChat()} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, background: G, color: '#fff', border: 'none', borderRadius: 24, padding: '14px 18px', fontSize: 15.5, fontWeight: 600, cursor: 'pointer', fontFamily: SANS }}>
            <span style={{ fontSize: 18 }}>✦</span> Preguntale a Pazque AI
          </button>
        </div>
      </div>
    </>
  );
}

export default AsistentePage;
