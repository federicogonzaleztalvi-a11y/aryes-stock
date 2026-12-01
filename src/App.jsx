import React, { useState, useEffect, useRef, Suspense } from "react";
import { lazyWithRetry } from './lib/lazyWithRetry.js';
import Modal from './components/Modal.jsx';
import { useNavigate, useParams } from "react-router-dom";
import { db, getOrgId, refreshSession } from "./lib/constants.js";
import useSwipeBack from "./hooks/useSwipeBack.js";

// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// GLOBAL STYLES
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
const VentasTab = lazyWithRetry(() => import('./tabs/VentasTab.jsx'));
const FacturacionTab = lazyWithRetry(() => import('./tabs/FacturacionTab.jsx'));
const DepositoTab = lazyWithRetry(() => import('./tabs/DepositoTab.jsx'));
const RecepcionTab = lazyWithRetry(() => import('./tabs/RecepcionTab.jsx'));
const RutasTab = lazyWithRetry(() => import('./tabs/RutasTab.jsx'));
const InformesTab = lazyWithRetry(() => import('./tabs/InformesTab.jsx'));
const AnalyticsTab = lazyWithRetry(() => import('./tabs/AnalyticsTab.jsx'));
const MensajesTab = lazyWithRetry(() => import('./tabs/MensajesTab.jsx'));
const PortalAdminTab = lazyWithRetry(() => import('./tabs/PortalAdminTab.jsx'));
const PortalVendeTab = lazyWithRetry(() => import('./tabs/PortalVendeTab.jsx'));
const LotesTab = lazyWithRetry(() => import('./tabs/LotesTab.jsx'));
const MovimientosTab = lazyWithRetry(() => import('./tabs/MovimientosTab.jsx'));
const ConteoTab = lazyWithRetry(() => import('./tabs/ConteoTab.jsx'));
const DevolucionesTab = lazyWithRetry(() => import('./tabs/DevolucionesTab.jsx'));
const ClientesTab = lazyWithRetry(() => import('./tabs/ClientesTab.jsx'));
const PackingTab = lazyWithRetry(() => import('./tabs/PackingTab.jsx'));
const ImportTab = lazyWithRetry(() => import('./tabs/ImportTab.jsx'));
const ImportClientesTab = lazyWithRetry(() => import('./tabs/ImportClientesTab.jsx'));
const TransferenciasTab = lazyWithRetry(() => import('./tabs/TransferenciasTab.jsx'));
const ComprasTab        = lazyWithRetry(() => import('./tabs/ComprasTab.jsx'));
const ResultadosTab     = lazyWithRetry(() => import('./tabs/ResultadosTab.jsx'));
const BatchPickingTab = lazyWithRetry(() => import('./tabs/BatchPickingTab.jsx'));
const PreciosListasTab = lazyWithRetry(() => import('./tabs/PreciosListasTab.jsx'));
const DescuentosTab = lazyWithRetry(() => import('./tabs/DescuentosTab.jsx'));
const KPIsTab = lazyWithRetry(() => import('./tabs/KPIsTab.jsx'));
const CampaniasTab = lazyWithRetry(() => import('./tabs/CampaniasTab.jsx'));
const ProspectosTab = lazyWithRetry(() => import('./tabs/ProspectosTab.jsx'));
const DemandaTab = lazyWithRetry(() => import('./tabs/DemandaTab.jsx'));
const AuditTab = lazyWithRetry(() => import('./tabs/AuditTab.jsx'));
const TrackingTab = lazyWithRetry(() => import('./tabs/TrackingTab.jsx'));
const DashboardInline = lazyWithRetry(() => import('./tabs/DashboardInline.jsx'));
const PedidosInline = lazyWithRetry(() => import('./tabs/PedidosInline.jsx'));
const InventoryInline = lazyWithRetry(() => import('./tabs/InventoryInline.jsx'));
const ConfigInline = lazyWithRetry(() => import('./tabs/ConfigInline.jsx'));
const ProveedoresInline = lazyWithRetry(() => import('./tabs/ProveedoresInline.jsx'));
import CommandPalette from './components/CommandPalette.jsx';
import NotificationBell from './components/NotificationBell.jsx';
import QuickStats from './components/QuickStats.jsx';
import SmartToasts from './components/SmartToasts.jsx';
import ProductForm from './components/ProductForm.jsx';
import EtiquetasPDF from './components/EtiquetasPDF.jsx';
import OrderModal from './components/OrderModal.jsx';
import ExcelModal from './components/ExcelModal.jsx';
import CameraScanner from './components/CameraScanner.jsx';
import EmailSettings from './components/EmailSettings.jsx';
import UserMenuDropdown from './components/UserMenuDropdown.jsx';
import { useApp } from './context/AppContext.tsx';
import { useConfirm } from './components/ConfirmDialog.jsx';
import TabLoader from './components/TabLoader.jsx';
import AppSidebar, { getNavForRole, canAccessTab } from './components/AppSidebar.jsx';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,500;0,600;1,400&family=Inter:wght@300;400;500;600;700;800&display=swap');


*{box-sizing:border-box;margin:0;padding:0;}
body{background:#f9f9f7;font-family:'Inter',system-ui,sans-serif;}
input,select,textarea,button{font-family:'Inter',system-ui,sans-serif;}
input:focus,select:focus,textarea:focus{outline:none;}
::-webkit-scrollbar{width:4px;}
::-webkit-scrollbar-thumb{background:#d0d0cc;border-radius:4px;}
input[type=range]{accent-color:#059669;}
@keyframes fadeUp{from{opacity:0;transform:translateY(8px);}to{opacity:1;transform:translateY(0);}}
@keyframes pulseDot{0%,100%{opacity:1;transform:scale(1);}50%{opacity:.6;transform:scale(.85);}}
@keyframes smartToastIn{from{opacity:0;transform:translateX(12px);}to{opacity:1;transform:translateX(0);}}
.au{animation:fadeUp .25s ease both;}
.pdot{animation:pulseDot 1.8s ease infinite;}
.pz-md{white-space:normal;}
.pz-md p{margin:0 0 7px;}
.pz-md p:last-child{margin-bottom:0;}
.pz-md h3,.pz-md h4{font-size:12px;font-weight:700;margin:9px 0 4px;color:#1a1a18;}
.pz-md ul{margin:4px 0 7px;padding-left:16px;}
.pz-md li{margin:2px 0;}
.pz-md strong{font-weight:700;}
.pz-md em{font-style:italic;}
.pz-md table{border-collapse:collapse;width:100%;margin:6px 0;font-size:12px;}
.pz-md th,.pz-md td{border:1px solid #e2e2de;padding:3px 6px;text-align:left;vertical-align:top;}
.pz-md td:last-child,.pz-md th:last-child{white-space:nowrap;text-align:right;}
.pz-md th{background:#efefec;font-weight:600;}
.pz-md code{background:#eceae6;padding:1px 4px;border-radius:4px;font-size:11px;}
`;

// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// DESIGN TOKENS
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
const T = {
  // Backgrounds → clean white like Lovable
  bg:       "#f9f9f7",
  card:     "#ffffff",
  cardWarm: "#fafaf8",
  muted:    "#f0f0ec",
  hover:    "#e8e8e4",

  // Borders
  border:   "#e2e2de",
  borderDk: "#c8c8c4",

  // Text
  text:     "#1a1a18",
  textMd:   "#3a3a38",
  textSm:   "#6a6a68",
  textXs:   "#9a9a98",

  // Brand → primary green
  green:    "#059669",
  greenBg:  "#f0f7ec",
  greenBd:  "#b8d9a8",

  // Accents
  amber:    "#d97706",
  amberBg:  "#fef3c7",
  red:      "#dc2626",
  redBg:    "#fef2f2",
  redBd:    "#fecaca",
  blue:     "#2563eb",
  blueBg:   "#eff6ff",
  blueBd:   "#bfdbfe",

  // Alert levels
  urgent:   "#dc2626",
  urgentBg: "#fef2f2",
  urgentBd: "#fecaca",
  danger:   "#dc2626",
  dangerBg: "#fef2f2",
  dangerBd: "#fecaca",
  warning:  "#d97706",
  warnBg:   "#fffbeb",
  warnBd:   "#fde68a",
  watch:    "#2563eb",
  watchBg:  "#eff6ff",
  watchBd:  "#bfdbfe",
  ok:       "#16a34a",
  okBg:     "#f0fdf4",
  okBd:     "#bbf7d0",

  // Typography
  serif:    "'Playfair Display', 'Georgia', serif",
  sans:     "'Inter', system-ui, sans-serif",
};

// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// Generic logo fallback → replaced by brandCfg.logoUrl when configured

const avgDaily   = h => (!h?.length ? 0 : h.reduce((s,x)=>s+x.consumed,0)/h.length/30);
const stdDev     = h => {
  if(!h||h.length<2) return 0;
  const ds=h.map(x=>x.consumed/30), m=ds.reduce((s,v)=>s+v,0)/ds.length;
  return Math.sqrt(ds.reduce((s,v)=>s+Math.pow(v-m,2),0)/ds.length);
};
const safetyStock = (h,lead) => Math.ceil(1.65*stdDev(h)*Math.sqrt(lead));
const rop         = (h,lead) => Math.ceil(avgDaily(h)*lead+safetyStock(h,lead));
const eoq         = (h,cost) => {
  const ann=avgDaily(h)*365, hc=cost*0.25;
  if(!hc||!ann) return 0;
  return Math.ceil(Math.sqrt(2*ann*25/hc));
};
const totalLead   = s => Object.values(s?.times||{}).reduce((a,b)=>a+b,0);

const alertLevel = (p, s) => {
  if(!s||!p.history?.length) return {level:"ok",daysToROP:999,daysOut:999,rop:0,ss:0,eoq:0,daily:0};
  const lead=totalLead(s), daily=avgDaily(p.history);
  const r=rop(p.history,lead), ss=safetyStock(p.history,lead), eq=eoq(p.history,p.unitCost);
  const daysToROP = daily>0 ? Math.max(0,Math.floor((p.stock-r)/daily)) : 999;
  const daysOut   = daily>0 ? Math.floor(p.stock/daily) : 999;
  const level = p.stock<=r ? "order_now" : daysToROP<=5 ? "order_soon" : daysToROP<=10 ? "watch" : "ok";
  const ropDate=new Date(); ropDate.setDate(ropDate.getDate()+daysToROP);
  return {level,daysToROP,daysOut,rop:r,ss,eoq:eq,daily,ropDate};
};

// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// DEFAULT DATA
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→



const ALERT_CFG = {
  order_now:  {label:"Pedir YA",     dot:T.danger,  bg:T.dangerBg,bd:T.dangerBd,txt:T.danger, pri:3},
  order_soon: {label:"Pedir pronto", dot:T.warning, bg:T.warnBg,  bd:T.warnBd,  txt:T.warning,pri:2},
  watch:      {label:"Vigilar",      dot:T.watch,   bg:T.watchBg, bd:T.watchBd, txt:T.watch,  pri:1},
  ok:         {label:"Normal",       dot:T.ok,      bg:T.okBg,    bd:T.okBd,    txt:T.ok,     pri:0},
};

const fmtDate  = d=>d?new Date(d).toLocaleDateString("es",{day:"2-digit",month:"short",year:"numeric"}):"→";

// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// ATOMS
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
const Cap = ({children,style:sx})=>(
  <span style={{fontFamily:T.sans,fontSize:10,fontWeight:600,letterSpacing:"0.04em",textTransform:"none",color:T.textSm,...sx}}>{children}</span>
);

const AlertPill = ({level})=>{
  const c=ALERT_CFG[level];
  return(
    <span style={{display:"inline-flex",alignItems:"center",gap:5,background:c.bg,border:`1px solid ${c.bd}`,color:c.txt,fontFamily:T.sans,fontSize:10,fontWeight:700,letterSpacing:"0.1em",textTransform:"uppercase",padding:"3px 9px",borderRadius:2}}>
      <span style={{width:6,height:6,borderRadius:"50%",background:c.dot,display:"inline-block",...(level==="order_now"?{animation:"pulseDot 1.8s ease infinite"}:{})}}/>
      {c.label}
    </span>
  );
};

const StockBar = ({stock,r,ss,max})=>{
  const m=max||Math.max(stock*1.6,r*2.5,1);
  const pct=v=>Math.min(100,Math.max(0,v/m*100));
  const col=stock<=r?T.danger:stock<=r*1.3?T.warning:T.green;
  return(
    <div style={{position:"relative",height:6,background:T.muted,width:"100%"}}>
      <div style={{position:"absolute",left:0,width:`${pct(ss)}%`,height:"100%",background:"#fecaca",opacity:.7}}/>
      <div style={{position:"absolute",left:`${pct(r)}%`,width:2,height:"160%",top:"-30%",background:T.warning,zIndex:2}}/>
      <div style={{position:"absolute",left:0,width:`${pct(stock)}%`,height:"100%",background:col,opacity:.75}}/>
    </div>
  );
};


const inp={width:"100%",fontFamily:T.sans,fontSize:13,color:T.text,background:T.card,border:`1px solid ${T.border}`,padding:"9px 11px",borderRadius:4};
const Inp=({value,onChange,type="text",placeholder,min,step,style:sx,inputRef,onKeyDown,autoFocus})=>(
  <input ref={inputRef} type={type} value={value} onChange={onChange} placeholder={placeholder} min={min} step={step} onKeyDown={onKeyDown} autoFocus={autoFocus} style={{...inp,...sx}}/>
);
const Sel=({value,onChange,children,style:sx})=>(
  <select value={value} onChange={onChange} style={{...inp,cursor:"pointer",...sx}}>{children}</select>
);
const Field=({label,hint,children})=>(
  <div>
    <div style={{marginBottom:5}}><Cap>{label}</Cap></div>
    {children}
    {hint&&<p style={{fontFamily:T.sans,fontSize:11,color:T.textXs,marginTop:4,lineHeight:1.5}}>{hint}</p>}
  </div>
);

const Btn=({onClick,children,variant="primary",small,full,disabled})=>{
  const v={
    primary:{bg:T.green,cl:"#fff",bd:T.green},
    ghost:  {bg:"transparent",cl:T.textMd,bd:T.border},
    danger: {bg:"transparent",cl:T.danger,bd:T.dangerBd},
    success:{bg:"transparent",cl:T.ok,bd:T.okBd},
  }[variant]||{bg:T.green,cl:"#fff",bd:T.green};
  return(
    <button onClick={onClick} disabled={disabled}
      style={{background:v.bg,color:v.cl,border:`1px solid ${v.bd}`,fontFamily:T.sans,fontSize:small?11:12,fontWeight:600,letterSpacing:"0.08em",textTransform:"uppercase",padding:small?"6px 12px":"10px 22px",cursor:disabled?"default":"pointer",display:"inline-flex",alignItems:"center",gap:6,justifyContent:"center",width:full?"100%":"auto",opacity:disabled?.4:1,borderRadius:4,transition:"opacity .15s"}}>
      {children}
    </button>
  );
};

// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// MODAL
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// Modal extracted to components/Modal.jsx

// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// PRODUCT FORM
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
const Scanner=({products,suppliers,onUpdate})=>{
  const [mode, setMode] = useState("usb"); // "usb" | "camera"
  const [val,setVal]=useState("");
  const [found,setFound]=useState(null);
  const [qty,setQty]=useState(1);
  const [log,setLog]=useState([]);
  const [msg,setMsg]=useState(null);
  const [showCamera, setShowCamera] = useState(false);
  const ref=useRef();

  useEffect(()=>{ if(mode==="usb") setTimeout(()=>ref.current?.focus(),80); },[mode]);

  const flash=(ok,text)=>{setMsg({ok,text});setTimeout(()=>setMsg(null),3500);};

  const processCode = (code) => {
    const q = code.trim().toLowerCase();
    const p = products.find(x => x.barcode === code.trim() || x.name.toLowerCase().includes(q));
    if(p){ setFound(p); setQty(1); flash(true,`Encontrado: ${p.name}`); }
    else { setFound(null); flash(false,`"${code}" no encontrado en el sistema`); }
  };

  const handleKey=e=>{
    if(e.key!=="Enter"||!val.trim())return;
    processCode(val);
    setVal("");
  };

  const handleCameraDetect = (code) => {
    setShowCamera(false);
    processCode(code);
  };

  const confirm=()=>{
    if(!found)return;
    onUpdate(found.id,qty);
    setLog(l=>[{time:new Date().toLocaleTimeString("es",{hour:"2-digit",minute:"2-digit"}),name:found.name,qty,unit:found.unit},...l.slice(0,19)]);
    flash(true,`+${qty} ${found.unit} ingresado para ${found.name}`);
    setFound(null);setQty(1);
    if(mode==="usb") setTimeout(()=>ref.current?.focus(),80);
  };

  const fa=found?alertLevel(found,suppliers.find(s=>s.id===found.supplierId)):null;

  return(
    <div style={{maxWidth:600}}>
      {showCamera && <CameraScanner onDetected={handleCameraDetect} onClose={()=>setShowCamera(false)}/>}

      <div style={{marginBottom:24}}>
        <Cap style={{color:T.green}}>Herramienta</Cap>
        <h1 style={{fontFamily:T.serif,fontSize:38,fontWeight:500,color:T.text,marginTop:6,letterSpacing:"-.02em"}}>Scanner</h1>
        <p style={{fontFamily:T.sans,fontSize:13,color:T.textSm,marginTop:6,lineHeight:1.6}}>
          Escaneá productos con el lector USB/Bluetooth o con la cámara de tu celular.
        </p>
      </div>

      {/* Mode selector */}
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:1,background:T.border,borderRadius:8,overflow:"hidden",marginBottom:16}}>
        {[
          {id:"usb",   icon:"→¨", title:"Lector USB / Bluetooth", sub:"Lector físico conectado a la PC"},
          {id:"camera",icon:"📊·", title:"Cámara del celular",     sub:"Usá la cámara para escanear"},
        ].map(m=>(
          <button key={m.id} onClick={()=>setMode(m.id)}
            style={{background:mode===m.id?T.greenBg:T.card,border:"none",padding:"16px 18px",cursor:"pointer",textAlign:"left",borderBottom:mode===m.id?`2px solid ${T.green}`:"2px solid transparent"}}>
            <div style={{fontSize:20,marginBottom:6}}>{m.icon}</div>
            <div style={{fontFamily:T.sans,fontSize:13,fontWeight:600,color:mode===m.id?T.green:T.textMd}}>{m.title}</div>
            <div style={{fontFamily:T.sans,fontSize:11,color:T.textXs,marginTop:2}}>{m.sub}</div>
          </button>
        ))}
      </div>

      {/* USB mode */}
      {mode==="usb"&&(
        <div style={{border:`2px dashed ${T.border}`,borderRadius:8,padding:"18px 20px",marginBottom:14,background:T.card}}>
          <Cap>Campo de escaneo → click aquí antes de escanear</Cap>
          <Inp inputRef={ref} value={val} onChange={e=>setVal(e.target.value)} onKeyDown={handleKey}
            placeholder="Esperando escaneo o buscá por nombre..." autoFocus
            style={{fontSize:16,letterSpacing:"0.04em",marginTop:8}}/>
          <p style={{fontFamily:T.sans,fontSize:11,color:T.textXs,marginTop:5}}>El lector envía Enter automáticamente al escanear.</p>
        </div>
      )}

      {/* Camera mode */}
      {mode==="camera"&&(
        <div style={{marginBottom:14}}>
          <button onClick={()=>setShowCamera(true)}
            style={{width:"100%",background:T.green,border:"none",borderRadius:8,padding:"20px",cursor:"pointer",display:"flex",flexDirection:"column",alignItems:"center",gap:10}}>
            <span style={{fontSize:40}}>📊·</span>
            <div style={{fontFamily:T.serif,fontSize:20,fontWeight:500,color:"#fff"}}>Abrir cámara</div>
            <div style={{fontFamily:T.sans,fontSize:12,color:"rgba(255,255,255,.75)"}}>
              Funciona desde el celular · Chrome y Safari · Sin instalar nada
            </div>
          </button>
          <div style={{marginTop:10,background:T.watchBg,border:`1px solid ${T.watchBd}`,borderRadius:6,padding:"10px 14px"}}>
            <p style={{fontFamily:T.sans,fontSize:11,color:T.watch,lineHeight:1.6}}>
              <strong>Tip:</strong> Para mejores resultados, abrí esta página desde el navegador de tu celular. El sistema pedirá permiso para usar la cámara la primera vez.
            </p>
          </div>
          {/* Also keep manual input as fallback */}
          <div style={{marginTop:10,border:`1px dashed ${T.border}`,borderRadius:6,padding:"12px 14px",background:T.card}}>
            <Cap style={{color:T.textXs}}>O ingresá el código manualmente</Cap>
            <div style={{display:"flex",gap:8,marginTop:8}}>
              <Inp value={val} onChange={e=>setVal(e.target.value)}
                onKeyDown={e=>{if(e.key==="Enter"&&val.trim()){processCode(val);setVal("");}}}
                placeholder="Tipear código EAN..." style={{fontSize:14}}/>
              <Btn onClick={()=>{if(val.trim()){processCode(val);setVal("");}}} small>Buscar</Btn>
            </div>
          </div>
        </div>
      )}

      {/* Feedback */}
      {msg&&<div className="au" style={{padding:"10px 14px",marginBottom:12,background:msg.ok?T.okBg:T.dangerBg,borderLeft:`3px solid ${msg.ok?T.ok:T.danger}`,borderRadius:4}}><p style={{fontFamily:T.sans,fontSize:13,color:msg.ok?T.ok:T.danger,fontWeight:500}}>{msg.text}</p></div>}

      {/* Found product */}
      {found&&fa&&(
        <div className="au" style={{border:`1px solid ${T.border}`,borderRadius:8,marginBottom:14,overflow:"hidden"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",padding:"15px 18px",borderBottom:`1px solid ${T.border}`,background:T.cardWarm}}>
            <div>
              <Cap style={{color:T.green}}>Producto encontrado</Cap>
              <h3 style={{fontFamily:T.serif,fontSize:24,fontWeight:500,color:T.text,marginTop:3}}>{found.name}</h3>
              <p style={{fontFamily:T.sans,fontSize:11,color:T.textSm,marginTop:2}}>EAN: {found.barcode}</p>
            </div>
            <div style={{textAlign:"right"}}>
              <Cap>Stock actual</Cap>
              <div style={{fontFamily:T.serif,fontSize:28,fontWeight:400,marginTop:3,color:fa.level==="order_now"?T.danger:fa.level==="order_soon"?T.warning:T.text}}>
                {found.stock} <span style={{fontSize:14,color:T.textSm}}>{found.unit}</span>
              </div>
              <div style={{marginTop:6}}><AlertPill level={fa.level}/></div>
            </div>
          </div>
          {fa.rop>0&&<div style={{padding:"10px 18px",borderBottom:`1px solid ${T.border}`}}>
            <StockBar stock={found.stock} r={fa.rop} ss={fa.ss} max={Math.max(found.stock*1.6,fa.rop*2.5)}/>
            <div style={{display:"flex",justifyContent:"space-between",marginTop:5}}>
              <span style={{fontFamily:T.sans,fontSize:10,color:T.textXs}}>Seg.: {fa.ss} {found.unit}</span>
              <span style={{fontFamily:T.sans,fontSize:10,color:T.warning,fontWeight:600}}>ROP: {fa.rop} {found.unit}</span>
            </div>
          </div>}
          <div style={{display:"flex",gap:10,padding:"13px 18px",alignItems:"flex-end"}}>
            <div style={{flex:1}}>
              <Field label={`Cantidad a ingresar (${found.unit})`}>
                <Inp type="number" min="1" value={qty} onChange={e=>setQty(Math.max(1,+e.target.value))} style={{marginTop:5}}/>
              </Field>
            </div>
            <Btn onClick={confirm}>Confirmar ingreso</Btn>
          </div>
        </div>
      )}

      {/* Log */}
      {log.length>0&&(
        <div style={{border:`1px solid ${T.border}`,borderRadius:8,overflow:"hidden"}}>
          <div style={{padding:"11px 16px",background:T.muted,borderBottom:`1px solid ${T.border}`}}><Cap>Registro de sesión</Cap></div>
          {log.map((l,i)=>(
            <div key={i} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"9px 16px",borderBottom:i<log.length-1?`1px solid ${T.border}`:"none",background:i===0?T.cardWarm:T.card}}>
              <span style={{fontFamily:T.sans,fontSize:11,color:T.textXs,minWidth:40}}>{l.time}</span>
              <span style={{fontFamily:T.sans,fontSize:13,fontWeight:500,flex:1,paddingLeft:12}}>{l.name}</span>
              <span style={{fontFamily:T.sans,fontSize:13,color:T.ok,fontWeight:600}}>+{l.qty} {l.unit}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};


// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// SUPPLIER RATING STARS
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
const Stars = ({ value, onChange }) => (
  <div style={{display:"flex",gap:3}}>
    {[1,2,3,4,5].map(n => (
      <button key={n} onClick={()=>onChange&&onChange(n)}
        style={{background:"none",border:"none",cursor:onChange?"pointer":"default",
          fontSize:16,color:n<=value?"#f59e0b":"#ddd6cb",padding:"0 1px",lineHeight:1}}>★</button>
    ))}
  </div>
);

// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// SUPPLIER FORM MODAL
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
const SupplierForm = ({ supplier, onSave, onClose }) => {
  const blank = {
    id: crypto.randomUUID().toString(), name:"", flag:"", color:"#1d4ed8",
    times:{preparation:2,customs:2,freight:7,warehouse:1},
    company:"", contact:"", email:"", phone:"", whatsapp:"",
    country:"", city:"", currency:"USD", paymentTerms:"30",
    paymentMethod:"", minOrder:"0", discount:"0",
    rating:3, active:true, notes:"",
  };
  const [f, setF] = useState(supplier ? {...supplier} : blank);
  const set = (k,v) => setF(p => ({...p,[k]:v}));
  const setTime = (k,v) => setF(p => ({...p,times:{...p.times,[k]:Math.max(0,+v)}}));
  const tfCols = ["#3b82f6","#ef4444","#f59e0b","#10b981"];
  const tfs = [["preparation","Preparación"],["customs","Aduana"],["freight","Flete"],["warehouse","Depósito"]];
  return (
    <div style={{display:"grid",gap:18}}>
      {/* Identity */}
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 80px",gap:12}}>
        <Field label="Nombre / Región"><Inp value={f.name} onChange={e=>set("name",e.target.value)} placeholder="Ej: Argentina"/></Field>
        <Field label="Empresa proveedora"><Inp value={f.company} onChange={e=>set("company",e.target.value)} placeholder="Nombre legal"/></Field>
        <Field label="País (2 letras)"><Inp value={f.flag} onChange={e=>set("flag",e.target.value.toUpperCase().slice(0,2))} placeholder="AR"/></Field>
      </div>

      {/* Contact */}
      <div style={{borderTop:`1px solid ${T.border}`,paddingTop:14}}>
        <div style={{marginBottom:10}}><Cap style={{color:T.green}}>Contacto</Cap></div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
          <Field label="Nombre del contacto"><Inp value={f.contact} onChange={e=>set("contact",e.target.value)} placeholder="Nombre y apellido"/></Field>
          <Field label="Email"><Inp type="email" value={f.email} onChange={e=>set("email",e.target.value)} placeholder="contacto@empresa.com"/></Field>
          <Field label="Teléfono"><Inp value={f.phone} onChange={e=>set("phone",e.target.value)} placeholder="+54 11 1234-5678"/></Field>
          <Field label="WhatsApp"><Inp value={f.whatsapp} onChange={e=>set("whatsapp",e.target.value)} placeholder="+54 9 11 1234-5678"/></Field>
        </div>
      </div>

      {/* Commercial conditions */}
      <div style={{borderTop:`1px solid ${T.border}`,paddingTop:14}}>
        <div style={{marginBottom:10}}><Cap style={{color:T.green}}>Condiciones comerciales</Cap></div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:12}}>
          <Field label="Moneda">
            <Sel value={f.currency} onChange={e=>set("currency",e.target.value)}>
              {["USD","EUR","ARS","BRL"].map(c=><option key={c} value={c}>{c}</option>)}
            </Sel>
          </Field>
          <Field label="Plazo de pago (días)"><Inp type="number" value={f.paymentTerms} onChange={e=>set("paymentTerms",e.target.value)} placeholder="30"/></Field>
          <Field label="Pedido mínimo"><Inp type="number" value={f.minOrder} onChange={e=>set("minOrder",e.target.value)} placeholder="Cantidad"/></Field>
          <Field label="Descuento (%)"><Inp type="number" value={f.discount} onChange={e=>set("discount",e.target.value)} placeholder="0"/></Field>
        </div>
        <div style={{marginTop:12}}>
          <Field label="Forma de pago"><Inp value={f.paymentMethod} onChange={e=>set("paymentMethod",e.target.value)} placeholder="Ej: Transferencia bancaria, Carta de crédito..."/></Field>
        </div>
      </div>

      {/* Lead times */}
      <div style={{borderTop:`1px solid ${T.border}`,paddingTop:14}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
          <Cap style={{color:T.green}}>Tiempos de entrega (días)</Cap>
          <Cap>Total: {Object.values(f.times).reduce((a,b)=>a+b,0)} días</Cap>
        </div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:12}}>
          {tfs.map(([k,l],_i)=>(
            <Field key={k} label={l}>
              <div style={{display:"flex",gap:6,alignItems:"center",marginTop:4}}>
                <Inp type="number" min="0" value={f.times[k]} onChange={e=>setTime(k,e.target.value)} style={{textAlign:"center"}}/>
                <span style={{fontFamily:T.sans,fontSize:11,color:T.textXs}}>d</span>
              </div>
            </Field>
          ))}
        </div>
        <div style={{display:"flex",gap:2,height:6,borderRadius:3,overflow:"hidden",marginTop:10}}>
          {tfs.map(([k],i)=><div key={k} style={{flex:f.times[k]||0.1,background:tfCols[i],opacity:.7}}/>)}
        </div>
      </div>

      {/* Rating & Notes */}
      <div style={{borderTop:`1px solid ${T.border}`,paddingTop:14,display:"grid",gridTemplateColumns:"auto 1fr",gap:20,alignItems:"start"}}>
        <Field label="Calificación">
          <div style={{marginTop:6}}><Stars value={f.rating} onChange={v=>set("rating",v)}/></div>
        </Field>
        <Field label="Notas internas">
          <textarea value={f.notes} onChange={e=>set("notes",e.target.value)}
            placeholder="Condiciones especiales, observaciones, historia con el proveedor..."
            style={{width:"100%",height:70,fontFamily:T.sans,fontSize:12,color:T.text,background:T.muted,border:`1px solid ${T.border}`,padding:"9px 11px",resize:"vertical",borderRadius:4,marginTop:4}}/>
        </Field>
      </div>

      <div style={{display:"flex",gap:10}}>
        <Btn onClick={()=>onSave(f)} full>{supplier?"Guardar cambios":"Agregar proveedor"}</Btn>
        <Btn onClick={onClose} variant="ghost">Cancelar</Btn>
      </div>
    </div>
  );
};

// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// SUPPLIER DETAIL PANEL
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
const SupplierDetail = ({ supplier, products, orders, onEdit, onClose }) => {
  const tfCols = ["#3b82f6","#ef4444","#f59e0b","#10b981"];
  const tfs = [["preparation","Preparación"],["customs","Aduana"],["freight","Flete"],["warehouse","Depósito"]];
  const supProducts = products.filter(p=>p.supplierId===supplier.id);
  const supOrders = orders.filter(o=>o.supplierId===supplier.id).slice(0,8);
  const pendingOrders = supOrders.filter(o=>o.status==="pending");
  const totalSpent = supOrders.filter(o=>o.status==="delivered").reduce((s,o)=>s+(+o.totalCost||0),0);

  return (
    <Modal title={supplier.company||supplier.name} sub="Proveedor" onClose={onClose} wide>
      <div style={{display:"grid",gap:20}}>

        {/* Stats row */}
        <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:1,background:T.border,borderRadius:6,overflow:"hidden"}}>
          {[
            {l:"Productos",   v:supProducts.length},
            {l:"Pedidos activos", v:pendingOrders.length, c:pendingOrders.length>0?T.watch:T.text},
            {l:"Total comprado",  v:`${supplier.currency||"USD"} ${totalSpent.toFixed(0)}`},
            {l:"Lead time",       v:`${totalLead(supplier)} días`},
          ].map((s,i)=>(
            <div key={i} style={{background:T.cardWarm,padding:"14px 16px"}}>
              <Cap>{s.l}</Cap>
              <div style={{fontFamily:T.serif,fontSize:22,fontWeight:500,color:s.c||T.text,marginTop:4}}>{s.v}</div>
            </div>
          ))}
        </div>

        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:16}}>
          {/* Contact card */}
          <div style={{border:`1px solid ${T.border}`,borderRadius:6,padding:16}}>
            <Cap style={{color:T.green}}>Contacto</Cap>
            <div style={{marginTop:10,display:"grid",gap:8}}>
              {[
                {icon:"👤",label:"Contacto",val:supplier.contact},
                {icon:"✉️",label:"Email",val:supplier.email,href:`mailto:${supplier.email}`},
                {icon:"📞",label:"Teléfono",val:supplier.phone,href:`tel:${supplier.phone}`},
                {icon:"💬",label:"WhatsApp",val:supplier.whatsapp,href:supplier.whatsapp?`https://wa.me/${supplier.whatsapp.replace(/\D/g,"")}`:""},
                {icon:"📍",label:"Ubicación",val:[supplier.city,supplier.country].filter(Boolean).join(", ")},
              ].filter(r=>r.val).map((r,i)=>(
                <div key={i} style={{display:"flex",gap:10,alignItems:"center"}}>
                  <span style={{fontSize:14,width:20,textAlign:"center"}}>{r.icon}</span>
                  <div>
                    <div style={{fontFamily:T.sans,fontSize:10,color:T.textXs,textTransform:"uppercase",letterSpacing:"0.1em"}}>{r.label}</div>
                    {r.href
                      ? <a href={r.href} target="_blank" rel="noreferrer" style={{fontFamily:T.sans,fontSize:13,color:T.green,textDecoration:"none",fontWeight:500}}>{r.val}</a>
                      : <div style={{fontFamily:T.sans,fontSize:13,color:T.text,fontWeight:500}}>{r.val}</div>
                    }
                  </div>
                </div>
              ))}
              <div style={{paddingTop:8,borderTop:`1px solid ${T.border}`}}>
                <Stars value={supplier.rating||3}/>
              </div>
            </div>
          </div>

          {/* Commercial conditions */}
          <div style={{border:`1px solid ${T.border}`,borderRadius:6,padding:16}}>
            <Cap style={{color:T.green}}>Condiciones comerciales</Cap>
            <div style={{marginTop:10,display:"grid",gap:8}}>
              {[
                {l:"Moneda",v:supplier.currency},
                {l:"Plazo de pago",v:`${supplier.paymentTerms||"→"} días`},
                {l:"Forma de pago",v:supplier.paymentMethod||"→"},
                {l:"Pedido mínimo",v:supplier.minOrder>0?`${supplier.currency||"USD"} ${supplier.minOrder}`:"Sin mínimo"},
                {l:"Descuento",v:supplier.discount>0?`${supplier.discount}% por volumen`:"Sin descuento"},
              ].map((r,i)=>(
                <div key={i} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"5px 0",borderBottom:i<4?`1px solid ${T.muted}`:"none"}}>
                  <span style={{fontFamily:T.sans,fontSize:12,color:T.textSm}}>{r.l}</span>
                  <span style={{fontFamily:T.sans,fontSize:12,fontWeight:600,color:T.text}}>{r.v||r[1]||"→"}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Lead time visual */}
        <div style={{background:T.cardWarm,borderRadius:6,padding:14,border:`1px solid ${T.border}`}}>
          <Cap>Desglose de tiempos de entrega</Cap>
          <div style={{display:"flex",gap:2,marginTop:10,height:10,borderRadius:3,overflow:"hidden"}}>
            {tfs.map(([k],i)=><div key={k} style={{flex:supplier.times[k]||0.1,background:tfCols[i]}}/>)}
          </div>
          <div style={{display:"flex",gap:2,marginTop:6}}>
            {tfs.map(([k,l],_i)=>(
              <div key={k} style={{flex:supplier.times[k]||0.1}}>
                <div style={{fontFamily:T.sans,fontSize:9,fontWeight:700,color:tfCols[_i]}}>{l}</div>
                <div style={{fontFamily:T.sans,fontSize:11,color:T.textSm,fontWeight:600}}>{supplier.times[k]}d</div>
              </div>
            ))}
          </div>
        </div>

        {/* Notes */}
        {supplier.notes && (
          <div style={{background:T.warnBg,border:`1px solid ${T.warnBd}`,borderRadius:6,padding:"12px 14px"}}>
            <Cap>Notas internas</Cap>
            <p style={{fontFamily:T.sans,fontSize:13,color:T.textMd,marginTop:6,lineHeight:1.7}}>{supplier.notes}</p>
          </div>
        )}

        {/* Products from this supplier */}
        {supProducts.length>0 && (
          <div>
            <Cap>Productos de este proveedor</Cap>
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(160px,1fr))",gap:1,background:T.border,marginTop:8,borderRadius:6,overflow:"hidden"}}>
              {supProducts.map(p=>(
                <div key={p.id} style={{background:T.card,padding:"10px 12px"}}>
                  <div style={{fontFamily:T.sans,fontSize:12,fontWeight:600,color:T.text}}>{p.name}</div>
                  <div style={{fontFamily:T.sans,fontSize:11,color:T.textSm,marginTop:2}}>{p.stock} {p.unit} en stock</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Demand forecast — Unilever supplier collaboration light */}
        {supProducts.length > 0 && (() => {
          // Calculate velocity and days remaining for products of this supplier
          const forecast = supProducts
            .map(p => {
              const avgDaily = p.dailyUsage || 0;
              const diasRestantes = avgDaily > 0 ? Math.floor(p.stock / avgDaily) : null;
              const needsOrder = diasRestantes !== null && diasRestantes < (totalLead(supplier) + 7);
              return { ...p, diasRestantes, needsOrder, avgDaily };
            })
            .filter(p => p.needsOrder || p.stock <= 0)
            .sort((a, b) => (a.diasRestantes || 0) - (b.diasRestantes || 0));

          if (forecast.length === 0) return null;

          const waMsg = [
            `Hola, te enviamos nuestra proyeccion de compras:`,
            ``,
            ...forecast.map(p =>
              `- ${p.name}: stock actual ${p.stock} ${p.unit}` +
              (p.diasRestantes !== null ? `, cobertura ~${p.diasRestantes} dias` : ', sin stock') +
              (p.avgDaily > 0 ? `, uso diario ~${p.avgDaily.toFixed(1)} ${p.unit}/dia` : '')
            ),
            ``,
            `Lead time estimado: ${totalLead(supplier)} dias`,
            `Por favor confirmar disponibilidad.`
          ].join('\n');

          const tel = (supplier.whatsapp || supplier.phone || '').replace(/\D/g, '');
          const waUrl = tel ? `https://wa.me/${tel}?text=${encodeURIComponent(waMsg)}` : null;

          return (
            <div>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
                <Cap>Proyeccion de reposicion</Cap>
                {waUrl && (
                  <a href={waUrl} target="_blank" rel="noreferrer"
                    style={{background:'#25D366',color:'#fff',fontSize:11,fontWeight:700,padding:'5px 12px',borderRadius:8,textDecoration:'none',display:'flex',alignItems:'center',gap:5}}>
                    💬 Enviar proyeccion al proveedor
                  </a>
                )}
              </div>
              <div style={{border:`1px solid ${T.border}`,borderRadius:6,overflow:'hidden'}}>
                {forecast.map((p, i) => (
                  <div key={p.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',
                    padding:'9px 12px',background:i%2===0?T.card:T.cardWarm,
                    borderBottom:i<forecast.length-1?`1px solid ${T.border}`:'none'}}>
                    <div>
                      <div style={{fontFamily:T.sans,fontSize:12,fontWeight:600,color:T.text}}>{p.name}</div>
                      <div style={{fontFamily:T.sans,fontSize:10,color:T.textSm,marginTop:1}}>
                        Stock: {p.stock} {p.unit}
                        {p.avgDaily > 0 && ` · ${p.avgDaily.toFixed(1)} ${p.unit}/dia`}
                      </div>
                    </div>
                    <div style={{textAlign:'right'}}>
                      <div style={{fontFamily:T.sans,fontSize:12,fontWeight:700,
                        color:p.diasRestantes===null||p.diasRestantes<7?'#dc2626':p.diasRestantes<14?'#d97706':'#059669'}}>
                        {p.diasRestantes === null ? 'Sin stock' : `${p.diasRestantes}d restantes`}
                      </div>
                      <div style={{fontFamily:T.sans,fontSize:10,color:T.textXs}}>
                        {p.needsOrder ? 'Pedir ahora' : 'Planificar'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        {/* Order history */}
        {supOrders.length>0 && (
          <div>
            <Cap>Historial de pedidos recientes</Cap>
            <div style={{border:`1px solid ${T.border}`,borderRadius:6,marginTop:8,overflow:"hidden"}}>
              <table style={{width:"100%",borderCollapse:"collapse"}}>
                <thead><tr style={{background:T.muted}}>
                  {["Producto","Cantidad","Costo","Pedido","Llegada","Estado"].map(h=>(
                    <th key={h} style={{padding:"8px 12px",textAlign:"left",fontFamily:T.sans,fontSize:10,fontWeight:600,letterSpacing:"0.1em",textTransform:"uppercase",color:T.textSm,borderBottom:`1px solid ${T.border}`}}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {supOrders.map((o,i)=>(
                    <tr key={o.id} style={{borderBottom:i<supOrders.length-1?`1px solid ${T.border}`:"none",background:i%2===0?T.card:T.cardWarm}}>
                      <td style={{padding:"9px 12px",fontFamily:T.sans,fontSize:13,fontWeight:500}}>{o.productName}</td>
                      <td style={{padding:"9px 12px",fontFamily:T.sans,fontSize:13}}>{o.qty} {o.unit}</td>
                      <td style={{padding:"9px 12px",fontFamily:T.sans,fontSize:13}}>{supplier.currency||"USD"} {o.totalCost}</td>
                      <td style={{padding:"9px 12px",fontFamily:T.sans,fontSize:12,color:T.textSm}}>{new Date(o.orderedAt).toLocaleDateString("es",{day:"2-digit",month:"short"})}</td>
                      <td style={{padding:"9px 12px",fontFamily:T.sans,fontSize:12,color:o.status==="pending"?T.watch:T.ok}}>{new Date(o.expectedArrival).toLocaleDateString("es",{day:"2-digit",month:"short"})}</td>
                      <td style={{padding:"9px 12px"}}><AlertPill level={o.status==="pending"?"watch":"ok"}/></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div style={{display:"flex",gap:10,paddingTop:4}}>
          <Btn onClick={onEdit} full variant="ghost">→ Editar proveedor</Btn>
          <Btn onClick={onClose} variant="ghost">Cerrar</Btn>
        </div>
      </div>
    </Modal>
  );
};


// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// PLANNING MODULE → Proyección 6 meses + temporadas + cuánto pedir
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→

// Months helper







// ── Trial countdown banner ────────────────────────────────────────
function TrialBanner({ session }) {
  const [daysLeft, setDaysLeft] = React.useState(null);
  React.useEffect(() => {
    if (!session?.orgId) return;
    const SB_URL = import.meta.env.VITE_SUPABASE_URL;
    const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
    fetch(SB_URL + '/rest/v1/organizations?id=eq.' + encodeURIComponent(session.orgId) + '&select=subscription_status,trial_ends_at&limit=1', {
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + session.access_token }
    })
    .then(r => r.json())
    .then(orgs => {
      const org = orgs?.[0];
      if (!org || org.subscription_status !== 'trial' || !org.trial_ends_at) return;
      const days = Math.max(0, Math.ceil((new Date(org.trial_ends_at) - Date.now()) / 86400000));
      setDaysLeft(days);
    })
    .catch(() => {});
  }, [session?.orgId]);
  if (daysLeft === null || daysLeft > 14) return null;
  const urgent = daysLeft <= 3;
  return React.createElement('div', {
    style: {
      display: 'flex', alignItems: 'center', gap: 8,
      padding: '4px 12px',
      background: urgent ? '#fef2f2' : '#fffbeb',
      border: '1px solid ' + (urgent ? '#fecaca' : '#fde68a'),
      borderRadius: 6, fontSize: 12, fontWeight: 500,
      color: urgent ? '#dc2626' : '#92400e',
      whiteSpace: 'nowrap',
    }
  },
    urgent ? '⚠️' : '⏱',
    ' ',
    daysLeft === 0 ? 'Tu prueba vence hoy' : 'Prueba: ' + daysLeft + ' día' + (daysLeft !== 1 ? 's' : ''),
    React.createElement('a', {
      href: '#',
      onClick: function(e) { e.preventDefault(); window.dispatchEvent(new CustomEvent('pazque-upgrade')); },
      style: {
        color: urgent ? '#dc2626' : '#92400e',
        fontWeight: 700,
        textDecoration: 'underline',
        marginLeft: 4,
        cursor: 'pointer',
      }
    }, 'Suscribite')
  );
}

// LOGIN SCREEN
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→

function PazqueApp({session, onLogout, onSessionUpdate: _onSessionUpdate, demoMode, demoGuard}){

  // →→ State and mutations come from AppContext →→→→→→→→→→→→→→→→→→→→→→→→→→→→
  const {
    products, setProducts,
    suppliers, setSuppliers,
    movements, setMovements: _setMovements,
    orders, setOrders,
    ventas: _ventas,
    cfes, setCfes: _setCfes,
    cobros, setCobros: _setCobros,
    clientes, setClientes: _setClientes,
    plans, setPlans,
    notified: _notified, setNotified: _setNotified,
    emailCfg, setEmailCfg,
    brandCfg, setBrandCfg,
    dbReady, syncStatus, hasPendingSync, syncToast, setSyncToast, setHasPendingSync,
    enriched, alerts, critN, getSup,
    addMov, savePlan, markDelivered, confirmOrder,
    deleteSupplier, deleteProduct: _deleteProduct, applyExcel,
    saveProduct: saveProductCtx,
    sendAlertEmail, dbWriteWithRetry: _dbWriteWithRetry,
    priceListas,
  } = useApp();

  // →→ Layout-only UI state (stays in App) →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
  const [settingsTab,    setSettingsTab]    = useState('usuarios');

  // Listen for navigation events from other tabs
  useEffect(() => {
    const handler = (e) => {
      if (e.detail?.tab) setTab(e.detail.tab);
      if (e.detail?.sub) setTimeout(() => setSettingsTab(e.detail.sub), 50);
    };
    window.addEventListener('pazque-nav', handler);
    return () => window.removeEventListener('pazque-nav', handler);
  }, []);
  const [userMenuOpen,   setUserMenuOpen]   = useState(false);
  const [cmdOpen,        setCmdOpen]        = useState(false);
  // →→ URL-based tab routing (react-router-dom) →→→→→→→→→→→→→→→→→→→→→→→→→→→→→
  // URL pattern: /app/:tab  →  /app/dashboard, /app/inventory, etc.
  // setTab() is still passed as a prop everywhere → callers don't change.
  const navigate = useNavigate();
  const { tab: urlTab } = useParams();
  const tab = urlTab || 'dashboard';
  const setTab = (id) => navigate('/app/' + id, { replace: false });
  const [modal,          setModal]          = useState(null);
  const [appMsg,         setAppMsg]         = useState('');
  const showMsg = (text) => { setAppMsg(text); setTimeout(() => setAppMsg(''), 4000); };
  const [editProd,       setEditProd]       = useState(null);
  const [etiquetaProd,   setEtiquetaProd]   = useState(null);
  const [editSup,        setEditSup]        = useState(null);
  const [viewSup,        setViewSup]        = useState(null);

  // Swipe-back tipo app (Pazque admin es desktop-first, pero queda listo para
  // cuando se use en mobile): si hay un modal abierto lo cierra; si no, vuelve a
  // la pestaña anterior por el historial del router. Hook compartido con los
  // portales de cliente y vendedor.
  useSwipeBack(() => {
    if (modal || editProd || etiquetaProd || editSup || viewSup) {
      setModal(null); setEditProd(null); setEtiquetaProd(null); setEditSup(null); setViewSup(null);
      return true;
    }
    navigate(-1);
    return true;
  });

  // →→ Reactive localStorage state for CommandPalette →→→→→→→→→→→→→→→→→→→→→→→→
  // Read once on mount; refreshed when →K opens so data is fresh without polling.

  // →→ Global →K shortcut →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
  React.useEffect(() => {
    const h = e => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        // Refresh LS-backed data when palette opens so clientes/cfes are current
        // clientes now reactive from AppContext → no manual refresh needed
        // cfes now reactive from AppContext → no manual refresh needed
        setCmdOpen(o => !o);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // →→ Scroll to top on tab change →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
  useEffect(() => { const el = document.getElementById('main-content'); if (el) el.scrollTop = 0; }, [tab]);

  const canEdit    = session?.role === 'admin' || session?.role === 'operador'; // eslint-disable-line no-unused-vars
  const handleLogout = () => onLogout?.();

  const generarResumenWA = () => {
    if (demoMode && demoGuard) { demoGuard('Creá tu cuenta para enviar resúmenes'); return; }
    const ownerPhone = brandCfg?.ownerPhone;
    if (!ownerPhone) { alert('Configurá tu teléfono en Config → Marca y empresa'); return; }
    const fecha = new Date().toLocaleDateString('es', {weekday:'long',day:'numeric',month:'long'});
    const msg = `📊 *Resumen del día — ${fecha}*

Generado desde Pazque.`;
    window.open(`https://wa.me/${ownerPhone.replace(/\D/g,'')}?text=${encodeURIComponent(msg)}`, '_blank');
  };
  const { confirm, ConfirmDialog } = useConfirm();

  // confirmedDeleteProduct removed → InventoryInline now handles its own confirm

  const confirmedDeleteSupplier = async (id) => {
    if (demoMode && demoGuard) { demoGuard('Creá tu cuenta para eliminar proveedores'); return; }
    const hasProducts = products.some(p => p.supplierId === id);
    if (hasProducts) {
      await confirm({
        title: 'No se puede eliminar este proveedor',
        description: 'Hay productos asociados a este proveedor.',
        variant: 'warning',
        confirmLabel: 'Entendido',
        cancelLabel: null,
      });
      return;
    }
    const ok = await confirm({
      title: '¿Eliminar este proveedor?',
      description: 'Esta acción no se puede deshacer.',
      variant: 'danger',
    });
    if (ok) await deleteSupplier(id);
  };


  // saveProduct → data logic lives in AppContext; App.jsx only handles layout cleanup
  const saveProduct=async f=>{
    const isEdit = !!editProd;
    const id = isEdit ? editProd.id : crypto.randomUUID();
    setModal(null); setEditProd(null);        // layout cleanup (App.jsx concern)
    await saveProductCtx(f, isEdit, id);      // data + Supabase (AppContext concern)
  };

  const saveSupplier=async f=>{
    const isEdit = !!editSup;
    const id = isEdit ? editSup.id : crypto.randomUUID();
    const now = new Date().toISOString();
    const supplierData = {
      id, name:f.name||f.nombre||'', flag:f.flag||'', color:f.color||'#059669',
      times:f.times||{preparation:2,customs:1,freight:4,warehouse:1},
      company:f.company||'', contact:f.contact||'', email:f.email||'',
      phone:f.phone||'', country:f.country||'', city:f.city||'',
      currency:f.currency||'USD', payment_terms:f.paymentTerms||'30',
      payment_method:f.paymentMethod||'', min_order:f.minOrder||'',
      discount:f.discount||'0', rating:f.rating||3,
      active:f.active!==false, notes:f.notes||'', updated_at:now
    };
    // Optimistic UI update
    if(isEdit) setSuppliers(ss=>ss.map(s=>s.id===id?{...s,...f}:s));
    else setSuppliers(ss=>[...ss,{...f,id}]);
    setModal(null); setEditSup(null);
    // Write to Supabase (source of truth)
    try {
      await db.upsert('suppliers', supplierData);
    } catch(e) {
      console.warn('[Stock] saveSupplier SB failed:',e);
      setSyncToast({msg:'Error al guardar proveedor. Cambio guardado localmente → se sincronizará al reconectar.', type:'error'});
      setTimeout(()=>setSyncToast(null), 6000);
      setHasPendingSync(true);
    }
    // Audit log
    try{ await db.insert('audit_log',{id:crypto.randomUUID(),timestamp:now,user:(()=>{try{return JSON.parse(localStorage.getItem('aryes-session')||'null')?.email||'unknown';}catch{return 'unknown';}})(),action:'proveedor_guardado',detail:JSON.stringify({isEdit,id,nombre:supplierData.name})}); }catch{ /* safe to ignore → audit log is non-critical */ }
  };


  // Nav constants extracted to AppSidebar.jsx
  const NAV      = getNavForRole(session?.role || 'admin', brandCfg);
  const canTab   = (id) => canAccessTab(session?.role || 'admin', id, brandCfg);
  const activeTab = canTab(tab) ? tab : (getNavForRole(session?.role || 'admin', brandCfg)[0]?.id || 'dashboard');

  // If URL contains a tab id that this role cannot access, correct the URL silently.
  // Prevents /app/config displaying dashboard content while URL shows 'config'.
  React.useEffect(() => {
    if (tab && !canTab(tab)) {
      navigate('/app/' + activeTab, { replace: true });
    }
  }, [tab, activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const tfCols=["#3b82f6","#ef4444","#f59e0b","#10b981"];



  return(
    <>
      {session && !dbReady && !demoMode && (
        <div style={{position:"fixed",inset:0,background:"#f9f9f7",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:16,zIndex:9999}}>
          <style>{CSS}</style>
          <img src="/pazque-logo.png" alt="Pazque" style={{height: 32,objectFit:"contain",marginBottom:16}} onError={e=>e.target.style.display="none"} />
          <div style={{width:32,height:32,border:"3px solid #059669",borderTopColor:"transparent",borderRadius:"50%",animation:"spin 0.8s linear infinite"}}/>
          <p style={{fontFamily:"Inter,sans-serif",fontSize:14,color:"#6a6a68",fontWeight:500}}>Conectando...</p>
          <p style={{fontFamily:"Inter,sans-serif",fontSize:12,color:"#aaa",marginTop:4}}>Si tardás más de 5 seg, recargá la página</p>
          <style>{"@keyframes spin{to{transform:rotate(360deg);}}"}</style>
        </div>
      )}
      {session && (dbReady || demoMode) && <div style={{display:"flex",minHeight:"100vh",background:"#f5f5f7",paddingBottom:0}}>
      <style>{CSS}</style>

      {/* →→ SIDEBAR →→ */}
      <AppSidebar session={session} tab={tab} setTab={setTab} />

      {/* →→ MAIN →→ */}
      <main id="main-content" style={{marginLeft:220,flex:1,height:"100vh",overflowY:"auto",display:"flex",flexDirection:"column"}}>

        {/* →→ TOPBAR →→ */}
        <div style={{display:"flex",alignItems:"center",gap:16,padding:"0 32px",height: 56,background:"#ffffff",borderBottom:"1px solid #f0ede8",position:"sticky",top:0,zIndex:100,flexShrink:0}}>
          {/* Search */}
          <div style={{flex:1,maxWidth:360,position:"relative"}}>
            <svg style={{position:"absolute",left:10,top:"50%",transform:"translateY(-50%)",pointerEvents:"none"}} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#b0aca6" strokeWidth="2.5" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
            <input
              readOnly
              onClick={()=>setCmdOpen(true)}
              placeholder="Buscar o ejecutar..."
              style={{width:"100%",boxSizing:"border-box",padding:"6px 14px 6px 32px",border:"1px solid #ede9e3",borderRadius:7,fontFamily:T.sans,fontSize:12.5,color:"#9a9a98",background:"#f7f6f3",outline:"none",cursor:"pointer",letterSpacing:"-0.01em"}}
            />
          </div>
          <div style={{flex:1}}/>
          <QuickStats critN={critN} orders={orders} cfes={cfes} />
          <NotificationBell critN={critN} orders={orders} setTab={setTab} cfes={cfes} />
          {!demoMode&&<TrialBanner session={session} />}
          {demoMode&&<button onClick={()=>window.location.href='/register'} style={{padding:'6px 16px',background:'#059669',color:'#fff',border:'none',borderRadius:6,fontSize:12,fontWeight:700,cursor:'pointer',whiteSpace:'nowrap'}}>Empezar gratis</button>}

          {/* User pill with dropdown */}
          <UserMenuDropdown session={session} userMenuOpen={userMenuOpen} setUserMenuOpen={setUserMenuOpen} canTab={canTab} setTab={setTab} handleLogout={handleLogout} onResumenWA={generarResumenWA} />
        </div>

        <div style={{padding:"32px 40px",flex:1,minWidth:0,paddingBottom:60}}>

        {syncToast&&<div style={{position:"fixed",top:20,right:20,zIndex:9999,background:syncToast.type==="info"?"#eff6ff":syncToast.type==="success"?"#ecfdf5":syncToast.type==="error"?"#fef2f2":"#fef3c7",border:"1px solid "+(syncToast.type==="info"?"#bfdbfe":syncToast.type==="success"?"#a7f3d0":syncToast.type==="error"?"#fecaca":"#fde68a"),borderRadius:8,padding:"12px 18px",boxShadow:"0 4px 16px rgba(0,0,0,.12)",display:"flex",alignItems:"center",gap:10,animation:"fadeUp .25s ease both",maxWidth:360}}>
        <span style={{fontSize:18}}>{syncToast.type==="info"?"📊":syncToast.type==="success"?"✅":"⚠️"}</span>
        <span style={{fontFamily:"Inter,sans-serif",fontSize:13,fontWeight:600,color:syncToast.type==="info"?"#1d4ed8":syncToast.type==="success"?"#065f46":syncToast.type==="error"?"#b91c1c":"#92400e"}}>{syncToast.msg}</span>
      </div>}
      {hasPendingSync&&<div style={{background:"#fef3c7",border:"1px solid #fde68a",borderRadius:6,padding:"10px 16px",marginBottom:16,display:"flex",alignItems:"center",gap:8}}>
        <span style={{fontSize:16}}>⚠️</span>
        <span style={{fontFamily:"Inter,sans-serif",fontSize:13,color:"#92400e",fontWeight:600}}>Cambios pendientes de sincronización → reconectando...</span>
      </div>}
      {/* →→ DASHBOARD →→ */}
        {activeTab==="dashboard"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><DashboardInline demoMode={demoMode} products={products} suppliers={suppliers} orders={orders} movements={movements} session={session} setTab={setTab} critN={critN} alerts={alerts} enriched={enriched} setModal={setModal} tfCols={tfCols} cfes={cfes} cobros={cobros} confirmOrder={confirmOrder} showMsg={showMsg}/></Suspense></ErrorBoundary>}

        {activeTab==="inventory"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><InventoryInline setModal={setModal} setEditProd={setEditProd} setEtiquetaProd={setEtiquetaProd}/></Suspense></ErrorBoundary>}
        {activeTab==="orders"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><PedidosInline products={products} setProducts={setProducts} suppliers={suppliers} orders={orders} setOrders={setOrders} addMov={addMov} movements={movements} session={session} modal={modal} setModal={setModal} plans={plans} setPlans={setPlans} savePlan={savePlan} tab={tab} getSup={getSup} markDelivered={markDelivered} setTab={setTab} tfCols={tfCols}/></Suspense></ErrorBoundary>}

        {/* →→ SUPPLIERS →→ */}
        {activeTab==="suppliers"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><ProveedoresInline suppliers={suppliers} setSuppliers={setSuppliers} products={products} orders={orders} setOrders={setOrders} addMov={addMov} session={session} alerts={alerts} enriched={enriched} tab={tab} setModal={setModal} setEditSup={setEditSup} setViewSup={setViewSup} deleteSupplier={confirmedDeleteSupplier}/></Suspense></ErrorBoundary>}
        {activeTab==="scanner"&&<div className="au"><Scanner products={products} suppliers={suppliers} onUpdate={(id,qty,name,unit)=>{const p2=products.find(p=>p.id===id);const sup2=p2?suppliers.find(s=>s.id===p2.supplierId):null;setProducts(ps=>ps.map(p=>p.id===id?{...p,stock:p.stock+qty}:p));addMov({type:"scanner_in",productId:id,productName:name||p2?.name||id,supplierId:p2?.supplierId||"",supplierName:sup2?.name||"",qty,unit:unit||p2?.unit||"",note:"Ingreso por scanner"});if(p2?.uuid){db.upsert('rpc/stock_recepcion',{p_product_uuid:p2.uuid,p_qty:qty,p_org_id:getOrgId(),p_ref:'scanner'}).catch(e=>console.warn('[scanner] sync:',e));}}}/></div>}

        {activeTab==="config"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><ConfigInline session={session} suppliers={suppliers} setSuppliers={setSuppliers} settingsTab={settingsTab} setSettingsTab={setSettingsTab} emailCfg={emailCfg} setEmailCfg={setEmailCfg} enriched={enriched} sendAlertEmail={sendAlertEmail} EmailSettings={EmailSettings} totalLead={totalLead} tfCols={tfCols} brandCfg={brandCfg} setBrandCfg={setBrandCfg}/></Suspense></ErrorBoundary>}
        {activeTab==="integraciones"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><ConfigInline session={session} suppliers={suppliers} setSuppliers={setSuppliers} settingsTab="integraciones" setSettingsTab={setSettingsTab} emailCfg={emailCfg} setEmailCfg={setEmailCfg} enriched={enriched} sendAlertEmail={sendAlertEmail} EmailSettings={EmailSettings} totalLead={totalLead} tfCols={tfCols} brandCfg={brandCfg} setBrandCfg={setBrandCfg} integrationsOnly/></Suspense></ErrorBoundary>}
        {activeTab==="lotes"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><LotesTab /></Suspense></ErrorBoundary>}
      {activeTab==="clientes"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><ClientesTab /></Suspense></ErrorBoundary>}
      {activeTab==="precios"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><PreciosListasTab /></Suspense></ErrorBoundary>}
      {activeTab==="descuentos"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><DescuentosTab /></Suspense></ErrorBoundary>}
      {activeTab==="movimientos"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><MovimientosTab /></Suspense></ErrorBoundary>}
      
      {activeTab==="deposito"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><DepositoTab /></Suspense></ErrorBoundary>}
      
      {activeTab==="rutas"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><RutasTab /></Suspense></ErrorBoundary>}
      
        {activeTab==="recepcion"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><RecepcionTab /></Suspense></ErrorBoundary>}
        
        {activeTab==="ventas"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><VentasTab /></Suspense></ErrorBoundary>}
        {activeTab==="portal"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><PortalAdminTab /></Suspense></ErrorBoundary>}
        {activeTab==="portal-vende"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><PortalVendeTab /></Suspense></ErrorBoundary>}
        {activeTab==="facturacion"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><FacturacionTab products={products}/></Suspense></ErrorBoundary>}
        
        {activeTab==="importar"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><ImportTab /></Suspense></ErrorBoundary>}
        {activeTab==="importar-clientes"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><ImportClientesTab /></Suspense></ErrorBoundary>}
        
        {activeTab==="informes"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><InformesTab /></Suspense></ErrorBoundary>}
        {activeTab==="analytics"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><AnalyticsTab /></Suspense></ErrorBoundary>}
        {activeTab==="mensajes"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><MensajesTab /></Suspense></ErrorBoundary>}

        {activeTab==="conteo"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><ConteoTab /></Suspense></ErrorBoundary>}
        {activeTab==="packing"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><PackingTab /></Suspense></ErrorBoundary>}
        {activeTab==="batch-picking"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><BatchPickingTab /></Suspense></ErrorBoundary>}
        {activeTab==="transferencias"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><TransferenciasTab /></Suspense></ErrorBoundary>}
        {activeTab==="compras"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><ComprasTab /></Suspense></ErrorBoundary>}
        {activeTab==="resultados"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><ResultadosTab /></Suspense></ErrorBoundary>}
        
        {activeTab==="kpis"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><KPIsTab /></Suspense></ErrorBoundary>}
        {activeTab==="campanias"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><CampaniasTab /></Suspense></ErrorBoundary>}
        {activeTab==="prospectos"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><ProspectosTab /></Suspense></ErrorBoundary>}
        {activeTab==="tracking"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><TrackingTab session={session} /></Suspense></ErrorBoundary>}
        
        {activeTab==="devoluciones"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><DevolucionesTab /></Suspense></ErrorBoundary>}
        {activeTab==="demanda"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><DemandaTab /></Suspense></ErrorBoundary>}
        {activeTab==="audit"&&<ErrorBoundary><Suspense fallback={<TabLoader />}><AuditTab /></Suspense></ErrorBoundary>}
        </div>
        </main>

      {/* →→ COMMAND PALETTE →→ */}
        <CommandPalette
          open={cmdOpen}
          onClose={()=>setCmdOpen(false)}
          products={enriched||[]}
          clientes={clientes}
          cfes={cfes}
          setTab={setTab}
          onNewCFE={()=>{setTab('facturacion');setCmdOpen(false);}}
        />
        {/* →→ SMART TOASTS →→ */}
        <SmartToasts critN={critN} orders={orders} cfes={cfes} />
        {ConfirmDialog}
        {/* →→ MODALS →→ */}
      {modal?.type==="product"&&<Modal title={editProd?"Editar producto":"Nuevo producto"} sub="Inventario" onClose={()=>{setModal(null);setEditProd(null);}}><ProductForm product={editProd} suppliers={suppliers} brandCfg={brandCfg} categories={[...new Set((products||[]).map(p=>p.category||p.categoria).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'))} subcatsByCat={(products||[]).reduce((m,p)=>{const c=p.category||p.categoria;const s=p.subcategoria;if(c&&s){(m[c]=m[c]||new Set()).add(s);}return m;},{})} onSave={saveProduct} onClose={()=>{setModal(null);setEditProd(null);}}/>{editProd&&<div style={{padding:'0 16px 16px'}}><button onClick={()=>{setModal(null);setEtiquetaProd(editProd);}} style={{width:'100%',background:'#f5f5f7',border:'1px solid #e0e0dc',borderRadius:8,padding:'10px',fontSize:13,cursor:'pointer',color:'#4a4a48'}}>🏷️ Imprimir etiqueta de producto</button></div>}</Modal>}
      {modal?.type==="order"&&<OrderModal product={modal.product} supplier={getSup(modal.product.supplierId)} suppliers={suppliers} onConfirm={async (qty)=>{
        await confirmOrder(modal.product, qty);
        const sup=getSup(modal.product.supplierId);
        const tel=(sup?.whatsapp||sup?.phone||'').replace(/[^0-9]/g,'');
        const lead=sup?Object.values(sup.times||{}).reduce((s,v)=>s+Number(v||0),0):14;
        const arrival=new Date();arrival.setDate(arrival.getDate()+lead);
        if(tel){
          const msg=[
            `Hola${sup?.contact?' '+sup.contact.split(' ')[0]:''},`,
            `Confirmamos pedido de *${qty} ${modal.product.unit} de ${modal.product.name}*.`,
            `Llegada estimada: ${arrival.toLocaleDateString('es',{day:'2-digit',month:'2-digit',year:'numeric'})}`,
            `Por favor confirmar disponibilidad y fecha de despacho.`
          ].join('\n');
          setTimeout(()=>{
            if(window.confirm(`Pedido creado. Notificar a ${sup?.name||'proveedor'} por WhatsApp?`)){
              window.open('https://wa.me/'+tel+'?text='+encodeURIComponent(msg),'_blank');
            }
          },300);
        }
        setModal(null);
      }} onClose={()=>setModal(null)} suggestedQty={modal.suggestedQty||null}/>}
      {modal?.type==="orderDone"&&(
        <Modal title={modal.order.productName} sub="Pedido registrado correctamente" onClose={()=>setModal(null)}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:1,background:T.border,borderRadius:6,overflow:"hidden",marginBottom:20}}>
            {[{l:"Cantidad",v:`${modal.order.qty} ${modal.order.unit}`},{l:"Costo estimado",v:`USD ${modal.order.totalCost}`},{l:"Fecha pedido",v:fmtDate(modal.order.orderedAt)},{l:"Llegada estimada",v:fmtDate(modal.order.expectedArrival)}].map((s,i)=>(
              <div key={i} style={{background:T.cardWarm,padding:"14px 16px"}}>
                <Cap>{s.l}</Cap>
                <div style={{fontFamily:T.serif,fontSize:22,fontWeight:500,color:T.text,marginTop:5}}>{s.v}</div>
              </div>
            ))}
          </div>
          <Btn onClick={()=>setModal(null)} full>Entendido</Btn>
        </Modal>
      )}
      {etiquetaProd&&<EtiquetasPDF tipo="producto" data={etiquetaProd} brandCfg={brandCfg} onClose={()=>setEtiquetaProd(null)}/>}
      {modal?.type==="excel"&&<ExcelModal products={products} onApply={applyExcel} onClose={()=>setModal(null)}/>}
      {modal?.type==="supplierForm"&&(
        <Modal title={editSup?"Editar proveedor":"Nuevo proveedor"} sub="Proveedores" onClose={()=>{setModal(null);setEditSup(null);}} wide>
          <SupplierForm supplier={editSup} onSave={saveSupplier} onClose={()=>{setModal(null);setEditSup(null);}}/>
        </Modal>
      )}
      {viewSup&&(
        <SupplierDetail
          supplier={viewSup}
          products={products}
          orders={orders}
          onEdit={()=>{setEditSup(viewSup);setViewSup(null);setModal({type:"supplierForm"});}}
          onClose={()=>setViewSup(null)}
        />
      )}
    
      <AIChatFloat session={session} products={products} suppliers={suppliers} orders={orders} movements={movements} clientes={clientes} ventas={_ventas} cfes={cfes} cobros={cobros} priceListas={priceListas}/>
      </div>}
    </>
  );
}

// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// EXTRACTED INLINE TAB COMPONENTS (refactored from main render)
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→


// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→
// AI CHAT FLOAT → inline (no separate file, no circular dep)
// →→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→→


const _QUICK = {
  admin:    ['¿Qué productos están en stock crítico?','¿Los 5 con menor stock?','Resumen del depósito','Pedidos pendientes'],
  operador: ['¿Qué reponer urgente?','Productos en cero','Recepciones pendientes','Movimientos recientes'],
  vendedor: ['¿Qué hay disponible?','Precios de productos','Mis ventas recientes','¿Qué puedo vender?'],
};

// _buildCtx (volcado de datos al prompt) quedó reemplazado por el tool-use del copiloto
// (ver _runTool / _toolDefs más abajo): ahora el modelo consulta a demanda, sin tope.


// ── Copiloto tool-use: el modelo consulta el negocio A DEMANDA con herramientas ──
// Corren en el browser sobre los datos que la app ya tiene cargados (ya vienen
// scopeados por rol desde AppContext), así el prompt queda chico y escala a cualquier
// tamaño de negocio sin volcar todo ni topes arbitrarios.
const _ESTADOS_DEUDA=['emitida','cobrado_parcial'];
function _deudaCfe(f){return Number(f.saldoPendiente||f.total||0);}
function _mapDeudaPorClienteId(cfes){
  const m={};
  (cfes||[]).forEach(function(f){
    if(!_ESTADOS_DEUDA.includes(f.status))return;
    const k=f.clienteId||f.clienteNombre||'?';
    m[k]=(m[k]||0)+_deudaCfe(f);
  });
  return m;
}
function _ultimaCompraPorCliente(ventas){
  const m={};
  (ventas||[]).forEach(function(v){
    if(v.estado==='cancelada')return;
    const k=v.clienteId; if(!k)return;
    const d=v.creadoEn||v.fechaEntrega||'';
    if(!m[k]||d>m[k])m[k]=d;
  });
  return m;
}
function _inRange(dateStr,desde,hasta){
  if(!dateStr)return false;
  const d=String(dateStr).slice(0,10);
  if(desde&&d<desde)return false;
  if(hasta&&d>hasta)return false;
  return true;
}
function _nombreLista(priceListas,id){
  const l=(priceListas||[]).find(function(x){return x.id===id;});
  return l?l.nombre:(id||'');
}

// Ejecuta una herramienta sobre los datos en memoria y devuelve un resultado compacto.
function _runTool(name,input,data){
  input=input||{};
  const {products,clientes,ventas,cfes,orders}=data;
  const hoy=new Date().toISOString().slice(0,10);
  const mes=hoy.slice(0,7);
  try{
    if(name==='kpis_generales'){
      const low=(products||[]).filter(function(p){return Number(p.stock)<=Number(p.minStock);});
      const zero=(products||[]).filter(function(p){return Number(p.stock)===0;});
      const vMes=(ventas||[]).filter(function(v){return v.estado!=='cancelada'&&(v.creadoEn||'').startsWith(mes);});
      const vHoy=(ventas||[]).filter(function(v){return v.estado!=='cancelada'&&(v.creadoEn||'').startsWith(hoy);});
      const deudaM=_mapDeudaPorClienteId(cfes);
      const venc=(cfes||[]).filter(function(f){return _ESTADOS_DEUDA.includes(f.status)&&f.fechaVenc&&new Date(f.fechaVenc)<new Date();});
      return {productos_total:(products||[]).length,en_cero:zero.length,bajo_minimo:low.length,
        clientes_total:(clientes||[]).length,
        ventas_hoy_monto:vHoy.reduce(function(s,v){return s+Number(v.total||0);},0),ventas_hoy_cant:vHoy.length,
        ventas_mes_monto:vMes.reduce(function(s,v){return s+Number(v.total||0);},0),ventas_mes_cant:vMes.length,
        pedidos_pendientes:(orders||[]).filter(function(o){return o.estado==='pendiente';}).length,
        deuda_total:Object.values(deudaM).reduce(function(s,x){return s+x;},0),
        facturas_vencidas:venc.length,monto_vencido:venc.reduce(function(s,f){return s+_deudaCfe(f);},0)};
    }
    if(name==='buscar_clientes'){
      const q=String(input.query||'').toLowerCase().trim();
      const lim=Math.min(Number(input.limit)||20,60);
      const deudaM=_mapDeudaPorClienteId(cfes);
      const ultM=_ultimaCompraPorCliente(ventas);
      let res=(clientes||[]).filter(function(c){
        if(!q)return true;
        return [c.nombre,c.rut,c.ciudad,c.contacto,c.email,c.codigo].some(function(f){return String(f||'').toLowerCase().includes(q);});
      });
      if(input.con_deuda)res=res.filter(function(c){return (deudaM[c.id]||0)>0;});
      const total=res.length;
      res=res.slice(0,lim).map(function(c){return {id:c.id,nombre:c.nombre,tipo:c.tipo,ciudad:c.ciudad,telefono:c.telefono,
        cond_pago:c.condPago,limite_credito:c.limiteCredito,lista:_nombreLista(data.priceListas,c.listaId),
        vendedor_id:c.vendedorId||'',deuda:deudaM[c.id]||0,ultima_compra:ultM[c.id]||null};});
      return {total_encontrados:total,mostrados:res.length,clientes:res};
    }
    if(name==='resumen_deuda'){
      const min=Number(input.min)||0;
      const top=Math.min(Number(input.top)||20,60);
      const now=new Date();
      let facturas=(cfes||[]).filter(function(f){return _ESTADOS_DEUDA.includes(f.status);});
      if(input.solo_vencidas)facturas=facturas.filter(function(f){return f.fechaVenc&&new Date(f.fechaVenc)<now;});
      const porCli={};
      facturas.forEach(function(f){const k=f.clienteNombre||f.clienteId||'?';porCli[k]=(porCli[k]||0)+_deudaCfe(f);});
      const top_deudores=Object.entries(porCli).filter(function(e){return e[1]>=min;}).sort(function(a,b){return b[1]-a[1];}).slice(0,top).map(function(e){return {cliente:e[0],deuda:e[1]};});
      const venc=(cfes||[]).filter(function(f){return _ESTADOS_DEUDA.includes(f.status)&&f.fechaVenc&&new Date(f.fechaVenc)<now;});
      return {deuda_total:facturas.reduce(function(s,f){return s+_deudaCfe(f);},0),facturas_con_saldo:facturas.length,
        facturas_vencidas:venc.length,monto_vencido:venc.reduce(function(s,f){return s+_deudaCfe(f);},0),top_deudores:top_deudores};
    }
    if(name==='ventas_resumen'){
      const top=Math.min(Number(input.top)||20,60);
      const agr=input.agrupar_por||'mes';
      let vs=(ventas||[]).filter(function(v){return v.estado!=='cancelada';});
      if(input.desde||input.hasta)vs=vs.filter(function(v){return _inRange(v.creadoEn,input.desde,input.hasta);});
      const grupos={};
      if(agr==='cliente'){vs.forEach(function(v){const k=v.clienteNombre||'?';grupos[k]=(grupos[k]||0)+Number(v.total||0);});}
      else if(agr==='producto'){vs.forEach(function(v){(v.items||[]).forEach(function(it){const k=it.nombre||'?';grupos[k]=(grupos[k]||0)+Number(it.cantidad||0)*Number(it.precioUnit||0);});});}
      else {vs.forEach(function(v){const k=String(v.creadoEn||'').slice(0,7)||'?';grupos[k]=(grupos[k]||0)+Number(v.total||0);});}
      const detalle=Object.entries(grupos).sort(function(a,b){return b[1]-a[1];}).slice(0,top).map(function(e){return {clave:e[0],monto:Math.round(e[1]*100)/100};});
      return {cantidad_ventas:vs.length,total_monto:Math.round(vs.reduce(function(s,v){return s+Number(v.total||0);},0)*100)/100,agrupado_por:agr,detalle:detalle};
    }
    if(name==='productos_mas_vendidos'){
      const top=Math.min(Number(input.top)||15,50);
      const por=input.por==='importe'?'importe':'cantidad';
      let vs=(ventas||[]).filter(function(v){return v.estado!=='cancelada';});
      if(input.desde||input.hasta)vs=vs.filter(function(v){return _inRange(v.creadoEn,input.desde,input.hasta);});
      const acc={};
      vs.forEach(function(v){(v.items||[]).forEach(function(it){
        const k=it.nombre||'?';
        acc[k]=(acc[k]||0)+(por==='importe'?Number(it.cantidad||0)*Number(it.precioUnit||0):Number(it.cantidad||0));
      });});
      const ranking=Object.entries(acc).sort(function(a,b){return b[1]-a[1];}).slice(0,top).map(function(e){var o={producto:e[0]};o[por]=Math.round(e[1]*100)/100;return o;});
      return {criterio:por,ranking:ranking};
    }
    if(name==='stock_estado'){
      const filtro=input.filtro||'todos';
      const q=String(input.query||'').toLowerCase().trim();
      const lim=Math.min(Number(input.limit)||40,80);
      let ps=(products||[]);
      if(filtro==='cero')ps=ps.filter(function(p){return Number(p.stock)===0;});
      else if(filtro==='bajo_minimo')ps=ps.filter(function(p){return Number(p.stock)<=Number(p.minStock);});
      if(q)ps=ps.filter(function(p){return [p.name,p.brand,p.category].some(function(f){return String(f||'').toLowerCase().includes(q);});});
      const total=ps.length;
      const lista=ps.slice(0,lim).map(function(p){return {nombre:p.name,marca:p.brand,categoria:p.category,stock:p.stock,minimo:p.minStock,precio:p.precioVenta,costo:p.unitCost,unidad:p.unit};});
      return {total_encontrados:total,mostrados:lista.length,productos:lista};
    }
    if(name==='clientes_inactivos'){
      const dias=Number(input.dias)||30;
      const lim=Math.min(Number(input.limit)||30,60);
      const ultM=_ultimaCompraPorCliente(ventas);
      const deudaM=_mapDeudaPorClienteId(cfes);
      const now=Date.now();
      const res=(clientes||[]).map(function(c){
        const u=ultM[c.id];
        const diasSin=u?Math.floor((now-new Date(u).getTime())/86400000):null;
        return {id:c.id,nombre:c.nombre,ultima_compra:u||null,dias_sin_comprar:diasSin,deuda:deudaM[c.id]||0};
      }).filter(function(x){return x.dias_sin_comprar===null||x.dias_sin_comprar>=dias;})
        .sort(function(a,b){return (b.dias_sin_comprar||99999)-(a.dias_sin_comprar||99999);})
        .slice(0,lim);
      return {dias_umbral:dias,total:res.length,clientes:res};
    }
    if(name==='rentabilidad'){
      const por=input.por||'global';
      const top=Math.min(Number(input.top)||15,50);
      const costMap={};
      (products||[]).forEach(function(p){const c=Number(p.unitCost||0);costMap[p.id]=c;costMap[p.name]=c;});
      let vs=(ventas||[]).filter(function(v){return v.estado!=='cancelada';});
      if(input.desde||input.hasta)vs=vs.filter(function(v){return _inRange(v.creadoEn,input.desde,input.hasta);});
      const lineRev=function(it){return Number(it.cantidad||0)*Number(it.precioUnit||0);};
      const lineCost=function(it){var c=Number(it.costoUnit||0);if(!c)c=Number(costMap[it.productoId]||costMap[it.nombre]||0);return c*Number(it.cantidad||0);};
      if(por==='producto'||por==='cliente'){
        const acc={};
        vs.forEach(function(v){(v.items||[]).forEach(function(it){
          const k=por==='cliente'?(v.clienteNombre||'?'):(it.nombre||'?');
          if(!acc[k])acc[k]={ingreso:0,costo:0};
          acc[k].ingreso+=lineRev(it);acc[k].costo+=lineCost(it);
        });});
        const detalle=Object.entries(acc).map(function(e){var m=e[1].ingreso-e[1].costo;return {clave:e[0],ingreso:Math.round(e[1].ingreso),margen:Math.round(m),margen_pct:e[1].ingreso?Math.round(m/e[1].ingreso*1000)/10:null};})
          .sort(function(a,b){return b.margen-a.margen;}).slice(0,top);
        return {agrupado_por:por,con_costo_cargado:(products||[]).some(function(p){return Number(p.unitCost||0)>0;}),detalle:detalle};
      }
      let ing=0,cos=0;
      vs.forEach(function(v){(v.items||[]).forEach(function(it){ing+=lineRev(it);cos+=lineCost(it);});});
      const m=ing-cos;
      return {ingreso_total:Math.round(ing),costo_total:Math.round(cos),margen_total:Math.round(m),margen_pct:ing?Math.round(m/ing*1000)/10:null,aviso:cos===0?'No hay costos cargados en los productos, no se puede calcular el margen con precision.':undefined};
    }
    return {error:'Herramienta desconocida: '+name};
  }catch(e){
    return {error:'Error ejecutando '+name+': '+(e&&e.message)};
  }
}

// Schemas de herramientas (formato Anthropic), subset segun rol del usuario.
function _toolDefs(role){
  const T={
    kpis_generales:{name:'kpis_generales',description:'Numeros clave del negocio hoy: total de productos, en cero, bajo minimo, clientes, ventas de hoy y del mes, pedidos pendientes, deuda total y vencida. Usar para una foto rapida del estado.',input_schema:{type:'object',properties:{}}},
    buscar_clientes:{name:'buscar_clientes',description:'Busca clientes por nombre, RUT, ciudad, contacto o codigo. Devuelve ficha compacta con deuda actual, ultima compra, lista, condicion de pago y vendedor. Usar para responder sobre un cliente puntual o para obtener los IDs exactos antes de un cambio masivo.',input_schema:{type:'object',properties:{query:{type:'string',description:'texto a buscar; vacio = todos'},con_deuda:{type:'boolean',description:'solo clientes con deuda > 0'},limit:{type:'number'}}}},
    resumen_deuda:{name:'resumen_deuda',description:'Resumen de cuentas por cobrar: deuda total, facturas con saldo, vencidas y monto vencido, y ranking de mayores deudores. Filtros por monto minimo o solo vencidas.',input_schema:{type:'object',properties:{min:{type:'number',description:'deuda minima por cliente'},solo_vencidas:{type:'boolean'},top:{type:'number'}}}},
    ventas_resumen:{name:'ventas_resumen',description:'Resumen de ventas en un rango de fechas (formato YYYY-MM-DD), con total y desglose agrupado por mes, cliente o producto. Sin fechas = todo el historico.',input_schema:{type:'object',properties:{desde:{type:'string'},hasta:{type:'string'},agrupar_por:{type:'string',enum:['mes','cliente','producto']},top:{type:'number'}}}},
    productos_mas_vendidos:{name:'productos_mas_vendidos',description:'Ranking de productos mas vendidos en un rango de fechas, por cantidad o por importe.',input_schema:{type:'object',properties:{desde:{type:'string'},hasta:{type:'string'},por:{type:'string',enum:['cantidad','importe']},top:{type:'number'}}}},
    stock_estado:{name:'stock_estado',description:'Estado de inventario: filtrar productos en cero, bajo el minimo, o todos; con busqueda opcional por nombre/marca/categoria.',input_schema:{type:'object',properties:{filtro:{type:'string',enum:['cero','bajo_minimo','todos']},query:{type:'string'},limit:{type:'number'}}}},
    clientes_inactivos:{name:'clientes_inactivos',description:'Clientes que no compran hace mas de N dias (o nunca compraron), ordenados por dias sin comprar, con su deuda. Usar para detectar clientes que se enfriaron.',input_schema:{type:'object',properties:{dias:{type:'number'},limit:{type:'number'}}}},
    rentabilidad:{name:'rentabilidad',description:'Rentabilidad y margenes: ingreso, costo y margen (en $ y en %). Agrupado global, por producto o por cliente, en un rango de fechas opcional. Usa el costo cargado de cada producto; si no hay costos, lo avisa. Usar para "que me deja mas plata", margenes, productos/clientes mas rentables.',input_schema:{type:'object',properties:{por:{type:'string',enum:['global','producto','cliente']},desde:{type:'string'},hasta:{type:'string'},top:{type:'number'}}}},
  };
  if(role==='vendedor')return [T.buscar_clientes,T.clientes_inactivos,T.ventas_resumen,T.productos_mas_vendidos,T.kpis_generales];
  if(role==='contador')return [T.resumen_deuda,T.buscar_clientes,T.ventas_resumen,T.rentabilidad,T.kpis_generales];
  if(role==='operador')return [T.stock_estado,T.kpis_generales];
  return Object.values(T);
}

// Markdown mínimo → HTML para las respuestas del copiloto (negritas, títulos, listas, tablas).
function _mdEscape(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
function _mdInline(s){
  return s
    .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
    .replace(/`([^`]+)`/g,'<code>$1</code>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g,'$1<em>$2</em>');
}
function _mdToHtml(text){
  const lines=_mdEscape(text||'').split('\n');
  let html='',i=0,listOpen=false;
  const closeList=function(){if(listOpen){html+='</ul>';listOpen=false;}};
  const parseRow=function(r){return r.replace(/^\s*\|/,'').replace(/\|\s*$/,'').split('|').map(function(c){return c.trim();});};
  while(i<lines.length){
    const ln=lines[i];
    if(/^\s*\|.*\|\s*$/.test(ln) && i+1<lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i+1]) && lines[i+1].includes('-')){
      closeList();
      const head=parseRow(ln);
      html+='<table><thead><tr>'+head.map(function(c){return '<th>'+_mdInline(c)+'</th>';}).join('')+'</tr></thead><tbody>';
      i+=2;
      while(i<lines.length && /^\s*\|.*\|\s*$/.test(lines[i])){
        html+='<tr>'+parseRow(lines[i]).map(function(c){return '<td>'+_mdInline(c)+'</td>';}).join('')+'</tr>';
        i++;
      }
      html+='</tbody></table>';
      continue;
    }
    const h=ln.match(/^\s*(#{1,4})\s+(.*)$/);
    if(h){closeList();html+='<h4>'+_mdInline(h[2])+'</h4>';i++;continue;}
    const bq=ln.match(/^\s*>\s?(.*)$/);
    if(bq){closeList();html+='<div style="border-left:2px solid #d8d8d4;padding:2px 0 2px 8px;margin:4px 0;color:#55554f;">'+_mdInline(bq[1])+'</div>';i++;continue;}
    const li=ln.match(/^\s*[-*•]\s+(.*)$/);
    if(li){if(!listOpen){html+='<ul>';listOpen=true;}html+='<li>'+_mdInline(li[1])+'</li>';i++;continue;}
    if(ln.trim()==='---'){closeList();html+='<hr style="border:none;border-top:1px solid #e2e2de;margin:7px 0;"/>';i++;continue;}
    if(ln.trim()===''){closeList();i++;continue;}
    closeList();
    html+='<p>'+_mdInline(ln)+'</p>';
    i++;
  }
  closeList();
  return html;
}

// Briefing proactivo (cliente, sin LLM): qué atender hoy. Devuelve markdown o ''.
function _briefing(role,data){
  const {products,ventas,cfes,clientes}=data;
  const bullets=[];
  if(role==='admin'||role==='operador'){
    const zero=(products||[]).filter(function(p){return Number(p.stock)===0;}).length;
    const low=(products||[]).filter(function(p){return Number(p.stock)>0&&Number(p.stock)<=Number(p.minStock);}).length;
    if(zero) bullets.push('**'+zero+'** producto'+(zero!==1?'s':'')+' en **cero**'+(low?' y '+low+' bajo el mínimo':''));
    else if(low) bullets.push('**'+low+'** producto'+(low!==1?'s':'')+' bajo el mínimo');
  }
  if(role==='admin'||role==='contador'){
    const venc=(cfes||[]).filter(function(f){return ['emitida','cobrado_parcial'].includes(f.status)&&f.fechaVenc&&new Date(f.fechaVenc)<new Date();});
    const monto=venc.reduce(function(s,f){return s+Number(f.saldoPendiente||f.total||0);},0);
    if(venc.length) bullets.push('**'+venc.length+'** factura'+(venc.length!==1?'s':'')+' **vencida'+(venc.length!==1?'s':'')+'** (≈ $'+Math.round(monto).toLocaleString('es-UY')+')');
  }
  if(role==='admin'||role==='vendedor'){
    const ult={};
    (ventas||[]).forEach(function(v){if(v.estado==='cancelada'||!v.clienteId)return;const d=v.creadoEn||'';if(!ult[v.clienteId]||d>ult[v.clienteId])ult[v.clienteId]=d;});
    const now=Date.now();
    const enfriados=(clientes||[]).filter(function(c){const u=ult[c.id];return u&&(now-new Date(u).getTime())/86400000>30;}).length;
    if(enfriados) bullets.push('**'+enfriados+'** cliente'+(enfriados!==1?'s':'')+' sin comprar hace +30 días');
  }
  if(!bullets.length) return '';
  return '**Para atender hoy:**\n'+bullets.map(function(b){return '- '+b;}).join('\n');
}

// ── generateExcel — genera y descarga un .xlsx desde el chat IA ──────────────
function generateExcel({titulo='Informe', columnas=[], filas=[]}) {
  // Generar CSV y descargarlo (funciona sin librerías externas)
  // Formato: BOM UTF-8 para que Excel lo abra correctamente con tildes
  const BOM = '\uFEFF';
  const sep = ';'; // punto y coma para compatibilidad con Excel en español

  const header = columnas.map(c => '"'+String(c).replace(/"/g,'""')+'"').join(sep);
  const rows = filas.map(fila =>
    fila.map(cell => '"'+String(cell==null?'':cell).replace(/"/g,'""')+'"').join(sep)
  );

  const csv = BOM + [header, ...rows].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = (titulo||'informe').replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ _-]/g,'_') + '.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function AIChatFloat({session,products,orders,movements,clientes,ventas,cfes,cobros,priceListas}){
  const [open,setOpen]=React.useState(false);
  const _chatKey='pazque-chat:'+(session?.email||'anon');
  const [msgs,setMsgs]=React.useState(()=>{try{const s=localStorage.getItem(_chatKey);return s?JSON.parse(s):[];}catch{return [];}});
  const [input,setInput]=React.useState('');
  const [busy,setBusy]=React.useState(false);
  const [unread,setUnread]=React.useState(0);
  const [accionPendiente,setAccionPendiente]=React.useState(null);
  const endRef=React.useRef(null);
  const inRef=React.useRef(null);
  const role=session?.role||'admin';
  // AI chat proxied via /api/chat → no key in frontend

  React.useEffect(()=>{if(open){setUnread(0);setTimeout(()=>inRef.current?.focus(),80);}}, [open]);
  React.useEffect(()=>{endRef.current?.scrollIntoView({behavior:'smooth'});},[msgs]);
  // Persistir el historial (últimos 40 mensajes) para que no se pierda al cerrar/reabrir.
  React.useEffect(()=>{try{localStorage.setItem(_chatKey,JSON.stringify(msgs.slice(-40)));}catch{/* storage lleno o bloqueado */}},[msgs,_chatKey]);
  React.useEffect(()=>{
    if(open&&msgs.length===0){const _u=JSON.parse(localStorage.getItem('aryes-users')||'[]');
    const _email=session?.email||'';const _uData=_u.find(u=>u.username===_email||u.username===_email.split('@')[0]||_email===u.username+'@'+_email.split('@')[1]);
    const uName=_uData?.name||(session?.email?.split('@')[0]||'').split('.').map(w=>w.charAt(0).toUpperCase()+w.slice(1)).join(' ')||'';
    const uRole=_uData?.role||role||'operador';
    const _greet='Hola '+(uName||'').split(' ')[0]+'! Soy Pazque AI, tu copiloto de negocio. '+(uRole==='vendedor'?'Puedo ayudarte con tu cartera de clientes, sus pedidos y tu rendimiento de ventas.':uRole==='contador'?'Puedo ayudarte con reportes financieros, deuda y análisis de rentabilidad.':uRole==='operador'?'Puedo ayudarte con stock, pedidos y operaciones del día.':'Preguntame lo que necesites — stock, ventas, clientes, deuda — o pedime que haga cambios y lo resolvemos juntos.');
    const _brief=_briefing(uRole,{products,ventas,cfes,clientes});
    setMsgs([{r:'a',t:_greet+(_brief?'\n\n'+_brief:'')}]);}
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: init greeting once per open, msgs.length read on purpose
  },[open]);

  const send=async(txt)=>{
    const text=txt||input.trim();
    if(!text||busy) return;
    // no-op: proxy handles missing key gracefully
    setInput('');
    const next=[...msgs,{r:'u',t:text}];
    setMsgs(next);setBusy(true);
    try{
      // Tool-use: el copiloto consulta el negocio A DEMANDA con herramientas (ver _runTool),
      // en vez de recibir todo volcado en el prompt. Los datos ya vienen scopeados por rol.
      const _toolData={products,clientes,ventas,cfes,cobros,orders,movements,priceListas};
      const _chatUsers = JSON.parse(localStorage.getItem('aryes-users')||'[]');
      const _ce=session?.email||'';
      const _cu=_chatUsers.find(u=>u.username===_ce||u.username===_ce.split('@')[0]||_ce===u.username+'@'+_ce.split('@')[1]);
      const chatUserName = _cu?.name || (_ce.split('@')[0]).split('.').map(w=>w.charAt(0).toUpperCase()+w.slice(1)).join(' ') || 'usuario';
      const chatUserRole = _cu?.role || role || 'operador';
      const permisosCambios = chatUserRole==='admin'
        ? 'Podes proponer cambios masivos (asignar listas, vendedores, condicion de pago, zona). SIEMPRE describe exactamente que vas a cambiar y cuantos registros afecta, y espera confirmacion explicita antes de indicar que ejecute. Nunca ejecutes sin confirmacion.'
        : chatUserRole==='vendedor'
        ? 'SOLO podes consultar y sugerir acciones sobre los clientes asignados a este vendedor. NO podes proponer cambios masivos ni modificar datos de otros vendedores.'
        : chatUserRole==='contador'
        ? 'SOLO podes consultar datos financieros, generar reportes y exportar Excel. NO podes proponer ni ejecutar cambios en clientes, productos o configuracion.'
        : 'Podes consultar stock, ventas y clientes. Podes sugerir acciones operativas pero NO podes proponer cambios masivos en datos maestros.';
      const sys='Sos Pazque AI, el copiloto inteligente de esta distribuidora.\n\nUSUARIO ACTUAL: '+chatUserName+' (Rol: '+chatUserRole+')\n\nPERMISOS:\n'+permisosCambios+'\n\nCOMO TRABAJAS:\n- Tenes HERRAMIENTAS para consultar el negocio en tiempo real (clientes, deuda, ventas, stock, productos). USALAS para responder con datos reales.\n- NUNCA inventes numeros ni nombres. Si necesitas un dato, llama a la herramienta que corresponde; si aun asi no esta, decilo.\n- Podes encadenar varias herramientas antes de responder (ej: buscar un cliente y despues ver su deuda).\n\nREGLAS:\n1. Dirigite al usuario por su nombre de pila ('+chatUserName.split(' ')[0]+') con naturalidad; NO hace falta repetirlo en cada mensaje ni arrancar siempre con su nombre.\n2. Responde en espanol rioplatense, conciso y directo. Max 200 palabras salvo informes.\n3. Se proactivo: si ves stock critico, deuda alta u oportunidades, mencionalas.\n4. Siempre termina con una pregunta o sugerencia de accion concreta.\n5. Si el usuario pide algo fuera de sus permisos, explicale amablemente que no tenes autorizacion para eso con su rol.\n\nEXPORTAR EXCEL: si el usuario pide exportar o descargar datos, responde con este bloque (podes poner texto antes):\n[EXCEL:{"titulo":"nombre","columnas":["Col1","Col2"],"filas":[["v1","v2"]]}]\n\nCAMBIOS MASIVOS (solo admin): si el usuario pide ejecutar un cambio masivo y tenes permiso, PRIMERO busca los clientes afectados con buscar_clientes para obtener sus IDs exactos, describi en texto que vas a cambiar y a cuantos afecta, y responde con este bloque (podes poner texto ANTES):\n[ACCION:{"tipo":"asignar_lista|asignar_vendedor|asignar_cond_pago|asignar_zona|asignar_tipo","campo_bd":"lista_id|vendedor_id|cond_pago|zona_entrega|type","valor":"el_valor_a_asignar","valor_nombre":"nombre_legible","filtro_descripcion":"a quien afecta","clientes_ids":["id1","id2"]}]\n- NUNCA generes el bloque ACCION si el rol del usuario no es admin. Si el filtro no esta claro o no hay clientes que matcheen, pregunta antes.\n- Para asignar_cond_pago: valores validos contado/credito_15/credito_30/credito_60/credito_90.';
      const herramientas=_toolDefs(chatUserRole);

      // Loop agéntico: el modelo pide herramientas, las corremos localmente y le devolvemos
      // el resultado, hasta que responde en texto. Máx 6 vueltas para no colgarse.
      const callChat=async(body)=>{
        const doFetch=()=>{
          const tok=(()=>{try{return JSON.parse(localStorage.getItem('aryes-session')||'null')?.access_token||'';}catch{return '';}})();
          const controller=new AbortController();
          const timeout=setTimeout(()=>controller.abort(),60000);
          return fetch('/api/chat',{signal:controller.signal,method:'POST',
            headers:{'Content-Type':'application/json','Authorization':'Bearer '+tok},
            body:JSON.stringify(body)}).finally(()=>clearTimeout(timeout));
        };
        let r=await doFetch();
        if(r.status===401){const ns=await refreshSession();if(ns)r=await doFetch();}
        return {r,d:await r.json()};
      };
      const convo=next.map(m=>({role:m.r==='u'?'user':'assistant',content:m.t}));
      let raw='';
      for(let iter=0;iter<6;iter++){
        const {r,d}=await callChat({model:'claude-sonnet-4-6',max_tokens:1200,system:sys,tools:herramientas,messages:convo});
        if(r.status===401){setMsgs(p=>[...p,{r:'a',t:'Tu sesión expiró. Por favor recargá la página e ingresá de nuevo.'}]);setBusy(false);return;}
        if(!r.ok||d.error){setMsgs(p=>[...p,{r:'a',t:'Error al conectar con el asistente: '+(d.error||r.status)+'. Intentá de nuevo.'}]);setBusy(false);return;}
        const blocks=d.content||[];
        if(d.stop_reason==='tool_use'){
          convo.push({role:'assistant',content:blocks});
          const toolResults=blocks.filter(b=>b.type==='tool_use').map(b=>({type:'tool_result',tool_use_id:b.id,content:JSON.stringify(_runTool(b.name,b.input,_toolData))}));
          convo.push({role:'user',content:toolResults});
          continue;
        }
        raw=blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n').trim();
        break;
      }
      if(!raw)raw='Hice varias consultas pero no llegué a cerrar una respuesta. Probá reformular la pregunta.';
      // Detectar si la respuesta es un Excel
      const excelMatch=raw.match(/\[EXCEL:(\{[\s\S]*\})\]/);
      if(excelMatch){
        try{
          const excelData=JSON.parse(excelMatch[1]);
          generateExcel(excelData);
          const reply='✅ Excel generado y descargado: **'+excelData.titulo+'**\n'+excelData.filas.length+' filas exportadas.';
          setMsgs(p=>[...p,{r:'a',t:reply}]);
        }catch(e){
          setMsgs(p=>[...p,{r:'a',t:'Hubo un error al generar el Excel. Intentá de nuevo.'}]);
        }
      } else {
        const accionMatch=raw.match(/\[ACCION:(\{[\s\S]*?\})\]/);
        if(accionMatch){
          try{
            const accion=JSON.parse(accionMatch[1]);
            const textoAntes=raw.slice(0,raw.indexOf('[ACCION:')).trim();
            if(textoAntes) setMsgs(p=>[...p,{r:'a',t:textoAntes}]);
            setAccionPendiente(accion);
          }catch(e){
            setMsgs(p=>[...p,{r:'a',t:raw}]);
          }
        } else {
          setMsgs(p=>[...p,{r:'a',t:raw}]);
        }
      }
      if(!open) setUnread(n=>n+1);
    }catch(e){
      console.error('[chat] catch error:', e?.message, e?.name);
      setMsgs(p=>[...p,{r:'a',t:'Error de conexión. Verificá tu internet e intentá de nuevo.'}]);
    }finally{setBusy(false);}
  };

  const G='#059669';
  
  const ejecutarAccion = async () => {
    if(!accionPendiente) return;
    const {campo_bd, valor, valor_nombre, clientes_ids, filtro_descripcion} = accionPendiente;
    if(!clientes_ids?.length){setMsgs(p=>[...p,{r:'a',t:'No encontré clientes que matcheen ese filtro.'}]);setAccionPendiente(null);return;}
    let ok=0,fail=0;
    for(const cid of clientes_ids){
      try{
        await db.patch('clients',{[campo_bd]:valor||null},{id:cid});
        ok++;
      }catch(e){fail++;}
    }
    setAccionPendiente(null);
    setMsgs(p=>[...p,{r:'a',t:'✅ '+ok+' cliente'+(ok!==1?'s':'')+' actualizados con '+valor_nombre+(fail?' · ❌ '+fail+' con error':'')+'.'}]);
  };

const S={
    btn:{position:'fixed',bottom:28,right:28,zIndex:9999,width:44,height:44,borderRadius:22,background:open?'#ffffff':G,border:open?'1.5px solid #e8e4de':'none',cursor:'pointer',boxShadow:open?'0 2px 8px rgba(0,0,0,.08)':'0 4px 16px rgba(26,138,60,.35)',display:'flex',alignItems:'center',justifyContent:'center',transition:'all .2s cubic-bezier(.34,1.56,.64,1)',flexShrink:0},
    panel:{position:'fixed',bottom:84,right:28,zIndex:9998,width:360,height:500,background:'#ffffff',borderRadius:20,boxShadow:'0 12px 40px rgba(0,0,0,.12),0 2px 8px rgba(0,0,0,.06)',display:'flex',flexDirection:'column',fontFamily:'Inter,system-ui,sans-serif',overflow:'hidden',border:'1px solid #ede9e3'},
    header:{background:'#ffffff',borderBottom:'0.5px solid #e2e2de',padding:'14px 16px',display:'flex',alignItems:'center',gap:11,flexShrink:0},
    msgs:{flex:1,overflowY:'auto',padding:'14px 14px 6px',display:'flex',flexDirection:'column',gap:10,background:'#ffffff'},
    input:{padding:'10px 12px',borderTop:'0.5px solid #e2e2de',display:'flex',gap:8,flexShrink:0,background:'#f9f9f7',alignItems:'flex-end'},
  };

  const ChatIcon = ({size=20, stroke='currentColor', strokeWidth=2}) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
    </svg>
  );

  const SendIcon = () => (
    <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <line x1={22} y1={2} x2={11} y2={13}/>
      <polygon points="22 2 15 22 11 13 2 9 22 2" fill="#fff" stroke="none"/>
    </svg>
  );

  return (
    <>
      {/* Trigger button */}
      <button onClick={()=>setOpen(o=>!o)} style={S.btn} aria-label="Asistente IA">
        {open
          ? <span style={{fontSize:15,color:G,lineHeight:1,fontWeight:400}}>✕</span>
          : <span style={{color:'#fff',display:'flex',alignItems:'center',justifyContent:'center'}}><ChatIcon size={20}/></span>
        }
        {unread>0&&!open&&<span style={{position:'absolute',top:-5,right:-5,background:'#e24b4a',color:'#fff',borderRadius:'50%',width:19,height:19,fontSize:10,fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center',border:'2px solid #f9f9f7'}}>{unread}</span>}
      </button>

      {/* Panel */}
      {open&&<div style={S.panel}>
        {/* Header */}
        <div style={S.header}>
          <div style={{width:36,height:36,borderRadius:11,background:'#f0f7ec',border:'0.5px solid #b8d9a8',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
            <ChatIcon size={14} stroke={G} strokeWidth={2.5}/>
          </div>
          <div style={{flex:1}}>
            <div style={{fontWeight:600,fontSize:13,color:'#1a1a18',lineHeight:1.2}}>Pazque AI</div>
            <div style={{fontSize:11,color:'#9a9a98',marginTop:3,display:'flex',alignItems:'center',gap:5}}>
              <span style={{width:6,height:6,borderRadius:'50%',background:G,flexShrink:0}}/>
              Activo
              <span style={{color:'#d3d3d0'}}>·</span>
              <span style={{textTransform:'capitalize'}}>{role==='admin'?'Admin':role==='operador'?'Operador':'Vendedor'}</span>
            </div>
          </div>
          <button onClick={()=>setOpen(false)} style={{width:28,height:28,borderRadius:8,border:'0.5px solid #e2e2de',background:'#f4f4f1',display:'flex',alignItems:'center',justifyContent:'center',cursor:'pointer',flexShrink:0}}>
            <span style={{fontSize:15,color:'#6a6a68',lineHeight:1,fontWeight:400}}>&#x2715;</span>
          </button>
        </div>

        {/* Messages */}
        <div style={S.msgs}>
          {msgs.map((m,i)=>(
            <div key={i} style={{display:'flex',justifyContent:m.r==='u'?'flex-end':'flex-start',alignItems:'flex-end',gap:7}}>
              {m.r==='a'&&<div style={{width:24,height:24,borderRadius:7,background:'#f0f7ec',border:'0.5px solid #b8d9a8',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,marginBottom:1}}><ChatIcon size={14} stroke={G} strokeWidth={2.5}/></div>}
              <div style={{maxWidth:'82%',padding:'10px 13px',borderRadius:m.r==='u'?'16px 16px 4px 16px':'4px 16px 16px 16px',background:m.r==='u'?G:'#f4f4f1',color:m.r==='u'?'#fff':'#1a1a18',fontSize:13,lineHeight:1.55,whiteSpace:m.r==='u'?'pre-wrap':'normal',wordBreak:'break-word'}}>
                {m.r==='a'?<div className="pz-md" dangerouslySetInnerHTML={{__html:_mdToHtml(m.t)}}/>:m.t}
              </div>
            </div>
          ))}
          {busy&&<div style={{display:'flex',alignItems:'flex-end',gap:7}}>
            <div style={{width:24,height:24,borderRadius:7,background:'#f0f7ec',border:'0.5px solid #b8d9a8',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}><ChatIcon size={14} stroke={G} strokeWidth={2.5}/></div>
            <div style={{padding:'10px 14px',borderRadius:'4px 16px 16px 16px',background:'#f4f4f1',display:'flex',gap:4,alignItems:'center'}}>
              {[0,1,2].map(j=><span key={j} style={{width:6,height:6,borderRadius:'50%',background:'#b4b4b2',animation:`bounce 1.2s ease ${j*0.2}s infinite`}}/>)}
            </div>
          </div>}
          <div ref={endRef}/>
        </div>

        {/* Quick chips */}
        {msgs.length<=1&&!busy&&<div style={{padding:'4px 14px 10px',display:'flex',flexWrap:'wrap',gap:6,flexShrink:0}}>
          {(_QUICK[role]||_QUICK.admin).map((q,i)=>(
            <button key={i} onClick={()=>send(q)}
              style={{fontSize:11,padding:'5px 11px',borderRadius:20,border:'0.5px solid #d8d8d4',background:'#f9f9f7',cursor:'pointer',color:'#4a4a48',lineHeight:1.3,fontFamily:'inherit',transition:'background .12s'}}
              onMouseEnter={e=>e.currentTarget.style.background='#f0f0ec'}
              onMouseLeave={e=>e.currentTarget.style.background='#f9f9f7'}
            >{q}</button>
          ))}
        </div>}

        {/* Tarjeta confirmacion accion */}
        {accionPendiente&&<div style={{margin:'8px 14px 4px',background:'#f0fdf4',border:'1px solid #059669',borderRadius:10,padding:'12px 14px'}}>
          <div style={{fontSize:11,fontWeight:700,color:'#059669',letterSpacing:.4,marginBottom:4}}>PAZQUE AI PROPONE:</div>
          <div style={{fontSize:12,color:'#1a1a18',marginBottom:10,lineHeight:1.5}}>{accionPendiente.filtro_descripcion}<br/><strong>{accionPendiente.valor_nombre}</strong> · {accionPendiente.clientes_ids?.length} cliente{accionPendiente.clientes_ids?.length!==1?'s':''}</div>
          <div style={{display:'flex',gap:8}}>
            <button onClick={ejecutarAccion} style={{flex:1,padding:'7px 0',background:'#059669',color:'#fff',border:'none',borderRadius:7,cursor:'pointer',fontWeight:600,fontSize:12}}>✓ Confirmar</button>
            <button onClick={()=>{setAccionPendiente(null);setMsgs(p=>[...p,{r:'a',t:'Acción cancelada.'}]);}} style={{flex:1,padding:'7px 0',background:'#fff',border:'1px solid #e2e2de',borderRadius:7,cursor:'pointer',fontSize:12,color:'#666'}}>✕ Cancelar</button>
          </div>
        </div>}

        {/* Input */}
        <div style={S.input}>
          <textarea ref={inRef} value={input} onChange={e=>setInput(e.target.value)}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();}}}
            placeholder="Preguntá sobre stock, precios..." rows={1}
            style={{flex:1,border:'0.5px solid #d8d8d4',borderRadius:12,padding:'9px 13px',fontSize:13,resize:'none',fontFamily:'inherit',outline:'none',lineHeight:1.45,maxHeight:80,overflowY:'auto',background:'#ffffff',color:'#1a1a18'}}
          />
          <button onClick={()=>send()} disabled={!input.trim()||busy}
            style={{width:36,height:36,borderRadius:10,background:input.trim()&&!busy?G:'#e0e0dc',border:'none',cursor:input.trim()&&!busy?'pointer':'default',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,transition:'background .15s'}}>
            <SendIcon/>
          </button>
        </div>
      </div>}
    </>
  );
}

export default PazqueApp;
// deploy trigger Sun Mar 22 01:46:08 UTC 2026
