import React from 'react';
import { useConfirm } from '../components/ConfirmDialog.jsx';
import { useApp } from '../context/AppContext.tsx';
import { T, Btn, AlertPill, StockBar, Spark, totalLead , downloadCSV } from '../lib/ui.jsx';
import { useRole } from '../hooks/useRole.ts';
import CategoriasManager from '../components/CategoriasManager.jsx';
import OrdenPortalManager from '../components/OrdenPortalManager.jsx';

export default function InventoryInline({setModal, setEditProd, setEtiquetaProd}) {
  const { isAdmin } = useRole();
  const { products, enriched, deleteProduct, brandCfg } = useApp();
  const { confirm, ConfirmDialog } = useConfirm();
  const [q, setQ] = React.useState('');
  const [showCats, setShowCats] = React.useState(false);
  const [showOrden, setShowOrden] = React.useState(false);
  const handleDelete = async (id) => {
    const ok = await confirm({ title: '¿Eliminar este producto?', description: 'Esta acción no se puede deshacer.', variant: 'danger' });
    if (ok) await deleteProduct(id);
  };
  const term = q.trim().toLowerCase();
  const shown = term
    ? (enriched||[]).filter(p =>
        (p.name||'').toLowerCase().includes(term) ||
        (p.barcode||'').toLowerCase().includes(term) ||
        (p.codigo||'').toLowerCase().includes(term) ||
        (p.sup?.company||'').toLowerCase().includes(term) ||
        (p.sup?.name||'').toLowerCase().includes(term))
    : enriched;
  return (
    <>
    {ConfirmDialog}
    {showCats && <CategoriasManager onClose={()=>setShowCats(false)} />}
    {showOrden && <OrdenPortalManager onClose={()=>setShowOrden(false)} />}
          <div className="au" style={{display:"grid",gap:22}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-end",flexWrap:"wrap",gap:10}}>
              <h1 style={{fontFamily:T.serif,fontSize:28,fontWeight:500,color:T.text,marginTop:0,letterSpacing:"-.02em"}}>Productos</h1>
              <div style={{display:"flex",gap:10}}>
                <Btn onClick={()=>setShowCats(true)} variant="ghost">🏷 Categorías</Btn>
                <Btn onClick={()=>setShowOrden(true)} variant="ghost">↕ Orden del portal</Btn>
                <Btn onClick={()=>setModal({type:"excel"})} variant="ghost">↑ Importar Excel</Btn>
                <Btn variant="ghost" onClick={()=>{
          const rows=(enriched||[]).map(p=>({
            Producto: p.name,
            Proveedor: p.sup?.company||p.sup?.name||'',
            Stock: p.stock,
            Unidad: p.unit||'',
            'Costo USD': p.unitCost||0,
            'Stock mínimo': p.minStock||0,
            ROP: p.alert?.rop||0,
            Estado: p.alert?.level||''
          }));
          downloadCSV(rows,'inventario.csv');
        }}>⬇ Exportar CSV</Btn>
          <Btn onClick={()=>{setEditProd(null);setModal({type:"product"});}}>+ Nuevo producto</Btn>
              </div>
            </div>
            <div style={{position:"relative",maxWidth:420}}>
              <span style={{position:"absolute",left:12,top:"50%",transform:"translateY(-50%)",fontSize:14,color:T.textXs,pointerEvents:"none"}}>🔍</span>
              <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Buscar por nombre, código o proveedor…"
                style={{width:"100%",boxSizing:"border-box",padding:"9px 34px 9px 34px",border:`1px solid ${T.border}`,borderRadius:8,fontFamily:T.sans,fontSize:13,color:T.text,background:T.card,outline:"none"}}/>
              {q&&<button onClick={()=>setQ('')} style={{position:"absolute",right:10,top:"50%",transform:"translateY(-50%)",background:"none",border:"none",cursor:"pointer",fontSize:14,color:T.textXs}}>✕</button>}
            </div>
            <div style={{border:`1px solid ${T.border}`,borderRadius:8,overflow:"auto",background:T.card}}>
              <table style={{width:"100%",borderCollapse:"collapse"}}>
                <thead><tr style={{background:T.muted,borderBottom:`1px solid ${T.border}`,position:"sticky",top:0,zIndex:2}}>
                  {["Producto","Proveedor","Stock","ROP","Safety","EOQ","/día","Tendencia","Lead","Estado",""].map(h=><th key={h} style={{padding:"11px 13px",textAlign:"left",fontFamily:T.sans,fontSize:10,fontWeight:700,letterSpacing:"0.08em",textTransform:"uppercase",color:T.textSm,whiteSpace:"nowrap",background:T.muted}}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {term && shown.length === 0 && enriched.length > 0 && (
                    <tr><td colSpan={11} style={{padding:"48px 20px",textAlign:"center"}}>
                      <div style={{fontSize:36,marginBottom:10}}>🔍</div>
                      <div style={{fontFamily:T.sans,fontSize:14,fontWeight:600,color:T.text}}>Sin resultados para “{q}”</div>
                      <div style={{fontFamily:T.sans,fontSize:13,color:T.textSm,marginTop:4}}>Probá con otro nombre, código o proveedor</div>
                    </td></tr>
                  )}
                  {enriched.length === 0 && (
                    <tr><td colSpan={11} style={{padding:"60px 20px",textAlign:"center"}}>
                      <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:12}}>
                        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#c8c4bc" strokeWidth="1.5" strokeLinecap="round"><path d="M20 7l-8-4-8 4v10l8 4 8-4V7z"/><path d="M12 3v18M4 7l8 4 8-4"/></svg>
                        <div style={{textAlign:"center",padding:"48px 20px"}}>
                        <div style={{fontSize:48,marginBottom:12}}>📦</div>
                        <div style={{fontFamily:"Inter,sans-serif",fontSize:17,fontWeight:700,color:"#1a1a18",marginBottom:6}}>Sin productos todavía</div>
                        <p style={{fontSize:13,color:"#6b7280",marginBottom:16,maxWidth:320,margin:"0 auto 16px"}}>Importá tus productos desde un archivo Excel/CSV o agregalos uno por uno</p>
                        <div style={{display:"flex",gap:8,justifyContent:"center"}}>
                          <Btn onClick={()=>{setEditProd(null);setModal({type:"product"});}}>+ Nuevo producto</Btn>
                        </div>
                      </div>
                        <div style={{fontFamily:"Inter,sans-serif",fontSize:13,color:"#9a9a98"}}>Importá tu catálogo o agregá productos uno por uno</div>
                      </div>
                    </td></tr>
                  )}
                  {shown.map((p,i)=>(
                    <tr key={p.id} style={{borderBottom:`1px solid ${T.border}`,background:i%2===0?T.card:T.cardWarm,transition:"background .1s"}}
                      onMouseEnter={e=>e.currentTarget.style.background=T.hover}
                      onMouseLeave={e=>e.currentTarget.style.background=i%2===0?T.card:T.cardWarm}>
                      <td style={{padding:"11px 13px"}}><div style={{display:"flex",alignItems:"center",gap:8}}>{p.imagen_url?<img src={p.imagen_url} alt="" style={{width:32,height:32,borderRadius:6,objectFit:"cover",flexShrink:0,border:"1px solid #e2e2de"}}/>:<div style={{width:32,height:32,borderRadius:6,background:"#f0f0ee",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,fontSize:14,color:"#c0c0bc"}}>📦</div>}<div><div style={{fontFamily:T.sans,fontSize:13,fontWeight:500,color:T.text,lineHeight:1.3}}>{p.name}</div><div style={{fontFamily:"monospace",fontSize:10,color:T.textXs,marginTop:2}}>{p.barcode||"—"}</div></div></div></td>
                      <td style={{padding:"11px 13px"}}>
                        <span style={{display:"inline-flex",alignItems:"center",gap:4,background:T.muted,border:`1px solid ${T.border}`,borderRadius:4,padding:"2px 7px",fontFamily:T.sans,fontSize:11,color:T.textSm}}>
                          {p.sup?.company||p.sup?.name||'—'}
                        </span>
                      </td>
                      <td style={{padding:"11px 13px"}}>
                        <div style={{fontFamily:T.sans,fontSize:13,fontWeight:700,color:p.stock<=(p.alert.rop||0)?T.danger:T.text}}>{p.stock} <span style={{fontWeight:400,color:T.textXs,fontSize:11}}>{p.unit}</span></div>
                        <div style={{marginTop:5,width:72}}><StockBar stock={p.stock} r={p.alert.rop} ss={p.alert.ss} max={Math.max(p.stock*1.6,p.alert.rop*2.5)}/></div>
                      </td>
                      <td style={{padding:"11px 13px",fontFamily:T.sans,fontSize:12,fontWeight:600,color:T.textMd}}>{p.alert.rop>0?`${p.alert.rop} ${p.unit}`:"—"}</td>
                      <td style={{padding:"11px 13px",fontFamily:T.sans,fontSize:12,color:T.textSm}}>{p.alert.ss>0?`${p.alert.ss} ${p.unit}`:"—"}</td>
                      <td style={{padding:"11px 13px",fontFamily:T.sans,fontSize:12,color:T.textSm}}>{p.alert.eoq>0?`${p.alert.eoq} ${p.unit}`:"—"}</td>
                      <td style={{padding:"11px 13px",fontFamily:T.sans,fontSize:12,color:T.textSm}}>{p.alert.daily>0?`${p.alert.daily.toFixed(1)}`:"—"}</td>
                      <td style={{padding:"11px 13px"}}><Spark history={p.history} color={p.sup?.color||T.textXs}/></td>
                      <td style={{padding:"11px 13px",fontFamily:T.sans,fontSize:12,color:T.textSm}}>{totalLead(p.sup)}d</td>
                      <td style={{padding:"11px 13px"}}><AlertPill level={p.alert.level}/></td>
                      <td style={{padding:"11px 13px"}}>
                        <div style={{display:"flex",gap:6}}>
                          <Btn small variant="ghost" onClick={()=>{{const found=products.find(x=>x.id===p.id);if(found)setEditProd({name:'',barcode:'',supplierId:'',unit:'kg',stock:0,unitCost:0,precioVenta:0,iva_rate:(brandCfg?.iva_default||22),imagen_url:'',descripcion:'',codigo:'',history:[],...found});setModal({type:"product"});}}}>Editar</Btn>
                          {setEtiquetaProd&&<Btn small variant="ghost" onClick={()=>setEtiquetaProd(products.find(x=>x.id===p.id))}>🏷️</Btn>}
                          <Btn small onClick={()=>setModal({type:"order",product:products.find(x=>x.id===p.id)})}>Pedir</Btn>
                          {isAdmin&&<Btn small variant="danger" onClick={()=>handleDelete(p.id)} title="Eliminar producto">✕</Btn>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
  </>
  );
}
