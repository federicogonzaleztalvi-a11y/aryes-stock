// ── CopilotChat — Chat de Pazque AI, reutilizable por cualquier rol ───────────
// Panel de chat autocontenido: streaming (SSE token a token), markdown, dictado y
// lectura en voz. Habla con POST /api/copilot (tool-use server-side, ya role-aware:
// scopea por org y, si el usuario es vendedor, por su cartera). Se usa en la cara
// del vendedor dentro de la app única; el asistente del dueño tiene su propia copia
// embebida y podrá adoptar este componente más adelante para des-duplicar.
//
// Props:
//   token        access_token del usuario (requerido)
//   storageKey   clave de localStorage para el historial (requerido)
//   title        título del header (default "Pazque AI")
//   onBack       si se pasa, muestra la flecha de volver
//   bottomInset  px a reservar abajo (ej. alto de una bottom-nav)
//   intro        texto del estado vacío
//   children     contenido opcional arriba del chat (ej. briefing del día)
import React, { useState, useEffect, useRef } from 'react';

const G = '#059669';
const SANS = "'Inter', system-ui, -apple-system, sans-serif";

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
.cc *{box-sizing:border-box}
.cc .pz-md p{margin:0 0 7px}.cc .pz-md p:last-child{margin-bottom:0}
.cc .pz-md h4{font-size:13px;font-weight:600;margin:9px 0 4px}
.cc .pz-md ul{margin:4px 0 7px;padding-left:18px}.cc .pz-md li{margin:2px 0}
.cc .pz-md strong{font-weight:600}.cc .pz-md em{font-style:italic}
.cc .pz-md table{border-collapse:collapse;width:100%;margin:6px 0;font-size:13px}
.cc .pz-md th,.cc .pz-md td{border:1px solid #e2e2de;padding:4px 7px;text-align:left}
.cc .pz-md td:last-child,.cc .pz-md th:last-child{white-space:nowrap;text-align:right}
.cc .pz-md th{background:#efefec;font-weight:600}
.cc .pz-md code{background:#eceae6;padding:1px 4px;border-radius:4px;font-size:12px}
.cc .pz-md .bq{border-left:3px solid #d8d8d4;padding:2px 0 2px 9px;margin:5px 0;color:#55554f}
.cc .pz-md hr{border:none;border-top:1px solid #e2e2de;margin:8px 0}
@keyframes ccb{0%,80%,100%{opacity:.3}40%{opacity:1}}
`;

// Íconos SVG mínimos (sin emojis).
const P = { back: 'M15 6l-6 6l6 6', mic: 'M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z M19 10v2a7 7 0 0 1-14 0v-2 M12 19v4 M8 23h8', stop: 'M7 7h10v10H7z', up: 'M12 19V5 M5 12l7-7l7 7', vol: 'M11 5L6 9H2v6h4l5 4V5z M19.07 4.93a10 10 0 0 1 0 14.14 M15.54 8.46a5 5 0 0 1 0 7.07', voloff: 'M11 5L6 9H2v6h4l5 4V5z M23 9l-6 6 M17 9l6 6', spark: 'M12 3l1.5 5.5L19 10l-5.5 1.5L12 17l-1.5-5.5L5 10l5.5-1.5z' };
function Ic({ n, s = 20, c = 'currentColor' }) {
  return <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{P[n].split(' M').map((seg, i) => <path key={i} d={(i ? 'M' : '') + seg} />)}</svg>;
}

export default function CopilotChat({ token, storageKey, title = 'Pazque AI', onBack, bottomInset = 0, intro = 'Preguntame lo que necesites de tu negocio.', children }) {
  const [msgs, setMsgs] = useState(() => { try { const s = localStorage.getItem(storageKey); return s ? JSON.parse(s) : []; } catch { return []; } });
  const [input, setInput] = useState(''); const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(() => { try { return localStorage.getItem('pazque-asistente-voz') === '1'; } catch { return false; } });
  const endRef = useRef(null); const recRef = useRef(null);
  const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  const TTS = typeof window !== 'undefined' && 'speechSynthesis' in window;

  useEffect(() => { try { localStorage.setItem(storageKey, JSON.stringify(msgs.slice(-40))); } catch { /* */ } }, [msgs, storageKey]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs]);

  const readAloud = (t) => { try { const plain = String(t).replace(/\[[^\]]*\]/g, '').replace(/[*#`>_|]/g, '').replace(/\n+/g, '. ').replace(/\s+/g, ' ').trim(); if (!plain) return; window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(plain); u.lang = 'es-AR'; u.rate = 1.05; window.speechSynthesis.speak(u); } catch { /* */ } };
  const toggleSpeak = () => { setSpeak(v => { const nv = !v; try { localStorage.setItem('pazque-asistente-voz', nv ? '1' : '0'); } catch { /* */ } if (!nv && TTS) { try { window.speechSynthesis.cancel(); } catch { /* */ } } return nv; }); };

  const send = async (txt) => {
    const text = (txt || input).trim(); if (!text || busy) return;
    setInput(''); const base = [...msgs, { r: 'u', t: text }]; setMsgs(base); setBusy(true);
    let started = false, acc = '';
    const paint = () => setMsgs(p => { if (!started) { started = true; return [...p, { r: 'a', t: acc }]; } const q = p.slice(); q[q.length - 1] = { r: 'a', t: acc }; return q; });
    const fail = m => setMsgs(p => { if (!started) return [...p, { r: 'a', t: m }]; const q = p.slice(); q[q.length - 1] = { r: 'a', t: m }; return q; });
    try {
      const r = await fetch('/api/copilot', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ messages: base.map(m => ({ role: m.r === 'u' ? 'user' : 'assistant', content: m.t })), stream: true }) });
      if (r.status === 401) { fail('Tu sesión expiró. Volvé a ingresar.'); setBusy(false); return; }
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

  return (
    <div className="cc" style={{ position: 'fixed', inset: 0, maxWidth: 520, margin: '0 auto', background: '#f4f4f1', fontFamily: SANS, color: '#1a1a18', display: 'flex', flexDirection: 'column' }}>
      <style>{CSS}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: 'max(16px, env(safe-area-inset-top)) 16px 12px', borderBottom: '0.5px solid #ececea' }}>
        {onBack && <button onClick={() => { if (TTS) { try { window.speechSynthesis.cancel(); } catch { /* */ } } onBack(); }} aria-label="Volver" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, lineHeight: 1 }}><Ic n="back" s={22} c={G} /></button>}
        <div style={{ fontWeight: 600, fontSize: 16, flex: 1 }}>{title}</div>
        {TTS && <button onClick={toggleSpeak} aria-label={speak ? 'Silenciar' : 'Leer en voz alta'} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}>{speak ? <Ic n="vol" s={19} c={G} /> : <Ic n="voloff" s={19} c="#b4b4b2" />}</button>}
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '14px 16px 6px', display: 'flex', flexDirection: 'column', gap: 11 }}>
        {children}
        {msgs.length === 0 && <div style={{ color: '#9a9a98', fontSize: 14, textAlign: 'center', marginTop: 20 }}>{intro}</div>}
        {msgs.map((m, i) => (
          <div key={i} style={{ alignSelf: m.r === 'u' ? 'flex-end' : 'flex-start', maxWidth: '88%' }}>
            <div className={m.r === 'a' ? 'pz-md' : ''} style={{ padding: '11px 14px', borderRadius: m.r === 'u' ? '18px 18px 5px 18px' : '5px 18px 18px 18px', background: m.r === 'u' ? G : '#fff', color: m.r === 'u' ? '#fff' : '#1a1a18', fontSize: 15, lineHeight: 1.55, border: m.r === 'a' ? '0.5px solid #ececea' : 'none', whiteSpace: m.r === 'u' ? 'pre-wrap' : 'normal', wordBreak: 'break-word' }}
              {...(m.r === 'a' ? { dangerouslySetInnerHTML: { __html: md(m.t) } } : {})}>{m.r === 'a' ? undefined : m.t}</div>
          </div>
        ))}
        {busy && (msgs.length === 0 || msgs[msgs.length - 1].r !== 'a') && <div style={{ alignSelf: 'flex-start', padding: '12px 16px', background: '#fff', borderRadius: '5px 18px 18px 18px', border: '0.5px solid #ececea', display: 'flex', gap: 5 }}>
          {[0, 1, 2].map(j => <span key={j} style={{ width: 7, height: 7, borderRadius: '50%', background: '#b4b4b2', animation: `ccb 1.2s ${j * 0.2}s infinite` }} />)}</div>}
        <div ref={endRef} />
      </div>
      <div style={{ display: 'flex', gap: 9, padding: `10px 14px calc(14px + env(safe-area-inset-bottom) + ${bottomInset}px)`, borderTop: '0.5px solid #ececea', background: '#f4f4f1', alignItems: 'center' }}>
        <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} placeholder={listening ? 'Escuchando…' : 'Preguntá a Pazque AI…'}
          style={{ flex: 1, padding: '12px 15px', fontSize: 16, border: '0.5px solid #e2e2de', borderRadius: 22, outline: 'none', background: '#fff' }} />
        {SR && <button onClick={toggleVoice} aria-label={listening ? 'Detener dictado' : 'Dictar'} style={{ width: 44, height: 44, borderRadius: '50%', background: listening ? '#c0392b' : '#fff', border: '0.5px solid #e2e2de', cursor: 'pointer', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{listening ? <Ic n="stop" s={16} c="#fff" /> : <Ic n="mic" s={18} c={G} />}</button>}
        <button onClick={() => send()} disabled={busy} aria-label="Enviar" style={{ width: 44, height: 44, borderRadius: '50%', background: G, border: 'none', cursor: 'pointer', flexShrink: 0, opacity: busy ? .5 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Ic n="up" s={20} c="#fff" /></button>
      </div>
    </div>
  );
}
