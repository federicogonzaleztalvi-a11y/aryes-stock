// api/d.js — Páginas públicas SSR por distribuidora (Capa 1 / GEO).
// ============================================================================
//   GET /d/:org              → catálogo público (grilla de productos)
//   GET /d/:org/p/:slug      → ficha pública de un producto (PDP)
//
// Ambas se sirven como HTML REAL renderizado en el servidor, con schema.org
// (Organization / ItemList / Product) para que los buscadores de IA entiendan y
// citen el catálogo. El PRECIO NO se expone: donde iría dice "Ingresá para ver
// precios" + link al portal. Mismo criterio B2B que hoy (precio bajo registro).
//
// Gate: SOLO responde si la org tiene brandcfg.catalogoPublico === true. Si no,
// 404 + noindex (default = nada público, idéntico a hoy para quien no lo prenda).
// ============================================================================

import { getCatalogoCliente } from './_catalog.js';
import {
  SITE_ORIGIN, esc, htmlShell, productSlug, findBySlug, thumbImg,
  brandName, loadBrandcfg, resolveOrgFromHost,
} from './_seo.js';

const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

const CACHE_OK = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400';

function sanitizeOrg(v) { return String(v || '').replace(/[^a-z0-9_-]/gi, ''); }

function send(res, status, html, cache) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', cache || 'public, max-age=0, s-maxage=60');
  return res.status(status).send(html);
}

// Página "no disponible" — 404 + noindex. Se usa cuando la org no existe, no
// habilitó catálogo público, o el producto no está.
function notFound(res, msg) {
  const body = `<header class="site"><div class="wrap"><span class="brand">Pazque</span></div></header>
<main class="wrap"><h1>${esc(msg || 'Página no encontrada')}</h1>
<p class="sub">El catálogo que buscás no está disponible.</p>
<p><a class="cta" href="${SITE_ORIGIN}">Ir a Pazque</a></p></main>`;
  const html = htmlShell({ title: 'No disponible · Pazque', description: '', noindex: true, bodyHtml: body });
  return send(res, 404, html, 'public, max-age=0, s-maxage=60');
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).send('Method not allowed');
  if (!SB_URL || !SB_KEY) return res.status(500).send('Server misconfigured');

  let org = sanitizeOrg(req.query.org);
  if (!org) org = sanitizeOrg(await resolveOrgFromHost(req.headers?.host, SB_URL, SB_KEY));
  if (!org) return notFound(res, 'Distribuidora no encontrada');

  const slug = String(req.query.slug || '').trim();

  // ── Branding + gate de catálogo público ────────────────────────────────────
  const brand = await loadBrandcfg(org, SB_URL, SB_KEY);
  if (brand.catalogoPublico !== true) {
    // La org no expone catálogo público → nada indexable (criterio de hoy).
    return notFound(res, 'Catálogo privado');
  }
  const nombre = brandName(brand);
  const theme = (brand.themeColor && String(brand.themeColor).trim()) || '#059669';
  const logo = (brand.logoUrl && String(brand.logoUrl).trim()) || '';
  const ciudad = (brand.ciudad && String(brand.ciudad).trim()) || '';
  const web = (brand.web && String(brand.web).trim()) || '';
  const catalogUrl = `${SITE_ORIGIN}/d/${encodeURIComponent(org)}`;
  const portalUrl = `${SITE_ORIGIN}/pedidos?org=${encodeURIComponent(org)}`;

  // ── Catálogo (precio público = 0, lo ignoramos) ────────────────────────────
  let catalogo;
  try {
    catalogo = await getCatalogoCliente({ org });
  } catch (e) {
    console.error('[d] catalogo load failed:', e.message);
    return send(res, 502, htmlShell({ title: 'Error · Pazque', noindex: true, bodyHtml: '<main class="wrap"><h1>Error temporal</h1></main>' }), 'no-store');
  }
  const items = Array.isArray(catalogo.items) ? catalogo.items : [];

  const headerHtml = `<header class="site"><div class="wrap">
${logo ? `<img class="logo" src="${esc(thumbImg(logo, 96))}" alt="${esc(nombre)}">` : ''}
<a class="brand" href="${esc(catalogUrl)}">${esc(nombre)}</a>
<span class="tag">Catálogo mayorista</span>
</div></header>`;

  const footerHtml = `<footer class="site"><div class="wrap">
${esc(nombre)}${ciudad ? ' · ' + esc(ciudad) : ''} — Catálogo mayorista.
Precios para clientes registrados: <a href="${esc(portalUrl)}">ingresá al portal</a>.
<br>Plataforma por <a href="${SITE_ORIGIN}">Pazque</a>.
</div></footer>`;

  // Organization (schema.org) — reutilizado en ambas vistas.
  const orgLd = {
    '@type': 'Organization',
    '@id': catalogUrl + '#org',
    name: nombre,
    url: web || catalogUrl,
    ...(logo ? { logo: thumbImg(logo, 512) } : {}),
    ...(ciudad ? { address: { '@type': 'PostalAddress', addressLocality: ciudad } } : {}),
  };

  // ════════════════════════════════════════════════════════════════════════
  // PDP — ficha de un producto
  // ════════════════════════════════════════════════════════════════════════
  if (slug) {
    const item = findBySlug(items, slug);
    if (!item) return notFound(res, 'Producto no encontrado');

    const canonical = `${catalogUrl}/p/${productSlug(item)}`;
    const img = item.imagen_url ? thumbImg(item.imagen_url, 700) : '';
    const descTxt = (item.descripcion && String(item.descripcion).trim())
      || `${item.nombre}${item.marca ? ' — ' + item.marca : ''}. Disponible al por mayor en ${nombre}${ciudad ? ' (' + ciudad + ')' : ''}.`;
    const metaDesc = descTxt.slice(0, 180);

    // Product (schema.org) — SIN precio a propósito (B2B, precio bajo registro).
    // Igual declaramos la oferta: "qué es, quién lo vende, hay que registrarse".
    const atributos = Array.isArray(item.atributos) ? item.atributos : [];
    const productLd = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: item.nombre,
      ...(img ? { image: img } : {}),
      description: descTxt.slice(0, 500),
      ...(item.categoria ? { category: item.categoria } : {}),
      ...(item.marca ? { brand: { '@type': 'Brand', name: item.marca } } : {}),
      ...(item.codigo ? { sku: item.codigo } : {}),
      offers: {
        '@type': 'Offer',
        availability: 'https://schema.org/InStock',
        url: canonical,
        seller: { '@type': 'Organization', name: nombre },
        // Sin precio público: el comprador se registra para verlo.
        priceSpecification: { '@type': 'PriceSpecification', valueAddedTaxIncluded: false },
      },
      ...(atributos.length ? {
        additionalProperty: atributos.map(a => ({ '@type': 'PropertyValue', name: a.k, value: a.v })),
      } : {}),
    };
    const breadcrumbLd = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: nombre, item: catalogUrl },
        ...(item.categoria ? [{ '@type': 'ListItem', position: 2, name: item.categoria, item: catalogUrl }] : []),
        { '@type': 'ListItem', position: item.categoria ? 3 : 2, name: item.nombre, item: canonical },
      ],
    };

    const specsRows = [
      item.marca ? `<tr><td>Marca</td><td>${esc(item.marca)}</td></tr>` : '',
      item.categoria ? `<tr><td>Categoría</td><td>${esc(item.categoria)}</td></tr>` : '',
      item.codigo ? `<tr><td>Código</td><td>${esc(item.codigo)}</td></tr>` : '',
      item.unidad ? `<tr><td>Unidad</td><td>${esc(item.unidad)}</td></tr>` : '',
      ...atributos.map(a => `<tr><td>${esc(a.k)}</td><td>${esc(a.v)}</td></tr>`),
    ].filter(Boolean).join('\n');

    const body = `${headerHtml}
<main class="wrap">
<p class="crumbs"><a href="${esc(catalogUrl)}">${esc(nombre)}</a> › ${item.categoria ? esc(item.categoria) + ' › ' : ''}${esc(item.nombre)}</p>
<div class="pdp">
  <div class="photo">${img ? `<img src="${esc(img)}" alt="${esc(item.nombre)}">` : '<span style="color:#c0c0b8">Sin foto</span>'}</div>
  <div>
    <h1>${esc(item.nombre)}</h1>
    ${item.marca ? `<p class="sub">${esc(item.marca)}${item.categoria ? ' · ' + esc(item.categoria) : ''}</p>` : (item.categoria ? `<p class="sub">${esc(item.categoria)}</p>` : '')}
    <div class="pricebox">
      <div class="lbl">Precio mayorista para clientes registrados</div>
      <a class="cta" href="${esc(portalUrl)}">Ingresá para ver precios</a>
    </div>
    ${specsRows ? `<table class="specs">${specsRows}</table>` : ''}
    ${item.descripcion ? `<div class="desc">${esc(item.descripcion)}</div>` : ''}
  </div>
</div>
</main>
${footerHtml}`;

    const html = htmlShell({
      title: `${item.nombre}${item.marca ? ' · ' + item.marca : ''} — ${nombre}`,
      description: metaDesc,
      canonical, image: img, themeColor: theme, orgName: nombre,
      jsonLd: [productLd, breadcrumbLd, orgLd],
      bodyHtml: body,
    });
    return send(res, 200, html, CACHE_OK);
  }

  // ════════════════════════════════════════════════════════════════════════
  // Catálogo — grilla de productos
  // ════════════════════════════════════════════════════════════════════════
  const cards = items.map(it => {
    const href = `${catalogUrl}/p/${productSlug(it)}`;
    const img = it.imagen_url ? thumbImg(it.imagen_url, 300) : '';
    return `<a class="card" href="${esc(href)}">
<div class="ph">${img ? `<img src="${esc(img)}" alt="${esc(it.nombre)}" loading="lazy">` : ''}</div>
<div class="body">
  ${it.categoria ? `<span class="cat">${esc(it.categoria)}</span>` : ''}
  <span class="nm">${esc(it.nombre)}</span>
  ${it.marca ? `<span class="mk">${esc(it.marca)}</span>` : ''}
</div></a>`;
  }).join('\n');

  const catDesc = `Catálogo mayorista de ${nombre}${ciudad ? ' en ' + ciudad : ''}: ${items.length} productos${catalogo.categorias?.length ? ' en ' + catalogo.categorias.slice(0, 6).join(', ') : ''}. Precios para clientes registrados.`;

  const itemListLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: `Catálogo de ${nombre}`,
    numberOfItems: items.length,
    itemListElement: items.slice(0, 200).map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      url: `${catalogUrl}/p/${productSlug(it)}`,
      name: it.nombre,
    })),
  };
  const orgPageLd = { '@context': 'https://schema.org', ...orgLd };

  const body = `${headerHtml}
<main class="wrap">
<h1>Catálogo mayorista de ${esc(nombre)}</h1>
<p class="sub">${esc(items.length)} productos${ciudad ? ' · ' + esc(ciudad) : ''} · Precios para clientes registrados</p>
<div class="grid">${cards}</div>
</main>
${footerHtml}`;

  const html = htmlShell({
    title: `${nombre} — Catálogo mayorista${ciudad ? ' en ' + ciudad : ''}`,
    description: catDesc.slice(0, 180),
    canonical: catalogUrl, image: logo ? thumbImg(logo, 512) : '', themeColor: theme, orgName: nombre,
    jsonLd: [orgPageLd, itemListLd],
    bodyHtml: body,
  });
  return send(res, 200, html, CACHE_OK);
}
