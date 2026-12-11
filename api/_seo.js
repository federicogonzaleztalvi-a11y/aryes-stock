// api/_seo.js — helpers compartidos para las páginas públicas SSR (Capa 1 / GEO).
// ============================================================================
// Quién lo usa:
//   - api/d.js        → catálogo público por-org (/d/:org) y ficha de producto (/d/:org/p/:slug)
//   - api/sitemap.js  → sitemap index + sitemap por-org
//
// Por qué existe:
//   El portal real es una SPA (React) que los crawlers de IA no ejecutan: ven un
//   HTML vacío. Estas páginas se renderizan EN EL SERVIDOR con contenido real +
//   datos estructurados (schema.org) para que ChatGPT/Perplexity/Gemini/Google
//   entiendan qué vende cada distribuidora y la puedan citar. El precio NO se
//   expone (B2B: "precio bajo registro") — mismo criterio que el portal de hoy.
// ============================================================================

export const SITE_ORIGIN = (process.env.PUBLIC_ORIGIN || 'https://pazque.com').replace(/\/+$/, '');

// Escapa texto para incrustar en HTML (contenido y atributos).
export function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Serializa un objeto a JSON-LD seguro para incrustar dentro de <script>.
// Escapamos `<` para que ningún valor pueda cerrar el <script> (XSS / roto).
export function jsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

// Slug SEO-friendly: minúsculas, sin acentos, no-alfanumérico → "-".
export function slugify(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')  // saca acentos
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'producto';
}

// Slug único y estable de un item del catálogo: nombre + 8 chars del uuid.
// Determinista → el mismo producto siempre resuelve a la misma URL.
export function productSlug(item) {
  const short = String(item.id || '').replace(/-/g, '').slice(0, 8);
  return `${slugify(item.nombre)}-${short}`;
}

// Dado un slug, encuentra el item cuyo productSlug coincide. Fallback: match por
// los 8 chars de uuid al final del slug (robusto si el nombre cambió).
export function findBySlug(items, slug) {
  if (!slug) return null;
  const exact = items.find(it => productSlug(it) === slug);
  if (exact) return exact;
  const tail = String(slug).split('-').pop();
  if (tail && tail.length >= 6) {
    return items.find(it => String(it.id || '').replace(/-/g, '').startsWith(tail)) || null;
  }
  return null;
}

// Reescribe una URL de Supabase Storage al CDN de transformación (WebP + resize).
// Igual criterio que thumb() del portal: cualquier otra URL se devuelve intacta.
export function thumbImg(url, w) {
  if (!url || typeof url !== 'string') return url || '';
  const marker = '/storage/v1/object/public/';
  const i = url.indexOf(marker);
  if (i === -1) return url;
  if (url.indexOf('/render/image/') !== -1) return url;
  const rendered = url.slice(0, i) + '/storage/v1/render/image/public/' + url.slice(i + marker.length);
  const sep = rendered.indexOf('?') === -1 ? '?' : '&';
  return `${rendered}${sep}width=${w}&height=${w}&resize=contain&quality=78`;
}

// Nombre de marca de la org a partir de brandcfg (mismo criterio que manifest.js).
export function brandName(brand) {
  return (brand && brand.name && String(brand.name).trim()) || 'Pazque';
}

// Cascarón HTML completo (document) para una página pública SSR.
// opts: { title, description, canonical, image, jsonLd:[], bodyHtml, themeColor,
//         noindex, brandName }
export function htmlShell(opts) {
  const {
    title, description = '', canonical, image = '',
    jsonLd: lds = [], bodyHtml = '', themeColor = '#059669',
    noindex = false, orgName = 'Pazque',
  } = opts;

  const ldScripts = (lds || [])
    .filter(Boolean)
    .map(ld => `<script type="application/ld+json">${jsonLd(ld)}</script>`)
    .join('\n    ');

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex, follow">' : '<meta name="robots" content="index, follow, max-image-preview:large">'}
${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : ''}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(orgName)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
${canonical ? `<meta property="og:url" content="${esc(canonical)}">` : ''}
${image ? `<meta property="og:image" content="${esc(image)}">` : ''}
<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
${image ? `<meta name="twitter:image" content="${esc(image)}">` : ''}
<meta name="theme-color" content="${esc(themeColor)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap">
<style>
  :root { --g: ${esc(themeColor)}; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'DM Sans', system-ui, -apple-system, sans-serif; color: #1a1a18; background: #fbfbfa; line-height: 1.5; }
  a { color: inherit; text-decoration: none; }
  .wrap { max-width: 1040px; margin: 0 auto; padding: 0 20px; }
  header.site { border-bottom: 1px solid #ececec; background: #fff; }
  header.site .wrap { display: flex; align-items: center; gap: 12px; padding: 16px 20px; }
  header.site img.logo { height: 38px; width: auto; border-radius: 8px; }
  header.site .brand { font-size: 18px; font-weight: 700; }
  header.site .tag { font-size: 12px; color: #8a8a82; margin-left: auto; }
  h1 { font-size: 26px; margin: 24px 0 4px; }
  .sub { color: #6a6a62; margin: 0 0 20px; font-size: 14px; }
  .crumbs { font-size: 13px; color: #8a8a82; margin: 18px 0 0; }
  .crumbs a { color: var(--g); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 16px; margin: 8px 0 40px; }
  .card { background: #fff; border: 1px solid #efefeb; border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; transition: box-shadow .15s; }
  .card:hover { box-shadow: 0 4px 16px rgba(0,0,0,.07); }
  .card .ph { aspect-ratio: 1/1; background: #f4f4f1; display: flex; align-items: center; justify-content: center; }
  .card .ph img { width: 100%; height: 100%; object-fit: contain; }
  .card .body { padding: 10px 12px 14px; display: flex; flex-direction: column; gap: 4px; }
  .card .cat { font-size: 11px; color: #a0a098; text-transform: uppercase; letter-spacing: .03em; }
  .card .nm { font-size: 14px; font-weight: 600; }
  .card .mk { font-size: 12px; color: #8a8a82; }
  .pdp { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; margin: 10px 0 48px; }
  .pdp .photo { background: #fff; border: 1px solid #efefeb; border-radius: 16px; aspect-ratio: 1/1; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .pdp .photo img { width: 100%; height: 100%; object-fit: contain; }
  .pdp h1 { margin-top: 0; }
  .pricebox { background: #fff; border: 1px solid #efefeb; border-radius: 14px; padding: 18px; margin: 18px 0; }
  .pricebox .lbl { font-size: 13px; color: #8a8a82; }
  .cta { display: inline-block; margin-top: 10px; background: var(--g); color: #fff; font-weight: 700; padding: 12px 20px; border-radius: 10px; font-size: 15px; }
  .specs { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 14px; }
  .specs td { padding: 8px 10px; border-bottom: 1px solid #f1f1ed; }
  .specs td:first-child { color: #8a8a82; width: 40%; }
  .desc { font-size: 15px; color: #33332e; white-space: pre-line; }
  footer.site { border-top: 1px solid #ececec; padding: 24px 0; color: #9a9a92; font-size: 12px; background: #fff; }
  footer.site a { color: var(--g); }
  @media (max-width: 640px) { .pdp { grid-template-columns: 1fr; } h1 { font-size: 22px; } }
</style>
${ldScripts}
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

// Carga el branding (brandcfg) de una org. {} si no hay.
export async function loadBrandcfg(org, sbUrl, sbKey) {
  if (!org || !sbUrl || !sbKey) return {};
  try {
    const r = await fetch(
      `${sbUrl}/rest/v1/app_config?key=eq.brandcfg&org_id=eq.${encodeURIComponent(org)}&select=value&limit=1`,
      { headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, Accept: 'application/json' } }
    );
    if (!r.ok) return {};
    const data = await r.json();
    return data?.[0]?.value || {};
  } catch { return {}; }
}

// Resuelve el org_id a partir de un dominio custom (domain_orgs). null si no hay.
export async function resolveOrgFromHost(host, sbUrl, sbKey) {
  if (!host || !sbUrl || !sbKey) return null;
  const clean = String(host).split(':')[0].toLowerCase();
  try {
    const r = await fetch(
      `${sbUrl}/rest/v1/domain_orgs?domain=eq.${encodeURIComponent(clean)}&active=eq.true&select=org_id&limit=1`,
      { headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, Accept: 'application/json' } }
    );
    if (!r.ok) return null;
    const data = await r.json();
    if (Array.isArray(data) && data.length > 0) return String(data[0].org_id).replace(/[^a-z0-9_-]/gi, '');
  } catch { /* fallback */ }
  return null;
}
