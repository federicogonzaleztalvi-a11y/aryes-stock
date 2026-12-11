// api/sitemap.js — Sitemaps para las páginas públicas (Capa 1 / GEO).
// ============================================================================
//   GET /sitemap.xml            → índice: lista las orgs con catálogo público
//   GET /d/:org/sitemap.xml     → URLs del catálogo de esa org (catálogo + PDPs)
//
// Solo aparecen orgs con brandcfg.catalogoPublico === true. Default = ninguna.
// ============================================================================

import { getCatalogoCliente } from './_catalog.js';
import { SITE_ORIGIN, esc, productSlug } from './_seo.js';

const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

function sanitizeOrg(v) { return String(v || '').replace(/[^a-z0-9_-]/gi, ''); }

function sendXml(res, xml) {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).send(xml);
}

// Lista las orgs que habilitaron catálogo público (brandcfg.catalogoPublico=true).
async function listPublicOrgs() {
  try {
    const r = await fetch(
      `${SB_URL}/rest/v1/app_config?key=eq.brandcfg&value->>catalogoPublico=eq.true&select=org_id`,
      { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, Accept: 'application/json' } }
    );
    if (!r.ok) return [];
    const data = await r.json();
    return (Array.isArray(data) ? data : []).map(x => sanitizeOrg(x.org_id)).filter(Boolean);
  } catch { return []; }
}

export default async function handler(req, res) {
  if (!SB_URL || !SB_KEY) return res.status(500).send('Server misconfigured');
  const org = sanitizeOrg(req.query.org);

  // ── Índice de sitemaps (sin org) ───────────────────────────────────────────
  if (!org) {
    const orgs = await listPublicOrgs();
    const body = orgs.map(o =>
      `  <sitemap><loc>${esc(SITE_ORIGIN)}/d/${encodeURIComponent(o)}/sitemap.xml</loc></sitemap>`
    ).join('\n');
    return sendXml(res,
      `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</sitemapindex>`);
  }

  // ── Sitemap de una org ──────────────────────────────────────────────────────
  let items = [];
  try {
    const c = await getCatalogoCliente({ org });
    // Solo si la org tiene catálogo público habilitado.
    if (c?.portalCfg?.catalogoPublico !== true) {
      return sendXml(res, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`);
    }
    items = Array.isArray(c.items) ? c.items : [];
  } catch {
    return sendXml(res, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`);
  }

  const base = `${SITE_ORIGIN}/d/${encodeURIComponent(org)}`;
  const urls = [
    `  <url><loc>${esc(base)}</loc><changefreq>daily</changefreq></url>`,
    ...items.map(it =>
      `  <url><loc>${esc(base)}/p/${productSlug(it)}</loc><changefreq>weekly</changefreq></url>`),
  ].join('\n');

  return sendXml(res,
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`);
}
