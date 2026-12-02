// ── AppMovil — App móvil ÚNICA de Pazque (criterio Shopify) ───────────────────
// Un solo ingreso. Según el ROL de quien se loguea, monta la cara correcta:
//   • vendedor            → su flujo (cartera, pasar pedido, por visitar) = VendedorPage
//   • admin/contador/operador → el overview + IA + briefing = AsistentePage
// La IA, el briefing y el push son servicios COMPARTIDOS (ya role-aware en el
// backend: /api/copilot filtra por org y por vendedor). Esto reemplaza las dos
// apps separadas (/asistente del dueño y /vendedor); esas rutas seguirán andando
// y pasarán a redirigir acá en el paso siguiente.
//
// El login resuelve el rol desde public.users (con fallback al user_metadata del
// JWT, igual que el login del admin). La sesión única se guarda en
// 'pazque-movil-session' y se INYECTA a la página hija (que saltea su login propio).
import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { SB_URL, SKEY, getOrgId } from '../lib/constants.js';

const AsistentePage = lazy(() => import('./AsistentePage.jsx'));
const VendedorPage  = lazy(() => import('./VendedorPage.jsx'));

const G = '#059669';
const SANS = "'Inter', system-ui, -apple-system, sans-serif";
const KEY = 'pazque-movil-session';

const fresh = s => s && s.access_token && (s.expiresAt == null || Date.now() < s.expiresAt);

// Migración: quien ya usaba /vendedor o /asistente tiene su sesión en la clave
// vieja. Si no hay sesión de la app única, la adoptamos (sin re-loguear) y la
// normalizamos a la forma que usan ambas caras (access_token + role + org).
function adoptLegacySession() {
  try {
    const v = JSON.parse(localStorage.getItem('pazque-vendedor-session') || 'null');
    if (fresh(v)) return { access_token: v.access_token, refresh_token: v.refresh_token, email: v.email, role: v.role || 'vendedor', name: v.name || '', username: v.username || '', org: v.org || null, orgId: v.org || null, expiresAt: v.expiresAt };
  } catch { /* */ }
  try {
    const a = JSON.parse(localStorage.getItem('aryes-session') || 'null');
    if (fresh(a)) return { access_token: a.access_token, refresh_token: a.refresh_token, email: a.email, role: a.role || 'admin', name: a.name || '', username: a.username || '', org: a.orgId || a.org || null, orgId: a.orgId || a.org || null, expiresAt: a.expiresAt };
  } catch { /* */ }
  return null;
}

function loadMovilSession() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && s.access_token) return s; // la validez real del token la chequea el refresh de AppMovil
  } catch { /* */ }
  const adopted = adoptLegacySession();
  if (adopted) { try { localStorage.setItem(KEY, JSON.stringify(adopted)); } catch { /* */ } return adopted; }
  return null;
}

// Vencimiento real del access_token (del propio JWT, no del expiresAt que guardamos).
function jwtExpMs(tok) { try { return (JSON.parse(atob(tok.split('.')[1])).exp || 0) * 1000; } catch { return 0; } }
// ¿Hay que renovar? Si el JWT venció o le quedan <2 min. El bug "se sale sola" venía
// de usar un token vencido (p.ej. una sesión adoptada cuya foto del token caducó) y
// desloguear al primer 401 en vez de renovar con el refresh_token.
function needsRefresh(s) { if (!s || !s.access_token) return false; const e = jwtExpMs(s.access_token); return !e || (e - Date.now() < 120000); }
// Renueva el access_token con el refresh_token (long-lived) de Supabase.
async function refreshToken(s) {
  if (!s || !s.refresh_token) return null;
  try {
    const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST', headers: { apikey: SKEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: s.refresh_token }),
    });
    const d = await r.json();
    if (!r.ok || !d.access_token) return null;
    const up = { ...s, access_token: d.access_token, refresh_token: d.refresh_token || s.refresh_token, expiresAt: Date.now() + (d.expires_in || 3600) * 1000 };
    try { localStorage.setItem(KEY, JSON.stringify(up)); } catch { /* */ }
    return up;
  } catch { return null; }
}

// Login único: autentica contra Supabase y resuelve el rol (public.users + fallback
// al metadata del JWT). Devuelve una sesión que sirve tanto al asistente como al
// vendedor (el server scopea todo por el access_token; el vendedor además usa `org`).
function MovilLogin({ onLogin }) {
  const [email, setEmail] = useState(''); const [pass, setPass] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  // Marca de la org (logo + nombre) para que el login se vea como el e-commerce
  // de la distribuidora, no genérico de Pazque. El org sale del ?org= del link;
  // el manifest ya resuelve logo+nombre por-org (mismo molde que el vendedor).
  const [brand, setBrand] = useState({ name: '', logo: null });
  useEffect(() => {
    let org = null;
    try { org = new URLSearchParams(window.location.search).get('org'); } catch { /* */ }
    if (!org) return undefined;
    let cancel = false;
    fetch('/api/manifest?app=movil&org=' + encodeURIComponent(org))
      .then(r => r.json())
      .then(m => { if (cancel) return; const src = m?.icons?.[0]?.src; setBrand({ name: (m?.name && !/^pazque$/i.test(m.name)) ? m.name : '', logo: (src && !src.includes('pazque-logo')) ? src : null }); })
      .catch(() => {});
    return () => { cancel = true; };
  }, []);

  const handle = async (e) => {
    e && e.preventDefault && e.preventDefault();
    if (!email || !pass) { setErr('Ingresá tu email y contraseña.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST', headers: { apikey: SKEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password: pass }),
      });
      const d = await r.json();
      if (!r.ok || !d.access_token) { setErr(d.error_description || d.message || 'Email o contraseña incorrectos.'); setBusy(false); return; }
      // Resolver rol + org + nombre desde public.users; fallback al metadata del JWT.
      let role = null, orgId = null, name = '', username = '';
      try {
        const uRes = await fetch(`${SB_URL}/rest/v1/users?email=eq.${encodeURIComponent(email.trim())}&select=role,org_id,name,username&limit=1`, {
          headers: { apikey: SKEY, Authorization: 'Bearer ' + d.access_token },
        });
        const rows = uRes.ok ? await uRes.json() : [];
        if (rows?.[0]) { role = rows[0].role; orgId = rows[0].org_id; name = rows[0].name || ''; username = rows[0].username || ''; }
      } catch { /* sin fila → metadata */ }
      const meta = d.user?.user_metadata || {};
      role = role || meta.role || 'operador';
      orgId = orgId || meta.org_id || getOrgId();
      name = name || meta.nombre || (email.split('@')[0]);
      const expiresAt = Date.now() + (d.expires_in || 3600) * 1000;
      const session = {
        access_token: d.access_token, refresh_token: d.refresh_token,
        email: d.user?.email || email.trim(), role, name, username,
        org: orgId, orgId, expiresAt,
      };
      try { localStorage.setItem(KEY, JSON.stringify(session)); } catch { /* storage bloqueado */ }
      onLogin(session);
    } catch { setErr('Error de conexión. Verificá tu internet.'); }
    setBusy(false);
  };

  const inp = { width: '100%', fontFamily: SANS, fontSize: 16, color: '#1a1a18', background: '#fff', border: '1px solid #e2e2de', padding: '11px 12px', borderRadius: 8, boxSizing: 'border-box' };
  return (
    <div style={{ minHeight: '100dvh', background: '#f4f4f1', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, boxSizing: 'border-box', fontFamily: SANS }}>
      <div style={{ width: '100%', maxWidth: 360 }}>
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          {brand.logo
            ? <img src={brand.logo} alt={brand.name || 'Logo'} style={{ height: 52, maxWidth: 200, objectFit: 'contain' }} onError={e => { e.target.style.display = 'none'; }} />
            : <img src="/pazque-logo.png" alt="Pazque" style={{ height: 26, objectFit: 'contain' }} onError={e => { e.target.style.display = 'none'; }} />}
          {brand.name && <div style={{ fontSize: 17, fontWeight: 600, color: '#1a1a18', marginTop: 10 }}>{brand.name}</div>}
          <div style={{ fontSize: 13, color: '#6a6a68', marginTop: 8 }}>Ingresá con tu usuario</div>
        </div>
        <div style={{ display: 'grid', gap: 13 }}>
          <div>
            <label style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: '#6a6a68', display: 'block', marginBottom: 5 }}>Email</label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="tu@email.com" onKeyDown={e => e.key === 'Enter' && handle()} style={inp} />
          </div>
          <div>
            <label style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: '#6a6a68', display: 'block', marginBottom: 5 }}>Contraseña</label>
            <input type="password" value={pass} onChange={e => setPass(e.target.value)} placeholder="••••••••" onKeyDown={e => e.key === 'Enter' && handle()} style={inp} />
          </div>
          {err && <p style={{ fontSize: 12.5, color: '#dc2626', textAlign: 'center', margin: 0 }}>{err}</p>}
          <button onClick={handle} disabled={busy} style={{ background: G, color: '#fff', border: 'none', fontFamily: SANS, fontSize: 14, fontWeight: 700, padding: '12px 22px', cursor: busy ? 'default' : 'pointer', width: '100%', opacity: busy ? 0.5 : 1, borderRadius: 50, marginTop: 4 }}>
            {busy ? 'Ingresando…' : 'Ingresar'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AppMovil() {
  const [session, setSession] = useState(loadMovilSession);
  // Chequeo inicial: si el token guardado está vencido/por vencer, lo renovamos ANTES
  // de montar la cara (así no dispara un 401 que deslogueaba). true = estamos renovando.
  const [checking, setChecking] = useState(() => needsRefresh(loadMovilSession()));
  const refreshing = useRef(false);
  const logout = () => { try { localStorage.removeItem(KEY); } catch { /* */ } setSession(null); };

  // Al montar: si hace falta, renovar el token con el refresh_token. Si no se puede
  // (refresh vencido/ inválido), recién ahí deslogueamos.
  useEffect(() => {
    let done = false;
    (async () => {
      if (session && needsRefresh(session)) {
        const up = await refreshToken(session);
        if (!done) { if (up) setSession(up); else logout(); }
      }
      if (!done) setChecking(false);
    })();
    return () => { done = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cuando la cara recibe un 401 (onExit): renovamos UNA vez y la remontamos con el
  // token nuevo (key = access_token); si el refresh falla, deslogueamos de verdad.
  const onExit = async () => {
    if (refreshing.current) { logout(); return; }
    refreshing.current = true;
    const up = await refreshToken(session);
    refreshing.current = false;
    if (up && up.access_token !== session.access_token) setSession(up);
    else logout();
  };

  // Manifest de la APP ÚNICA: al instalar, que sea "/app-movil" con la marca de la
  // org (no la variante vendedor/asistente). Apunta el <link rel=manifest> a la
  // variante movil con el org del usuario una vez logueado (antes del login no se
  // conoce la org → variante genérica).
  const orgId = session?.org || session?.orgId || (() => { try { return new URLSearchParams(window.location.search).get('org'); } catch { return null; } })();
  useEffect(() => {
    const link = document.querySelector('link[rel="manifest"]');
    const q = orgId ? '&org=' + encodeURIComponent(orgId) : '';
    if (link) link.setAttribute('href', '/api/manifest?app=movil' + q);
  }, [orgId]);

  const fallback = <div style={{ minHeight: '100dvh', background: '#f4f4f1', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ width: 28, height: 28, border: '3px solid ' + G, borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin .8s linear infinite' }} /><style>{'@keyframes spin{to{transform:rotate(360deg)}}'}</style></div>;

  if (!session) return <MovilLogin onLogin={setSession} />;
  if (checking) return fallback;

  // El rol decide la cara. Vendedor → su flujo; el resto → overview + IA.
  // key = access_token: al renovar el token, remonta la cara para re-pedir con el nuevo.
  return (
    <Suspense fallback={fallback}>
      {session.role === 'vendedor'
        ? <VendedorPage key={session.access_token} injectedSession={session} onExit={onExit} />
        : <AsistentePage key={session.access_token} injectedSession={session} onExit={onExit} />}
    </Suspense>
  );
}
