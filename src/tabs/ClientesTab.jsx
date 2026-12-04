import React, { useState, useMemo } from 'react';
import { useRole } from '../hooks/useRole.ts';
import { useApp } from '../context/AppContext.tsx';
import { db, LS, getOrgId, getSession, getAuthHeaders } from '../lib/constants.js';
import { getTaxConfig } from '../lib/taxConfig.js';
import { useConfirm } from '../components/ConfirmDialog.jsx';
import { useNavigate } from 'react-router-dom';
import ClienteImporter from '../components/ClienteImporter.jsx';
import ClientInsights from '../components/ClientInsights.jsx';
const HORAS_DIA = Array.from({length:48},(_, i)=>String(Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));

// ── Panel de teléfonos adicionales ───────────────────────────────────────
function AddressesPanel({ clientId, orgId }) {
  const [addresses, setAddresses] = React.useState([]);
  const [form, setForm] = React.useState({ label:'Sucursal', direccion:'', ciudad:'', telefono:'', referencia:'' });
  const [saving, setSaving] = React.useState(false);
  const [show, setShow] = React.useState(false);
  const SB = import.meta.env.VITE_SUPABASE_URL;

  const cargar = React.useCallback(async () => {
    if (!clientId) return;
    try {
      const r = await fetch(
        `${SB}/rest/v1/client_addresses?client_id=eq.${clientId}&org_id=eq.${orgId||getOrgId()}&active=eq.true&order=created_at.asc`,
        { headers: getAuthHeaders() }
      );
      const data = await r.json();
      setAddresses(Array.isArray(data) ? data : []);
    } catch(e) { console.error(e); }
  }, [clientId, orgId]);

  React.useEffect(() => { cargar(); }, [cargar]);

  const agregar = async () => {
    if (!form.direccion.trim()) return;
    setSaving(true);
    try {
      await fetch(`${SB}/rest/v1/client_addresses`, {
        method: 'POST',
        headers: getAuthHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ client_id: clientId, org_id: orgId||getOrgId(), ...form }),
      });
      setForm({ label:'Sucursal', direccion:'', ciudad:'', telefono:'', referencia:'' });
      setShow(false);
      await cargar();
    } catch(e) { console.error(e); }
    finally { setSaving(false); }
  };

  const eliminar = async (id) => {
    await fetch(`${SB}/rest/v1/client_addresses?id=eq.${id}`, {
      method: 'PATCH',
      headers: getAuthHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify({ active: false }),
    });
    await cargar();
  };

  return (
    <div style={{marginTop:16,paddingTop:16,borderTop:'1px solid #e5e5e0'}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}>
        <div style={{fontSize:12,fontWeight:700,color:'#888',textTransform:'uppercase',letterSpacing:'0.08em'}}>
          Sucursales / Direcciones de entrega
        </div>
        <button onClick={()=>setShow(!show)} style={{background:'none',border:'1px solid #e5e5e0',borderRadius:6,padding:'4px 12px',fontSize:12,cursor:'pointer',color:'#4a4a48'}}>
          {show ? '× Cancelar' : '+ Agregar'}
        </button>
      </div>
      {addresses.length === 0 && !show && (
        <div style={{fontSize:13,color:'#9a9a98',fontStyle:'italic'}}>Sin direcciones adicionales registradas.</div>
      )}
      {addresses.map(a => (
        <div key={a.id} style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',padding:'8px 0',borderBottom:'1px solid #f0f0ec',fontSize:13}}>
          <div>
            <span style={{fontSize:10,fontWeight:700,color:'#059669',textTransform:'uppercase',letterSpacing:'0.05em'}}>{a.label}</span>
            <div style={{fontWeight:600,color:'#1a1a18',marginTop:2}}>{a.direccion}</div>
            {a.ciudad && <div style={{fontSize:12,color:'#9a9a98'}}>{a.ciudad}</div>}
            {a.telefono && <div style={{fontSize:12,color:'#9a9a98'}}>📞 {a.telefono}</div>}
            {a.referencia && <div style={{fontSize:11,color:'#bbb',fontStyle:'italic'}}>{a.referencia}</div>}
          </div>
          <button onClick={()=>eliminar(a.id)} style={{background:'none',border:'none',color:'#dc2626',cursor:'pointer',fontSize:16,padding:'0 4px',flexShrink:0}}>×</button>
        </div>
      ))}
      {show && (
        <div style={{display:'grid',gap:8,marginTop:12,background:'#f9f9f7',borderRadius:8,padding:14}}>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
            <div>
              <div style={{fontSize:11,color:'#888',marginBottom:4}}>Etiqueta</div>
              <select value={form.label} onChange={e=>setForm(f=>({...f,label:e.target.value}))}
                style={{width:'100%',border:'1px solid #e5e5e0',borderRadius:6,padding:'7px 8px',fontSize:13,background:'#fff'}}>
                <option>Sucursal</option><option>Depósito</option><option>Oficina</option><option>Local</option><option>Principal</option>
              </select>
            </div>
            <div>
              <div style={{fontSize:11,color:'#888',marginBottom:4}}>Ciudad</div>
              <input value={form.ciudad} onChange={e=>setForm(f=>({...f,ciudad:e.target.value}))} placeholder="Montevideo"
                style={{width:'100%',border:'1px solid #e5e5e0',borderRadius:6,padding:'7px 10px',fontSize:13,outline:'none',boxSizing:'border-box'}}/>
            </div>
          </div>
          <div>
            <div style={{fontSize:11,color:'#888',marginBottom:4}}>Dirección *</div>
            <input value={form.direccion} onChange={e=>setForm(f=>({...f,direccion:e.target.value}))} placeholder="Av. 18 de Julio 1234"
              style={{width:'100%',border:'1px solid #e5e5e0',borderRadius:6,padding:'7px 10px',fontSize:13,outline:'none',boxSizing:'border-box'}}/>
          </div>
          <div>
            <div style={{fontSize:11,color:'#888',marginBottom:4}}>Teléfono de la sucursal</div>
            <input value={form.telefono} onChange={e=>setForm(f=>({...f,telefono:e.target.value}))} placeholder="099 123 456"
              style={{width:'100%',border:'1px solid #e5e5e0',borderRadius:6,padding:'7px 10px',fontSize:13,outline:'none',boxSizing:'border-box'}}/>
          </div>
          <div>
            <div style={{fontSize:11,color:'#888',marginBottom:4}}>Referencia</div>
            <input value={form.referencia} onChange={e=>setForm(f=>({...f,referencia:e.target.value}))} placeholder="Piso 2, timbre B, horario..."
              style={{width:'100%',border:'1px solid #e5e5e0',borderRadius:6,padding:'7px 10px',fontSize:13,outline:'none',boxSizing:'border-box'}}/>
          </div>
          <button onClick={agregar} disabled={saving||!form.direccion.trim()}
            style={{background:'#059669',color:'#fff',border:'none',borderRadius:6,padding:'9px',fontSize:13,fontWeight:700,cursor:'pointer',opacity:saving?0.6:1}}>
            {saving ? 'Guardando...' : 'Guardar dirección'}
          </button>
        </div>
      )}
    </div>
  );
}

function PhonesPanel({ clientId, orgId }) {
  const [phones, setPhones] = React.useState([]);
  const [nuevo, setNuevo] = React.useState('');
  const [label, setLabel] = React.useState('Secundario');
  const [saving, setSaving] = React.useState(false);
  const SB = import.meta.env.VITE_SUPABASE_URL;

  const cargar = React.useCallback(async () => {
    if (!clientId) return;
    try {
      const r = await fetch(
        `${SB}/rest/v1/client_phones?client_id=eq.${clientId}&org_id=eq.${orgId||getOrgId()}&active=eq.true&order=created_at.asc`,
        { headers: getAuthHeaders() }
      );
      const data = await r.json();
      setPhones(Array.isArray(data) ? data : []);
    } catch(e) { console.error(e); }
  }, [clientId, orgId]);

  React.useEffect(() => { cargar(); }, [cargar]);

  const agregar = async () => {
    const tel = nuevo.replace(/\D/g,'');
    if (tel.length < 8) return;
    setSaving(true);
    try {
      await fetch(`${SB}/rest/v1/client_phones`, {
        method: 'POST',
        headers: getAuthHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ client_id: clientId, org_id: orgId||getOrgId(), phone: tel, label }),
      });
      setNuevo(''); await cargar();
    } catch(e) { console.error(e); }
    finally { setSaving(false); }
  };

  const eliminar = async (id) => {
    await fetch(`${SB}/rest/v1/client_phones?id=eq.${id}`, {
      method: 'PATCH',
      headers: getAuthHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify({ active: false }),
    });
    await cargar();
  };

  return (
    <div style={{marginTop:16,paddingTop:16,borderTop:'1px solid #e5e5e0'}}>
      <div style={{fontSize:12,fontWeight:700,color:'#888',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:10}}>
        Teléfonos adicionales para el portal B2B
      </div>
      {phones.map(p => (
        <div key={p.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'6px 0',borderBottom:'1px solid #f0f0ec',fontSize:13}}>
          <div>
            <span style={{fontWeight:600,color:'#1a1a18'}}>{p.phone}</span>
            <span style={{fontSize:11,color:'#9a9a98',marginLeft:8}}>{p.label}</span>
          </div>
          <button onClick={() => eliminar(p.id)} style={{background:'none',border:'none',color:'#dc2626',cursor:'pointer',fontSize:16,padding:'0 4px'}}>×</button>
        </div>
      ))}
      <div style={{display:'flex',gap:6,marginTop:10}}>
        <input value={nuevo} onChange={e=>setNuevo(e.target.value)} placeholder="Ej: 099123456"
          style={{flex:1,border:'1px solid #e5e5e0',borderRadius:6,padding:'7px 10px',fontSize:13,outline:'none'}}
          onKeyDown={e=>e.key==='Enter'&&agregar()}/>
        <select value={label} onChange={e=>setLabel(e.target.value)}
          style={{border:'1px solid #e5e5e0',borderRadius:6,padding:'7px 8px',fontSize:12,background:'#fff'}}>
          <option>Secundario</option><option>Compras</option><option>Dueño</option><option>Administración</option>
        </select>
        <button onClick={agregar} disabled={saving||nuevo.length<6}
          style={{background:'#059669',color:'#fff',border:'none',borderRadius:6,padding:'7px 14px',fontSize:12,fontWeight:700,cursor:'pointer',opacity:saving?0.6:1}}>
          + Agregar
        </button>
      </div>
    </div>
  );
}

function DescuentosPanel({ clientId, orgId }) {
  const [items, setItems] = React.useState([]);
  const [products, setProducts] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [showForm, setShowForm] = React.useState(false);
  const [formProd, setFormProd] = React.useState('');
  const [formTipo, setFormTipo] = React.useState('pct');
  const [formValor, setFormValor] = React.useState('');
  const [formNotas, setFormNotas] = React.useState('');
  const [busqueda, setBusqueda] = React.useState('');
  const [mostrarLista, setMostrarLista] = React.useState(false);

  const URL = import.meta.env.VITE_SUPABASE_URL;
  // Use the logged-in user's JWT so RLS allows access to products/clients.
  // En demo mode no hay sesión → HDR queda null y no se consulta Supabase.
  const HDR = getSession()?.access_token ? getAuthHeaders() : null;

  const cargar = React.useCallback(async () => {
    if (!clientId || !orgId || !HDR) { setLoading(false); return; }
    setLoading(true);
    try {
      const [r1, r2] = await Promise.all([
        fetch(URL + '/rest/v1/client_product_overrides?cliente_id=eq.' + clientId + '&org_id=eq.' + orgId + '&select=*&order=created_at.desc', { headers: HDR }),
        fetch(URL + '/rest/v1/products?org_id=eq.' + orgId + '&select=uuid,name,precio_venta&order=name.asc', { headers: HDR }),
      ]);
      const overrides = await r1.json();
      const prods = await r2.json();
      setItems(Array.isArray(overrides) ? overrides : []);
      setProducts(Array.isArray(prods) ? prods : []);
    } catch (e) {
      console.error('[DescuentosPanel]', e);
    }
    setLoading(false);
  }, [clientId, orgId, URL]);

  React.useEffect(() => { cargar(); }, [cargar]);

  const agregar = async () => {
    if (!formProd || !formValor) return alert('Completá producto y valor');
    const v = parseFloat(formValor);
    if (isNaN(v) || v <= 0) return alert('Valor inválido');
    if (formTipo === 'pct' && v > 100) return alert('El descuento no puede ser mayor a 100%');

    const body = {
      org_id: orgId,
      cliente_id: clientId,
      producto_uuid: formProd,
      descuento_pct: formTipo === 'pct' ? v : null,
      precio_override: formTipo === 'precio' ? v : null,
      notas: formNotas || null,
    };

    try {
      const res = await fetch(URL + '/rest/v1/client_product_overrides', {
        method: 'POST',
        headers: { ...HDR, 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.text();
        if (err.includes('duplicate')) return alert('Ya existe un descuento para este producto. Editá el existente o eliminalo primero.');
        throw new Error(err);
      }
      setShowForm(false);
      setFormProd(''); setFormValor(''); setFormNotas(''); setFormTipo('pct'); setBusqueda(''); setMostrarLista(false);
      cargar();
    } catch (e) {
      alert('Error al guardar: ' + e.message);
    }
  };

  const eliminar = async (id) => {
    if (!confirm('¿Eliminar este descuento?')) return;
    try {
      await fetch(URL + '/rest/v1/client_product_overrides?id=eq.' + id, {
        method: 'DELETE',
        headers: { ...HDR, Prefer: 'return=minimal' },
      });
      cargar();
    } catch (e) {
      alert('Error: ' + e.message);
    }
  };

  const filtrados = busqueda
    ? products.filter(p => p.name?.toLowerCase().includes(busqueda.toLowerCase()))
    : products;

  const prodNombre = (uuid) => products.find(p => p.uuid === uuid)?.name || ('Producto');

  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:16}}>
        <div style={{fontFamily:'Playfair Display,serif',fontSize:18,color:'#1a1a1a'}}>
          Descuentos especiales
        </div>
        {!showForm && (
          <button onClick={() => setShowForm(true)} style={{padding:'8px 16px',background:'#1a1a1a',color:'#fff',border:'none',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:600}}>
            + Agregar descuento
          </button>
        )}
      </div>

      {showForm && (
        <div style={{background:'#fafafa',padding:16,borderRadius:10,marginBottom:16,border:'1px solid #e5e5e5'}}>
          <div style={{display:'grid',gridTemplateColumns:'2fr 1fr 1fr',gap:10,marginBottom:10}}>
            <div style={{position:'relative'}}>
              <label style={{fontSize:11,color:'#666',display:'block',marginBottom:4,fontWeight:600}}>Producto</label>
              <input type="text" placeholder="Escribí el nombre del producto..." value={busqueda}
                onChange={e => { setBusqueda(e.target.value); setFormProd(''); setMostrarLista(true); }}
                onFocus={() => setMostrarLista(true)}
                style={{width:'100%',padding:'8px 10px',border:`1px solid ${formProd ? '#059669' : '#ddd'}`,borderRadius:6,fontSize:13}} />
              {formProd
                ? <div style={{fontSize:11,color:'#059669',marginTop:4,fontWeight:600}}>✓ Producto seleccionado</div>
                : null}
              {mostrarLista && busqueda.trim() && !formProd && (
                <div style={{position:'absolute',zIndex:30,left:0,right:0,top:'100%',marginTop:4,background:'#fff',border:'1px solid #ddd',borderRadius:8,maxHeight:240,overflowY:'auto',boxShadow:'0 8px 24px rgba(0,0,0,.12)'}}>
                  {filtrados.length === 0
                    ? <div style={{padding:'10px 12px',fontSize:13,color:'#999'}}>Sin resultados para “{busqueda}”</div>
                    : filtrados.slice(0,50).map(p => (
                      <div key={p.uuid}
                        onMouseDown={e => { e.preventDefault(); setFormProd(p.uuid); setBusqueda(p.name); setMostrarLista(false); }}
                        style={{padding:'8px 12px',fontSize:13,cursor:'pointer',borderBottom:'1px solid #f3f4f6',color:'#1a1a1a'}}
                        onMouseEnter={e => e.currentTarget.style.background = '#f0fdf4'}
                        onMouseLeave={e => e.currentTarget.style.background = '#fff'}>
                        {p.name}
                      </div>
                    ))}
                </div>
              )}
            </div>
            <div>
              <label style={{fontSize:11,color:'#666',display:'block',marginBottom:4,fontWeight:600}}>Tipo</label>
              <select value={formTipo} onChange={e => setFormTipo(e.target.value)} style={{width:'100%',padding:'8px 10px',border:'1px solid #ddd',borderRadius:6,fontSize:13}}>
                <option value="pct">% descuento</option>
                <option value="precio">Precio fijo</option>
              </select>
            </div>
            <div>
              <label style={{fontSize:11,color:'#666',display:'block',marginBottom:4,fontWeight:600}}>{formTipo === 'pct' ? '% (ej: 10)' : 'Precio'}</label>
              <input type="number" step="0.01" value={formValor} onChange={e => setFormValor(e.target.value)} style={{width:'100%',padding:'8px 10px',border:'1px solid #ddd',borderRadius:6,fontSize:13}} />
            </div>
          </div>
          <div style={{marginBottom:10}}>
            <label style={{fontSize:11,color:'#666',display:'block',marginBottom:4,fontWeight:600}}>Notas (opcional)</label>
            <input type="text" placeholder="Ej: acuerdo desde mar/2026" value={formNotas} onChange={e => setFormNotas(e.target.value)} style={{width:'100%',padding:'8px 10px',border:'1px solid #ddd',borderRadius:6,fontSize:13}} />
          </div>
          <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
            <button onClick={() => { setShowForm(false); setFormProd(''); setFormValor(''); setFormNotas(''); setBusqueda(''); setMostrarLista(false); }} style={{padding:'8px 16px',background:'#fff',color:'#666',border:'1px solid #ddd',borderRadius:6,cursor:'pointer',fontSize:13}}>Cancelar</button>
            <button onClick={agregar} style={{padding:'8px 16px',background:'#1a1a1a',color:'#fff',border:'none',borderRadius:6,cursor:'pointer',fontSize:13,fontWeight:600}}>Guardar</button>
          </div>
        </div>
      )}

      {loading ? (
        <div style={{padding:'20px 0',textAlign:'center',color:'#888',fontSize:13}}>Cargando...</div>
      ) : items.length === 0 ? (
        <div style={{padding:'20px 0',textAlign:'center',color:'#888',fontSize:13}}>
          Sin descuentos especiales. Los precios se calculan según la lista asignada al cliente.
        </div>
      ) : (
        <div style={{display:'grid',gap:8}}>
          {items.map(it => (
            <div key={it.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'12px 14px',background:'#fafafa',borderRadius:8,border:'1px solid #eee'}}>
              <div style={{flex:1}}>
                <div style={{fontSize:14,fontWeight:600,color:'#1a1a1a',marginBottom:2}}>{prodNombre(it.producto_uuid)}</div>
                <div style={{fontSize:12,color:'#666'}}>
                  {it.descuento_pct ? (Number(it.descuento_pct) + '% off sobre lista') : ('Precio fijo: $' + Number(it.precio_override).toFixed(2))}
                  {it.notas ? ' · ' + it.notas : ''}
                </div>
              </div>
              <button onClick={() => eliminar(it.id)} style={{padding:'6px 12px',background:'#fff',color:'#dc2626',border:'1px solid #fecaca',borderRadius:6,cursor:'pointer',fontSize:12}}>Eliminar</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ClientesTab(){
  const { clientes: items, setClientes: setItems, ventas, cfes, priceListas, session, products, brandCfg = {} } = useApp();
  const { isAdmin, isVendedor } = useRole();
  const navigate = useNavigate();
  const G="#3a7d1e";
  const [agingOpen, setAgingOpen] = useState(false);
  // selId MUST be declared before crmMetrics useMemo (which references it)
  const [selId,setSelId]=useState(null);

  // Aging report — deuda por antigüedad desde CFEs con saldo pendiente
  const agingData = useMemo(() => {
    const now = new Date();
    const buckets = { c0_30: [], c31_60: [], c61_90: [], c91plus: [] };
    const byCli = {};
    cfes
      .filter(cfe => cfe.saldoPendiente > 0 && cfe.clienteId)
      .forEach(cfe => {
        const daysRef = cfe.fechaVenc ? cfe.fechaVenc : cfe.fecha;
        const dias = Math.floor((now - new Date(daysRef)) / 86400000);
        const cli = cfe.clienteId;
        if (!byCli[cli]) byCli[cli] = { nombre: cfe.clienteNombre, total: 0 };
        byCli[cli].total += cfe.saldoPendiente;
        const bucket = dias <= 30 ? 'c0_30' : dias <= 60 ? 'c31_60' : dias <= 90 ? 'c61_90' : 'c91plus';
        if (!buckets[bucket].find(x => x.id === cli))
          buckets[bucket].push({ id: cli, nombre: cfe.clienteNombre, monto: 0 });
        buckets[bucket].find(x => x.id === cli).monto += cfe.saldoPendiente;
      });
    return {
      buckets,
      totalDeuda: Object.values(byCli).reduce((a, v) => a + v.total, 0),
      clientesConDeuda: Object.keys(byCli).length,
    };
  }, [cfes]);

  // ── CRM metrics for the selected client ──────────────────────────────────
  const crmMetrics = useMemo(() => {
    if (!selId) return null;
    const clienteVentas = ventas
      .filter(v => v.clienteId === selId && v.estado !== 'cancelada')
      .sort((a, b) => new Date(b.creadoEn) - new Date(a.creadoEn));
    if (clienteVentas.length === 0) return { ventasCount: 0, totalComprado: 0, ticketPromedio: 0, diasDesdeUltima: null, topProductos: [], ultimasVentas: [] };
    const totalComprado   = clienteVentas.reduce((s, v) => s + Number(v.total || 0), 0);
    const ticketPromedio  = totalComprado / clienteVentas.length;
    const ultimaFecha     = new Date(clienteVentas[0].creadoEn);
    const diasDesdeUltima = Math.floor((Date.now() - ultimaFecha) / 86400000);
    // Top products by total quantity across all sales
    const prodMap = {};
    clienteVentas.forEach(v => (v.items || []).forEach(it => {
      const k = it.nombre || it.productoId;
      prodMap[k] = (prodMap[k] || 0) + Number(it.cantidad || 0);
    }));
    const topProductos = Object.entries(prodMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([nombre, cantidad]) => ({ nombre, cantidad }));
    // Saldo pendiente de CFEs abiertos para este cliente
    const saldoPendiente = cfes
      .filter(c => c.clienteId === selId && ['emitida','cobrado_parcial'].includes(c.status))
      .reduce((s, c) => s + (c.saldoPendiente || c.total || 0), 0);
    // P&L — margen por cliente basado en costoUnit registrado en cada item
    let ingresosBrutos = 0, costoTotal = 0, itemsConCosto = 0, itemsTotal = 0;
    clienteVentas.forEach(v => (v.items || []).forEach(it => {
      const qty     = Number(it.cantidad || 0);
      const precio  = Number(it.precioUnit || 0);
      const costo   = Number(it.costoUnit  || 0);
      ingresosBrutos += qty * precio;
      itemsTotal++;
      if (costo > 0) { costoTotal += qty * costo; itemsConCosto++; }
    }));
    const ganancia        = ingresosBrutos - costoTotal;
    const margenPct       = ingresosBrutos > 0 ? (ganancia / ingresosBrutos) * 100 : 0;
    const tieneCosto      = itemsConCosto > 0;
    const coberturasCosto = itemsTotal > 0 ? Math.round((itemsConCosto / itemsTotal) * 100) : 0;

    return { ventasCount: clienteVentas.length, totalComprado, ticketPromedio, diasDesdeUltima,
             topProductos, ultimasVentas: clienteVentas.slice(0, 5), allVentas: clienteVentas,
             saldoPendiente, ingresosBrutos, costoTotal, ganancia, margenPct, tieneCosto, coberturasCosto };
  }, [selId, ventas, cfes]);
  // ── P&L ranking — todos los clientes con costo disponible ──────────────
  const clienteRanking = useMemo(() => {
    return items.map(cli => {
      const cliVentas = ventas.filter(v => v.clienteId === cli.id && v.estado !== 'cancelada');
      let ingresos = 0, costo = 0, itemsConCosto = 0, itemsTotal = 0;
      cliVentas.forEach(v => (v.items || []).forEach(it => {
        const qty = Number(it.cantidad || 0);
        ingresos += qty * Number(it.precioUnit || 0);
        itemsTotal++;
        if (Number(it.costoUnit || 0) > 0) {
          costo += qty * Number(it.costoUnit);
          itemsConCosto++;
        }
      }));
      const ganancia  = ingresos - costo;
      const margenPct = ingresos > 0 ? (ganancia / ingresos) * 100 : null;
      return { id: cli.id, nombre: cli.nombre, ingresos, costo, ganancia, margenPct,
               ventasCount: cliVentas.length, tieneCosto: itemsConCosto > 0 };
    })
    .filter(c => c.tieneCosto && c.ventasCount > 0)
    .sort((a, b) => (b.margenPct || 0) - (a.margenPct || 0));
  }, [items, ventas]);

  // ── Client scoring — Arcor TOKIN style (frecuencia x volumen x margen x recencia) ──
  const clientScores = useMemo(() => {
    var map = {};
    items.forEach(function(cli) {
      var cliVentas = ventas.filter(function(v) { return v.clienteId === cli.id && v.estado !== 'cancelada'; });
      if (cliVentas.length === 0) { map[cli.id] = { score: 0, label: 'Sin actividad', color: '#9ca3af' }; return; }
      var totalComprado = cliVentas.reduce(function(s, v) { return s + Number(v.total || 0); }, 0);
      var fechas = cliVentas.map(function(v) { return new Date(v.creadoEn || v.fecha).getTime(); }).sort(function(a,b) { return b - a; });
      var diasDesde = Math.floor((Date.now() - fechas[0]) / 86400000);
      var ingresos = 0, costoT = 0;
      cliVentas.forEach(function(v) { (v.items||[]).forEach(function(it) {
        var q = Number(it.cantidad||0);
        ingresos += q * Number(it.precioUnit||0);
        if (Number(it.costoUnit||0) > 0) costoT += q * Number(it.costoUnit);
      }); });
      var margenPct = ingresos > 0 ? ((ingresos - costoT) / ingresos) * 100 : 20;
      var score = Math.min(100, Math.round(
        (Math.min(cliVentas.length, 20) / 20 * 30) +
        (Math.min(totalComprado, 50000) / 50000 * 30) +
        (margenPct > 0 ? Math.min(margenPct, 40) / 40 * 20 : 10) +
        (Math.max(0, 20 - diasDesde / 3))
      ));
      var color = score >= 70 ? '#059669' : score >= 40 ? '#d97706' : '#dc2626';
      var label = score >= 70 ? 'Premium' : score >= 40 ? 'Regular' : 'En riesgo';
      map[cli.id] = { score: score, label: label, color: color };
    });
    return map;
  }, [items, ventas]);

  const { confirm, ConfirmDialog } = useConfirm();
  const TIPOS=["Panadería","Heladería","Pastelería","HORECA","Catering","Supermercado","Otro"];
  const TCOLOR={"Panadería":"#f59e0b","Heladería":"#3b82f6","Pastelería":"#ec4899","HORECA":"#8b5cf6","Catering":"#06b6d4","Supermercado":"#10b981","Otro":"#6b7280"};
  const emptyForm={nombre:'',codigo:'',tipo:'Panadería',condPago:'credito_30',limiteCredito:'',emailFacturacion:'',telefonoCobranza:'',emailCobranza:'',rut:'',telefono:'',email:'',direccion:'',direccionFiscal:'',fiscalIgualEntrega:false,ciudad:'',contacto:'',notas:'',listaId:'',horarioDesde:'',horarioHasta:'',diasRecepcion:'',zonaEntrega:'',vendedorId:'',grupoId:'',envioMetodos:[],envioMetodoDefault:'',envioDestinoDefault:''};
  const [form,setForm]=useState(emptyForm);
  const [editId,setEditId]=useState(null);
  
  
  const [q,setQ]=useState('');
  const [filtro,setFiltro]=useState('Todos');
  const [filtroVendedor,setFiltroVendedor]=useState('');
  const [filtroLista,setFiltroLista]=useState('');
  const [seleccionados,setSeleccionados]=useState([]);
  const [accionMasiva,setAccionMasiva]=useState({lista:'',vendedor:'',condPago:'',zona:'',tipo:''});
  const [aplicando,setAplicando]=useState(false);
  const [vista,setVista]=useState('lista');
  const [showImporter, setShowImporter] = useState(false);
  const [msg,setMsg]=useState('');
  const usersList = LS.get('aryes-users', []).filter(u => u.active !== false);
  const [verTodasVentas, setVerTodasVentas]=useState(false);
  const sel=items.find(x=>x.id===selId);

  // ── persist to Supabase clients table (non-blocking) ────────
  const syncClient = (client) => {
    db.upsert('clients', {
      id:                client.id,
      name:              client.nombre            || '',
      type:              client.tipo              || 'Otro',
      rut:               client.rut               || '',
      phone:             client.telefono          || '',
      email:             client.email             || '',
      email_facturacion: client.emailFacturacion  || '',
      telefono_cobranza: client.telefonoCobranza  || '',
      email_cobranza:    client.emailCobranza     || '',
      contact:           client.contacto          || '',
      contacto:          client.contacto          || '',
      address:           client.direccion         || '',
      direccion_fiscal:  client.direccionFiscal    || '',
      ciudad:            client.ciudad            || '',
      cond_pago:         client.condPago          || 'credito_30',
      limite_credito:    client.limiteCredito ? Number(client.limiteCredito) : null,
      lista_id:          client.listaId || null,
      codigo:            client.codigo || null,
      horario_desde:     client.horarioDesde || null,
      horario_hasta:     client.horarioHasta  || null,
      dias_recepcion:    client.diasRecepcion    || null,
      lat:               client.lat ?? null,
      lng:               client.lng ?? null,
      geocoded_at:       client.geocodedAt || null,
      notes:             client.notas             || '',
      notas_entrega:     client.notasEntrega      || '',
      vendedor_id:       client.vendedorId        || null,
      grupo_id:          client.grupoId           || null,
      zona_entrega:      client.zonaEntrega       || '',
      // Métodos de envío habilitados para este cliente (ids de brandcfg.envio.metodos).
      // null/vacío = ve todos los métodos de la org (compat. con clientes viejos).
      envio_metodos:     Array.isArray(client.envioMetodos) && client.envioMetodos.length ? client.envioMetodos : null,
      // Método de envío pre-seleccionado por defecto en el checkout del portal (id de brandcfg.envio.metodos).
      envio_metodo_default: client.envioMetodoDefault || null,
      // Destino de agencia pre-cargado (localidad/sucursal) para este cliente.
      envio_destino_default: client.envioDestinoDefault || null,
      pais:              client.pais              || '',
      created_at:        client.creado            || new Date().toISOString(),
    }, 'id').catch(e=>{
      console.warn('[ClientesTab] syncClient failed:', e?.message||e);
      const em = ((e?.message||'')+'').toLowerCase();
      if(e?.code==='23505' || em.includes('clients_org_codigo') || ((em.includes('duplicate')||em.includes('unique')) && em.includes('codigo'))){
        setMsg('❌ El código "'+(client.codigo||'')+'" ya está en uso por otro cliente. Cambialo y volvé a guardar.');
      } else {
        setMsg('⚠ Cliente guardado localmente — no se pudo sincronizar con el servidor');
      }
      setTimeout(()=>setMsg(''),6000);
    });
  };

  const save=()=>{
    if(!form.nombre.trim()){setMsg('Nombre obligatorio');return;}
    if(form.nombre.length>200){setMsg('Nombre demasiado largo (max 200 caracteres)');return;}
    if(form.email&&!/^[^@]+@[^@]+\.[^@]+$/.test(form.email)){setMsg('Email inválido');return;}
    const isNew = !editId;
    const newId = isNew ? crypto.randomUUID() : editId;
    // Código único por org: si ya hay otro cliente con el mismo código, no se guarda.
    const cod = (form.codigo||'').trim();
    if(cod){
      const dup = items.find(x=>x.id!==newId && (x.codigo||'').trim().toLowerCase()===cod.toLowerCase());
      if(dup){ setMsg('⚠ El código "'+cod+'" ya lo usa el cliente "'+(dup.nombre||dup.name||'')+'". El código debe ser único.'); setTimeout(()=>setMsg(''),6000); return; }
    }
    const record = isNew
      ? {...form, codigo: cod, id: newId, creado: new Date().toISOString(), lat: null, lng: null, geocodedAt: null, horarioDesde: null, horarioHasta: null}
      : {...items.find(x=>x.id===editId), ...form, codigo: cod};
    if (form.fiscalIgualEntrega) record.direccionFiscal = record.direccion || '';
    // Si lo crea un vendedor, queda auto-asignado a él (su email) para que
    // aparezca en su lista. El admin asigna manualmente con el selector.
    if (isNew && isVendedor) record.vendedorId = session?.email || session?.username || '';
    const upd = isNew
      ? [...items, record]
      : items.map(x=>x.id===editId ? record : x);
    setItems(upd);
    syncClient(record);                          // → Supabase clients table
    setMsg(editId?'Cliente actualizado':'Cliente agregado');
    setForm(emptyForm);setEditId(null);setVista('lista');
    setTimeout(()=>setMsg(''),3000);
  };

  const del=async(id)=>{
    const ok = await confirm({ title:'¿Eliminar cliente?', description:'Esta acción no se puede deshacer.', variant:'danger' });
    if(!ok) return;
    const upd=items.filter(x=>x.id!==id);
    setItems(upd);
    db.del('clients',{id}).catch(e=>{
      console.warn('[ClientesTab] delete client failed:', e?.message||e);
      setMsg('⚠ Eliminado localmente — no se pudo sincronizar con el servidor');
      setTimeout(()=>setMsg(''),5000);
    });
    setVista('lista');
  };

  const edit=(x)=>{setForm({nombre:x.nombre,codigo:x.codigo||'',tipo:x.tipo,rut:x.rut||'',telefono:x.telefono||'',email:x.email||'',direccion:x.direccion||'',direccionFiscal:x.direccionFiscal||'',fiscalIgualEntrega:(!x.direccionFiscal||x.direccionFiscal===x.direccion),ciudad:x.ciudad||'',contacto:x.contacto||'',notas:x.notas||'',condPago:x.condPago||'credito_30',limiteCredito:x.limiteCredito||'',emailFacturacion:x.emailFacturacion||'',telefonoCobranza:x.telefonoCobranza||'',emailCobranza:x.emailCobranza||'',listaId:x.listaId||'',horarioDesde:x.horarioDesde||'',horarioHasta:x.horarioHasta||'',diasRecepcion:x.diasRecepcion||'',zonaEntrega:x.zonaEntrega||'',vendedorId:x.vendedorId||'',grupoId:x.grupoId||'',envioMetodos:Array.isArray(x.envioMetodos)?x.envioMetodos:[],envioMetodoDefault:x.envioMetodoDefault||'',envioDestinoDefault:x.envioDestinoDefault||''});setEditId(x.id);setVista('form');};
  const filtered=items.filter(x=>
    (!q||x.nombre.toLowerCase().includes(q.toLowerCase())||(x.ciudad||'').toLowerCase().includes(q.toLowerCase())||(x.contacto||'').toLowerCase().includes(q.toLowerCase()))
    &&(filtro==='Todos'||x.tipo===filtro)
    &&(!filtroVendedor||(filtroVendedor==='sin-asignar'?!x.vendedorId:x.vendedorId===filtroVendedor))
    &&(!filtroLista||(filtroLista==='sin-lista'?!x.listaId:x.listaId===filtroLista))
  );
  const inp={width:'100%',padding:'8px 10px',border:'1px solid #e5e7eb',borderRadius:6,fontSize:13,fontFamily:'inherit',boxSizing:'border-box'};
  const backBtn=<button onClick={()=>{setVista('lista');setEditId(null);setForm(emptyForm);}} style={{background:'none',border:'none',cursor:'pointer',fontSize:20,color:'#666',marginRight:8}}>←</button>;
  if(vista==='form')return(
    <section style={{padding:'32px 40px',maxWidth:700,margin:'0 auto'}}>
      <div style={{display:'flex',alignItems:'center',marginBottom:28}}>{backBtn}<h2 style={{fontFamily:'Playfair Display,serif',fontSize:26,color:'#1a1a1a',margin:0}}>{editId?'Editar cliente':'Nuevo cliente'}</h2></div>
      {msg&&<div style={{background:'#f0fdf4',border:'1px solid #bbf7d0',borderRadius:8,padding:'10px 16px',marginBottom:16,color:G,fontSize:13}}>{msg}</div>}

      {/* ── Ranking P&L de clientes ─────────────────────────────────────── */}
      {clienteRanking.length > 0 && (
        <div style={{background:'#fff',border:'1px solid #e2e2de',borderRadius:12,padding:'16px 20px',marginBottom:20}}>
          <div style={{fontSize:11,fontWeight:700,color:'#9a9a98',textTransform:'uppercase',letterSpacing:.5,marginBottom:12}}>
            Rentabilidad por cliente (últimas ventas con costo)
          </div>
          <div style={{display:'grid',gap:6}}>
            {clienteRanking.slice(0,5).map((c,i) => {
              const margen = c.margenPct;
              const color  = margen>=20?G:margen>=10?'#d97706':'#dc2626';
              const emoji  = margen>=20?'🟢':margen>=10?'🟡':'🔴';
              return (
                <div key={c.id}
                  onClick={()=>setSelId(c.id)}
                  style={{display:'flex',alignItems:'center',gap:12,padding:'8px 10px',borderRadius:8,cursor:'pointer',background:selId===c.id?'#f0fdf4':'transparent',':hover':{background:'#f9f9f7'}}}>
                  <span style={{fontSize:12,color:'#9a9a98',width:16,textAlign:'center',flexShrink:0}}>{i+1}</span>
                  <span style={{flex:1,fontSize:13,fontWeight:500,color:'#1a1a18'}}>{c.nombre}</span>
                  <span style={{fontSize:11,color:'#9a9a98'}}>{c.ventasCount} ventas</span>
                  <div style={{width:80,height:6,background:'#f0f0ec',borderRadius:4,flexShrink:0}}>
                    <div style={{height:6,borderRadius:4,background:color,width:`${Math.min(100,Math.max(0,margen))}%`}}/>
                  </div>
                  <span style={{fontSize:13,fontWeight:700,color,width:52,textAlign:'right',flexShrink:0}}>
                    {emoji} {margen.toFixed(0)}%
                  </span>
                </div>
              );
            })}
            {clienteRanking.length > 5 && (
              <div style={{fontSize:11,color:'#9a9a98',textAlign:'center',paddingTop:4}}>
                + {clienteRanking.length - 5} clientes más — seleccioná uno para ver su P&L completo
              </div>
            )}
          </div>
        </div>
      )}
      <div style={{background:'#fff',borderRadius:12,padding:28,boxShadow:'0 1px 4px rgba(0,0,0,.06)',display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}}>
        {[{l:'Nombre *',k:'nombre',full:true},{l:'Código',k:'codigo'},{l:'Tipo',k:'tipo',sel:true},{l:'RUT',k:'rut'},{l:'Teléfono',k:'telefono'},{l:'Email',k:'email'},{l:'Contacto',k:'contacto'},{l:'Dirección de entrega',k:'direccion',full:true},{l:'Dirección fiscal',k:'direccionFiscal',full:true},{l:'Ciudad',k:'ciudad'},{l:'Zona de entrega',k:'zonaEntrega'},{l:'Notas',k:'notas',full:true,ta:true},{l:'Cond. pago',k:'condPago',sel2:true},{l:'Límite crédito ('+(brandCfg?.tax_country?getTaxConfig(brandCfg.tax_country).currency:'UYU')+')',k:'limiteCredito'},{l:'Email facturación',k:'emailFacturacion',full:true},{l:'Tel. cobranza / administración',k:'telefonoCobranza'},{l:'Email cobranza / administración',k:'emailCobranza'},{l:'Lista de precios',k:'listaId',sel3:true},{l:'Horario recepción (desde)',k:'horarioDesde',type:'time'},{l:'Horario recepción (hasta)',k:'horarioHasta',type:'time'},{l:'Días que reciben',k:'diasRecepcion'}].map(fld=>{
          if(fld.k==='direccionFiscal' && form.fiscalIgualEntrega) return null;
          return (
          <div key={fld.k} style={{gridColumn:fld.full?'1/-1':'auto'}}>
            <label style={{fontSize:11,fontWeight:600,color:'#666',textTransform:'uppercase',letterSpacing:.5,display:'block',marginBottom:4}}>{fld.l}</label>
            {fld.sel?<select value={form[fld.k]} onChange={e=>setForm(p=>({...p,[fld.k]:e.target.value}))} style={{...inp,background:'#fff'}}>{TIPOS.map(t=><option key={t}>{t}</option>)}</select>
            :fld.sel2?<select value={form[fld.k]} onChange={e=>setForm(p=>({...p,[fld.k]:e.target.value}))} style={{...inp,background:'#fff'}}><option value='contado'>Contado</option><option value='credito_15'>Crédito 15 días</option><option value='credito_30'>Crédito 30 días</option><option value='credito_60'>Crédito 60 días</option><option value='credito_90'>Crédito 90 días</option></select>
            :fld.sel3?<select value={form[fld.k]||''} onChange={e=>setForm(p=>({...p,[fld.k]:e.target.value||null}))} style={{...inp,background:'#fff'}}><option value=''>Sin lista asignada</option>{priceListas.filter(l=>l.activa!==false).map(l=><option key={l.id} value={l.id}>{l.nombre}</option>)}</select>
            :fld.type==='time'?<select value={form[fld.k]||''} onChange={e=>setForm(p=>({...p,[fld.k]:e.target.value||null}))} style={{...inp,background:'#fff'}}><option value=''>--:--</option>{HORAS_DIA.map(h=><option key={h} value={h}>{h}</option>)}</select>
            :fld.ta?<textarea value={form[fld.k]} onChange={e=>setForm(p=>({...p,[fld.k]:e.target.value}))} rows={3} style={{...inp,resize:'vertical'}} />
            :<input value={form[fld.k]} onChange={e=>setForm(p=>({...p,[fld.k]:e.target.value}))} style={inp} />}
            {fld.k==='direccion' && (
              <label style={{display:'flex',alignItems:'center',gap:8,marginTop:8,fontSize:13,color:'#374151',cursor:'pointer',userSelect:'none'}}>
                <input type="checkbox" checked={!!form.fiscalIgualEntrega} onChange={e=>setForm(p=>({...p,fiscalIgualEntrega:e.target.checked}))} style={{width:16,height:16,cursor:'pointer',accentColor:G}} />
                La dirección fiscal es la misma que la de entrega
              </label>
            )}
          </div>
          );
        })}
        {/* Vendedor asignado (solo visible para admin) — campo del form, fila completa */}
        {session?.role==='admin' && <div style={{gridColumn:'1/-1'}}>
          <label style={{fontSize:11,fontWeight:600,color:'#888',display:'block',marginBottom:4}}>VENDEDOR ASIGNADO</label>
          <select value={form.vendedorId||''} onChange={e=>setForm(p=>({...p,vendedorId:e.target.value}))} style={{...inp,background:'#fff'}}>
            <option value="">Sin asignar (visible para todos)</option>
            {usersList.filter(u=>(u.role==='vendedor'||u.role==='admin')&&(u.email||u.username||u.name)).map(u=><option key={u.email||u.username||u.name} value={u.email||u.username||u.name}>{u.name||u.username} ({u.role})</option>)}
          </select>
        </div>}
        {/* Grupo de cliente (Fase A): define defaults; la ficha siempre manda sobre el grupo */}
        {Array.isArray(brandCfg?.gruposCliente) && brandCfg.gruposCliente.filter(g=>g&&g.id&&String(g.nombre||'').trim()).length > 0 && (
          <div style={{gridColumn:'1/-1'}}>
            <label style={{fontSize:11,fontWeight:600,color:'#888',display:'block',marginBottom:4}}>GRUPO DE CLIENTE</label>
            <div style={{fontSize:12,color:'#6a6a68',marginBottom:8}}>Define los valores por defecto de este cliente (envíos, condición de pago). Lo que cargues abajo en la ficha siempre manda sobre el grupo.</div>
            <select value={form.grupoId||''} onChange={e=>setForm(p=>({...p,grupoId:e.target.value}))} style={{...inp,background:'#fff',maxWidth:360}}>
              <option value="">Sin grupo</option>
              {brandCfg.gruposCliente.filter(g=>g&&g.id&&String(g.nombre||'').trim()).map(g=><option key={g.id} value={g.id}>{g.nombre}</option>)}
            </select>
          </div>
        )}
        {/* Métodos de envío habilitados para este cliente (de brandcfg.envio.metodos) */}
        {Array.isArray(brandCfg?.envio?.metodos) && brandCfg.envio.metodos.length > 0 && (
          <div style={{gridColumn:'1/-1'}}>
            <label style={{fontSize:11,fontWeight:600,color:'#888',display:'block',marginBottom:4}}>MÉTODOS DE ENVÍO HABILITADOS</label>
            <div style={{fontSize:12,color:'#6a6a68',marginBottom:8}}>Marcá cómo puede recibir este cliente (ej: al del interior solo agencia). Si no marcás ninguno, ve todos.</div>
            <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
              {brandCfg.envio.metodos.filter(m=>m&&m.id&&String(m.nombre||'').trim()).map(m=>{
                const on=Array.isArray(form.envioMetodos)&&form.envioMetodos.includes(m.id);
                return (
                  <label key={m.id} style={{display:'flex',alignItems:'center',gap:7,padding:'8px 12px',borderRadius:8,cursor:'pointer',border:on?`1px solid ${G}`:'1px solid #e5e7eb',background:on?'#f0fdf4':'#fff',fontSize:13,color:'#374151',userSelect:'none'}}>
                    <input type="checkbox" checked={on} onChange={e=>setForm(p=>{const cur=Array.isArray(p.envioMetodos)?p.envioMetodos:[];return {...p,envioMetodos:e.target.checked?[...cur,m.id]:cur.filter(x=>x!==m.id)};})} style={{width:16,height:16,cursor:'pointer',accentColor:G}} />
                    {m.nombre}
                  </label>
                );
              })}
            </div>
            {/* Método predeterminado: el que aparece pre-seleccionado en el checkout.
                Sale de los habilitados para el cliente; si no restringió, de todos. */}
            {(() => {
              const todos = brandCfg.envio.metodos.filter(m=>m&&m.id&&String(m.nombre||'').trim());
              const permit = Array.isArray(form.envioMetodos) && form.envioMetodos.length ? form.envioMetodos : null;
              const opciones = permit ? todos.filter(m=>permit.includes(m.id)) : todos;
              return (
                <div style={{marginTop:14}}>
                  <label style={{fontSize:11,fontWeight:600,color:'#888',display:'block',marginBottom:4}}>MÉTODO DE ENVÍO PREDETERMINADO</label>
                  <div style={{fontSize:12,color:'#6a6a68',marginBottom:8}}>El que aparece pre-seleccionado en el checkout de este cliente. Igual lo puede cambiar.</div>
                  <select value={form.envioMetodoDefault||''} onChange={e=>setForm(p=>({...p,envioMetodoDefault:e.target.value}))}
                    style={{width:'100%',maxWidth:320,padding:'9px 12px',border:'1px solid #e5e7eb',borderRadius:8,fontSize:13,color:'#374151',background:'#fff',cursor:'pointer'}}>
                    <option value="">Sin predeterminado (última usada)</option>
                    {opciones.map(m=> <option key={m.id} value={m.id}>{m.nombre}</option>)}
                  </select>
                  {opciones.some(m=>m.tipo==='agencia') && (
                    <div style={{marginTop:14}}>
                      <label style={{fontSize:11,fontWeight:600,color:'#888',display:'block',marginBottom:4}}>DESTINO DE AGENCIA PREDETERMINADO</label>
                      <div style={{fontSize:12,color:'#6a6a68',marginBottom:8}}>Localidad o sucursal a la que suele mandar por agencia. Aparece pre-cargado en el checkout. Igual lo puede cambiar.</div>
                      <input value={form.envioDestinoDefault||''} onChange={e=>setForm(p=>({...p,envioDestinoDefault:e.target.value}))}
                        placeholder="Ej: Agencia Central Maldonado"
                        style={{width:'100%',maxWidth:320,padding:'9px 12px',border:'1px solid #e5e7eb',borderRadius:8,fontSize:13,color:'#374151',background:'#fff'}} />
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
        <div style={{gridColumn:'1/-1',display:'flex',gap:10,justifyContent:'flex-end',marginTop:8,borderTop:'1px solid #f0f0ed',paddingTop:16}}>
          <button onClick={()=>{setVista('lista');setEditId(null);}} style={{padding:'10px 20px',border:'1px solid #e5e7eb',borderRadius:8,background:'#fff',color:'#666',cursor:'pointer',fontSize:13,fontWeight:500}}>Cancelar</button>
          <button onClick={save} style={{padding:'10px 24px',background:G,color:'#fff',border:'none',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:13}}>{editId?'Guardar cambios':'Agregar cliente'}</button>
        </div>
      </div>
    </section>
  );
  if(vista==='detalle'&&sel)return(
    <section style={{padding:'32px 40px',maxWidth:700,margin:'0 auto'}}>
      {/* Header con acciones directas */}
      <div style={{display:'flex',alignItems:'center',marginBottom:24}}>
        {backBtn}
        <h2 style={{fontFamily:'Playfair Display,serif',fontSize:26,color:'#1a1a1a',margin:'0',flex:1}}>{sel.nombre}</h2>
        <span style={{background:TCOLOR[sel.tipo]||'#6b7280',color:'#fff',fontSize:11,fontWeight:600,padding:'3px 10px',borderRadius:20,marginRight:10}}>{sel.tipo}</span>
      </div>

      {/* Acciones directas */}
      <div style={{display:'flex',gap:8,marginBottom:20,flexWrap:'wrap'}}>
        {sel.telefono&&(
          <a href={`https://wa.me/${sel.telefono.replace(/\D/g,'')}`} target="_blank" rel="noreferrer"
            style={{display:'flex',alignItems:'center',gap:6,padding:'7px 14px',background:'#f0fdf4',border:'1px solid #bbf7d0',borderRadius:8,color:G,fontSize:12,fontWeight:700,textDecoration:'none'}}>
            💬 WhatsApp
          </a>
        )}
        {sel.telefono&&(
          <a href={`tel:${sel.telefono}`}
            style={{display:'flex',alignItems:'center',gap:6,padding:'7px 14px',background:'#f9fafb',border:'1px solid #e5e7eb',borderRadius:8,color:'#374151',fontSize:12,fontWeight:600,textDecoration:'none'}}>
            📞 Llamar
          </a>
        )}
        {sel.email&&(
          <a href={`mailto:${sel.email}`}
            style={{display:'flex',alignItems:'center',gap:6,padding:'7px 14px',background:'#f9fafb',border:'1px solid #e5e7eb',borderRadius:8,color:'#374151',fontSize:12,fontWeight:600,textDecoration:'none'}}>
            ✉ Email
          </a>
        )}
        <button onClick={()=>navigate('/app/ventas')}
          style={{display:'flex',alignItems:'center',gap:6,padding:'7px 14px',background:G,border:'none',borderRadius:8,color:'#fff',fontSize:12,fontWeight:700,cursor:'pointer'}}>
          + Nueva venta
        </button>
        {/* Link personalizado de pedidos */}
        <button onClick={()=>{
          const url=`${window.location.origin}/pedidos?cliente=${sel.id}`;
          navigator.clipboard.writeText(url).then(()=>{
            setMsg('✓ Link copiado — mandáselo al cliente por WhatsApp');
            setTimeout(()=>setMsg(''),4000);
          }).catch(()=>{
            setMsg('Link: '+url);
            setTimeout(()=>setMsg(''),8000);
          });
        }} style={{display:'flex',alignItems:'center',gap:6,padding:'7px 14px',
          background:'#2563eb',border:'none',borderRadius:8,cursor:'pointer',
          color:'#fff',fontSize:12,fontWeight:700}}>
          🔗 Link de pedidos
        </button>
      </div>

      {/* Saldo pendiente — solo si tiene deuda */}
      {crmMetrics&&crmMetrics.saldoPendiente>0&&(
        <div style={{background:'#fef2f2',border:'1px solid #fecaca',borderRadius:10,padding:'12px 16px',marginBottom:16,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <span style={{fontSize:13,fontWeight:700,color:'#dc2626'}}>⚠ Saldo pendiente de cobro</span>
          <span style={{fontSize:18,fontWeight:800,color:'#dc2626'}}>
            ${Number(crmMetrics.saldoPendiente).toLocaleString('es',{minimumFractionDigits:2,maximumFractionDigits:2})}
          </span>
        </div>
      )}

      {/* AI Insights — análisis inteligente tipo Arcor TOKIN */}
      <ClientInsights cliente={sel} metrics={crmMetrics} ventas={ventas} products={products} />

      <div style={{background:'#fff',borderRadius:12,padding:28,boxShadow:'0 1px 4px rgba(0,0,0,.06)',display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}}>
        {[{l:'RUT',v:sel.rut||'—'},{l:'Teléfono',v:sel.telefono||'—'},{l:'Email',v:sel.email||'—'},{l:'Contacto',v:sel.contacto||'—'},{l:'Dirección de entrega',v:sel.direccion||'—',full:true},{l:'Dirección fiscal',v:sel.direccionFiscal||'—',full:true},{l:'Ciudad',v:sel.ciudad||'—'},{l:'Cond. pago',v:{contado:'Contado',credito_15:'Crédito 15d',credito_30:'Crédito 30d',credito_60:'Crédito 60d',credito_90:'Crédito 90d'}[sel.condPago]||'—'},{l:'Lista de precios',v:sel.listaId?((priceListas.find(l=>l.id===sel.listaId)?.nombre)||sel.listaId):'Sin lista'},{l:'Horario recepción',v:(sel.horarioDesde||sel.horarioHasta)?(sel.horarioDesde||'?')+' – '+(sel.horarioHasta||'?'):'Sin restricción'},{l:'Límite crédito',v:sel.limiteCredito?(brandCfg?.tax_country?getTaxConfig(brandCfg.tax_country).currency:'UYU')+' '+sel.limiteCredito:'Sin límite'},{l:'Cliente desde',v:sel.creado?new Date(sel.creado).toLocaleDateString('es'):'—'},{l:'Notas',v:sel.notas||'—',full:true}].map(row=>(
          <div key={row.l} style={{gridColumn:row.full?'1/-1':'auto'}}>
            <div style={{fontSize:11,fontWeight:600,color:'#999',textTransform:'uppercase',letterSpacing:.5,marginBottom:3}}>{row.l}</div>
            <div style={{fontSize:14,color:'#1a1a1a'}}>{row.v}</div>
          </div>
        ))}
        <div style={{gridColumn:'1/-1',display:'flex',gap:10,justifyContent:'flex-end',marginTop:8,borderTop:'1px solid #f3f4f6',paddingTop:16}}>
          {isAdmin&&(
            <button onClick={async()=>{
              const nuevo = !(sel.portal_activo ?? true);
              const SB = import.meta.env.VITE_SUPABASE_URL;
              await fetch(`${SB}/rest/v1/clients?id=eq.${sel.id}&org_id=eq.${getOrgId()}`,{
                method:'PATCH',
                headers:getAuthHeaders({Prefer:'return=minimal'}),
                body:JSON.stringify({portal_activo:nuevo})
              });
              setItems(cs=>cs.map(c=>c.id===sel.id?{...c,portal_activo:nuevo}:c));
            }}
            style={{padding:'8px 18px',border:`1px solid ${(sel.portal_activo??true)?'#bbf7d0':'#fde68a'}`,borderRadius:8,
              background:(sel.portal_activo??true)?'#f0fdf4':'#fffbeb',
              color:(sel.portal_activo??true)?'#166534':'#92400e',cursor:'pointer',fontSize:13,fontWeight:600}}>
              {(sel.portal_activo??true)?'🛍 Portal activo':'🔒 Portal inactivo'}
            </button>
          )}
          {isAdmin&&<button onClick={()=>del(sel.id)} style={{padding:'8px 18px',border:'1px solid #fecaca',borderRadius:8,background:'#fff',color:'#dc2626',cursor:'pointer',fontSize:13}}>Eliminar</button>}
          {isAdmin&&<button onClick={()=>edit(sel)} style={{padding:'8px 20px',background:G,color:'#fff',border:'none',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:13}}>Editar</button>}
        </div>
      </div>

      {/* ── Teléfonos adicionales ─────────────────────────────── */}
      <div style={{background:'#fff',borderRadius:12,padding:24,boxShadow:'0 1px 4px rgba(0,0,0,.06)',marginTop:16}}>
        <PhonesPanel clientId={sel.id} orgId={getOrgId()} />
      </div>

      {/* ── Direcciones de entrega ────────────────────────────── */}
      <div style={{background:'#fff',borderRadius:12,padding:24,boxShadow:'0 1px 4px rgba(0,0,0,.06)',marginTop:16}}>
        <AddressesPanel clientId={sel.id} orgId={getOrgId()} />
      </div>

      {/* ── Descuentos especiales ─────────────────────────────── */}
      <div style={{background:'#fff',borderRadius:12,padding:24,boxShadow:'0 1px 4px rgba(0,0,0,.06)',marginTop:16}}>
        <DescuentosPanel clientId={sel.id} orgId={getOrgId()} />
      </div>

      {/* ── Actividad comercial ───────────────────────────────── */}
      {crmMetrics && (
        <div style={{marginTop:20,background:'#fff',borderRadius:12,padding:28,boxShadow:'0 1px 4px rgba(0,0,0,.06)'}}>
          <div style={{fontFamily:'Playfair Display,serif',fontSize:18,color:'#1a1a1a',marginBottom:16}}>
            Actividad comercial
          </div>

          {crmMetrics.ventasCount === 0 ? (
            <div style={{textAlign:'center',padding:'24px 0',color:'#888',fontSize:13}}>
              Sin ventas registradas para este cliente
            </div>
          ) : (
            <>
              {/* KPI strip */}
              <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:1,background:'#e2e2de',borderRadius:10,overflow:'hidden',marginBottom:20}}>
                {[
                  {l:'Compras totales', v: crmMetrics.ventasCount},
                  {l:'Total comprado',  v: (brandCfg?.tax_country?getTaxConfig(brandCfg.tax_country).currencySymbol:"$")+Number(crmMetrics.totalComprado).toLocaleString('es',{minimumFractionDigits:2,maximumFractionDigits:2})},
                  {l:'Ticket promedio', v: (brandCfg?.tax_country?getTaxConfig(brandCfg.tax_country).currencySymbol:"$")+Number(crmMetrics.ticketPromedio).toLocaleString('es',{minimumFractionDigits:2,maximumFractionDigits:2})},
                  {l:'Última compra',   v: crmMetrics.diasDesdeUltima === 0 ? 'Hoy' : crmMetrics.diasDesdeUltima === 1 ? 'Ayer' : `Hace ${crmMetrics.diasDesdeUltima}d`,
                   accent: crmMetrics.diasDesdeUltima > 30 ? '#dc2626' : crmMetrics.diasDesdeUltima > 14 ? '#d97706' : G},
                ].map(k => (
                  <div key={k.l} style={{background:'#fff',padding:'14px 16px'}}>
                    <div style={{fontSize:10,fontWeight:600,color:'#999',marginBottom:4}}>{k.l}</div>
                    <div style={{fontSize:18,fontWeight:700,color:k.accent||'#1a1a1a'}}>{k.v}</div>
                  </div>
                ))}
              </div>

              {/* ── P&L por cliente ─────────────────────────────────────── */}
              {crmMetrics.tieneCosto && (
                <div style={{background:'#f8fafc',border:'1px solid #e2e8f0',borderRadius:10,padding:'16px 20px',marginBottom:16}}>
                  <div style={{fontSize:11,fontWeight:700,color:'#64748b',textTransform:'uppercase',letterSpacing:.5,marginBottom:12}}>
                    Rentabilidad (P&L)
                  </div>
                  <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:12,marginBottom:12}}>
                    {[
                      { l:'Ingresos', v:(brandCfg?.tax_country?getTaxConfig(brandCfg.tax_country).currencySymbol:"$")+Number(crmMetrics.ingresosBrutos).toLocaleString('es',{minimumFractionDigits:0,maximumFractionDigits:0}), c:'#1a1a18' },
                      { l:'Costo', v:(brandCfg?.tax_country?getTaxConfig(brandCfg.tax_country).currencySymbol:"$")+Number(crmMetrics.costoTotal).toLocaleString('es',{minimumFractionDigits:0,maximumFractionDigits:0}), c:'#dc2626' },
                      { l:'Ganancia', v:(brandCfg?.tax_country?getTaxConfig(brandCfg.tax_country).currencySymbol:"$")+Number(crmMetrics.ganancia).toLocaleString('es',{minimumFractionDigits:0,maximumFractionDigits:0}), c:crmMetrics.ganancia>=0?G:'#dc2626' },
                    ].map(m=>(
                      <div key={m.l} style={{textAlign:'center'}}>
                        <div style={{fontSize:11,color:'#9a9a98',marginBottom:4}}>{m.l}</div>
                        <div style={{fontSize:15,fontWeight:700,color:m.c}}>{m.v}</div>
                      </div>
                    ))}
                  </div>
                  {/* Margen bar */}
                  <div>
                    <div style={{display:'flex',justifyContent:'space-between',fontSize:11,color:'#6a6a68',marginBottom:5}}>
                      <span>Margen bruto</span>
                      <span style={{fontWeight:700,color:crmMetrics.margenPct>=20?G:crmMetrics.margenPct>=10?'#d97706':'#dc2626'}}>
                        {crmMetrics.margenPct.toFixed(1)}%
                        {crmMetrics.margenPct>=20?' ✓':crmMetrics.margenPct>=10?' ⚠️':' 🔴'}
                      </span>
                    </div>
                    <div style={{background:'#e2e8f0',borderRadius:6,height:8}}>
                      <div style={{
                        background:crmMetrics.margenPct>=20?G:crmMetrics.margenPct>=10?'#d97706':'#dc2626',
                        borderRadius:6,height:8,
                        width:`${Math.min(100,Math.max(0,crmMetrics.margenPct))}%`,
                        transition:'width .4s'
                      }}/>
                    </div>
                    {crmMetrics.coberturasCosto < 80 && (
                      <div style={{fontSize:10,color:'#9a9a98',marginTop:5}}>
                        ⚠️ Solo {crmMetrics.coberturasCosto}% de items tienen costo cargado — el margen puede estar subestimado
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:20}}>
                {/* Top productos */}
                {crmMetrics.topProductos.length > 0 && (
                  <div>
                    <div style={{fontSize:11,fontWeight:700,color:'#999',textTransform:'uppercase',letterSpacing:.5,marginBottom:10}}>Productos más comprados</div>
                    {crmMetrics.topProductos.map((p,i) => (
                      <div key={p.nombre} style={{display:'flex',alignItems:'center',gap:10,padding:'7px 0',borderBottom:i<crmMetrics.topProductos.length-1?'1px solid #f3f4f6':'none'}}>
                        <span style={{width:20,height:20,borderRadius:'50%',background:G+'22',color:G,fontSize:11,fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>{i+1}</span>
                        <span style={{flex:1,fontSize:13,color:'#1a1a1a'}}>{p.nombre}</span>
                        <span style={{fontSize:12,color:'#888'}}>{Number(p.cantidad).toLocaleString('es')} u.</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Historial de ventas — expandible */}
                <div>
                  <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}>
                    <div style={{fontSize:11,fontWeight:700,color:'#999',textTransform:'uppercase',letterSpacing:.5}}>
                      Historial de compras ({crmMetrics.ventasCount})
                    </div>
                    {crmMetrics.allVentas.length > 5 && (
                      <button onClick={()=>setVerTodasVentas(v=>!v)}
                        style={{background:'none',border:'none',cursor:'pointer',fontSize:11,fontWeight:700,color:G,padding:0}}>
                        {verTodasVentas ? 'Ver menos ▲' : `Ver todas (${crmMetrics.allVentas.length}) ▼`}
                      </button>
                    )}
                  </div>
                  {(verTodasVentas ? crmMetrics.allVentas : crmMetrics.ultimasVentas).map((v,i) => {
                    const ECOL={pendiente:'#f59e0b',confirmada:'#3b82f6',preparada:'#8b5cf6',entregada:G,cancelada:'#9ca3af'};
                    const lista = verTodasVentas ? crmMetrics.allVentas : crmMetrics.ultimasVentas;
                    return(
                      <div key={v.id} style={{display:'flex',alignItems:'center',gap:10,padding:'7px 0',borderBottom:i<lista.length-1?'1px solid #f3f4f6':'none'}}>
                        <span style={{fontSize:12,color:'#888',minWidth:56}}>{v.creadoEn?new Date(v.creadoEn).toLocaleDateString('es',{day:'2-digit',month:'short'}):'—'}</span>
                        <span style={{fontSize:11,fontWeight:700,color:'#888',minWidth:60}}>{v.nroVenta}</span>
                        <span style={{flex:1,fontSize:13,fontWeight:700,color:G}}>${Number(v.total||0).toLocaleString('es',{minimumFractionDigits:2,maximumFractionDigits:2})}</span>
                        <span style={{fontSize:10,fontWeight:700,color:ECOL[v.estado]||'#888',background:(ECOL[v.estado]||'#888')+'18',padding:'2px 8px',borderRadius:20}}>{v.estado}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
  return(
    <>{ConfirmDialog}
      {showImporter && (
        <ClienteImporter
          onClose={() => setShowImporter(false)}
          onImported={() => setShowImporter(false)}
        />
      )}
      <section style={{padding:'32px 40px',maxWidth:1100,margin:'0 auto'}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:24,flexWrap:'wrap',gap:12}}>
        <h2 style={{fontFamily:'Playfair Display,serif',fontSize:28,color:'#1a1a1a',margin:0}}>Clientes <span style={{fontSize:16,color:'#888',fontWeight:400}}>({filtered.length})</span></h2>
        {(isAdmin||isVendedor)&&<div style={{display:'flex',gap:8}}>
        <button onClick={()=>setVista('form')} style={{background:G,color:'#fff',border:'none',padding:'9px 20px',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:13}}>+ Nuevo cliente</button>
        {isAdmin&&<button onClick={()=>window.location.href='/app/importar-clientes'} style={{background:'#fff',color:G,border:`1px solid ${G}`,padding:'9px 20px',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:13}}>↑ Importar clientes</button>}
      </div>}
      </div>
      {msg&&<div style={{background:'#f0fdf4',border:'1px solid #bbf7d0',borderRadius:8,padding:'10px 16px',marginBottom:16,color:G,fontSize:13}}>{msg}</div>}
      <div style={{display:'flex',gap:10,marginBottom:seleccionados.length>0?8:20,flexWrap:'wrap',alignItems:'center'}}>
        <input placeholder="Buscar nombre o ciudad..." value={q} onChange={e=>setQ(e.target.value)} style={{flex:1,minWidth:200,padding:'8px 12px',border:'1px solid #e5e7eb',borderRadius:8,fontSize:13,fontFamily:'inherit'}} />
        <select value={filtro} onChange={e=>setFiltro(e.target.value)} style={{padding:'8px 12px',border:'1px solid #e5e7eb',borderRadius:8,fontSize:13,fontFamily:'inherit',background:'#fff'}}>
          <option>Todos</option>{TIPOS.map(t=><option key={t}>{t}</option>)}
        </select>
        <select value={filtroVendedor} onChange={e=>setFiltroVendedor(e.target.value)} style={{padding:'8px 12px',border:'1px solid #e5e7eb',borderRadius:8,fontSize:13,fontFamily:'inherit',background:'#fff'}}>
          <option value=''>Todos los vendedores</option>
          <option value='sin-asignar'>Sin asignar</option>
          {usersList.filter(u=>(u.role==='vendedor'||u.role==='admin')&&(u.email||u.username||u.name)).map(u=><option key={u.email||u.username||u.name} value={u.email||u.username||u.name}>{u.name||u.username}{u.codigo?' ('+u.codigo+')':''}</option>)}
        </select>
        <select value={filtroLista} onChange={e=>setFiltroLista(e.target.value)} style={{padding:'8px 12px',border:'1px solid #e5e7eb',borderRadius:8,fontSize:13,fontFamily:'inherit',background:'#fff'}}>
          <option value=''>Todas las listas</option>
          <option value='sin-lista'>Sin lista asignada</option>
          {priceListas.filter(l=>l.activa!==false).map(l=><option key={l.id} value={l.id}>{l.nombre}</option>)}
        </select>
        {filtered.length>0&&<label style={{display:'flex',alignItems:'center',gap:6,fontSize:12,color:'#6a6a68',cursor:'pointer',whiteSpace:'nowrap'}}>
          <input type='checkbox' checked={seleccionados.length===filtered.length&&filtered.length>0} onChange={e=>{setSeleccionados(e.target.checked?filtered.map(x=>x.id):[]);}} style={{cursor:'pointer'}}/>
          {seleccionados.length===0?'Seleccionar todos':seleccionados.length+' seleccionados'}
        </label>}
      </div>
      {seleccionados.length>0&&<div style={{background:'#1a1a18',borderRadius:10,padding:'12px 16px',marginBottom:16,display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}}>
        <span style={{fontSize:12,color:'#fff',fontWeight:600,marginRight:4}}>{seleccionados.length} cliente{seleccionados.length!==1?'s':''} seleccionado{seleccionados.length!==1?'s':''}</span>
        <select value={accionMasiva.lista} onChange={e=>setAccionMasiva(a=>({...a,lista:e.target.value}))} style={{padding:'6px 10px',borderRadius:6,fontSize:12,border:'none',background:'#333',color:'#fff'}}>
          <option value=''>Lista de precios...</option>
          <option value='__quitar__'>Quitar lista</option>
          {priceListas.filter(l=>l.activa!==false).map(l=><option key={l.id} value={l.id}>{l.nombre}</option>)}
        </select>
        <select value={accionMasiva.vendedor} onChange={e=>setAccionMasiva(a=>({...a,vendedor:e.target.value}))} style={{padding:'6px 10px',borderRadius:6,fontSize:12,border:'none',background:'#333',color:'#fff'}}>
          <option value=''>Vendedor...</option>
          <option value='__quitar__'>Sin asignar</option>
          {usersList.filter(u=>(u.role==='vendedor'||u.role==='admin')&&(u.email||u.username||u.name)).map(u=><option key={u.email||u.username||u.name} value={u.email||u.username||u.name}>{u.name||u.username}</option>)}
        </select>
        <select value={accionMasiva.condPago} onChange={e=>setAccionMasiva(a=>({...a,condPago:e.target.value}))} style={{padding:'6px 10px',borderRadius:6,fontSize:12,border:'none',background:'#333',color:'#fff'}}>
          <option value=''>Condición de pago...</option>
          <option value='contado'>Contado</option>
          <option value='credito_15'>Crédito 15d</option>
          <option value='credito_30'>Crédito 30d</option>
          <option value='credito_60'>Crédito 60d</option>
          <option value='credito_90'>Crédito 90d</option>
        </select>
        <button disabled={aplicando||(!accionMasiva.lista&&!accionMasiva.vendedor&&!accionMasiva.condPago&&!accionMasiva.zona&&!accionMasiva.tipo)} onClick={async()=>{
          if(!accionMasiva.lista&&!accionMasiva.vendedor&&!accionMasiva.condPago&&!accionMasiva.zona&&!accionMasiva.tipo)return;
          const cant=seleccionados.length;
          if(!window.confirm('Vas a modificar '+cant+' cliente'+(cant!==1?'s':'')+'. ¿Confirmar?'))return;
          setAplicando(true);
          let ok=0,fail=0;
          for(const cid of seleccionados){
            try{
              const patch={};
              if(accionMasiva.lista)patch.lista_id=accionMasiva.lista==='__quitar__'?null:accionMasiva.lista;
              if(accionMasiva.vendedor)patch.vendedor_id=accionMasiva.vendedor==='__quitar__'?null:accionMasiva.vendedor;
              if(accionMasiva.condPago)patch.cond_pago=accionMasiva.condPago;
              if(accionMasiva.zona)patch.zona_entrega=accionMasiva.zona==='__quitar__'?'':accionMasiva.zona;
              if(accionMasiva.tipo)patch.type=accionMasiva.tipo;
              if(Object.keys(patch).length>0) await db.patch('clients',patch,{id:cid});
              ok++;
            }catch(e){fail++;}
          }
          setItems(prev=>prev.map(x=>{
            if(!seleccionados.includes(x.id))return x;
            const upd={...x};
            if(accionMasiva.lista)upd.listaId=accionMasiva.lista==='__quitar__'?null:accionMasiva.lista;
            if(accionMasiva.vendedor)upd.vendedorId=accionMasiva.vendedor==='__quitar__'?null:accionMasiva.vendedor;
            if(accionMasiva.condPago)upd.condPago=accionMasiva.condPago;
            if(accionMasiva.zona)upd.zonaEntrega=accionMasiva.zona==='__quitar__'?'':accionMasiva.zona;
            if(accionMasiva.tipo)upd.tipo=accionMasiva.tipo;
            return upd;
          }));
          setSeleccionados([]);
          setAccionMasiva({lista:'',vendedor:'',condPago:'',zona:'',tipo:''});
          setAplicando(false);
          setMsg('✅ '+ok+' cliente'+(ok!==1?'s':'')+' actualizados'+(fail?' · ❌ '+fail+' con error':''));
        }} style={{padding:'6px 16px',background:G,color:'#fff',border:'none',borderRadius:6,cursor:aplicando?'wait':'pointer',fontWeight:600,fontSize:12,opacity:(!accionMasiva.lista&&!accionMasiva.vendedor&&!accionMasiva.condPago&&!accionMasiva.zona&&!accionMasiva.tipo)?0.5:1}}>
          {aplicando?'Aplicando...':'Aplicar'}
        </button>
        <select value={accionMasiva.zona} onChange={e=>setAccionMasiva(a=>({...a,zona:e.target.value}))} style={{padding:'6px 10px',borderRadius:6,fontSize:12,border:'none',background:'#333',color:'#fff'}}>
          <option value=''>Zona de entrega...</option>
          <option value='__quitar__'>Sin zona</option>
          {[...new Set(items.map(c=>c.zonaEntrega).filter(Boolean))].map(z=><option key={z} value={z}>{z}</option>)}
        </select>
        <select value={accionMasiva.tipo} onChange={e=>setAccionMasiva(a=>({...a,tipo:e.target.value}))} style={{padding:'6px 10px',borderRadius:6,fontSize:12,border:'none',background:'#333',color:'#fff'}}>
          <option value=''>Tipo de cliente...</option>
          {TIPOS.map(t=><option key={t} value={t}>{t}</option>)}
        </select>
        <button onClick={()=>{setSeleccionados([]);setAccionMasiva({lista:'',vendedor:'',condPago:'',zona:'',tipo:''}); }} style={{padding:'6px 12px',background:'#444',color:'#ccc',border:'none',borderRadius:6,cursor:'pointer',fontSize:12}}>Cancelar</button>
      </div>}
      {filtered.length===0?(
        <div style={{textAlign:'center',padding:'60px 20px',color:'#888'}}>
          <div style={{fontSize:40,marginBottom:12}}>👥</div>
          <p style={{fontSize:15,marginBottom:4}}>{items.length===0?'Todavía no hay clientes cargados':'Sin resultados para esa búsqueda'}</p>
          {items.length===0&&<button onClick={()=>setVista('form')} style={{marginTop:12,background:G,color:'#fff',border:'none',padding:'9px 20px',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:13}}>Agregar primer cliente</button>}
        </div>
      ):(
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(280px,1fr))',gap:14}}>
          {filtered.map(x=>(
            <div key={x.id} style={{background:seleccionados.includes(x.id)?'#f0fdf4':'#fff',borderRadius:10,padding:18,boxShadow:'0 1px 4px rgba(0,0,0,.06)',cursor:'pointer',border:seleccionados.includes(x.id)?'2px solid #059669':'1px solid #f3f4f6',position:'relative'}} onMouseEnter={e=>{e.currentTarget.style.boxShadow='0 4px 12px rgba(0,0,0,.1)';const chk=e.currentTarget.querySelector('.chk-hover');if(chk)chk.style.opacity='1';}} onMouseLeave={e=>{e.currentTarget.style.boxShadow='0 1px 4px rgba(0,0,0,.06)';const chk=e.currentTarget.querySelector('.chk-hover');if(chk&&!seleccionados.includes(x.id))chk.style.opacity='0';}}>
              <div className='chk-hover' onClick={e=>{e.stopPropagation();setSeleccionados(prev=>prev.includes(x.id)?prev.filter(id=>id!==x.id):[...prev,x.id]);}} style={{position:'absolute',top:8,left:8,width:18,height:18,borderRadius:'50%',background:seleccionados.includes(x.id)?'#059669':'rgba(0,0,0,0.15)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:2,opacity:seleccionados.includes(x.id)?1:0,transition:'opacity .15s',cursor:'pointer'}}>
                {seleccionados.includes(x.id)&&<svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M2 5l2.5 2.5L8 3" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
              </div>
              <div onClick={e=>{if(seleccionados.length>0){e.stopPropagation();setSeleccionados(prev=>prev.includes(x.id)?prev.filter(id=>id!==x.id):[...prev,x.id]);}else{setSelId(x.id);setVista('detalle');}}} style={{display:'flex',flexDirection:'column',gap:0}}>
              <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',marginBottom:10}}>
                <div style={{fontWeight:600,fontSize:15,color:'#1a1a1a',lineHeight:1.3}}>{x.nombre}{x.vendedorId?<span style={{fontSize:9,background:'#dbeafe',color:'#2563eb',padding:'1px 6px',borderRadius:8,marginLeft:6,fontWeight:500}}>{x.vendedorId.split('@')[0]}</span>:<span style={{fontSize:9,background:'#fef3c7',color:'#92400e',padding:'1px 6px',borderRadius:8,marginLeft:6,fontWeight:500}}>Sin asignar</span>}</div>
                <div style={{display:'flex',alignItems:'center',gap:6,flexShrink:0,marginLeft:8}}>
                  {clientScores[x.id] && clientScores[x.id].score > 0 && (
                    <div title={clientScores[x.id].label} style={{width:26,height:26,borderRadius:'50%',border:'2px solid '+clientScores[x.id].color,display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,fontWeight:800,color:clientScores[x.id].color}}>{clientScores[x.id].score}</div>
                  )}
                  <span style={{background:TCOLOR[x.tipo]||'#6b7280',color:'#fff',fontSize:10,fontWeight:700,padding:'3px 8px',borderRadius:20}}>{x.tipo}</span>
                </div>
              </div>
              {x.ciudad&&<div style={{fontSize:12,color:'#666',marginBottom:4}}>📍 {x.ciudad}</div>}
              {x.telefono&&<div style={{fontSize:12,color:'#666',marginBottom:4}}>📞 {x.telefono}</div>}
              {x.contacto&&<div style={{fontSize:12,color:'#666'}}>👤 {x.contacto}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
      {/* ── Aging report ──────────────────────────────────────────────────────── */}
      <div style={{marginTop:24,background:'#fff',borderRadius:12,padding:20,boxShadow:'0 1px 4px rgba(0,0,0,.06)'}}>
        <button onClick={()=>setAgingOpen(o=>!o)}
          style={{width:'100%',display:'flex',alignItems:'center',gap:10,background:'none',border:'none',cursor:'pointer',padding:0,textAlign:'left'}}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#059669" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
          <span style={{fontFamily:"Inter,sans-serif",fontSize:13,fontWeight:600,color:'#1a1a18',flex:1}}>
            Aging de deuda
            {agingData.totalDeuda > 0 && <span style={{marginLeft:8,fontSize:12,color:'#dc2626',fontWeight:700}}>US$ {agingData.totalDeuda.toFixed(0)}</span>}
            {agingData.totalDeuda === 0 && <span style={{marginLeft:8,fontSize:12,color:'#059669',fontWeight:500}}>Sin deuda</span>}
            {agingData.clientesConDeuda > 0 && <span style={{marginLeft:8,fontSize:11,color:'#9a9a98'}}>{agingData.clientesConDeuda} clientes</span>}
          </span>
          <span style={{fontSize:11,color:'#9ca3af'}}>{agingOpen?'▲':'▼'}</span>
        </button>
        {agingOpen&&(
          <div style={{marginTop:16}}>
            {agingData.totalDeuda===0?(
              <div style={{textAlign:'center',padding:'20px',color:'#10b981',fontWeight:600,fontSize:13}}>
                ✓ Sin deuda pendiente
              </div>
            ):(
              <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:12,marginBottom:16}}>
                {[
                  {label:'0–30 días',key:'c0_30',color:'#10b981',bg:'#f0fdf4'},
                  {label:'31–60 días',key:'c31_60',color:'#f59e0b',bg:'#fffbeb'},
                  {label:'61–90 días',key:'c61_90',color:'#f97316',bg:'#fff7ed'},
                  {label:'+90 días',key:'c91plus',color:'#ef4444',bg:'#fef2f2'},
                ].map(({label,key,color,bg})=>{
                  const rows = agingData.buckets[key];
                  const total = rows.reduce((a,r)=>a+r.monto,0);
                  return(
                    <div key={key} style={{background:bg,borderRadius:10,padding:'14px 16px'}}>
                      <div style={{fontSize:11,fontWeight:700,color,marginBottom:4}}>{label}</div>
                      <div style={{fontSize:22,fontWeight:800,color}}>US$ {total.toFixed(0)}</div>
                      <div style={{fontSize:11,color:'#6b7280',marginTop:2}}>{rows.length} cliente{rows.length!==1?'s':''}</div>
                      {rows.length>0&&(
                        <div style={{marginTop:8,display:'flex',flexDirection:'column',gap:3}}>
                          {rows.sort((a,b)=>b.monto-a.monto).map(r=>(
                            <div key={r.id} style={{fontSize:11,display:'flex',justifyContent:'space-between'}}>
                              <span style={{color:'#374151',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',maxWidth:90}}>{r.nombre}</span>
                              <span style={{color,fontWeight:700}}>US$ {r.monto.toFixed(0)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div style={{fontSize:11,color:'#9ca3af',fontStyle:'italic'}}>
              Basado en la fecha de vencimiento de CFEs con saldo pendiente.
            </div>
          </div>
        )}
      </div>

    </section></>
  );
}

export default ClientesTab;
