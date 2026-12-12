// evals/pedidos/run.js — runner del eval del intérprete de pedidos
// ============================================================================
// Corre cada caso de casos.js contra interpretarPedido() (la función real que usa
// el portal y el bot) y mide: ¿matcheó los productos correctos, con la cantidad
// correcta, y mandó a "elegí"/"consultar"/"no lo tengo" lo que correspondía?
//
// Uso:
//   node evals/pedidos/run.js            → corre de verdad (llama a Claude; cuesta)
//   node evals/pedidos/run.js --dry      → valida el harness SIN llamar a Claude (gratis)
//   node evals/pedidos/run.js --model claude-sonnet-4-6
//
// Necesita ANTHROPIC_KEY en el entorno para la corrida real (no para --dry).
// Es la disciplina world-class: se corre antes de cada cambio del intérprete;
// si baja el puntaje, algo se rompió. Sumá casos reales en casos.js.
// ============================================================================

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogo, habituales } from './catalogo.sample.js';
import { casos } from './casos.js';
import { interpretarPedido } from '../../api/_wa-interpret.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const modelIdx = argv.indexOf('--model');
const MODEL = modelIdx >= 0 ? argv[modelIdx + 1] : undefined;

const norm = (s) => String(s || '').toLowerCase();
const incl = (hay, needle) => norm(hay).includes(norm(needle));

// ── Modo dry: valida que los casos referencien el catálogo correctamente ────
function dry() {
  // Nombres buscables = nombre del producto + nombres con variante expandida
  // ("... (Color: Kraft)"), igual que los que produce interpretarPedido.
  const nombres = [];
  for (const p of catalogo) {
    nombres.push(p.nombre);
    const opts = p.variants?.options;
    if (Array.isArray(opts)) {
      const label = p.variants.label || 'Variante';
      for (const o of opts) nombres.push(`${p.nombre} (${label}: ${o.label || o.id})`);
    }
  }
  const conVariantes = catalogo.filter((p) => p.variants?.options?.length).length;
  const sinPrecio = catalogo.filter((p) => !(Number(p.precio) > 0)).length;
  console.log('DRY — valida el harness sin llamar a Claude\n');
  console.log(`catálogo: ${catalogo.length} productos (${conVariantes} con variantes, ${sinPrecio} sin precio)`);
  console.log(`casos: ${casos.length}\n`);

  let warns = 0;
  for (const c of casos) {
    const e = c.expect || {};
    for (const it of e.items || []) {
      const existe = nombres.some((n) => incl(n, it.nombre));
      if (!existe) { warns++; console.log(`⚠ [${c.id}] espera item "${it.nombre}" que no está en el catálogo de muestra`); }
      if (!(Number(it.qty) > 0)) { warns++; console.log(`⚠ [${c.id}] item "${it.nombre}" con qty inválida`); }
    }
    for (const sub of e.sinMatch || []) {
      if (nombres.some((n) => incl(n, sub))) { warns++; console.log(`⚠ [${c.id}] "${sub}" está marcado sinMatch pero SÍ existe en el catálogo`); }
    }
    if (!c.texto && !c.imagenPath) { warns++; console.log(`⚠ [${c.id}] no tiene ni texto ni imagenPath`); }
  }
  console.log(warns ? `\n${warns} advertencia(s). Revisá los casos marcados.` : '\n✅ Wiring válido.');
  console.log('Corré sin --dry para medir de verdad (cuesta ~' + casos.length + ' llamadas a Claude).');
}

// ── Puntúa un resultado contra lo esperado ──────────────────────────────────
function score(out, expect) {
  const e = expect || {};
  const fails = [];
  let itemsOk = 0, itemsTot = 0;

  for (const it of e.items || []) {
    itemsTot++;
    const match = (out.lineas || []).find((l) => incl(l.nombre, it.nombre) && Number(l.qty) === Number(it.qty));
    if (match) { itemsOk++; continue; }
    const porNombre = (out.lineas || []).find((l) => incl(l.nombre, it.nombre));
    if (porNombre) fails.push(`"${it.nombre}" qty ${porNombre.qty}≠${it.qty}`);
    else fails.push(`falta "${it.nombre}"`);
  }
  for (const sub of e.ambiguos || []) {
    if (!(out.ambiguos || []).some((a) => incl(a.texto, sub))) fails.push(`esperaba ambiguo "${sub}"`);
  }
  for (const sub of e.sinMatch || []) {
    if (!(out.sinMatch || []).some((s) => incl(s, sub))) fails.push(`esperaba sinMatch "${sub}"`);
  }
  for (const sub of e.sinPrecio || []) {
    if (!(out.sinPrecio || []).some((s) => incl(s.nombre, sub))) fails.push(`esperaba sinPrecio "${sub}"`);
  }
  if (e.exactoItems && (out.lineas || []).length !== (e.items || []).length) {
    fails.push(`líneas de más: ${(out.lineas || []).length}≠${(e.items || []).length}`);
  }
  return { pass: fails.length === 0, fails, itemsOk, itemsTot };
}

async function run() {
  if (DRY) return dry();
  if (!process.env.ANTHROPIC_KEY) {
    console.error('✗ Falta ANTHROPIC_KEY en el entorno. Corré con --dry para validar el harness sin gastar.');
    process.exit(1);
  }

  let casosOk = 0, itemsOk = 0, itemsTot = 0, llamadas = 0;
  const filas = [];

  for (const c of casos) {
    let imagen = null;
    if (c.imagenPath) {
      const p = resolve(__dirname, c.imagenPath);
      const data = readFileSync(p).toString('base64');
      const media_type = p.endsWith('.png') ? 'image/png' : p.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      imagen = { media_type, data };
    }
    let out;
    try {
      out = await interpretarPedido({
        texto: c.texto || '',
        imagen,
        catalogo,
        habituales: c.habituales ? habituales : [],
        model: MODEL,
      });
      llamadas++;
    } catch (err) {
      filas.push([c.id, '✗ error', err.message]);
      continue;
    }
    if (!out.ok) { filas.push([c.id, '✗ error', out.error || 'no_ok']); continue; }

    const s = score(out, c.expect);
    itemsOk += s.itemsOk; itemsTot += s.itemsTot;
    if (s.pass) { casosOk++; filas.push([c.id, '✅ ok', '']); }
    else filas.push([c.id, '❌ falló', s.fails.join(' · ')]);
  }

  // Reporte
  const w = Math.max(...casos.map((c) => c.id.length), 4);
  console.log('\nEVAL · intérprete de pedidos\n');
  for (const [id, res, det] of filas) console.log(`${id.padEnd(w)}  ${res.padEnd(9)} ${det}`);
  const pct = itemsTot ? Math.round((itemsOk / itemsTot) * 100) : 0;
  console.log('\n' + '─'.repeat(w + 40));
  console.log(`Casos: ${casosOk}/${casos.length} ok   ·   Ítems: ${itemsOk}/${itemsTot} (${pct}%)   ·   Modelo: ${MODEL || 'default'}   ·   Llamadas: ${llamadas}`);
  if (casosOk < casos.length) process.exitCode = 1;
}

run().catch((e) => { console.error(e); process.exit(1); });
