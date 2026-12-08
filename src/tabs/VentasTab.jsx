import { getOrgConfigStatic } from '../hooks/useOrgConfig.js';
import BackButton from '../components/BackButton.jsx';
import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { db, SB_URL, SKEY, getAuthHeaders, fmt, getSession, getOrgId } from '../lib/constants.js';
import ModalCobro from './facturacion/ModalCobro.jsx';
import ModalFactura from './facturacion/ModalFactura.jsx';
import RemitoPDF from '../components/RemitoPDF.jsx';
import EtiquetasPDF from '../components/EtiquetasPDF.jsx';
import PedidosPortalPanel from '../components/PedidosPortalPanel.jsx';
import { sendPush } from '../hooks/usePushNotifications';
import { totalVenta, validarStock, snapshotStock, deducirStock, restaurarStock } from '../lib/stock.js';

// ── fetchNextNroVenta — calls Postgres sequence via RPC ───────────────────────
// Atomic: impossible to produce duplicates regardless of concurrent users.
// Falls back to local Math.max() only if the RPC fails (e.g. offline).
async function fetchNextNroVenta(ventasLocal, skipRpc = false) {
  if (skipRpc) {
    const nums = (ventasLocal || []).map(v => parseInt((v.nroVenta || 'V-0000').replace('V-', '')) || 0);
    return 'V-' + String((nums.length ? Math.max(...nums) : 0) + 1).padStart(4, '0');
  }
  try {
    const headers = getAuthHeaders({ 'Content-Type': 'application/json' });
    const r = await fetch(`${SB_URL}/rest/v1/rpc/next_nro_venta`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    if (r.ok) {
      const nro = await r.json();
      if (typeof nro === 'string' && nro.startsWith('V-')) return nro;
    }
  } catch { /* fallback below */ }
  // Offline fallback — still better than nothing
  const nums = (ventasLocal || []).map(v => parseInt((v.nroVenta || 'V-0000').replace('V-', '')) || 0);
  return 'V-' + String((nums.length ? Math.max(...nums) : 0) + 1).padStart(4, '0');
}

// ── callRpc — invoca una función Postgres SECURITY DEFINER ───────────────────
// Thin wrapper over the Supabase RPC endpoint.
// Returns { data } on success, throws on error with parsed message.
async function callRpc(fnName, params = {}) {
  const headers = getAuthHeaders({ 'Content-Type': 'application/json' });
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fnName}`, {
    method:  'POST',
    headers,
    body:    JSON.stringify(params),
  });
  if (r.ok) { const txt = await r.text(); return { data: txt ? JSON.parse(txt) : null }; }
  const err = await r.json().catch(() => ({}));
  // Postgres RAISE EXCEPTION messages come through as err.message
  throw new Error(err?.message || err?.hint || `RPC ${fnName} failed (${r.status})`);
}

// ── SearchSelect — combo buscable (escribir para filtrar) ────────────────────
// Reemplaza a <select> largos: el usuario escribe y filtra en vez de scrollear.
// options: [{ value, label, sub? }]. Ignora tildes/mayúsculas al buscar.
function SearchSelect({ options, value, onChange, placeholder, inputStyle }){
  const [open,setOpen]=useState(false);
  const [q,setQ]=useState('');
  const sel=options.find(o=>o.value===value);
  const norm=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  const nq=norm(q);
  const filtered=nq?options.filter(o=>norm(o.label).includes(nq)||norm(o.sub).includes(nq)):options;
  return (
    <div style={{position:'relative'}}>
      <input
        value={open?q:(sel?sel.label:'')}
        onChange={e=>{setQ(e.target.value);if(!open)setOpen(true);}}
        onFocus={()=>{setOpen(true);setQ('');}}
        onBlur={()=>setTimeout(()=>setOpen(false),150)}
        placeholder={sel?sel.label:(placeholder||'Buscar…')}
        style={inputStyle}
      />
      {open&&(
        <div style={{position:'absolute',zIndex:30,top:'calc(100% + 2px)',left:0,right:0,background:'#fff',border:'1px solid #e5e7eb',borderRadius:8,boxShadow:'0 4px 16px rgba(0,0,0,.12)',maxHeight:240,overflowY:'auto'}}>
          {filtered.length===0
            ? <div style={{padding:'10px 12px',fontSize:13,color:'#9ca3af'}}>Sin resultados</div>
            : filtered.slice(0,100).map(o=>(
                <div key={o.value}
                  onMouseDown={()=>{onChange(o.value);setOpen(false);setQ('');}}
                  style={{padding:'8px 12px',fontSize:13,cursor:'pointer',background:o.value===value?'#f0fdf4':'#fff',borderBottom:'1px solid #f3f4f6'}}>
                  <div style={{fontWeight:500,color:'#111827'}}>{o.label}</div>
                  {o.sub&&<div style={{fontSize:11,color:'#9ca3af'}}>{o.sub}</div>}
                </div>
              ))}
        </div>
      )}
    </div>
  );
}

function VentasTab(){
  const { products, setProducts, addMov, setHasPendingSync, ventas, setVentas,
          clientes, setClientes, priceListas, priceListItems, lotes,
          cfes, setCfes, cobros, setCobros, brandCfg , isDemoMode, session} = useApp();
  const isAdmin = session?.role === 'admin';
  const isVendedor = session?.role === 'vendedor';
  const G="#059669";
  const ESTADOS={pendiente:'#f59e0b',confirmada:'#3b82f6',preparada:'#8b5cf6',entregada:'#059669',cancelada:'#ef4444'};

  // clientes now reactive from AppContext → no focus refresh needed


  const [vista,setVista]=useState('lista');
  const [ventaSel,setVentaSel]=useState(null);
  const [msg,setMsg]=useState({text:'',type:'ok'});
  const [filtroEstado,setFiltroEstado]=useState('todos');
  const [busqueda,setBusqueda]=useState('');
  const [showCobro,setShowCobro]=useState(false);
  const [cobroPrefill,setCobroPrefill]=useState(null);
  const [showFacturar,setShowFacturar]=useState(false);
  const [facturarVenta,setFacturarVenta]=useState(null);
  const [remitoVenta,setRemitoVenta]=useState(null);
  const [etiquetaDespacho,setEtiquetaDespacho]=useState(null);
  const [monedaVenta,setMonedaVenta]=useState(brandCfg?.currency||'UYU');

  // Quick-cobro handler → same logic as FacturacionTab.handleSaveCobro
  const handleSaveCobroRapido = (cobro) => {
    const nuevo = { ...cobro, createdAt: new Date().toISOString() };
    setCobros([nuevo, ...cobros]);
    db.upsert('collections', {
      id: nuevo.id || (Math.random().toString(36).slice(2)),
      cliente_id:       nuevo.clienteId   || null,
      monto:            nuevo.monto,
      metodo:           nuevo.metodo,
      fecha:            nuevo.fecha,
      fecha_cheque:     nuevo.fechaCheque || null,
      facturas_aplicar: nuevo.facturasAplicar,
      notas:            nuevo.notas       || '',
      created_at:       nuevo.createdAt,
    }, 'id').catch(e => { console.warn('[VentasTab] cobro upsert failed:', e?.message||e); setHasPendingSync(true); });
    // Update CFE saldo if facturas applied
    if (cfes && cobro.facturasAplicar?.length) {
      // let FacturacionTab handle the saldo update on next render → cobro is persisted
    }
    setShowCobro(false);
    setCobroPrefill(null);
    showMsg('Cobro registrado');

    // Auto estado de cuenta (MercadoLibre: cobro genera comprobante automatico)
    const cli = clientes.find(c => c.id === cobro.clienteId);
    const tel = (cli?.telefono || '').replace(/[^0-9]/g, '');
    if (tel && cobro.monto > 0) {
      const saldoPend = cfes
        .filter(c => c.clienteId === cobro.clienteId && ['emitida','cobrado_parcial'].includes(c.status))
        .reduce((s, c) => s + (c.saldoPendiente || c.total || 0), 0);
      const saldoTras = Math.max(0, saldoPend - cobro.monto);
      const nombre    = (cobro.clienteNombre || cli?.nombre || '').split(' ')[0];
      const fecha     = new Date().toLocaleDateString((getOrgConfigStatic(brandCfg).locale), {day:'2-digit',month:'2-digit',year:'numeric'});
      const montoStr  = cobro.monto.toLocaleString((getOrgConfigStatic(brandCfg).locale), {minimumFractionDigits:2});
      const msg = [
        `Hola ${nombre}, confirmamos recepcion del pago:`,
        ``,
        `Monto recibido: *${getOrgConfigStatic(brandCfg).currencySymbol} ${montoStr}*`,
        `Forma de pago: ${cobro.metodo || 'Efectivo'}`,
        `Fecha: ${fecha}`,
        saldoTras > 0
          ? `Saldo pendiente: *${getOrgConfigStatic(brandCfg).currencySymbol} ${saldoTras.toLocaleString((getOrgConfigStatic(brandCfg).locale),{minimumFractionDigits:2})}*`
          : `Cuenta al dia \u2705`,
        ``,
        `Gracias por su pago. ${brandCfg?.name || ''}`
      ].join('\n');
      setTimeout(() => {
        if (window.confirm('Enviar comprobante por WhatsApp a ' + (cli?.nombre || cobro.clienteNombre) + '?')) {
          window.open('https://wa.me/' + tel + '?text=' + encodeURIComponent(msg), '_blank');
        }
      }, 400);
    }
  };

  const showMsg=(text,type='ok')=>{setMsg({text,type});setTimeout(()=>setMsg({text:'',type:'ok'}),4000);};

  // Form state
  const emptyForm={clienteId:'',clienteNombre:'',fecha:new Date().toISOString().split('T')[0],items:[],notas:'',descuento:0,toEmail:''};
  const [form,setForm]=useState(emptyForm);
  const [itemProd,setItemProd]=useState('');
  const [itemCant,setItemCant]=useState(1);
  const [itemPrecio,setItemPrecio]=useState(0);
  const [itemDesc,setItemDesc]=useState(0);    // descuento % puntual de la línea actual
  const [itemLote,setItemLote]=useState('');  // selected lote id for current item
  const [saving,setSaving]=useState(false);
  const [showNewClient,setShowNewClient]=useState(false);
  const [newClientNombre,setNewClientNombre]=useState('');
  const [defaultEmail,setDefaultEmail]=useState('');  // casilla de notificaciones de la org (solo para mostrar)

  // Trae la casilla por defecto a la que se envía el mail del pedido, para mostrarla
  // en el form y que el admin sepa a dónde va si deja el campo vacío.
  useEffect(()=>{
    if(isDemoMode)return;
    const tok=getSession()?.access_token;
    if(!tok)return;
    fetch(`${window.location.origin}/api/notify-venta`,{headers:{Authorization:'Bearer '+tok}})
      .then(r=>r.ok?r.json():null)
      .then(d=>{if(d?.defaultEmail)setDefaultEmail(d.defaultEmail);})
      .catch(()=>{});
  },[isDemoMode]);

  // eslint-disable-next-line no-unused-vars
  const costoTotal=(items)=>items.reduce((a,it)=>a+Number(it.cantidad)*Number(it.costoUnit||0),0);
  // eslint-disable-next-line no-unused-vars
  const margenPct=(venta,costo)=>venta>0?((venta-costo)/venta*100):0;
  const fmtPct=(n)=>fmt.percent(n);
  
  const waLink=(tel,msg)=>`https://wa.me/${(tel||'').replace(/\D/g,'')}?text=${encodeURIComponent(msg)}`;
  const waMensaje=(nombre,tipo,det)=>`Hola ${nombre||''}! ${tipo==='entrega'?`Confirmamos que ${det}.`:`Su pedido ha sido actualizado: ${det}.`} Gracias por su confianza.`;

  const agregarItem=()=>{
    if(!itemProd||Number(itemCant)<=0)return;
    const prod=products.find(p=>p.id===itemProd);
    if(!prod)return;
    const alreadyInCart=form.items.filter(i=>i.productoId===prod.id).reduce((s,i)=>s+(i.cantidad||0),0);
    const disponible=(prod.stock||0)-alreadyInCart;
    if(disponible < Number(itemCant)){
      showMsg(`Stock insuficiente. Disponible: ${disponible} ${prod.unit||'u'}`,'err');return;
    }
    // →→ Price list resolution →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
    // Priority: 1) manual override 2) custom item price in list 3) list discount 4) precioVenta
    let precio = Math.max(0, Number(prod.precioVenta || prod.precio || prod.price || 0));
    if (itemPrecio > 0) {
      precio = itemPrecio; // manual override always wins
    } else {
      const cli = clientes.find(c => c.id === form.clienteId);
      const listaId = cli?.listaId;
      if (listaId) {
        const customItem = priceListItems.find(it => it.listaId === listaId && it.productUuid === prod.id);
        if (customItem && customItem.precio > 0) {
          precio = customItem.precio; // exact custom price for this product in this list
        } else {
          const lista = priceListas.find(l => l.id === listaId);
          if (lista && lista.descuento > 0) {
            precio = Math.round(precio * (1 - lista.descuento / 100)); // global % discount
          }
        }
      }
    }
    const cant=Math.max(1, Math.round(Number(itemCant)));
    // Descuento por volumen: la mejor escala (mayor %) cuyo mínimo alcanza la cantidad.
    // Mismo criterio que el portal del cliente. Antes este descuento NO se aplicaba en
    // Ventas (solo en el portal), por eso "no funcionaba". Se combina con el descuento
    // manual de la línea tomando el MAYOR de los dos — no se acumulan, para no sobre-descontar.
    const volDto=(Array.isArray(prod.volume_tiers)?prod.volume_tiers:[]).reduce((mx,t)=>{
      const min=Math.floor(Number(t?.min)||0), d=Number(t?.dto)||0;
      return (min>1 && cant>=min && d>mx) ? d : mx;
    },0);
    // Descuento puntual de la línea: reduce el precio unitario de este producto.
    // precioLista guarda el precio antes del descuento (para mostrarlo tachado).
    const dpct=Math.min(100,Math.max(0,Number(itemDesc)||0,volDto));
    const precioFinal=dpct>0?Math.round(Number(precio)*(1-dpct/100)*100)/100:Number(precio);
    setForm(f=>({...f,items:[...f.items,{
      productoId:prod.id,
      nombre:prod.nombre||prod.name,
      cantidad:cant,
      precioLista:Number(precio),
      descPct:dpct,
      precioUnit:precioFinal,
      costoUnit:Number(prod.unitCost||0),
      unidad:prod.unit||prod.unidad||'u',
      subtotal:cant*precioFinal,
      loteId:   itemLote || undefined,
      loteNro:  itemLote ? (lotes.find(l=>l.id===itemLote)?.lote||undefined) : undefined,
    }]}));
    setItemProd('');setItemCant(1);setItemPrecio(0);setItemDesc(0);setItemLote('');
  };

  const addNewClientInline=()=>{
    if(!newClientNombre.trim())return;
    const cli={id:crypto.randomUUID(),nombre:newClientNombre.trim(),tipo:'Otro',creado:new Date().toISOString(),lat:null,lng:null,geocodedAt:null};
    const updCli=[...clientes,cli];
    setClientes(updCli);
    setForm(f=>({...f,clienteId:cli.id,clienteNombre:cli.nombre}));
    setNewClientNombre('');setShowNewClient(false);
  };

  const guardarVenta=async()=>{
    if(saving)return;
    if(!form.clienteId&&!form.clienteNombre){showMsg('Seleccioná un cliente','err');return;}
    if(form.items.length===0){showMsg('Agregá al menos un producto','err');return;}

    // STOCK VALIDATION at save time
    const stockErrors=validarStock(form.items, products);
    if(stockErrors.length>0){showMsg(stockErrors[0],'err');return;}

    // CREDIT LIMIT VALIDATION — Amazon: correctness before committing
    if(form.clienteId){
      const cli = clientes.find(c => c.id === form.clienteId);
      const limite = Number(cli?.limiteCredito || 0);
      if(limite > 0){
        // Sum open CFEs (emitida + cobrado_parcial) for this client
        const deudaActual = cfes
          .filter(c => c.clienteId === form.clienteId && ['emitida','cobrado_parcial'].includes(c.status))
          .reduce((s, c) => s + (c.saldoPendiente || c.total || 0), 0);
        // Usar el total REAL calculado (totalVenta es la función de línea 145).
        // Antes se leía form.total, que está vacío/desactualizado en este punto
        // (el total recién se calcula al guardar), así que el chequeo de crédito
        // comparaba contra 0 y nunca se disparaba.
        const totalVentaNum = totalVenta(form.items, form.descuento);
        if(deudaActual + totalVentaNum > limite){
          const exceso = (deudaActual + totalVentaNum - limite).toLocaleString((getOrgConfigStatic(brandCfg).locale), {minimumFractionDigits:0});
          const deudaStr = deudaActual.toLocaleString((getOrgConfigStatic(brandCfg).locale), {minimumFractionDigits:0});
          const limiteStr = limite.toLocaleString((getOrgConfigStatic(brandCfg).locale), {minimumFractionDigits:0});
          const proceed = window.confirm(
            `⚠️ Límite de crédito excedido para ${cli.nombre}\n\n` +
            `Deuda actual: ${getOrgConfigStatic(brandCfg).currencySymbol} ${deudaStr}\n` +
            `Esta venta: ${getOrgConfigStatic(brandCfg).currencySymbol} ${totalVentaNum.toLocaleString((getOrgConfigStatic(brandCfg).locale),{minimumFractionDigits:0})}\n` +
            `Límite configurado: ${getOrgConfigStatic(brandCfg).currencySymbol} ${limiteStr}\n` +
            `Exceso: ${getOrgConfigStatic(brandCfg).currencySymbol} ${exceso}\n\n` +
            `¿Confirmar venta de todas formas?`
          );
          if(!proceed) return;
        }
      }
    }

    setSaving(true);
    try{
      const cl=clientes.find(c=>c.id===form.clienteId);
      const venta={
        ...form,
        id:crypto.randomUUID(),
        clienteNombre:cl?.nombre||form.clienteNombre,
        total:totalVenta(form.items,form.descuento),
        estado:'pendiente',
        nroVenta: await fetchNextNroVenta(ventas, isDemoMode),
        creadoEn:new Date().toISOString()
      };

      // DESCUENTA STOCK INMEDIATAMENTE al crear la venta
      const now=new Date().toISOString();
      // Capture stock BEFORE deduction → needed as lock value for patchWithLock
      const stockBefore=snapshotStock(form.items, products);
      const updProds=deducirStock(form.items, products, now);
      setProducts(updProds);

      // ── DEMO MODE: skip RPC, just commit optimistic state ────────────────
      if (isDemoMode) {
        console.debug('[VentasTab] demo mode — skipping create_venta RPC');
        const upd = [venta, ...ventas];
        setVentas(upd);
        // Generate demo CFE
        const demoIva = Math.round(venta.total * ((brandCfg?.iva_default || 22) / 100));
        const demoCfe = {
          id: 'demo-cfe-' + venta.id,
          numero: venta.nroVenta.replace('V-', 'E-'),
          tipo: 'e-Factura',
          moneda: brandCfg?.moneda || 'UYU',
          fecha: venta.fecha || venta.creadoEn?.split('T')[0] || new Date().toISOString().split('T')[0],
          fecha_venc: new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
          clienteId: venta.clienteId,
          clienteNombre: venta.clienteNombre,
          subtotal: venta.total - demoIva,
          iva_total: demoIva,
          total: venta.total,
          saldoPendiente: venta.total,
          status: 'emitida',
          items: venta.items,
          createdAt: venta.creadoEn,
        };
        setCfes(prev => [demoCfe, ...prev]);
        setForm(emptyForm);
        setVista('lista');
        showMsg('✅ Venta ' + venta.nroVenta + ' creada (demo) → stock descontado', 'ok');
        setSaving(false);
        return;
      }

      // ── Atomic DB write via create_venta RPC ──────────────────────────────
      // One Postgres transaction: validate stock + deduct + movements + venta + audit.
      // If anything fails, Postgres rolls back everything — no partial state.
      // Optimistic UI above gives immediate feedback; on error we revert.
      try {
        const userEmail = (getSession()?.email || 'sistema');
        await callRpc('create_venta', {
          p_id:             venta.id,
          p_nro_venta:      venta.nroVenta,
          p_cliente_id:     venta.clienteId || '',
          p_cliente_nombre: venta.clienteNombre || '',
          p_items:          venta.items,
          p_total:          venta.total,
          p_descuento:      venta.descuento || 0,
          p_notas:          venta.notas || '',
          p_fecha_entrega:  venta.fechaEntrega || '',
          p_creado_en:      venta.creadoEn,
          p_user_email:     userEmail,
          p_org_id:         getOrgId(),
        });
        // Set vendedor_id on the venta (not part of RPC signature)
        db.patch('ventas', { vendedor_id: userEmail }, 'id=eq.' + venta.id).catch(() => {});
      } catch (rpcErr) {
        // RPC failed — revert optimistic UI to keep client consistent with DB
        setProducts(products); // restore pre-optimistic products
        const errMsg = rpcErr?.message || '';
        if (errMsg.includes('insufficient_stock')) {
          const parts = errMsg.split(':');
          showMsg(`Stock insuficiente: ${parts[1]||'producto'} — disponible ${parts[2]||'?'}, solicitado ${parts[3]||'?'}`,'err');
        } else if (errMsg.includes('authentication_required')) {
          showMsg('Sesión expirada. Recargá la página.', 'err');
        } else {
          showMsg('Error al guardar la venta. Verificá tu conexión e intentá de nuevo.', 'err');
          console.error('[VentasTab] create_venta RPC failed:', errMsg);
        }
        setSaving(false);
        return;
      }

      // Mail del pedido (con la orden en PDF) — best-effort, no bloquea la UI.
      // Va a la casilla configurada de la org, o a form.toEmail si el admin la cargó.
      try{
        const tok=getSession()?.access_token;
        if(tok){
          fetch(`${window.location.origin}/api/notify-venta`,{
            method:'POST',
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+tok},
            body:JSON.stringify({
              clienteId:venta.clienteId||'',
              clienteNombre:venta.clienteNombre||'',
              items:venta.items,
              total:venta.total,
              notas:venta.notas||'',
              orderId:venta.id,
              toEmail:(form.toEmail||'').trim(),
            }),
          }).catch(()=>{});
        }
      }catch{/* best-effort */}

      const upd=[venta,...ventas];
      setVentas(upd);
      setForm(emptyForm);setVista('lista');
      showMsg(`✓ Venta ${venta.nroVenta} creada → stock descontado`,'ok');
    }finally{setSaving(false);}
  };

  const cambiarEstado=async(id,nuevoEstado)=>{
    const venta=ventas.find(v=>v.id===id);
    const userEmail=(getSession()?.email || 'sistema');
    const sessionToken=(getSession()?.access_token || '');

    // Optimistic update
    const ts=new Date().toISOString();
    const newEntry={from:venta?.estado,to:nuevoEstado,ts,user:userEmail};
    const upd=ventas.map(v=>v.id===id?{...v,estado:nuevoEstado,estadoLog:[...(v.estadoLog||[]),newEntry],updatedAt:ts}:v);
    setVentas(upd);
    if(ventaSel?.id===id)setVentaSel({...ventaSel,estado:nuevoEstado,estadoLog:[...(ventaSel.estadoLog||[]),newEntry]});

    // ── DEMO MODE: skip RPC, optimistic state already applied above ──────
    if (isDemoMode) {
      console.debug('[VentasTab] demo mode — skipping transition RPC:', nuevoEstado);
      showMsg('Estado → ' + nuevoEstado + ' (demo)', 'ok');
      return;
    }

    // Call state machine RPC (validates transition server-side)
    // For cancelada: skip transition RPC — cancel_venta handles state + stock restore atomically
    if (nuevoEstado === 'cancelada') { /* handled below by cancel_venta RPC */ }
    else try{
      const {SB_URL,SKEY}=await import('../lib/constants.js');
      const r=await fetch(SB_URL+'/rest/v1/rpc/transition_venta_state',{
        method:'POST',
        headers:{apikey:SKEY,Authorization:'Bearer '+sessionToken,'Content-Type':'application/json'},
        body:JSON.stringify({p_venta_id:id,p_new_estado:nuevoEstado,p_user_email:userEmail})
      });
      if(!r.ok){
        const err=await r.json().catch(()=>({}));
        const msg=err?.message||'';
        if(msg.includes('invalid_transition')){
          // Revert optimistic update
          setVentas(ventas);
          if(ventaSel?.id===id)setVentaSel(venta||null);
          showMsg('Transición no permitida: '+venta?.estado+' → '+nuevoEstado,'err');
          return;
        }
        console.warn('[VentasTab] transition RPC failed:',msg);
      }
    }catch(e){
      console.warn('[VentasTab] transition RPC error:',e?.message||e);
    }
    // Handle side effects + auto-notifications (MercadoLibre: transitions generate events)
    const estado=nuevoEstado;

    // Espejar el estado al pedido del portal (b2b_orders) para que el CLIENTE vea
    // el avance en su historial: Confirmado -> Preparando -> En camino -> Entregado.
    // Sin esto, el portal quedaba congelado en "Confirmado" aunque la venta avanzara.
    // (En la Fase 4, SimpliRoute disparará 'entregada' por webhook y caerá acá igual.)
    if (venta?.orderId) {
      const SB_URL_B2B=import.meta.env.VITE_SUPABASE_URL;
      if (SB_URL_B2B) fetch(`${SB_URL_B2B}/rest/v1/b2b_orders?id=eq.${venta.orderId}&org_id=eq.${getOrgId()}`,{
        method:'PATCH',
        headers:getAuthHeaders({Prefer:'return=minimal'}),
        body:JSON.stringify({estado}),
      }).catch(()=>{});

      // Fase 4 — al PREPARAR el pedido, lo mandamos a ruta en SimpliRoute. El
      // endpoint es no-op si la org no conectó SimpliRoute o lo tiene apagado,
      // así que es seguro dispararlo siempre (fire-and-forget, sin bloquear la UI).
      if (estado === 'preparada') {
        fetch('/api/simpliroute?action=push', {
          method:'POST',
          headers:getAuthHeaders({'Content-Type':'application/json'}),
          body:JSON.stringify({orderId:venta.orderId}),
        }).catch(()=>{});
      }
    }

    // Web Push — notificar al admin en otros dispositivos (Delivery Hero automatic events)
    const orgId = (getSession()?.orgId || getOrgId());
    if (estado === 'en_ruta') {
      sendPush(orgId, {
        title: 'Venta en camino',
        body:  `${venta?.clienteNombre || 'Cliente'} — ${venta?.nroVenta || ''} salió en ruta`,
        url:   '/?tab=ventas',
        tag:   'venta-en-ruta-' + (venta?.id || ''),
      }).catch(() => {});
    }
    if (estado === 'entregada') {
      sendPush(orgId, {
        title: 'Entrega confirmada',
        body:  `${venta?.clienteNombre || 'Cliente'} — ${venta?.nroVenta || ''} entregado`,
        url:   '/?tab=ventas',
        tag:   'venta-entregada-' + (venta?.id || ''),
      }).catch(() => {});
    }

    // Auto WhatsApp when venta goes en_ruta — notify client with tracking info
    if(estado==='en_ruta' && venta?.clienteId){
      const cli = clientes.find(c => c.id === venta.clienteId);
      const tel = (cli?.telefono||'').replace(/[^0-9]/g,'');
      if(tel){
        const nombre = (venta.clienteNombre||'').split(' ')[0];
        const msg    = `Hola ${nombre}, tu pedido ${venta.nroVenta} ya esta en camino. Te avisamos cuando llegue a tu local!`;
        setTimeout(()=>{ window.open('https://wa.me/'+tel+'?text='+encodeURIComponent(msg),'_blank'); }, 300);
      }
    }
    if(estado==='cancelada'&&venta&&venta.estado!=='cancelada'){
      // Optimistic UI: restore stock locally immediately
      const now=new Date().toISOString();
      const updProds=restaurarStock(venta.items||[], products, now);
      setProducts(updProds);

      // ── DEMO MODE: skip cancel RPC ──────────────────────────────────────
      if (isDemoMode) {
        console.debug('[VentasTab] demo mode — skipping cancel RPC');
        showMsg('Venta cancelada (demo) → stock restaurado', 'ok');
        return;
      }

      // Atomic DB cancel via RPC
      const userEmail=(getSession()?.email || 'sistema');
      callRpc('cancel_venta',{p_venta_id:id,p_user_email:userEmail})
        .then(()=>{ showMsg('Venta cancelada — stock restaurado','ok'); })
        .catch(e=>{
          // RPC failed — revert optimistic stock restore
          setProducts(products);
          console.error('[VentasTab] cancel_venta RPC failed:',e?.message);
          showMsg('Error al cancelar la venta. Intentá de nuevo.','err');
        });
    } else if(estado==='entregada'){
      const cl=clientes.find(c=>c.id===venta?.clienteId);
      const tel=cl?.telefono||'';
      if(tel){
        const det=`su pedido ${venta?.nroVenta} fue entregado hoy ${new Date().toLocaleDateString((getOrgConfigStatic(brandCfg).locale))}`;
        const link=waLink(tel,waMensaje(venta?.clienteNombre||cl?.nombre,'entrega',det));
        setMsg({text:'ENTREGADA:'+link+':'+venta?.clienteNombre,type:'wa'});
      } else {
        showMsg('Venta marcada como entregada','ok');
      }
    } else {
      showMsg('Estado actualizado: '+estado,'ok');
    }
  };

  // Scope por vendedor: un vendedor ve sólo las ventas que cargó él o las de los
  // clientes que tiene asignados. Los admin/operadores ven todo. El identificador
  // del vendedor en clientes.vendedorId puede ser username, name o email, así que
  // matcheamos contra cualquiera de ellos para no depender de un único campo.
  const misIds=new Set([session?.email,String(session?.email||'').split('@')[0],session?.name,session?.username]
    .filter(Boolean).map(s=>String(s).toLowerCase()));
  const misClienteIds=isVendedor
    ? new Set(clientes.filter(c=>misIds.has(String(c.vendedorId||'').toLowerCase())).map(c=>c.id))
    : null;
  const esMia=v=>!isVendedor
    || misIds.has(String(v.vendedorId||'').toLowerCase())
    || (misClienteIds&&misClienteIds.has(v.clienteId));
  const ventasScope=isVendedor?ventas.filter(esMia):ventas;

  const ventasFiltradas=ventasScope.filter(v=>{
    if(filtroEstado!=='todos'&&v.estado!==filtroEstado)return false;
    if(busqueda&&!v.clienteNombre?.toLowerCase().includes(busqueda.toLowerCase())&&!v.nroVenta?.toLowerCase().includes(busqueda.toLowerCase()))return false;
    return true;
  });

  const totalMes=ventasScope.filter(v=>{
    const d=new Date(v.creadoEn);const now=new Date();
    return d.getMonth()===now.getMonth()&&d.getFullYear()===now.getFullYear()&&v.estado!=='cancelada';
  }).reduce((a,v)=>a+Number(v.total||0),0);

  const inp={padding:'8px 10px',border:'1px solid #e5e7eb',borderRadius:6,fontSize:13,fontFamily:'inherit',width:'100%',boxSizing:'border-box',background:'#fff'};
  const miniLbl={fontSize:10,fontWeight:600,color:'#9ca3af',textTransform:'uppercase',letterSpacing:.5,display:'block',marginBottom:3};

  // Pre-compute active price list for the selected client (avoids IIFE in JSX)
  const activaLista = (() => {
    if (!form.clienteId) return null;
    const cli = clientes.find(c => c.id === form.clienteId);
    return cli?.listaId ? priceListas.find(l => l.id === cli.listaId) ?? null : null;
  })();

  const MsgBanner=()=>{
    if(!msg.text)return null;
    if(msg.type==='wa'){
      const [,link,nombre]=msg.text.split(':');
      return(
        <div style={{background:'#f0fdf4',border:'1px solid #bbf7d0',borderRadius:8,padding:'12px 16px',marginBottom:16,display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:10}}>
          <span style={{color:G,fontSize:13,fontWeight:600}}>Venta entregada. ¿Notificar a {nombre||'cliente'}?</span>
          <a href={link} target='_blank' rel='noreferrer' style={{background:'#25d366',color:'#fff',padding:'8px 18px',borderRadius:8,fontWeight:700,fontSize:13,textDecoration:'none',display:'flex',alignItems:'center',gap:6}}>📊© Enviar WhatsApp</a>
        </div>
      );
    }
    const isErr=msg.type==='err';
    return <div style={{background:isErr?'#fef2f2':'#f0fdf4',border:`1px solid ${isErr?'#fecaca':'#bbf7d0'}`,borderRadius:8,padding:'10px 16px',marginBottom:16,color:isErr?'#dc2626':G,fontSize:13}}>{msg.text}</div>;
  };

  // FORM VIEW
  if(vista==='form')return(
    <section style={{padding:'28px 36px',maxWidth:900,margin:'0 auto'}}>
      <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:24}}>
        <BackButton onBack={() => { setVista('lista'); setForm(emptyForm); }} parent="Ventas" current="Nueva orden" />
        <h2 style={{fontFamily:'Playfair Display,serif',fontSize:26,color:'#1a1a1a',margin:0}}>Nueva orden de venta</h2>
      </div>
      <MsgBanner/>
      <div style={{background:'#fff',borderRadius:12,padding:20,boxShadow:'0 1px 4px rgba(0,0,0,.06)',marginBottom:16}}>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:14,marginBottom:14}}>
          {/* CLIENTE → siempre desde lista */}
          <div>
            <label style={{fontSize:11,fontWeight:600,color:'#666',textTransform:'uppercase',letterSpacing:.5,display:'block',marginBottom:4}}>Cliente</label>
            <SearchSelect
              options={clientes.slice().sort((a,b)=>a.nombre.localeCompare(b.nombre)).map(c=>({value:c.id,label:c.nombre}))}
              value={form.clienteId}
              onChange={v=>{const cl=clientes.find(c=>c.id===v);setForm(f=>({...f,clienteId:v,clienteNombre:cl?.nombre||''}));setShowNewClient(false);}}
              placeholder='Buscar cliente…'
              inputStyle={inp}
            />
            {/* Active price list badge → computed outside JSX */}
            {activaLista&&(
              <div style={{marginTop:5,fontSize:11,fontWeight:700,color:activaLista.color||G,
                background:(activaLista.color||G)+'18',padding:'3px 10px',borderRadius:20,display:'inline-block'}}>
                {activaLista.nombre} · -{activaLista.descuento}%
              </div>
            )}
            {!showNewClient
              ?<button onClick={()=>setShowNewClient(true)} style={{marginTop:6,background:'none',border:'none',color:G,fontSize:11,cursor:'pointer',padding:0,fontWeight:600}}>+ Agregar cliente nuevo</button>
              :<div style={{display:'flex',gap:6,marginTop:6}}>
                <input value={newClientNombre} onChange={e=>setNewClientNombre(e.target.value)} placeholder='Nombre del cliente' style={{...inp,flex:1,padding:'6px 8px'}}
                  onKeyDown={e=>e.key==='Enter'&&addNewClientInline()}/>
                <button onClick={addNewClientInline} style={{padding:'6px 12px',background:G,color:'#fff',border:'none',borderRadius:6,cursor:'pointer',fontSize:12,fontWeight:600}}>OK</button>
                <button onClick={()=>setShowNewClient(false)} style={{padding:'6px 10px',background:'none',border:'1px solid #e5e7eb',borderRadius:6,cursor:'pointer',fontSize:12}}>✕</button>
              </div>
            }
          </div>
          <div>
            <label style={{fontSize:11,fontWeight:600,color:'#666',textTransform:'uppercase',letterSpacing:.5,display:'block',marginBottom:4}}>Fecha</label>
            <input type='date' style={inp} value={form.fecha} onChange={e=>setForm(f=>({...f,fecha:e.target.value}))}/>
          </div>
              {/* MONEDA */}
              <div>
                <label style={{fontSize:11,fontWeight:700,color:'#6b7280',textTransform:'uppercase',letterSpacing:1}}>MONEDA</label>
                <select value={monedaVenta} onChange={e=>setMonedaVenta(e.target.value)}
                  style={{display:'block',marginTop:4,padding:'8px 12px',border:'1.5px solid #d1d5db',borderRadius:8,fontSize:14,color:'#111827',background:'#fff',width:'100%'}}>
                  <option value="USD">USD — Dólar</option>
                  <option value="UYU">UYU — Peso uruguayo</option>
                </select>
              </div>
          <div>
            <label style={{fontSize:11,fontWeight:600,color:'#666',textTransform:'uppercase',letterSpacing:.5,display:'block',marginBottom:4}}>Descuento %</label>
            <input type='number' style={inp} value={form.descuento} onChange={e=>setForm(f=>({...f,descuento:e.target.value}))} min='0' max='100'/>
          </div>
        </div>

        {/* Agregar producto */}
        <div style={{background:'#f9fafb',borderRadius:8,padding:14,marginBottom:14}}>
          <div style={{fontSize:12,fontWeight:600,color:'#666',marginBottom:10,textTransform:'uppercase',letterSpacing:.5}}>Agregar producto</div>
          <div style={{display:'flex',gap:10,alignItems:'flex-end',flexWrap:'wrap'}}>
            <div style={{flex:3,minWidth:200}}>
              <label style={miniLbl}>Producto</label>
              <SearchSelect
                options={products.filter(p=>(p.stock||0)>0).sort((a,b)=>(a.nombre||a.name||'').localeCompare(b.nombre||b.name||'')).map(p=>({value:p.id,label:(p.nombre||p.name),sub:`stock: ${p.stock} ${p.unit||''}`}))}
                value={itemProd}
                onChange={pid=>{setItemProd(pid);const p=products.find(x=>x.id===pid);if(p)setItemPrecio(p.precioVenta||p.precio||p.price||0);}}
                placeholder='Buscar producto…'
                inputStyle={inp}
              />
            </div>
            {/* Lot selector → only shown when selected product has available lots */}
            {itemProd && lotes.filter(l => l.productoId === itemProd && Number(l.cantidad) > 0).length > 0 && (
              <div style={{flex:2,minWidth:140}}>
                <label style={miniLbl}>Lote</label>
                <select value={itemLote} onChange={e=>setItemLote(e.target.value)}
                  style={{width:'100%',padding:'8px 10px',border:`1px solid ${itemLote?G:'#e5e7eb'}`,borderRadius:6,fontSize:12,fontFamily:'inherit',background:itemLote?G+'0d':'#fff',color:itemLote?G:'inherit'}}>
                  <option value=''>Lote (opcional)</option>
                  {lotes.filter(l=>l.productoId===itemProd && Number(l.cantidad)>0)
                    .sort((a,b)=>new Date(a.fechaVenc||'9999')-new Date(b.fechaVenc||'9999'))
                    .map(l=>(
                      <option key={l.id} value={l.id}>
                        {l.lote||'Sin nro'} · {Number(l.cantidad)} {l.unidad||'u'}{l.fechaVenc?' · '+new Date(l.fechaVenc+'T12:00:00').toLocaleDateString((getOrgConfigStatic(brandCfg).locale),{day:'2-digit',month:'short'}):''}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <div style={{width:90}}><label style={miniLbl}>Cantidad</label><input type='number' placeholder='Cant.' value={itemCant} onChange={e=>setItemCant(e.target.value)} style={inp} min='1'/></div>
            <div style={{width:90}}><label style={miniLbl}>Descuento %</label><input type='number' placeholder='0' value={itemDesc} onChange={e=>setItemDesc(e.target.value)} style={inp} min='0' max='100'/></div>
            <div style={{width:110}}><label style={miniLbl}>Precio unit.</label><input type='number' placeholder='Precio u.' value={itemPrecio} onChange={e=>setItemPrecio(e.target.value)} style={inp} min='0'/></div>
            <button onClick={agregarItem} style={{padding:'8px 18px',background:G,color:'#fff',border:'none',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:13}}>+ Agregar</button>
          </div>
        </div>

        {form.items.length>0&&(
          <div style={{borderRadius:8,overflow:'hidden',border:'1px solid #e5e7eb',marginBottom:14}}>
            <table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}>
              <thead><tr style={{background:'#f9fafb'}}>{['Producto','Cant.','Precio u.','Costo u.','Margen','Subtotal',''].map(h=><th key={h} style={{padding:'8px 12px',textAlign:'left',fontWeight:600,color:'#6b7280',fontSize:11,textTransform:'uppercase',letterSpacing:.5}}>{h}</th>)}</tr></thead>
              <tbody>
                {form.items.map((it,i)=>(
                  <tr key={i} style={{borderTop:'1px solid #f3f4f6'}}>
                    <td style={{padding:'9px 12px',fontWeight:500}}>{it.nombre}{it.loteNro&&<span style={{marginLeft:6,fontSize:10,fontWeight:700,color:G,background:G+'18',padding:'1px 7px',borderRadius:20}}>L:{it.loteNro}</span>}</td>
                    <td style={{padding:'9px 12px'}}>{it.cantidad} {it.unidad}</td>
                    <td style={{padding:'9px 12px',color:'#6b7280'}}>{fmt.currencyCompact(it.precioUnit)}{it.descPct>0&&<div style={{fontSize:10,fontWeight:600,marginTop:2}}><span style={{textDecoration:'line-through',color:'#9ca3af'}}>{fmt.currencyCompact(it.precioLista)}</span> <span style={{color:'#92400e'}}>-{it.descPct}%</span></div>}</td><td style={{padding:'9px 12px',color:'#9ca3af',fontSize:12}}>{it.costoUnit>0?fmt.currencyCompact(it.costoUnit):'—'}</td><td style={{padding:'9px 12px',fontWeight:600,fontSize:12,color:it.costoUnit>0&&it.precioUnit>0?(((it.precioUnit-it.costoUnit)/it.precioUnit)>=0.15?'#059669':'#d97706'):'#9ca3af'}}>{it.costoUnit>0&&it.precioUnit>0?fmtPct((it.precioUnit-it.costoUnit)/it.precioUnit*100):'—'}</td>
                    <td style={{padding:'9px 12px',fontWeight:700,color:G}}>${((Number(it.cantidad)||1)*(Number(it.precioUnit)||0)).toLocaleString((getOrgConfigStatic(brandCfg).locale),{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
                    <td style={{padding:'9px 8px'}}><button onClick={()=>setForm(f=>({...f,items:f.items.filter((_,j)=>j!==i)}))} style={{background:'none',border:'none',cursor:'pointer',color:'#dc2626'}}>✕</button></td>
                  </tr>
                ))}
                {Number(form.descuento)>0&&(
                  <tr style={{borderTop:'1px solid #e5e7eb',background:'#fffbeb'}}>
                    <td colSpan='3' style={{padding:'8px 12px',textAlign:'right',color:'#92400e',fontWeight:600}}>Descuento {form.descuento}%</td>
                    <td style={{padding:'8px 12px',color:'#92400e',fontWeight:700}}>-${(form.items.reduce((a,it)=>a+(Number(it.cantidad)||1)*(Number(it.precioUnit)||0),0)*form.descuento/100).toLocaleString((getOrgConfigStatic(brandCfg).locale),{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
                    <td></td>
                  </tr>
                )}
                <tr style={{borderTop:'2px solid #e5e7eb',background:'#f0fdf4'}}>
                  <td colSpan='5' style={{padding:'10px 12px',textAlign:'right',fontWeight:700}}>TOTAL</td>
                  <td style={{padding:'10px 12px',fontWeight:800,color:G,fontSize:16}}>${totalVenta(form.items,form.descuento).toLocaleString((getOrgConfigStatic(brandCfg).locale),{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
                  <td></td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <div>
          <label style={{fontSize:11,fontWeight:600,color:'#666',textTransform:'uppercase',letterSpacing:.5,display:'block',marginBottom:4}}>Notas</label>
          <textarea value={form.notas} onChange={e=>setForm(f=>({...f,notas:e.target.value}))} rows={2} style={{...inp,resize:'vertical'}}/>
        </div>
        <div>
          <label style={{fontSize:11,fontWeight:600,color:'#666',textTransform:'uppercase',letterSpacing:.5,display:'block',marginBottom:4}}>Enviar pedido por mail a</label>
          <input type='email' value={form.toEmail} onChange={e=>setForm(f=>({...f,toEmail:e.target.value}))} placeholder={defaultEmail?('Por defecto: '+defaultEmail):'Por defecto: casilla de notificaciones de la organización'} style={inp}/>
          <div style={{fontSize:11,color:'#9ca3af',marginTop:4}}>
            {form.toEmail.trim()
              ? <>Se enviará a <b style={{color:'#6b7280'}}>{form.toEmail.trim()}</b></>
              : defaultEmail
                ? <>Si lo dejás vacío, se enviará a <b style={{color:'#6b7280'}}>{defaultEmail}</b></>
                : 'Se enviará a la casilla de notificaciones de la organización.'}
          </div>
        </div>
      </div>
      <div style={{display:'flex',gap:10,justifyContent:'flex-end'}}>
        <button onClick={()=>{setVista('lista');setForm(emptyForm);}} style={{padding:'10px 20px',border:'1px solid #e5e7eb',borderRadius:8,background:'#fff',cursor:'pointer',fontSize:13}}>Cancelar</button>
        <button onClick={guardarVenta} disabled={saving} style={{padding:'10px 28px',background:saving?'#9ca3af':G,color:'#fff',border:'none',borderRadius:8,cursor:saving?'not-allowed':'pointer',fontWeight:700,fontSize:14}}>
          {saving?'Guardando…':'Crear orden de venta'}
        </button>
      </div>
    </section>
  );

  // DETALLE
  if(vista==='detalle'&&ventaSel){
    const v=ventas.find(x=>x.id===ventaSel.id)||ventaSel;
    return(
      <section style={{padding:'28px 36px',maxWidth:800,margin:'0 auto'}}>
        <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:20}}>
          <BackButton onBack={() => setVista('lista')} parent="Ventas" current={ventaSel?.nroVenta || 'Detalle'} />
          <div style={{flex:1}}>
            <h2 style={{fontFamily:'Playfair Display,serif',fontSize:24,color:'#1a1a1a',margin:0}}>
              {v.nroVenta}  ·  {v.clienteNombre}
              {v.tieneDevolucion&&<span style={{marginLeft:10,fontSize:11,fontWeight:700,color:'#dc2626',background:'#fef2f2',border:'1px solid #fecaca',padding:'2px 8px',borderRadius:20,verticalAlign:'middle'}}>↩ Con devolución</span>}
            </h2>
            <p style={{fontSize:12,color:'#888',margin:'2px 0 0'}}>{v.fecha}</p>
          </div>
          <span style={{background:ESTADOS[v.estado]||'#6b7280',color:'#fff',padding:'4px 14px',borderRadius:20,fontSize:12,fontWeight:700,textTransform:'capitalize'}}>{v.estado}</span>
        </div>
        <MsgBanner/>
        <div style={{display:'flex',gap:8,marginBottom:16,flexWrap:'wrap'}}>
          {v.estado==='pendiente'&&<button onClick={()=>cambiarEstado(v.id,'confirmada')} style={{padding:'7px 16px',background:'#3b82f6',color:'#fff',border:'none',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:12}}>Confirmar</button>}
          {v.estado==='confirmada'&&<button onClick={()=>cambiarEstado(v.id,'preparada')} style={{padding:'7px 16px',background:'#8b5cf6',color:'#fff',border:'none',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:12}}>Marcar preparada</button>}
          {(v.estado==='preparada'||v.estado==='confirmada')&&<button onClick={()=>cambiarEstado(v.id,'entregada')} style={{padding:'7px 16px',background:G,color:'#fff',border:'none',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:12}}>Marcar entregada</button>}
          {v.estado!=='cancelada'&&v.estado!=='entregada'&&<button onClick={()=>{if(window.confirm('¿Cancelar venta '+v.nroVenta+'? Esta acción restaura el stock y no se puede deshacer.'))cambiarEstado(v.id,'cancelada')}} style={{padding:'7px 16px',border:'1px solid #fecaca',background:'#fff',color:'#dc2626',borderRadius:8,cursor:'pointer',fontSize:12}}>Cancelar (restaura stock)</button>}
          {v.estado==='entregada'&&<button onClick={()=>{setCobroPrefill({clienteId:v.clienteId,clienteNombre:v.clienteNombre,monto:v.total,ventaId:v.id});setShowCobro(true);}} style={{padding:'7px 14px',background:'#fff',border:'1px solid #059669',borderRadius:8,cursor:'pointer',fontSize:12,fontWeight:600,color:'#059669'}}>📊° Cobrar</button>}
          {isAdmin&&v.estado==='entregada'&&<button onClick={()=>{setFacturarVenta(v);setShowFacturar(true);}} style={{padding:'7px 14px',background:'#fff',border:'1px solid #6366f1',borderRadius:8,cursor:'pointer',fontSize:12,fontWeight:600,color:'#6366f1'}}>📊 Facturar</button>}
          {(v.estado==='preparada'||v.estado==='confirmada'||v.estado==='entregada')&&<button onClick={()=>setRemitoVenta(v)} style={{padding:'7px 14px',background:'#fff',border:'1px solid #374151',borderRadius:8,cursor:'pointer',fontSize:12,fontWeight:600,color:'#374151'}}>📄 Remito</button>}{(v.estado==='preparada'||v.estado==='confirmada'||v.estado==='entregada')&&<button onClick={()=>setEtiquetaDespacho(v)} style={{padding:'7px 14px',background:'#fff',border:'1px solid #059669',borderRadius:8,cursor:'pointer',fontSize:12,fontWeight:600,color:'#059669'}}>🏷️ Etiqueta</button>}
        </div>
        {/* ── Estado timeline ─────────────────────────────────────── */}
        {v.estadoLog?.length > 0 && (
          <div style={{background:'#fff',borderRadius:12,padding:'14px 20px',marginBottom:12,boxShadow:'0 1px 4px rgba(0,0,0,.06)'}}>
            <div style={{fontSize:11,fontWeight:700,color:'#9a9a98',textTransform:'uppercase',letterSpacing:.5,marginBottom:12}}>
              Historial de estados
            </div>
            <div style={{display:'flex',flexDirection:'column',gap:0}}>
              {v.estadoLog.map((entry,i)=>{
                const colors={pendiente:'#9ca3af',confirmada:'#3b82f6',preparada:'#8b5cf6',en_ruta:'#f59e0b',entregada:G,cancelada:'#dc2626'};
                const labels={pendiente:'Pendiente',confirmada:'Confirmada',preparada:'Preparada',en_ruta:'En ruta',entregada:'Entregada',cancelada:'Cancelada'};
                const color=colors[entry.to]||'#9ca3af';
                const ts=entry.ts?new Date(entry.ts).toLocaleString((getOrgConfigStatic(brandCfg).locale),{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
                return (
                  <div key={i} style={{display:'flex',gap:12,alignItems:'flex-start'}}>
                    <div style={{display:'flex',flexDirection:'column',alignItems:'center',flexShrink:0}}>
                      <div style={{width:10,height:10,borderRadius:'50%',background:color,marginTop:4,flexShrink:0}}/>
                      {i<v.estadoLog.length-1&&<div style={{width:2,height:24,background:'#e5e7eb',margin:'2px 0'}}/>}
                    </div>
                    <div style={{paddingBottom:i<v.estadoLog.length-1?8:0}}>
                      <span style={{fontSize:12,fontWeight:700,color}}>{labels[entry.to]||entry.to}</span>
                      {entry.user&&entry.user!=='sistema'&&<span style={{fontSize:11,color:'#9a9a98'}}> · {entry.user.split('@')[0]}</span>}
                      {ts&&<span style={{fontSize:11,color:'#9a9a98'}}> · {ts}</span>}
                      {entry.nota&&<div style={{fontSize:11,color:'#6a6a68',marginTop:2}}>📝 {entry.nota}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div style={{background:'#fff',borderRadius:12,padding:20,boxShadow:'0 1px 4px rgba(0,0,0,.06)'}}>
          <table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}>
            <thead><tr style={{background:'#f9fafb',borderBottom:'2px solid #e5e7eb'}}>{['Producto','Cant.','Precio u.','Subtotal'].map(h=><th key={h} style={{padding:'9px 14px',textAlign:'left',fontWeight:600,color:'#6b7280',fontSize:11,textTransform:'uppercase',letterSpacing:.5}}>{h}</th>)}</tr></thead>
            <tbody>
              {v.items?.map((it,i)=>(
                <tr key={i} style={{borderBottom:'1px solid #f3f4f6'}}>
                  <td style={{padding:'10px 14px',fontWeight:500}}>{it.nombre}</td>
                  <td style={{padding:'10px 14px'}}>{it.cantidad} {it.unidad}</td>
                  <td style={{padding:'10px 14px',color:'#6b7280'}}>${(Number(it.precioUnit)||0).toLocaleString((getOrgConfigStatic(brandCfg).locale),{minimumFractionDigits:2,maximumFractionDigits:3})}</td>
                  <td style={{padding:'10px 14px',fontWeight:700,color:G}}>${((Number(it.cantidad)||1)*(Number(it.precioUnit)||0)).toLocaleString((getOrgConfigStatic(brandCfg).locale),{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
                </tr>
              ))}
              {Number(v.descuento)>0&&(
                <tr style={{background:'#fffbeb',borderTop:'1px solid #e5e7eb'}}>
                  <td colSpan='3' style={{padding:'8px 14px',textAlign:'right',color:'#92400e',fontWeight:600}}>Descuento {v.descuento}%</td>
                  <td style={{padding:'8px 14px',color:'#92400e',fontWeight:700}}>-${(v.items?.reduce((a,it)=>a+(Number(it.cantidad)||1)*(Number(it.precioUnit)||0),0)*v.descuento/100).toLocaleString((getOrgConfigStatic(brandCfg).locale),{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
                </tr>
              )}
              <tr style={{borderTop:'2px solid #e5e7eb',background:'#f0fdf4'}}>
                <td colSpan='3' style={{padding:'12px 14px',textAlign:'right',fontWeight:700}}>TOTAL</td>
                <td style={{padding:'12px 14px',fontWeight:800,color:G,fontSize:18}}>${Number(v.total).toLocaleString((getOrgConfigStatic(brandCfg).locale),{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
              </tr>
            </tbody>
          </table>
          {v.notas&&<div style={{marginTop:14,padding:'10px 14px',background:'#fffbeb',borderRadius:8,fontSize:13,color:'#92400e'}}>Notas: {v.notas}</div>}
        </div>
      </section>
    );
  }

  // LISTA
  return(
    <section style={{padding:'28px 36px',maxWidth:1100,margin:'0 auto'}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:24,flexWrap:'wrap',gap:12}}>
        <div>
          <h2 style={{fontFamily:'Playfair Display,serif',fontSize:28,color:'#1a1a1a',margin:0}}>Órdenes de Venta</h2>
          <p style={{fontSize:12,color:'#888',margin:'4px 0 0'}}>Gestión de ventas a clientes — remitos y estado de entrega</p>
        </div>
        <button onClick={()=>{setForm(emptyForm);setVista('form');}} style={{background:G,color:'#fff',border:'none',padding:'9px 20px',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:13}}>+ Nueva venta</button>
      </div>
      <MsgBanner/>
      {/* →→ Pedidos del portal B2B →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→ */}
      {!isDemoMode && <PedidosPortalPanel onImportar={async (order)=>{
        // Convert portal order to venta — enrich items with costs from product catalog
        const ventaId  = crypto.randomUUID();
        const nroVenta = await fetchNextNroVenta(ventas);
        const enrichedItems = (order.items||[]).map(it => {
          const prod = products.find(p =>
            p.id === (it.productId||it.productoId) ||
            (p.nombre||p.name||'').toLowerCase() === (it.nombre||it.name||'').toLowerCase()
          );
          return { ...it,
            productoId: it.productId || it.productoId || '',
            nombre:     it.nombre    || it.name        || '',
            precioUnit: Number(it.precio || it.precioUnit || 0),
            costoUnit:  prod ? Number(prod.unitCost || 0) : 0,
            unidad:     it.unidad    || it.unit          || '',
            cantidad:   Number(it.qty || it.cantidad     || 0),
          };
        });
        const newVenta = {
          id: ventaId, nroVenta,
          clienteId:    order.cliente_id     || '',
          clienteNombre:order.cliente_nombre || '',
          items:        enrichedItems,
          total:        Number(order.total   || 0),
          descuento: 0, estado: 'pendiente',
          fecha:     new Date().toISOString().slice(0, 10),
          notas:     order.notas || '',
          origenPortal: true, orderId: order.id,
          creadoEn:  new Date().toISOString(), estadoLog: [],
        };
        setVentas(v => [newVenta, ...v]);
        await db.upsert('ventas', {
          id: newVenta.id, nro_venta: newVenta.nroVenta,
          cliente_id: newVenta.clienteId, cliente_nombre: newVenta.clienteNombre,
          items: newVenta.items, total: newVenta.total, descuento: 0,
          estado: 'pendiente', fecha: newVenta.fecha, notas: newVenta.notas,
          b2b_order_id: order.id,
        }, 'id').catch(() => {});
        const SB_URL2=import.meta.env.VITE_SUPABASE_URL;
        if(SB_URL2&&order.id)fetch(`${SB_URL2}/rest/v1/b2b_orders?id=eq.${order.id}&org_id=eq.${getOrgId()}`,{
          method:'PATCH',
          headers:getAuthHeaders({Prefer:'return=minimal'}),
          body:JSON.stringify({estado:'importada',venta_id:ventaId}),
        }).catch(()=>{});
        showMsg(`Pedido importado como ${nroVenta}`);
      }}/>}
      <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:12,marginBottom:8}}>
        {[
          {l:isVendedor?'Mis ventas':'Total ventas',v:ventasScope.length,c:'#6b7280'},
          {l:'Pendientes',v:ventasScope.filter(v=>v.estado==='pendiente').length,c:'#f59e0b'},
          {l:'En preparación',v:ventasScope.filter(v=>v.estado==='preparada'||v.estado==='confirmada').length,c:'#8b5cf6'},
          {l:isVendedor?'Mi facturación este mes':'Facturado este mes',v:fmt.currency(totalMes),c:G},
        ].map(s=>(
          <div key={s.l} style={{background:'#fff',borderRadius:10,padding:'14px 18px',boxShadow:'0 1px 4px rgba(0,0,0,.06)'}}>
            <div style={{fontSize:11,color:'#888',textTransform:'uppercase',letterSpacing:.5,marginBottom:4}}>{s.l}</div>
            <div style={{fontSize:22,fontWeight:800,color:s.c}}>{s.v}</div>
          </div>
        ))}
      </div>
      <div style={{fontSize:11,color:'#9ca3af',marginBottom:20}}>
        {isVendedor&&'Ves solo las ventas tuyas y de tus clientes asignados. '}
        El facturado del mes se reinicia automáticamente al comenzar cada mes.
      </div>
      <div style={{display:'flex',gap:10,marginBottom:16,flexWrap:'wrap',alignItems:'center'}}>
        <input value={busqueda} onChange={e=>setBusqueda(e.target.value)} placeholder='Buscar cliente o N° venta...' style={{padding:'7px 12px',border:'1px solid #e5e7eb',borderRadius:8,fontSize:13,fontFamily:'inherit',flex:1,minWidth:200}}/>
        <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
          {['todos','pendiente','confirmada','preparada','entregada','cancelada'].map(est=>(
            <button key={est} onClick={()=>setFiltroEstado(est)} style={{padding:'6px 12px',borderRadius:20,border:'2px solid '+(filtroEstado===est?(ESTADOS[est]||G):'#e5e7eb'),background:filtroEstado===est?(ESTADOS[est]||G):'#fff',color:filtroEstado===est?'#fff':'#666',fontWeight:600,fontSize:11,cursor:'pointer',textTransform:'capitalize'}}>
              {est==='todos'?'Todos':est}
            </button>
          ))}
        </div>
      </div>
      {ventasFiltradas.length===0?(
        <div style={{textAlign:'center',padding:'60px 20px',color:'#888'}}>
          <div style={{fontSize:48,marginBottom:8}}>{ventas.length===0?'🛒':'🔍'}</div>
          <p style={{fontSize:15,fontWeight:600,color:'#1a1a18',marginBottom:4}}>{ventas.length===0?'Sin ventas todavía':'Sin resultados para este filtro'}</p>
          <p style={{fontSize:13,color:'#6b7280',marginBottom:0}}>{ventas.length===0?'Creá tu primera venta para empezar a operar':'Probá con otro filtro o fecha'}</p>
          <button onClick={()=>{setForm(emptyForm);setVista('form');}} style={{marginTop:12,background:G,color:'#fff',border:'none',padding:'9px 20px',borderRadius:8,cursor:'pointer',fontWeight:600,fontSize:13}}>Crear primera venta</button>
        </div>
      ):(
        <div style={{background:'#fff',borderRadius:12,overflow:'hidden',boxShadow:'0 1px 4px rgba(0,0,0,.06)'}}>
          <table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}>
            <thead>
              <tr style={{background:'#f9fafb',borderBottom:'2px solid #e5e7eb'}}>
                {['N° Orden','Cliente','Fecha','Productos','Total','Estado',''].map(h=>(
                  <th key={h} style={{padding:'10px 14px',textAlign:'left',fontWeight:600,color:'#6b7280',fontSize:11,textTransform:'uppercase',letterSpacing:.5}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ventasFiltradas.map((v,i)=>(
                <tr key={v.id} style={{borderBottom:'1px solid #f3f4f6',background:i%2===0?'#fff':'#fafafa',cursor:'pointer'}} onClick={()=>{setVentaSel(v);setVista('detalle');}}>
                  <td style={{padding:'11px 14px',fontFamily:'monospace',fontWeight:700,color:G,fontSize:12}}>
                    {v.nroVenta}
                    {v.tieneDevolucion&&<span style={{marginLeft:5,fontSize:9,fontWeight:700,color:'#dc2626',background:'#fef2f2',border:'1px solid #fecaca',padding:'1px 5px',borderRadius:20,verticalAlign:'middle'}}>↩ DEV</span>}
                  </td>
                  <td style={{padding:'11px 14px',fontWeight:600}}>{v.clienteNombre}</td>
                  <td style={{padding:'11px 14px',color:'#6b7280'}}>{v.fecha}</td>
                  <td style={{padding:'11px 14px',color:'#6b7280'}}>{v.items?.length||0} prod.</td>
                  <td style={{padding:'11px 14px',fontWeight:700,color:G}}>${Number(v.total||0).toLocaleString((getOrgConfigStatic(brandCfg).locale),{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
                  <td style={{padding:'11px 14px'}}><span style={{background:ESTADOS[v.estado]||'#6b7280',color:'#fff',fontSize:11,fontWeight:700,padding:'3px 10px',borderRadius:20,textTransform:'capitalize'}}>{v.estado}</span></td>
                  <td style={{padding:'11px 10px'}}><button onClick={e=>{e.stopPropagation();setVentaSel(v);setVista('detalle');}} style={{background:G,color:'#fff',border:'none',padding:'5px 12px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700}}>Ver</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    {remitoVenta&&<RemitoPDF venta={remitoVenta} brandCfg={brandCfg} onClose={()=>setRemitoVenta(null)}/>}
      {etiquetaDespacho&&<EtiquetasPDF tipo="despacho" data={etiquetaDespacho} brandCfg={brandCfg} onClose={()=>setEtiquetaDespacho(null)}/>}
    {showFacturar&&facturarVenta&&<ModalFactura
      clientes={clientes}
      productos={products}
      prefill={{
        clienteId: facturarVenta.clienteId,
        items: (facturarVenta.items||[]).map(it=>({...it,
          productoId: it.productId||it.productoId||'',
          descripcion: it.nombre||it.descripcion||'',
          cantidad: it.cantidad||it.qty||1,
          precioUnit: it.precioUnit||it.precio||0,
          subtotal: it.subtotal||(it.precioUnit||it.precio||0)*(it.cantidad||it.qty||1),
        })),
        notas: facturarVenta.notas||'',
      }}
      onSave={async (cfe)=>{
        // Save CFE directly → same logic as FacturacionTab.handleSaveCFE
        const CFE_TIPOS={
          'e-Factura':{code:'eFact'},'e-Ticket':{code:'eTick'},
          'e-Remito':{code:'eRem'},'e-N.Créd.':{code:'eNC'},
        };
        const code = CFE_TIPOS[cfe.tipo]?.code||'CFE';
        // Numeración atómica vía RPC next_cfe_nro (sin condición de carrera).
        // Fallback al contador local cfes.length+1 si la RPC no está desplegada.
        let numero;
        try {
          const r = await fetch(`${SB_URL}/rest/v1/rpc/next_cfe_nro`, {
            method:'POST', headers:getAuthHeaders(),
            body:JSON.stringify({ p_org:getOrgId(), p_code:code }),
          });
          if (r.ok) { const n = await r.json(); if (typeof n==='string' && n) numero = n; }
        } catch { /* fallback below */ }
        if (!numero) numero = `${code}-${String(cfes.length+1).padStart(6,'0')}`;
        const nuevo = { ...cfe, id: crypto.randomUUID(), numero,
          saldoPendiente: cfe.total, createdAt: new Date().toISOString() };
        setCfes(prev => [nuevo, ...prev]);
        db.upsert('invoices', {
          id: nuevo.id, numero, tipo: nuevo.tipo, moneda: nuevo.moneda,
          fecha: nuevo.fecha, fecha_venc: nuevo.fechaVenc||null,
          cliente_id: nuevo.clienteId||null, cliente_nombre: nuevo.clienteNombre,
          cliente_rut: nuevo.clienteRut||'', subtotal: nuevo.subtotal||0,
          iva_total: nuevo.ivaTotal||0, descuento: nuevo.descuento||0,
          total: nuevo.total, saldo_pendiente: nuevo.total,
          status: nuevo.status, items: nuevo.items, notas: nuevo.notas||'',
          created_at: nuevo.createdAt,
        }, 'id').catch(()=>setHasPendingSync(true));
        setShowFacturar(false); setFacturarVenta(null);
        showMsg(`CFE ${numero} emitida ✓`);
      }}
      onClose={()=>{setShowFacturar(false);setFacturarVenta(null);}}
    />}
    {showCobro&&<ModalCobro
      clientes={clientes} cfes={cfes||[]}
      prefillClienteId={cobroPrefill?.clienteId}
      prefillMonto={cobroPrefill?.monto}
      onSave={handleSaveCobroRapido}
      onClose={()=>{setShowCobro(false);setCobroPrefill(null);}}
    />}
    </section>
  );
}
export default VentasTab;
