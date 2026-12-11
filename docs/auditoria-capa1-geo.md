# Auditoría Capa 1 — Preparación para IA / GEO

**Objetivo:** que Pazque y los catálogos de cada distribuidora sean legibles y citables por
buscadores de IA (ChatGPT, Perplexity, Gemini, Google) **sin cambiar el criterio de precios**.
Fecha: 2026-12-11.

---

## 1. Qué ve hoy un crawler de IA (diagnóstico real sobre el código)

| Cosa | Estado hoy | Evidencia en el repo |
|---|---|---|
| Render | **SPA 100% cliente** — el HTML que llega al crawler está vacío (solo `<div id="root">`) | `vercel.json` reescribe todo a `/index.html`; `src/main.jsx` monta React en el navegador |
| `<title>` / `<meta description>` | **Uno solo, global y genérico** ("Pazque — Sistema de gestión…") | `index.html` líneas 10 y 110 |
| Datos estructurados (JSON-LD) | **Cero.** Ni `Organization`, ni `Product`, ni `Offer` | no existe en el repo |
| Open Graph / Twitter / canonical | **Cero** | no existe |
| `robots.txt` | Deja entrar a todos, bloquea `/owner`. **No declara sitemap** | `public/robots.txt` |
| `llms.txt` | **No existe** | — |
| Catálogo | Detrás de login; el modo público existe pero igual es SPA (invisible) | `api/catalogo.js` |

**Conclusión:** una IA que entra a `pazque.com` o a un catálogo hoy ve una página en blanco.
No es que esté mal rankeada — es que **no existe** para ella.

---

## 2. La buena noticia: el gate de precios YA está resuelto

No hay que inventar nada ni romper tu criterio. En `api/catalogo.js` (líneas 159-180) ya existe:

- Flag **`catalogoPublico`** por-org en `brandcfg`. **Default = apagado** → sin login no se ve nada (tu criterio exacto de hoy).
- Cuando está encendido, devuelve cada producto **con `precio: 0`, `descuento_caja: 0`, `volume_tiers: []`** — nombre, foto, descripción, categoría y marca sí; **el precio no**.

O sea: la decisión "producto visible / precio oculto" ya está tomada y codificada. La Capa 1
**reusa ese mismo núcleo** (`_catalog.js`) para pintar HTML real. **El precio sigue oculto igual.**

---

## 3. Qué páginas públicas hay que crear

Tres tipos de página, todas renderizadas en el servidor (HTML real, no SPA):

1. **Home de marca de Pazque** — `pazque.com` (la landing, prerenderizada).
2. **Catálogo público por distribuidora** — `pazque.com/d/:org` (ej. `/d/aryes-ltda-6223`).
   Grilla de productos + categorías. Solo si la org tiene `catalogoPublico = true`.
3. **Página por producto (PDP pública)** — `pazque.com/d/:org/p/:slug`.
   Nombre, foto, descripción, specs, categoría, marca. **Donde iría el precio:
   "Ingresá para ver precios"** + botón a login. Esta es la página clave para la IA.

Cada org decide si expone catálogo (flag ya existente). **Default: nada público** = idéntico a hoy.

---

## 4. Arquitectura recomendada — SSR selectivo, NO migrar a Next

El proyecto es Vite SPA sobre Vercel. **No** hay que reescribirlo a Next.js (sería meses y
riesgo altísimo sobre la cuenta de Eric). La jugada correcta y de menor riesgo:

> **Agregar funciones serverless que sirven HTML** para las rutas públicas (`/d/...`),
> reusando el núcleo `_catalog.js` que ya existe, e inyectando contenido + JSON-LD + meta.
> El portal logueado y todo el admin **siguen siendo la SPA de hoy, sin tocar.**

Concretamente:
- Nuevas funciones en `api/` (o rutas edge) que resuelven `/d/:org` y `/d/:org/p/:slug`,
  leen el catálogo público (precio 0), y devuelven HTML completo con el contenido visible.
- `vercel.json`: agregar un rewrite para que `/d/*` vaya a esas funciones **antes** del
  catch-all que manda todo a `index.html`.
- Cuando un humano hace clic desde la IA y cae en la PDP pública, un `<script>` puede
  "hidratar" y ofrecerle el portal real (login) — pero el crawler ya se llevó el HTML.

**Por qué así y no SSG (prerender en build):** si prerenderizáramos en el build, cada cambio
de catálogo de Eric exigiría un redeploy, y tu factura de Vercel es casi toda **Build CPU
Minutes**. Las funciones serverless se renderizan on-demand y se cachean en el edge → **cero
impacto en build minutes.**

---

## 5. Qué inyectar en cada página (el detalle "máximo nivel")

**PDP pública — ejemplo de JSON-LD (lo que leen Google y los LLMs):**
```json
{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": "Relleno y Cobertura Chantilly 4,7 kg",
  "image": "https://.../chantilly.webp",
  "description": "Cobertura vegetal lista para batir…",
  "category": "Coberturas",
  "brand": { "@type": "Brand", "name": "Ledevit" },
  "offers": {
    "@type": "Offer",
    "availability": "https://schema.org/InStock",
    "priceSpecification": { "@type": "PriceSpecification", "price": null },
    "seller": { "@type": "Organization", "name": "Aryes" }
  }
}
```
> El precio va `null` / se omite a propósito — es B2B con precio bajo registro. La IA igual
> entiende qué es, quién lo vende y que hay que registrarse. **Estándar wholesale, no truco.**

Además por página:
- `<title>` y `<meta description>` propios (producto / distribuidora).
- Open Graph (`og:title`, `og:image`, `og:description`) para que el link se vea bien al compartir.
- `<link rel="canonical">`.
- Catálogo de marca: JSON-LD `Organization` + `ItemList` de productos.

**A nivel sitio:**
- `sitemap.xml` por-org, generado on-demand (una función que lista los productos públicos).
- `llms.txt` en la raíz — el estándar emergente que le dice a los modelos qué es Pazque y qué leer.
- `robots.txt`: agregar la línea `Sitemap:` y dejar declarados explícitamente los bots de IA
  (GPTBot, ClaudeBot, PerplexityBot, Google-Extended) — hoy ya pasan, pero conviene declararlo.

---

## 6. Costo en Vercel (lo concreto)

| Partida | Impacto | Por qué |
|---|---|---|
| **Build CPU Minutes** (tu gasto principal) | **≈ 0 extra** | No hay SSG; nada nuevo en el build. Las páginas se arman on-demand |
| **Invocaciones serverless** | Bajo | Los crawlers son poco volumen; con `s-maxage` de horas, casi todo sale del cache del edge |
| **Edge cache** | Incluido en Pro | Ya lo usás en `catalogo.js` (`s-maxage=60`). Para páginas públicas subo a horas/días |
| **Deploys** | 1 tanda | Se agrupa todo en un deploy, según tu regla de minimizar deploys |

**Resumen:** es de las features más baratas del roadmap. El costo es tiempo de desarrollo,
no infra.

---

## 7. Decisiones que necesito de vos antes de construir

1. **URL pública.** ¿`pazque.com/d/aryes` o un subdominio tipo `aryes.pazque.com`?
   (El path es más simple y barato; el subdominio se ve más "marca propia".)
2. **¿Arranco solo con Eric (flag prendido para su org) o lo dejo listo y apagado para todos?**
   Recomiendo: construido genérico, **default apagado**, y lo prendemos para Eric como prueba.
3. **Qué muestra la PDP pública donde va el precio.** Propongo "Ingresá para ver precios"
   + botón a login. ¿Va?
4. **Foto + descripción.** La PDP pública usa la foto y descripción que Eric ya cargó.
   ¿Confirmás que esas son públicas? (No toco ningún dato suyo; solo las muestro.)

---

## 8. Esfuerzo estimado

| Bloque | Esfuerzo |
|---|---|
| Función SSR de catálogo `/d/:org` | ~medio día |
| Función SSR de PDP `/d/:org/p/:slug` + JSON-LD | ~medio día |
| `sitemap.xml` + `llms.txt` + robots | ~2-3 h |
| Meta/OG en landing de Pazque | ~2-3 h |
| Prueba en preview + verificación con crawler | ~medio día |

Todo en **una tanda de deploy**, sin tocar el portal logueado ni el admin, con el flag
**apagado por defecto** (cero cambio para quien no lo prenda).
