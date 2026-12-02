import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { getOrgId } from '../lib/constants.js';

const G = '#059669';
const SANS = 'Inter,system-ui,sans-serif';

const catOf = (p) => String(p.category || p.categoria || '').trim();

function getToken() {
  try { return JSON.parse(localStorage.getItem('aryes-session') || 'null')?.access_token || ''; }
  catch { return ''; }
}
// Escrituras por /api/categories (service_role, bypassea RLS). Mismo endpoint que el
// gestor de categorías: acá sólo tocamos sort_mode y product_order.
async function apiCat(action, method, body) {
  const token = getToken();
  if (!token) throw new Error('Tu sesión expiró. Cerrá sesión y volvé a entrar.');
  const res = await fetch(`/api/categories?action=${action}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new Error('Tu sesión expiró o no tenés permisos de admin. Cerrá sesión y volvé a entrar.');
  if (!res.ok) throw new Error(data?.error || 'Error');
  return data;
}

// Modos de orden de los productos dentro de una categoría (estilo Shopify).
const MODOS = [
  { v: 'alpha',        label: 'Alfabético (A → Z)' },
  { v: 'manual',       label: 'Manual (a tu gusto)' },
  { v: 'price_asc',    label: 'Precio: menor a mayor' },
  { v: 'price_desc',   label: 'Precio: mayor a menor' },
  { v: 'best_selling', label: 'Más vendidos' },
];

// Ayuda en criollo: qué hace cada modo, para que el distribuidor lo entienda sin dudar.
const MODO_HINT = {
  alpha:        'Se ordenan solos de la A a la Z. Elegí “Manual” si querés ordenarlos vos a dedo.',
  manual:       'En el orden que vos definís. Tocá “⠿ Ordenar a mano” para arrastrarlos.',
  price_asc:    'Se ordenan solos: del más barato al más caro.',
  price_desc:   'Se ordenan solos: del más caro al más barato.',
  best_selling: 'Se ordenan solos: los más pedidos primero.',
};

// Panel de orden manual: arrastrar productos de UNA categoría. onReorder recibe el
// array de ids ya ordenado.
function ProductOrderPanel({ products, onReorder }) {
  const [order, setOrder] = useState(products);
  const orderRef = useRef(products);
  const idsKey = products.map((p) => p.id).join(',');
  useEffect(() => { setOrder(products); orderRef.current = products; }, [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { orderRef.current = order; }, [order]);

  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const filtering = term.length > 0;
  // Posición real (1-based) de cada producto en el orden completo.
  const posOf = new Map(order.map((p, i) => [p.id, i]));
  const visible = filtering
    ? order.filter((p) => (p.name || p.nombre || '').toLowerCase().includes(term))
    : order;

  const commit = (next) => { setOrder(next); orderRef.current = next; onReorder(next.map((p) => p.id)); };
  const moveTop = (id) => { const i = order.findIndex((x) => x.id === id); if (i <= 0) return; const n = [...order]; const [mv] = n.splice(i, 1); n.unshift(mv); commit(n); };
  const moveBottom = (id) => { const i = order.findIndex((x) => x.id === id); if (i < 0 || i === order.length - 1) return; const n = [...order]; const [mv] = n.splice(i, 1); n.push(mv); commit(n); };

  const drag = useRef(null);
  const [dragId, setDragId] = useState(null);
  const refs = useRef([]);
  const targetIdx = (y) => {
    const els = refs.current; let t = order.length - 1;
    for (let j = 0; j < order.length; j++) { const el = els[j]; if (!el) continue; const r = el.getBoundingClientRect(); if (y < r.top + r.height / 2) { t = j; break; } }
    return t;
  };
  const down = (p) => (e) => { if (filtering) return; e.preventDefault(); drag.current = p.id; setDragId(p.id); try { e.target.setPointerCapture(e.pointerId); } catch { /* noop */ } };
  const move = (e) => {
    if (!drag.current) return;
    const t = targetIdx(e.clientY);
    setOrder((o) => { const cur = o.findIndex((x) => x.id === drag.current); if (cur < 0 || t === cur) return o; const n = [...o]; const [mv] = n.splice(cur, 1); n.splice(t, 0, mv); return n; });
  };
  const up = (e) => { try { e.target.releasePointerCapture(e.pointerId); } catch { /* noop */ } if (!drag.current) return; drag.current = null; setDragId(null); onReorder(orderRef.current.map((p) => p.id)); };

  const handle = (on) => ({ border: '1px solid #e2e2de', background: '#f5f5f0', color: '#9a9a98', borderRadius: 6, width: 30, height: 34, cursor: on ? 'grabbing' : 'grab', fontSize: 15, padding: 0, flexShrink: 0, touchAction: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' });
  const miniBtn = { border: '1px solid #e2e2de', background: '#fff', color: '#6b6b68', borderRadius: 6, width: 30, height: 28, cursor: 'pointer', fontSize: 13, padding: 0, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 };
  return (
    <div style={{ display: 'grid', gap: 7 }}>
      {order.length > 6 && (
        <div style={{ position: 'relative', marginBottom: 2 }}>
          <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', fontSize: 13, color: '#c0c0bc', pointerEvents: 'none' }}>🔍</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar un producto para moverlo…"
            style={{ width: '100%', boxSizing: 'border-box', padding: '9px 32px 9px 32px', border: '1px solid #e2e2de', borderRadius: 8, fontSize: 13, color: '#1a1a18', background: '#fff', outline: 'none' }} />
          {q && <button onClick={() => setQ('')} style={{ position: 'absolute', right: 9, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, color: '#c0c0bc' }}>✕</button>}
        </div>
      )}
      {filtering && (
        <div style={{ fontSize: 12, color: '#9a9a98', padding: '0 2px 2px' }}>
          {visible.length === 0 ? `Nada coincide con “${q}”` : `${visible.length} resultado${visible.length === 1 ? '' : 's'} · usá ↑/↓ para mover al principio o al final`}
        </div>
      )}
      {visible.map((p) => {
        const realIdx = posOf.get(p.id);
        const i = order.indexOf(p);
        return (
        <div key={p.id} ref={(el) => { if (!filtering) refs.current[i] = el; }}
          style={{ display: 'flex', alignItems: 'center', gap: 11, background: dragId === p.id ? '#ecfdf5' : '#fff', border: `1px solid ${dragId === p.id ? '#a7f3d0' : '#eee'}`, borderRadius: 9, padding: '8px 11px', opacity: dragId === p.id ? 0.9 : 1, boxShadow: dragId === p.id ? '0 4px 14px rgba(0,0,0,.1)' : 'none' }}>
          {!filtering && <button onPointerDown={down(p)} onPointerMove={move} onPointerUp={up} title="Arrastrar" style={handle(dragId === p.id)}>⠿</button>}
          <span style={{ fontSize: 12, fontWeight: 700, color: '#c0c0bc', width: 22, textAlign: 'right', flexShrink: 0 }}>{realIdx + 1}</span>
          {p.imagen_url
            ? <img src={p.imagen_url} alt="" style={{ width: 36, height: 36, borderRadius: 6, objectFit: 'cover', border: '1px solid #e2e2de', flexShrink: 0 }} />
            : <div style={{ width: 36, height: 36, borderRadius: 6, background: '#f0f0ee', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: 13, color: '#c0c0bc' }}>📦</div>}
          <span style={{ fontSize: 13.5, color: '#1a1a18', flex: 1, lineHeight: 1.3, fontWeight: 500 }}>{p.name || p.nombre}</span>
          <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
            <button onClick={() => moveTop(p.id)} disabled={realIdx === 0} title="Mover al principio"
              style={{ ...miniBtn, opacity: realIdx === 0 ? 0.35 : 1, cursor: realIdx === 0 ? 'default' : 'pointer' }}>↑</button>
            <button onClick={() => moveBottom(p.id)} disabled={realIdx === order.length - 1} title="Mover al final"
              style={{ ...miniBtn, opacity: realIdx === order.length - 1 ? 0.35 : 1, cursor: realIdx === order.length - 1 ? 'default' : 'pointer' }}>↓</button>
          </div>
        </div>
        );
      })}
    </div>
  );
}

// "Orden del portal": cómo se ven los productos para el cliente, por categoría.
// Vive en Productos (no en Categorías) porque ordena PRODUCTOS, no rubros.
export default function OrdenPortalManager({ onClose }) {
  const { products } = useApp();
  const [cats, setCats] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [ordenando, setOrdenando] = useState(null); // key de la categoría cuya pantalla de orden manual está abierta

  const flash = (text, type = 'ok') => { setMsg({ text, type }); setTimeout(() => setMsg(null), 3500); };

  const cargar = useCallback(async () => {
    try { const rows = await apiCat('list', 'GET'); setCats(Array.isArray(rows) ? rows : []); }
    catch { setCats([]); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  // Categorías madre: las de la tabla + las que los productos usan sin fila. Respeta
  // el orden que definió el admin en el gestor de categorías.
  const madres = useMemo(() => {
    const m = new Map();
    (cats || []).filter((c) => !c.parent_id).forEach((c) => {
      m.set(c.nombre.toLowerCase(), { key: c.nombre.toLowerCase(), nombre: c.nombre, orden: c.orden ?? 0, sort_mode: c.sort_mode || 'alpha', product_order: Array.isArray(c.product_order) ? c.product_order : null });
    });
    (products || []).forEach((p) => {
      const c = catOf(p); if (!c) return;
      const k = c.toLowerCase();
      if (!m.has(k)) m.set(k, { key: k, nombre: c, orden: 9990 + m.size, sort_mode: 'alpha', product_order: null });
    });
    return [...m.values()].sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es'));
  }, [cats, products]);

  const productsByCat = useMemo(() => {
    const m = new Map();
    (products || []).forEach((p) => { const c = catOf(p); if (!c) return; const k = c.toLowerCase(); if (!m.has(k)) m.set(k, []); m.get(k).push(p); });
    return m;
  }, [products]);

  const orderedProductsOf = useCallback((madre) => {
    const list = productsByCat.get(madre.key) || [];
    const byName = (a, b) => String(a.name || a.nombre || '').localeCompare(String(b.name || b.nombre || ''), 'es');
    if (madre.sort_mode === 'manual' && Array.isArray(madre.product_order)) {
      const idx = new Map(madre.product_order.map((id, i) => [id, i]));
      return [...list].sort((a, b) => {
        const ra = idx.has(a.id) ? idx.get(a.id) : Number.MAX_SAFE_INTEGER;
        const rb = idx.has(b.id) ? idx.get(b.id) : Number.MAX_SAFE_INTEGER;
        return ra !== rb ? ra - rb : byName(a, b);
      });
    }
    return [...list].sort(byName);
  }, [productsByCat]);

  const cambiarModo = async (madre, mode) => {
    setBusy(`mode-${madre.key}`);
    const body = { nombre: madre.nombre, sort_mode: mode };
    if (mode === 'manual') body.product_order = orderedProductsOf(madre).map((p) => p.id);
    try {
      const rows = await apiCat('set_sort_mode', 'POST', body);
      setCats(Array.isArray(rows) ? rows : (c) => c);
      const tieneProds = (productsByCat.get(madre.key)?.length || 0) > 0;
      setOrdenando(mode === 'manual' && tieneProds ? madre.key : null);
      flash(mode === 'manual' ? '✓ Modo manual — arrastrá para ordenar' : '✓ Orden actualizado');
    } catch (e) { flash(e.message || 'No se pudo cambiar el orden.', 'err'); }
    finally { setBusy(''); }
  };

  const guardarOrden = async (madre, ids) => {
    try { const rows = await apiCat('reorder_products', 'POST', { nombre: madre.nombre, product_order: ids }); setCats(Array.isArray(rows) ? rows : (c) => c); }
    catch (e) { flash(e.message || 'No se pudo guardar el orden.', 'err'); await cargar(); }
  };

  const inpBase = { padding: '8px 10px', border: '1px solid #e2e2de', borderRadius: 7, fontSize: 13, fontFamily: SANS, background: '#fff', outline: 'none' };
  const verComoCliente = (
    <a href={`/pedidos?org=${encodeURIComponent(getOrgId())}`} target="_blank" rel="noopener noreferrer" title="Abrí el portal tal cual lo ve tu cliente"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 13px', background: '#ecfdf5', color: G, border: '1px solid #a7f3d0', borderRadius: 8, fontSize: 12.5, fontWeight: 600, textDecoration: 'none', whiteSpace: 'nowrap' }}>👁 Ver como cliente</a>
  );
  const msgBar = msg && (
    <div style={{ margin: '12px 24px 0', background: msg.type === 'err' ? '#fef2f2' : '#f0fdf4', border: `1px solid ${msg.type === 'err' ? '#fecaca' : '#bbf7d0'}`, borderRadius: 8, padding: '9px 14px', fontSize: 13, color: msg.type === 'err' ? '#dc2626' : G }}>{msg.text}</div>
  );

  const openMadre = ordenando ? madres.find((m) => m.key === ordenando) : null;

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, fontFamily: SANS }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 16, width: 620, maxWidth: '92vw', maxHeight: '88vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,.25)' }}>
        {openMadre ? (
        <>
          {/* ── Pantalla dedicada: ordenar los productos de UNA categoría ── */}
          <div style={{ padding: '20px 24px 14px', borderBottom: '1px solid #f0f0ee' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                <button onClick={() => setOrdenando(null)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 12px', background: '#f5f5f0', color: '#1a1a18', border: '1px solid #e2e2de', borderRadius: 8, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}>← Volver</button>
                <div style={{ minWidth: 0 }}>
                  <h2 style={{ fontFamily: 'Playfair Display,serif', fontSize: 20, margin: 0, color: '#1a1a18', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Ordenar productos</h2>
                  <p style={{ fontSize: 12.5, color: '#6a6a68', margin: '3px 0 0' }}>“{openMadre.nombre}” · {productsByCat.get(openMadre.key)?.length || 0} productos · arrastrá el <span style={{ fontWeight: 700 }}>⠿</span> para ordenar</p>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                {verComoCliente}
                <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 22, color: '#9a9a98', lineHeight: 1 }}>×</button>
              </div>
            </div>
          </div>
          {msgBar}
          <div style={{ padding: '16px 24px 22px', overflowY: 'auto' }}>
            <ProductOrderPanel products={orderedProductsOf(openMadre)} onReorder={(ids) => guardarOrden(openMadre, ids)} />
            <div style={{ marginTop: 16 }}>
              <button onClick={() => setOrdenando(null)} style={{ padding: '9px 18px', background: G, color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>✓ Listo</button>
            </div>
          </div>
        </>
        ) : (
        <>
          <div style={{ padding: '20px 24px 14px', borderBottom: '1px solid #f0f0ee' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
              <div>
                <h2 style={{ fontFamily: 'Playfair Display,serif', fontSize: 22, margin: 0, color: '#1a1a18' }}>Orden del portal</h2>
                <p style={{ fontSize: 12.5, color: '#6a6a68', margin: '6px 0 0', lineHeight: 1.5 }}>
                  Elegí cómo se ordenan los productos dentro de cada categoría en el portal de tus clientes: alfabético, por precio, más vendidos, o <span style={{ fontWeight: 700 }}>manual</span> (los arrastrás a tu gusto). El cliente ve el orden, nunca estos controles.
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                {verComoCliente}
                <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 22, color: '#9a9a98', lineHeight: 1 }}>×</button>
              </div>
            </div>
          </div>
          {msgBar}
          <div style={{ padding: '14px 24px 20px', overflowY: 'auto' }}>
            {cats === null ? (
              <div style={{ textAlign: 'center', padding: '30px 20px', color: '#9a9a98', fontSize: 13 }}>Cargando…</div>
            ) : madres.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '30px 20px', color: '#9a9a98', fontSize: 13 }}>Todavía no hay categorías con productos.</div>
            ) : (
              <div style={{ display: 'grid', gap: 10 }}>
                {madres.map((madre) => {
                  const n = productsByCat.get(madre.key)?.length || 0;
                  return (
                    <div key={madre.key} style={{ background: '#fafafa', border: '1px solid #eee', borderRadius: 9, padding: '10px 12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <div style={{ fontSize: 13.5, fontWeight: 600, color: '#1a1a18', flex: '1 1 160px', minWidth: 0 }}>{madre.nombre}</div>
                        <span style={{ fontSize: 11, fontWeight: 600, color: '#6a6a68', background: '#f0f0ee', borderRadius: 20, padding: '3px 10px', whiteSpace: 'nowrap' }}>{n} prod.</span>
                        <select value={madre.sort_mode || 'alpha'} onChange={(e) => cambiarModo(madre, e.target.value)} disabled={busy === `mode-${madre.key}`}
                          style={{ ...inpBase, fontSize: 12, padding: '6px 9px', cursor: 'pointer' }}>
                          {MODOS.map((m) => <option key={m.v} value={m.v}>{m.label}</option>)}
                        </select>
                        {madre.sort_mode === 'manual' && n > 0 && (
                          <button onClick={() => setOrdenando(madre.key)}
                            style={{ padding: '6px 11px', background: '#ecfdf5', color: G, border: '1px solid #a7f3d0', borderRadius: 7, cursor: 'pointer', fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap' }}>
                            ⠿ Ordenar a mano ({n}) →
                          </button>
                        )}
                      </div>
                      <div style={{ fontSize: 11.5, color: '#9a9a98', marginTop: 7, lineHeight: 1.4 }}>
                        {MODO_HINT[madre.sort_mode || 'alpha'] || MODO_HINT.alpha}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
        )}
      </div>
    </div>
  );
}
