// src/tabs/PortalAdminTab.jsx
// Vista admin del portal B2B — gestión de pedidos y catálogo
import { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { db, SB_URL, getAuthHeaders } from '../lib/constants.js';
import { T, Btn } from '../lib/ui.jsx';
import { useApp } from '../context/AppContext.tsx';

const G = '#059669';

function fmtFecha(iso) {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleDateString('es', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' }); }
  catch { return iso; }
}

function estadoBadge(estado) {
  const map = {
    pendiente:  { bg:'#fef3c7', color:'#92400e', label:'Pendiente' },
    confirmado: { bg:'#d1fae5', color:'#065f46', label:'Confirmado' },
    cancelado:  { bg:'#fee2e2', color:'#991b1b', label:'Cancelado' },
    importado:  { bg:'#e0e7ff', color:'#3730a3', label:'Importado' },
  };
  const s = map[estado] || { bg:'#f3f4f6', color:'#374151', label: estado || '—' };
  return (
    <span style={{ background:s.bg, color:s.color, borderRadius:20, padding:'2px 10px', fontSize:11, fontWeight:600 }}>
      {s.label}
    </span>
  );
}

export default function PortalAdminTab() {
  const { products, ventas, setVentas, isDemoMode, clientes} = useApp();
  const [pedidos, setPedidos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pedidoSel, setPedidoSel] = useState(null);
  const [filtro, setFiltro] = useState('todos');
  const [msg, setMsg] = useState('');
  const [importando, setImportando] = useState(false);

  // Índice de productos por id para enriquecer las líneas del pedido con la misma
  // info que la orden de compra: código, peso/unidad de medida y precio base (para
  // el descuento). Los ítems guardados sólo traen nombre/cantidad/precioUnit/subtotal.
  const prodById = useMemo(() => {
    const m = {};
    (products || []).forEach(p => { if (p?.id) m[p.id] = p; });
    return m;
  }, [products]);
  const MEDIDA_OK = (u) => /^(kg|kgs|g|gr|grs|lt|lts|l|litro|litros|ml|cc)$/i.test(String(u || '').trim());

  const importarAVenta = async (order) => {
    if (importando) return;
    setImportando(true);
    try {
      const ventaId = crypto.randomUUID();
      // Numeración atómica vía RPC next_nro_venta (sin condición de carrera entre
      // importaciones concurrentes). Fallback a Math.max local si la RPC falla.
      let nroVenta;
      if (!isDemoMode) {
        try {
          const r = await fetch(`${SB_URL}/rest/v1/rpc/next_nro_venta`, {
            method: 'POST', headers: getAuthHeaders(),
          });
          if (r.ok) { const n = await r.json(); if (typeof n === 'string' && n) nroVenta = n; }
        } catch { /* fallback below */ }
      }
      if (!nroVenta) {
        const nums = (ventas || []).map(v => parseInt((v.nroVenta || 'V-0000').replace('V-', '')) || 0);
        nroVenta = 'V-' + String((nums.length ? Math.max(...nums) : 0) + 1).padStart(4, '0');
      }
      
      const items = Array.isArray(order.items) ? order.items : JSON.parse(order.items || '[]');
      const enrichedItems = items.map(it => {
        const prod = products.find(p =>
          p.id === (it.productId || it.productoId || it.product_id) ||
          (p.nombre || p.name || '').toLowerCase() === (it.nombre || it.name || '').toLowerCase()
        );
        return {
          productoId: it.productId || it.productoId || it.product_id || '',
          nombre: it.nombre || it.name || '',
          precioUnit: Number(it.precio || it.precioUnit || it.price || 0),
          costoUnit: prod ? Number(prod.unitCost || 0) : 0,
          unidad: it.unidad || it.unit || 'u.',
          cantidad: Number(it.qty || it.cantidad || 0),
        };
      });

      const newVenta = {
        id: ventaId, nroVenta,
        clienteId: order.cliente_id || '',
        clienteNombre: order.cliente_nombre || '',
        items: enrichedItems,
        total: Number(order.total || 0),
        descuento: 0, estado: 'pendiente',
        fecha: new Date().toISOString().slice(0, 10),
        // El envío (método/destino/flete) se arrastra a la nota de la venta para que
        // quede a la vista al facturar. El flete ya está incluido en order.total.
        notas: [
          order.notas || '',
          order.envio_metodo
            ? 'Envío: ' + order.envio_metodo
              + (order.envio_destino ? ' → ' + order.envio_destino : '')
              + (Number(order.envio_costo) > 0 ? ' (flete $' + Number(order.envio_costo).toFixed(2) + ')' : '')
            : '',
        ].filter(Boolean).join(' · '),
        origenPortal: true, orderId: order.id,
        creadoEn: new Date().toISOString(), estadoLog: [],
      };

      // Add to ventas state
      setVentas(v => [newVenta, ...v]);

      if (!isDemoMode) {
        // Importar B2B → venta de forma ATÓMICA vía RPC: descuenta stock físico,
        // consume la reserva (stock_reservations), crea la venta y marca el pedido
        // importado, todo en una transacción. Antes se hacía un INSERT directo en
        // `ventas` sin tocar stock ni reserva → sobreventa (auditoría C1).
        let rpcOk = false;
        try {
          const r = await fetch(`${SB_URL}/rest/v1/rpc/confirm_b2b_order_to_venta`, {
            method: 'POST',
            headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({
              p_order_id:  order.id,
              p_venta_id:  newVenta.id,
              p_nro_venta: newVenta.nroVenta,
              p_items:     newVenta.items,
              p_total:     newVenta.total,
              p_descuento: 0,
              p_notas:     newVenta.notas || '',
            }),
          });
          if (r.ok) rpcOk = true;
          else console.warn('[PortalAdmin] confirm_b2b_order_to_venta RPC error:', r.status, await r.text().catch(()=>''));
        } catch (e) { console.warn('[PortalAdmin] confirm RPC failed:', e); }

        if (!rpcOk) {
          // Fallback legacy (hasta correr supabase-confirm-b2b-order.sql): crea la
          // venta pero NO ajusta stock/reserva server-side. Avisamos para QA manual.
          await db.upsert('ventas', {
            id: newVenta.id, nro_venta: newVenta.nroVenta,
            cliente_id: newVenta.clienteId, cliente_nombre: newVenta.clienteNombre,
            items: newVenta.items, total: newVenta.total, descuento: 0,
            estado: 'pendiente', fecha: newVenta.fecha, notas: newVenta.notas,
            b2b_order_id: order.id,
          }, 'id').catch(e => console.warn('[PortalAdmin] venta upsert failed:', e));
          await fetch(`${SB_URL}/rest/v1/b2b_orders?id=eq.${order.id}`, {
            method: 'PATCH',
            headers: { ...getAuthHeaders(), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
            body: JSON.stringify({ estado: 'importado', venta_id: ventaId }),
          }).catch(() => {});
        }
      }

      // Update local state
      cambiarEstado(order.id, 'importado');
      setPedidoSel(null);
      showMsg('Pedido importado como venta ' + nroVenta);
    } catch (e) {
      console.error('[PortalAdmin] Import error:', e);
      showMsg('Error al importar: ' + (e.message || 'intentá de nuevo'));
    } finally {
      setImportando(false);
    }
  };

  const showMsg = (text) => { setMsg(text); setTimeout(() => setMsg(''), 3000); };

  const cargar = async () => {
    if (isDemoMode) { setLoading(false); return; } // demo mode — sin sesión, no se consulta Supabase
    setLoading(true);
    try {
      const r = await fetch(
        `${SB_URL}/rest/v1/b2b_orders?order=creado_en.desc&limit=100`,
        { headers: getAuthHeaders() }
      );
      const data = await r.json();
      setPedidos(Array.isArray(data) ? data : []);
    } catch(e) {
      console.error('[PortalAdmin] Error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { cargar(); }, []);

  const cambiarEstado = async (id, nuevoEstado) => {
    // La columna en b2b_orders es `estado` (no `status`) — ver api/pedido.js.
    // Antes se PATCHeaba `status`, que no existe, así que el cambio no persistía.
    await fetch(`${SB_URL}/rest/v1/b2b_orders?id=eq.${id}`, {
      method: 'PATCH',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ estado: nuevoEstado }),
    });
    setPedidos(ps => ps.map(p => p.id === id ? { ...p, estado: nuevoEstado } : p));
    if (pedidoSel?.id === id) setPedidoSel(p => ({ ...p, estado: nuevoEstado }));
    showMsg(`Estado actualizado a "${nuevoEstado}"`);
  };

  const filtrados = filtro === 'todos' ? pedidos : pedidos.filter(p => p.estado === filtro);
  const counts = {
    todos: pedidos.length,
    pendiente: pedidos.filter(p => p.estado === 'pendiente').length,
    confirmado: pedidos.filter(p => p.estado === 'confirmado').length,
    importado: pedidos.filter(p => p.estado === 'importado').length,
    cancelado: pedidos.filter(p => p.estado === 'cancelado').length,
  };

  return (
    <div className="au" style={{ display:'grid', gap:20 }}>
      {/* Header */}
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-end', flexWrap:'wrap', gap:10 }}>
        <div>
          <h1 style={{ fontFamily:T.serif, fontSize:28, fontWeight:500, color:T.text, margin:0, letterSpacing:'-.02em' }}>Portal B2B</h1>
          <div style={{ fontSize:13, color:T.textSm, marginTop:4 }}>Pedidos recibidos de clientes via portal</div>
        </div>
        <Btn onClick={cargar} variant="ghost">↺ Actualizar</Btn>
      </div>

      {/* Toast */}
      {msg && (
        <div style={{ background:G, color:'#fff', borderRadius:8, padding:'10px 16px', fontSize:13, fontWeight:600 }}>
          ✓ {msg}
        </div>
      )}

      {/* Filtros */}
      <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
        {[['todos','Todos'],['pendiente','Pendientes'],['confirmado','Confirmados'],['importado','Importados'],['cancelado','Cancelados']].map(([key, label]) => (
          <button key={key} onClick={() => setFiltro(key)} style={{
            padding:'6px 14px', borderRadius:20, fontSize:12, fontWeight:600, cursor:'pointer',
            background: filtro === key ? G : T.muted,
            color: filtro === key ? '#fff' : T.textSm,
            border: filtro === key ? 'none' : `1px solid ${T.border}`,
          }}>
            {label} ({counts[key] || 0})
          </button>
        ))}
      </div>

      {/* Tabla de pedidos */}
      <div style={{ border:`1px solid ${T.border}`, borderRadius:8, overflow:'auto', background:T.card }}>
        {loading ? (
          <div style={{ padding:40, textAlign:'center', color:T.textSm, fontSize:13 }}>Cargando pedidos...</div>
        ) : filtrados.length === 0 ? (
          <div style={{ padding:60, textAlign:'center' }}>
            <div style={{ fontSize:15, fontWeight:600, color:T.text }}>No hay pedidos</div>
            <div style={{ fontSize:13, color:T.textSm, marginTop:6 }}>
              {filtro === 'todos' ? 'Cuando tus clientes hagan pedidos por el portal aparecerán acá.' : `No hay pedidos con estado "${filtro}".`}
            </div>
          </div>
        ) : (
          <table style={{ width:'100%', borderCollapse:'collapse' }}>
            <thead>
              <tr style={{ background:T.muted, borderBottom:`1px solid ${T.border}` }}>
                {['#','Cliente','Ítems','Total','Fecha','Estado',''].map(h => (
                  <th key={h} style={{ padding:'11px 13px', textAlign:'left', fontSize:10, fontWeight:700, letterSpacing:'0.08em', textTransform:'uppercase', color:T.textSm, whiteSpace:'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtrados.map((p, i) => {
                const items = Array.isArray(p.items) ? p.items : (typeof p.items === 'string' ? JSON.parse(p.items || '[]') : []);
                return (
                  <tr key={p.id} style={{ borderBottom:`1px solid ${T.border}`, background: i%2===0 ? T.card : T.cardWarm, cursor:'pointer' }}
                    onClick={() => setPedidoSel(p)}
                    onMouseEnter={e => e.currentTarget.style.background = T.hover}
                    onMouseLeave={e => e.currentTarget.style.background = i%2===0 ? T.card : T.cardWarm}>
                    <td style={{ padding:'11px 13px', fontSize:11, color:T.textXs, fontFamily:'monospace' }}>{String(p.id).slice(0,8)}</td>
                    <td style={{ padding:'11px 13px', fontSize:13, fontWeight:500, color:T.text }}>
                      {p.cliente_nombre || p.cliente_id || '—'}
                      {p.cargado_por && <div style={{ fontSize:11, fontWeight:400, color:T.textSm, marginTop:2 }}>Cargado por {p.cargado_por}</div>}
                    </td>
                    <td style={{ padding:'11px 13px', fontSize:13, color:T.textSm }}>{items.length} ítem{items.length !== 1 ? 's' : ''}</td>
                    <td style={{ padding:'11px 13px', fontSize:13, fontWeight:600, color:G }}>${Number(p.total || 0).toFixed(2)}</td>
                    <td style={{ padding:'11px 13px', fontSize:12, color:T.textSm, whiteSpace:'nowrap' }}>{fmtFecha(p.creado_en)}</td>
                    <td style={{ padding:'11px 13px' }}>{estadoBadge(p.estado)}</td>
                    <td style={{ padding:'11px 13px' }}>
                      <button onClick={e => { e.stopPropagation(); setPedidoSel(p); }}
                        style={{ background:'none', border:`1px solid ${T.border}`, borderRadius:6, padding:'4px 10px', fontSize:11, cursor:'pointer', color:T.textSm }}>
                        Ver
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Panel detalle pedido — en portal a document.body para que el overlay
          quede fijo al viewport (centrado), no atrapado por el contenedor de
          contenido del admin (si no, el modal aparecía abajo y había que scrollear). */}
      {pedidoSel && createPortal((
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.4)', zIndex:9000, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}
          onClick={() => setPedidoSel(null)}>
          <div style={{ background:'#fff', borderRadius:12, width:620, maxWidth:'100%', maxHeight:'85vh', overflowY:'auto', padding:28, fontFamily:T.sans }}
            onClick={e => e.stopPropagation()}>
            {/* Header */}
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:20 }}>
              <div>
                <div style={{ fontSize:18, fontWeight:700, color:T.text }}>Pedido del portal</div>
                <div style={{ fontSize:12, color:T.textSm, marginTop:2 }}>#{String(pedidoSel.id).slice(0,8)} · {fmtFecha(pedidoSel.creado_en)}</div>
              </div>
              <button onClick={() => setPedidoSel(null)} style={{ background:'none', border:'none', fontSize:20, cursor:'pointer', color:T.textSm }}>×</button>
            </div>

            {/* Cliente */}
            <div style={{ background:'#f9f9f7', borderRadius:8, padding:'12px 16px', marginBottom:16 }}>
              <div style={{ fontSize:10, fontWeight:700, color:'#888', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:6 }}>Cliente</div>
              <div style={{ fontSize:14, fontWeight:700, color:T.text }}>{pedidoSel.cliente_nombre || '—'}</div>
              {pedidoSel.cliente_tel && <div style={{ fontSize:12, color:T.textSm, marginTop:2 }}>Tel: {pedidoSel.cliente_tel}</div>}
              {pedidoSel.cargado_por && <div style={{ fontSize:12, color:T.textSm, marginTop:2 }}>Cargado por: {pedidoSel.cargado_por}</div>}
            </div>

            {/* Items — mismos criterios que la orden de compra: Código · Producto (+ total
                kg/lt) · Cant · P. base · Dto · Subtotal. El subtotal viene de la línea
                guardada (no se recalcula → antes daba $0.00); el código/peso/base se
                toman del producto en catálogo por productId. */}
            <div style={{ marginBottom:16 }}>
              <div style={{ fontSize:10, fontWeight:700, color:'#888', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8 }}>Productos</div>
              <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
                <thead>
                  <tr style={{ borderBottom:`2px solid ${T.border}`, color:'#888' }}>
                    <th style={{ textAlign:'left', padding:'6px 4px', fontSize:10, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em' }}>Código</th>
                    <th style={{ textAlign:'left', padding:'6px 4px', fontSize:10, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em' }}>Producto</th>
                    <th style={{ textAlign:'right', padding:'6px 4px', fontSize:10, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em' }}>Cant</th>
                    <th style={{ textAlign:'right', padding:'6px 4px', fontSize:10, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em' }}>P. base</th>
                    <th style={{ textAlign:'right', padding:'6px 4px', fontSize:10, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em' }}>Dto</th>
                    <th style={{ textAlign:'right', padding:'6px 4px', fontSize:10, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em' }}>Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {(Array.isArray(pedidoSel.items) ? pedidoSel.items : (() => { try { return JSON.parse(pedidoSel.items || '[]'); } catch { return []; } })()).map((it, i) => {
                    const p = prodById[it.productId || it.id] || {};
                    const qty = Number(it.cantidad ?? it.qty) || 0;
                    const unit = Number(it.precioUnit) || 0;
                    const base = Number(p.precioVenta) || 0;
                    const dto = base > 0 && unit < base ? Math.round((base - unit) / base * 100) : 0;
                    const pesoKg = Number(p.pesoKg) || 0;
                    const medida = String(p.unit || '').trim();
                    const showMed = MEDIDA_OK(medida) && pesoKg > 0;
                    const totMed = pesoKg * qty;
                    const sub = Number(it.subtotal) || (unit * qty);
                    return (
                      <tr key={i} style={{ borderBottom:`1px solid ${T.border}`, verticalAlign:'top' }}>
                        <td style={{ padding:'8px 4px', color: p.codigo ? '#6a6a68' : '#c9c9c5', fontWeight:600, whiteSpace:'nowrap' }}>{p.codigo || '—'}</td>
                        <td style={{ padding:'8px 4px', color:T.text }}>{it.nombre || it.name || '—'}</td>
                        <td style={{ padding:'8px 4px', textAlign:'right', color:T.textSm, whiteSpace:'nowrap' }}>
                          {qty} {it.unidad || 'u'}
                          {showMed && <div style={{ color:'#9a9a98', fontSize:11, marginTop:2 }}>{Number.isInteger(totMed) ? totMed : totMed.toFixed(2)} {medida.toLowerCase()}</div>}
                        </td>
                        <td style={{ padding:'8px 4px', textAlign:'right', color:T.text, whiteSpace:'nowrap' }}>{base > 0 ? `$${base.toFixed(2)}` : '-'}</td>
                        <td style={{ padding:'8px 4px', textAlign:'right' }}>{dto > 0 ? <span style={{ color:G, fontWeight:700 }}>-{dto}%</span> : <span style={{ color:T.textSm }}>-</span>}</td>
                        <td style={{ padding:'8px 4px', textAlign:'right', color:T.text, fontWeight:700, whiteSpace:'nowrap' }}>${sub.toFixed(2)}</td>
                      </tr>
                    );
                  })}
                  {Number(pedidoSel.envio_costo) > 0 && (
                    <tr style={{ borderBottom:`1px solid ${T.border}`, verticalAlign:'top' }}>
                      <td style={{ padding:'8px 4px', color:'#c9c9c5', fontWeight:600 }}>—</td>
                      <td style={{ padding:'8px 4px', color:T.text }}>Envío{pedidoSel.envio_metodo ? ' — ' + pedidoSel.envio_metodo : ''}</td>
                      <td style={{ padding:'8px 4px', textAlign:'right', color:T.textSm }}>1</td>
                      <td style={{ padding:'8px 4px', textAlign:'right', color:T.textSm }}>-</td>
                      <td style={{ padding:'8px 4px', textAlign:'right', color:T.textSm }}>-</td>
                      <td style={{ padding:'8px 4px', textAlign:'right', color:T.text, fontWeight:700, whiteSpace:'nowrap' }}>${Number(pedidoSel.envio_costo).toFixed(2)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <div style={{ display:'flex', justifyContent:'flex-end', marginTop:10, fontSize:15, fontWeight:700, color:G }}>
                Total: ${Number(pedidoSel.total || 0).toFixed(2)}
              </div>
            </div>

            {/* Envío — cómo despachar este pedido */}
            {(pedidoSel.envio_metodo || pedidoSel.envio_destino || Number(pedidoSel.envio_costo) > 0) && (
              <div style={{ background:'#eff6ff', border:'1px solid #bfdbfe', borderRadius:8, padding:'12px 16px', marginBottom:16 }}>
                <div style={{ fontSize:10, fontWeight:700, color:'#1e40af', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:6 }}>Envío</div>
                <div style={{ fontSize:14, fontWeight:700, color:T.text }}>{pedidoSel.envio_metodo || '—'}</div>
                {pedidoSel.envio_destino && <div style={{ fontSize:13, color:T.textSm, marginTop:2 }}>Destino: {pedidoSel.envio_destino}</div>}
              </div>
            )}

            {/* Notas */}
            {pedidoSel.notas && (
              <div style={{ background:'#fffbeb', border:'1px solid #fde68a', borderRadius:8, padding:'10px 14px', marginBottom:16, fontSize:12, color:'#92400e' }}>
                <strong>Notas:</strong> {pedidoSel.notas}
              </div>
            )}

            {/* Estado actual */}
            <div style={{ marginBottom:16 }}>
              <div style={{ fontSize:10, fontWeight:700, color:'#888', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:8 }}>Estado</div>
              {estadoBadge(pedidoSel.estado)}
            </div>

            {/* Acciones */}
            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
              {(pedidoSel.estado === 'pendiente' || pedidoSel.estado === 'confirmado') && pedidoSel.estado !== 'importado' && (
                <button onClick={() => importarAVenta(pedidoSel)} disabled={importando}
                  style={{ flex:1, background:'#1e40af', color:'#fff', border:'none', borderRadius:8, padding:'11px', fontSize:13, fontWeight:700, cursor: importando ? 'wait' : 'pointer', opacity: importando ? 0.7 : 1 }}>
                  {importando ? '⏳ Importando...' : '📥 Importar a venta'}
                </button>
              )}
              {pedidoSel.estado === 'pendiente' && (
                <>
                  <button onClick={() => cambiarEstado(pedidoSel.id, 'confirmado')}
                    style={{ flex:1, background:G, color:'#fff', border:'none', borderRadius:8, padding:'11px', fontSize:13, fontWeight:700, cursor:'pointer' }}>
                    ✓ Confirmar pedido
                  </button>
                  <button onClick={() => cambiarEstado(pedidoSel.id, 'cancelado')}
                    style={{ flex:1, background:'#fee2e2', color:'#991b1b', border:'none', borderRadius:8, padding:'11px', fontSize:13, fontWeight:700, cursor:'pointer' }}>
                    × Cancelar
                  </button>
                </>
              )}
              {pedidoSel.estado === 'confirmado' && (
                <button onClick={() => cambiarEstado(pedidoSel.id, 'pendiente')}
                  style={{ background:'none', border:`1px solid ${T.border}`, borderRadius:8, padding:'10px 16px', fontSize:13, cursor:'pointer', color:T.textSm }}>
                  ↩ Volver a pendiente
                </button>
              )}
              <button onClick={() => setPedidoSel(null)}
                style={{ background:T.muted, color:T.textSm, border:'none', borderRadius:8, padding:'11px 16px', fontSize:13, cursor:'pointer' }}>
                Cerrar
              </button>
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  );
}
