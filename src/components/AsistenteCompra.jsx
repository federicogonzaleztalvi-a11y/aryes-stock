// src/components/AsistenteCompra.jsx — Asistente de compras (Capa 2, Fase A).
// ============================================================================
// Chat dentro del portal del cliente: el comprador pide en lenguaje natural
// ("reponé lo del último pedido y sumá 3 cajas de Chantilly"), HABLANDO o
// ESCRIBIENDO, y el asistente ARMA el pedido por él, con los precios de ESE
// cliente. Habla con /api/comprador-agente (loop de tool-use server-side que
// reusa interpretarPedido / getUltimoPedido).
//
// Voz + texto en un mismo lugar: el input tiene un micrófono (Web Speech API
// nativa, sin subir audio) — tocás para dictar, tocás para terminar, y el texto
// queda en el campo para revisarlo y enviarlo. Si el navegador no tiene
// reconocimiento de voz, el micrófono no aparece y queda sólo escribir.
//
// REGLA DE ORO: el asistente PROPONE; el cliente CONFIRMA. Este componente nunca
// envía el pedido: muestra una propuesta y, con un toque, la agrega al carrito
// (onConfirm, el MISMO camino que el pedido por voz). El checkout es el de siempre.
//
// Contrato (igual que VozPedido, un solo acceso):
//   <AsistenteCompra open token isMobile onClose onConfirm={(lineas)=>...} />
//   onConfirm recibe [{ productId, variantId, qty }] listo para el carrito.
// ============================================================================

import React, { useState, useRef, useEffect, useCallback } from 'react';

const G    = '#059669';
const G_DK = '#047857';
const SANS = "'DM Sans','Inter',system-ui,sans-serif";
const GRAY = '#6b6b66';
const Z     = 60;

const money = n => '$' + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('es-UY');
const lineKey = l => (l && l.variantId ? `${l.productId}::${l.variantId}` : (l ? l.productId : undefined));

// Reconocimiento de voz nativo del navegador (Chrome/Android/Edge; iOS 14.5+).
const SpeechRec = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null;

const SUGERENCIAS = [
  'Reponé lo de mi último pedido',
  '¿Qué productos tenés?',
];

export default function AsistenteCompra({ open, token, isMobile, onClose, onConfirm }) {
  const [msgs, setMsgs]       = useState([]);     // [{ role:'user'|'assistant', text }]
  const [input, setInput]     = useState('');
  const [loading, setLoading] = useState(false);
  const [propuesta, setPropuesta] = useState(null); // { lineas, sinPrecio, ambiguos, sinMatch }
  const [agregado, setAgregado]   = useState(false);
  const [escuchando, setEscuchando] = useState(false);
  const scrollRef = useRef(null);
  const recRef     = useRef(null);
  const finalRef   = useRef('');     // tramos finales acumulados del dictado
  const stoppedRef = useRef(false);  // el usuario tocó para terminar (no reiniciar)
  const inputRef   = useRef(null);
  const fileRef    = useRef(null);   // input de foto oculto

  // Autoscroll al último mensaje.
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [msgs, loading, propuesta]);

  // ── Voz (Web Speech API) ────────────────────────────────────────────────────
  const stopRec = useCallback(() => {
    stoppedRef.current = true;
    const rec = recRef.current;
    if (rec) {
      try { rec.onend = null; rec.onerror = null; rec.onresult = null; rec.stop(); } catch { /* ya parado */ }
      recRef.current = null;
    }
    setEscuchando(false);
  }, []);

  const startListening = useCallback(() => {
    if (!SpeechRec) return;
    stoppedRef.current = false;
    finalRef.current = input ? input.trim() + ' ' : '';   // seguir dictando sobre lo ya escrito
    let rec;
    try { rec = new SpeechRec(); } catch { return; }
    rec.lang = 'es-AR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let interimTxt = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const chunk = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalRef.current += chunk + ' ';
        else interimTxt += chunk;
      }
      setInput((finalRef.current + interimTxt).trim());
    };
    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') stopRec();
    };
    rec.onend = () => {
      // Chrome corta solo cada tanto: si el usuario no terminó, reiniciamos.
      if (!stoppedRef.current && recRef.current === rec) {
        try { rec.start(); } catch { setEscuchando(false); }
      } else setEscuchando(false);
    };
    recRef.current = rec;
    try { rec.start(); setEscuchando(true); } catch { setEscuchando(false); }
  }, [input, stopRec]);

  const toggleMic = useCallback(() => {
    if (escuchando) stopRec();     // termina: el texto dictado queda en el campo para revisarlo/enviarlo
    else startListening();
  }, [escuchando, startListening, stopRec]);

  // Al cerrar el panel, frenar el micrófono si quedó activo.
  useEffect(() => {
    if (!open) { stopRec(); return undefined; }
    return () => stopRec();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const enviar = useCallback(async (texto) => {
    const clean = String(texto || '').trim();
    if (!clean || loading) return;
    stopRec();
    setInput('');
    setPropuesta(null);
    setAgregado(false);
    const nextMsgs = [...msgs, { role: 'user', text: clean }];
    setMsgs(nextMsgs);
    setLoading(true);
    try {
      const r = await fetch(`${window.location.origin}/api/comprador-agente`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ messages: nextMsgs.map(m => ({ role: m.role, content: m.text })) }),
      });
      if (r.status === 401) { setMsgs(m => [...m, { role: 'assistant', text: 'Tu sesión expiró. Cerrá y volvé a entrar para seguir.' }]); return; }
      if (r.status === 429) { setMsgs(m => [...m, { role: 'assistant', text: 'Esperá unos segundos y probá de nuevo.' }]); return; }
      if (r.status === 503) { setMsgs(m => [...m, { role: 'assistant', text: 'El asistente no está disponible en este momento.' }]); return; }
      if (!r.ok) { setMsgs(m => [...m, { role: 'assistant', text: 'No pude procesar eso. ¿Lo reformulás?' }]); return; }
      const d = await r.json();
      setMsgs(m => [...m, { role: 'assistant', text: d.text || '' }]);
      const p = d.propuesta || {};
      const tieneAlgo = (p.lineas || []).length || (p.sinPrecio || []).length || (p.ambiguos || []).length || (p.sinMatch || []).length;
      setPropuesta(tieneAlgo ? p : null);
    } catch {
      setMsgs(m => [...m, { role: 'assistant', text: 'Falló la conexión. Revisá tu internet e intentá de nuevo.' }]);
    } finally {
      setLoading(false);
    }
  }, [msgs, token, loading, stopRec]);

  // ── Foto de la lista → visión (/api/foto-pedido, mismo backend que VozPedido) ──
  const procesarFoto = useCallback(async (file) => {
    if (!file || loading) return;
    stopRec();
    setPropuesta(null);
    setAgregado(false);
    let img;
    try { img = await comprimirImagen(file); }
    catch { setMsgs(m => [...m, { role: 'assistant', text: 'No pude leer esa imagen. Probá con otra foto.' }]); return; }
    setMsgs(m => [...m, { role: 'user', text: '📷 Foto de mi lista' }]);
    setLoading(true);
    try {
      const r = await fetch(`${window.location.origin}/api/foto-pedido`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ imagen: { media_type: img.mime, data: img.b64 } }),
      });
      if (r.status === 401) { setMsgs(m => [...m, { role: 'assistant', text: 'Tu sesión expiró. Cerrá y volvé a entrar para seguir.' }]); return; }
      if (r.status === 429) { setMsgs(m => [...m, { role: 'assistant', text: 'Esperá unos segundos y probá de nuevo.' }]); return; }
      if (r.status === 413) { setMsgs(m => [...m, { role: 'assistant', text: 'La foto es muy pesada. Sacá una un poco más chica.' }]); return; }
      if (!r.ok) { setMsgs(m => [...m, { role: 'assistant', text: 'No pude leer la foto. Probá con otra o escribime el pedido.' }]); return; }
      const d = await r.json();
      const p = { lineas: d.lineas || [], sinPrecio: d.sinPrecio || [], ambiguos: d.ambiguos || [], sinMatch: d.sinMatch || [] };
      const hayLineas = p.lineas.length;
      const hayAlgo = hayLineas || p.sinPrecio.length || p.ambiguos.length || p.sinMatch.length;
      setMsgs(m => [...m, { role: 'assistant', text: hayLineas
        ? 'Leí tu foto y te armé el pedido acá abajo. Revisalo y agregalo cuando quieras.'
        : (hayAlgo ? 'Leí la foto, pero necesito que me confirmes algunos. Mirá abajo.'
                   : 'No pude leer productos en esa foto. Probá con más luz o escribime el pedido.') }]);
      setPropuesta(hayAlgo ? p : null);
    } catch {
      setMsgs(m => [...m, { role: 'assistant', text: 'Falló la conexión. Revisá tu internet e intentá de nuevo.' }]);
    } finally {
      setLoading(false);
    }
  }, [loading, token, stopRec]);

  const onFile = useCallback((e) => {
    const file = e.target.files?.[0];
    e.target.value = '';                 // permite volver a elegir la misma foto
    if (file) procesarFoto(file);
  }, [procesarFoto]);

  // ── Ambiguos: el cliente elige cuál quiso (tap chip) — suma a las líneas ──
  const mismaLinea = (a, b) => a.productId === b.productId && (a.variantId || null) === (b.variantId || null);
  const resolverAmbiguo = (idx, opcion) => {
    setPropuesta(prev => {
      if (!prev) return prev;
      const amb = prev.ambiguos?.[idx];
      if (!amb) return prev;
      const yaEsta = prev.lineas.some(l => mismaLinea(l, opcion));
      const lineas = yaEsta
        ? prev.lineas.map(l => mismaLinea(l, opcion) ? { ...l, qty: (Number(l.qty) || 0) + (Number(amb.qty) || 0) } : l)
        : [...prev.lineas, { productId: opcion.productId, variantId: opcion.variantId || null, nombre: opcion.nombre, unidad: opcion.unidad, qty: amb.qty, precio: opcion.precio }];
      return { ...prev, lineas, ambiguos: prev.ambiguos.filter((_, i) => i !== idx) };
    });
  };
  const descartarAmbiguo = (idx) => setPropuesta(prev => prev ? { ...prev, ambiguos: prev.ambiguos.filter((_, i) => i !== idx) } : prev);

  const agregarAlCarrito = () => {
    const lineas = (propuesta?.lineas || []).map(l => ({ productId: l.productId, variantId: l.variantId || null, qty: l.qty }));
    if (!lineas.length) return;
    onConfirm(lineas);           // mismo camino que el pedido por voz (suma al carrito)
    setAgregado(true);
    setPropuesta(null);
  };

  const totalPropuesta = (propuesta?.lineas || []).reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.precio) || 0), 0);

  if (!open) return null;

  // ── Panel de chat ─────────────────────────────────────────────────────────────
  return (
    <div
      role="dialog" aria-modal="true" aria-label="Asistente de compras"
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: Z,
        background: 'rgba(20,22,20,.5)', backdropFilter: 'blur(3px)',
        display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center',
        fontFamily: SANS,
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: '#fff', width: '100%', maxWidth: 460,
          borderRadius: isMobile ? '20px 20px 0 0' : 20,
          boxShadow: '0 12px 48px rgba(0,0,0,.28)',
          height: isMobile ? '82vh' : '80vh', maxHeight: 680,
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
          animation: isMobile ? 'acUp .22s cubic-bezier(.2,.8,.2,1)' : 'acIn .18s ease',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '15px 18px', borderBottom: '1px solid #f0f0ec' }}>
          <div style={{ width: 30, height: 30, borderRadius: 9, background: '#ecfdf5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <SparkIcon color={G} />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#141614' }}>Asistente de compras</div>
            <div style={{ fontSize: 12, color: GRAY }}>Contame o escribí qué necesitás y te lo dejo listo</div>
          </div>
          <button onClick={onClose} aria-label="Cerrar" style={btnClose}>✕</button>
        </div>

        {/* Mensajes */}
        <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 8px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {msgs.length === 0 && (
            <div style={{ color: GRAY, fontSize: 13.5, lineHeight: 1.55 }}>
              Decime en tus palabras qué querés pedir — {SpeechRec ? 'hablá, escribí' : 'escribí'} o sacale una foto a tu lista. Por ejemplo:
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                {SUGERENCIAS.map(s => (
                  <button key={s} onClick={() => enviar(s)} style={chip}>{s}</button>
                ))}
              </div>
            </div>
          )}

          {msgs.map((m, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
              <div style={{
                maxWidth: '82%', padding: '10px 13px', borderRadius: 14, fontSize: 14, lineHeight: 1.5,
                whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                background: m.role === 'user' ? G : '#f3f4f2',
                color: m.role === 'user' ? '#fff' : '#141614',
                borderBottomRightRadius: m.role === 'user' ? 4 : 14,
                borderBottomLeftRadius: m.role === 'user' ? 14 : 4,
              }}>{m.text}</div>
            </div>
          ))}

          {loading && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: GRAY, fontSize: 13 }}>
              <span style={dot(0)} /><span style={dot(.15)} /><span style={dot(.3)} /> armando…
            </div>
          )}

          {/* Propuesta: líneas listas para agregar al carrito */}
          {propuesta && (propuesta.lineas || []).length > 0 && (
            <div style={{ border: '1px solid #d1fae5', background: '#f6fef9', borderRadius: 14, padding: 12, marginTop: 2 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: G_DK, marginBottom: 8 }}>Tu pedido</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {propuesta.lineas.map(l => (
                  <div key={lineKey(l)} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13.5 }}>
                    <span style={{ color: '#141614' }}><b>{l.qty}</b> × {l.nombre}</span>
                    <span style={{ color: GRAY, whiteSpace: 'nowrap' }}>{money((Number(l.precio) || 0) * (Number(l.qty) || 0))}</span>
                  </div>
                ))}
              </div>
              <button onClick={agregarAlCarrito} style={{ ...btnPrimary, width: '100%', marginTop: 12 }}>
                Agregar al carrito · {money(totalPropuesta)}
              </button>
              <div style={{ fontSize: 11, color: GRAY, textAlign: 'center', marginTop: 6 }}>Revisás y confirmás vos en el carrito.</div>
            </div>
          )}

          {/* Ambiguos: el cliente elige cuál quiso decir (de la foto o del texto) */}
          {propuesta && (propuesta.ambiguos || []).length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {propuesta.ambiguos.map((a, idx) => (
                <div key={`${a.texto}-${idx}`} style={{ padding: 11, borderRadius: 12, background: '#eff6ff', border: '1px solid #bfdbfe' }}>
                  <div style={{ fontSize: 13, color: '#1e3a8a', marginBottom: 8 }}>
                    {a.texto ? <>Anoté <b>“{a.texto}”</b>{a.qty ? ` (${a.qty})` : ''} — ¿cuál de estos?</> : <>¿Cuál de estos?</>}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {(a.opciones || []).map(o => (
                      <button key={lineKey(o)} onClick={() => resolverAmbiguo(idx, o)} style={chipOpcion}>
                        {o.nombre} <span style={{ opacity: .7 }}>· {money(o.precio)}/{o.unidad}</span>
                      </button>
                    ))}
                    <button onClick={() => descartarAmbiguo(idx)} style={{ ...chipOpcion, color: GRAY, borderColor: '#e0e0d8', background: '#fff' }}>Ninguno</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Avisos honestos */}
          {propuesta && (propuesta.sinPrecio || []).length > 0 && (
            <div style={note('#fffbeb', '#fde68a', '#92400e')}>
              <b>Sin precio en tu lista:</b> {propuesta.sinPrecio.map(p => p.nombre).join(', ')}. Consultalos con tu proveedor.
            </div>
          )}
          {propuesta && (propuesta.sinMatch || []).length > 0 && (
            <div style={note('#f7f7f4', '#e5e5e0', '#57534e')}>
              <b>No encontré:</b> {propuesta.sinMatch.join(', ')}. Probá buscarlos en el catálogo.
            </div>
          )}

          {agregado && (
            <div style={{ fontSize: 13, color: G_DK, fontWeight: 600 }}>✓ Agregado al carrito. Seguí pidiendo o confirmá en el carrito.</div>
          )}
        </div>

        {/* Input: micrófono + texto + enviar */}
        <div style={{ display: 'flex', gap: 8, padding: '10px 12px', borderTop: '1px solid #f0f0ec', alignItems: 'flex-end' }}>
          {SpeechRec && (
            <button onClick={toggleMic} aria-label={escuchando ? 'Terminar de dictar' : 'Dictar por voz'}
              style={{
                flexShrink: 0, width: 42, height: 42, borderRadius: 12, border: 'none', cursor: 'pointer',
                background: escuchando ? '#dc2626' : '#ecfdf5',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: escuchando ? '0 2px 10px rgba(220,38,38,.4)' : 'none',
              }}>
              {escuchando ? <StopIcon /> : <MicIcon color={G} />}
            </button>
          )}
          <input ref={fileRef} type="file" accept="image/*" onChange={onFile} style={{ display: 'none' }} />
          <button onClick={() => fileRef.current?.click()} disabled={loading}
            aria-label="Sacar o subir foto de la lista" title="Foto de tu lista"
            style={{
              flexShrink: 0, width: 42, height: 42, borderRadius: 12, border: 'none',
              cursor: loading ? 'default' : 'pointer', background: '#ecfdf5', opacity: loading ? .5 : 1,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
            <CameraIcon color={G} />
          </button>
          <textarea
            ref={inputRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(input); } }}
            placeholder={escuchando ? 'Escuchando…' : 'Escribí tu pedido…'}
            rows={1}
            style={{ flex: 1, resize: 'none', maxHeight: 96, padding: '11px 13px', borderRadius: 12,
              border: `1.5px solid ${escuchando ? '#dc2626' : '#e0e0d8'}`, fontSize: 14, fontFamily: SANS, outline: 'none',
              color: '#141614', background: '#f7f7f4', boxSizing: 'border-box' }}
            onFocus={e => { if (!escuchando) e.target.style.borderColor = G; }}
            onBlur={e => { if (!escuchando) e.target.style.borderColor = '#e0e0d8'; }}
          />
          <button onClick={() => enviar(input)} disabled={!input.trim() || loading}
            aria-label="Enviar"
            style={{ ...btnPrimary, padding: '11px 15px', opacity: (!input.trim() || loading) ? .5 : 1 }}>
            Enviar
          </button>
        </div>
      </div>

      <style>{`
        @keyframes acUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
        @keyframes acIn { from { transform: scale(.97); opacity: 0; } to { transform: scale(1); opacity: 1; } }
        @keyframes acBounce { 0%,80%,100% { transform: translateY(0); opacity:.4; } 40% { transform: translateY(-4px); opacity:1; } }
      `}</style>
    </div>
  );
}

function SparkIcon({ size = 17, color = '#fff' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden="true">
      <path d="M12 2l1.6 5.2L19 9l-5.4 1.8L12 16l-1.6-5.2L5 9l5.4-1.8L12 2z" />
      <path d="M18 14l.8 2.4L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.6L18 14z" />
    </svg>
  );
}

function MicIcon({ size = 20, color = '#059669' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="23" />
    </svg>
  );
}

function StopIcon({ size = 20, color = '#fff' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2.5" />
    </svg>
  );
}

function CameraIcon({ size = 20, color = '#059669' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

// Comprime la foto en el navegador antes de subir: máx 1600px → JPEG. Una foto de
// 4-8MB del celular queda en cientos de KB, entra en el límite y viaja rápido.
async function comprimirImagen(file) {
  const dataUrl = await new Promise((res, rej) => {
    const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file);
  });
  const img = await new Promise((res, rej) => {
    const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = dataUrl;
  });
  const maxDim = 1600;
  let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  if (Math.max(w, h) > maxDim) { const s = maxDim / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  const preview = canvas.toDataURL('image/jpeg', 0.82);
  return { preview, mime: 'image/jpeg', b64: preview.split(',')[1] || '' };
}

// ── Estilos ──────────────────────────────────────────────────────────────────
const btnClose = { width: 30, height: 30, borderRadius: 8, border: 'none', background: '#f0f0ec', color: GRAY, fontSize: 14, cursor: 'pointer', fontFamily: SANS };
const btnPrimary = { border: 'none', background: G, color: '#fff', fontSize: 14, fontWeight: 700, borderRadius: 12, cursor: 'pointer', fontFamily: SANS, padding: '11px 16px' };
const chip = { padding: '8px 14px', borderRadius: 999, border: '1.5px solid #d1fae5', background: '#ecfdf5', color: G_DK, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: SANS, textAlign: 'left' };
const chipOpcion = { padding: '7px 12px', borderRadius: 999, border: '1.5px solid #bfdbfe', background: '#fff', color: '#1e3a8a', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: SANS, textAlign: 'left' };
const note = (bg, border, color) => ({ padding: '9px 12px', borderRadius: 10, background: bg, border: `1px solid ${border}`, fontSize: 12.5, lineHeight: 1.45, color });
const dot = (delay) => ({ width: 6, height: 6, borderRadius: '50%', background: G, display: 'inline-block', animation: `acBounce 1.1s ease-in-out ${delay}s infinite` });
