// src/components/AsistenteCompra.jsx — Agente del comprador (Capa 2, Fase A).
// ============================================================================
// Chat dentro del portal del cliente: el comprador escribe en lenguaje natural
// ("reponé lo del último pedido y sumá 3 cajas de Chantilly") y el asistente ARMA
// el pedido por él, con los precios de ESE cliente. Habla con /api/comprador-agente
// (loop de tool-use server-side que reusa interpretarPedido / getUltimoPedido).
//
// REGLA DE ORO: el asistente PROPONE; el cliente CONFIRMA. Este componente nunca
// envía el pedido: muestra una propuesta y, con un toque, la agrega al carrito
// (onConfirm, el MISMO camino que el pedido por voz). El checkout/confirmación es
// el de siempre.
//
// Contrato:
//   <AsistenteCompra token isMobile onConfirm={(lineas)=>...} />
//   onConfirm recibe [{ productId, variantId, qty }] listo para el carrito.
// Se auto-gestiona (botón flotante + panel). Montalo sólo si la org habilitó el
// asistente (brandCfg.asistenteCompra) y hay sesión de cliente.
// ============================================================================

import React, { useState, useRef, useEffect, useCallback } from 'react';

const G    = '#059669';
const G_DK = '#047857';
const SANS = "'DM Sans','Inter',system-ui,sans-serif";
const GRAY = '#6b6b66';
const Z     = 60;

const money = n => '$' + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('es-UY');
const lineKey = l => (l && l.variantId ? `${l.productId}::${l.variantId}` : (l ? l.productId : undefined));

const SUGERENCIAS = [
  'Reponé lo de mi último pedido',
  '¿Qué productos tenés?',
];

export default function AsistenteCompra({ token, isMobile, onConfirm }) {
  const [open, setOpen]       = useState(false);
  const [msgs, setMsgs]       = useState([]);     // [{ role:'user'|'assistant', text }]
  const [input, setInput]     = useState('');
  const [loading, setLoading] = useState(false);
  const [propuesta, setPropuesta] = useState(null); // { lineas, sinPrecio, ambiguos, sinMatch }
  const [agregado, setAgregado]   = useState(false);
  const scrollRef = useRef(null);

  // Autoscroll al último mensaje.
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [msgs, loading, propuesta]);

  const enviar = useCallback(async (texto) => {
    const clean = String(texto || '').trim();
    if (!clean || loading) return;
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
      if (r.status === 429) { setMsgs(m => [...m, { role: 'assistant', text: 'Esperá unos segundos y probá de nuevo 🙂' }]); return; }
      if (r.status === 503) { setMsgs(m => [...m, { role: 'assistant', text: 'El asistente no está disponible en este momento.' }]); return; }
      if (!r.ok) { setMsgs(m => [...m, { role: 'assistant', text: 'No pude procesar eso. ¿Lo reformulás?' }]); return; }
      const d = await r.json();
      setMsgs(m => [...m, { role: 'assistant', text: d.text || '' }]);
      const p = d.propuesta || {};
      const tieneAlgo = (p.lineas || []).length || (p.sinPrecio || []).length || (p.sinMatch || []).length;
      setPropuesta(tieneAlgo ? p : null);
    } catch {
      setMsgs(m => [...m, { role: 'assistant', text: 'Falló la conexión. Revisá tu internet e intentá de nuevo.' }]);
    } finally {
      setLoading(false);
    }
  }, [msgs, token, loading]);

  const agregarAlCarrito = () => {
    const lineas = (propuesta?.lineas || []).map(l => ({ productId: l.productId, variantId: l.variantId || null, qty: l.qty }));
    if (!lineas.length) return;
    onConfirm(lineas);           // mismo camino que el pedido por voz (suma al carrito)
    setAgregado(true);
    setPropuesta(null);
  };

  const totalPropuesta = (propuesta?.lineas || []).reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.precio) || 0), 0);

  // ── Botón flotante ──────────────────────────────────────────────────────────
  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        aria-label="Abrir asistente de compras"
        style={{
          position: 'fixed', left: 'max(16px, env(safe-area-inset-left, 0px))',
          bottom: 'max(18px, env(safe-area-inset-bottom, 0px))', zIndex: Z,
          display: 'inline-flex', alignItems: 'center', gap: 8,
          padding: '12px 16px', borderRadius: 999, border: 'none', cursor: 'pointer',
          background: G, color: '#fff', fontFamily: SANS, fontSize: 14, fontWeight: 700,
          boxShadow: '0 6px 20px rgba(5,150,105,.4)',
        }}
      >
        <SparkIcon /> Asistente
      </button>
    );
  }

  // ── Panel de chat ─────────────────────────────────────────────────────────────
  return (
    <div
      role="dialog" aria-modal="true" aria-label="Asistente de compras"
      onClick={() => setOpen(false)}
      style={{
        position: 'fixed', inset: 0, zIndex: Z,
        background: 'rgba(20,22,20,.5)', backdropFilter: 'blur(3px)',
        display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: isMobile ? 'center' : 'flex-start',
        fontFamily: SANS,
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: '#fff', width: '100%', maxWidth: 440,
          margin: isMobile ? 0 : '0 0 0 24px',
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
            <div style={{ fontSize: 12, color: GRAY }}>Contame qué necesitás y te lo dejo listo</div>
          </div>
          <button onClick={() => setOpen(false)} aria-label="Cerrar" style={btnClose}>✕</button>
        </div>

        {/* Mensajes */}
        <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 8px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {msgs.length === 0 && (
            <div style={{ color: GRAY, fontSize: 13.5, lineHeight: 1.55 }}>
              Decime en tus palabras qué querés pedir. Por ejemplo:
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

        {/* Input */}
        <div style={{ display: 'flex', gap: 8, padding: '10px 12px', borderTop: '1px solid #f0f0ec', alignItems: 'flex-end' }}>
          <textarea
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(input); } }}
            placeholder="Escribí tu pedido…"
            rows={1}
            style={{ flex: 1, resize: 'none', maxHeight: 96, padding: '11px 13px', borderRadius: 12,
              border: '1.5px solid #e0e0d8', fontSize: 14, fontFamily: SANS, outline: 'none',
              color: '#141614', background: '#f7f7f4', boxSizing: 'border-box' }}
            onFocus={e => e.target.style.borderColor = G}
            onBlur={e => e.target.style.borderColor = '#e0e0d8'}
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

// ── Estilos ──────────────────────────────────────────────────────────────────
const btnClose = { width: 30, height: 30, borderRadius: 8, border: 'none', background: '#f0f0ec', color: GRAY, fontSize: 14, cursor: 'pointer', fontFamily: SANS };
const btnPrimary = { border: 'none', background: G, color: '#fff', fontSize: 14, fontWeight: 700, borderRadius: 12, cursor: 'pointer', fontFamily: SANS, padding: '11px 16px' };
const chip = { padding: '8px 14px', borderRadius: 999, border: '1.5px solid #d1fae5', background: '#ecfdf5', color: G_DK, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: SANS, textAlign: 'left' };
const note = (bg, border, color) => ({ padding: '9px 12px', borderRadius: 10, background: bg, border: `1px solid ${border}`, fontSize: 12.5, lineHeight: 1.45, color });
const dot = (delay) => ({ width: 6, height: 6, borderRadius: '50%', background: G, display: 'inline-block', animation: `acBounce 1.1s ease-in-out ${delay}s infinite` });
