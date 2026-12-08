// src/components/SalesInsights.jsx — Inteligencia de clientes (panel interactivo).
// ----------------------------------------------------------------------------
// Capa 1 del módulo de fichas: sube el informe "Movimiento de productos" (ERP
// Mercado) desde el navegador, lo normaliza y lo manda a /api/sales-import en
// tandas; después lee /api/sales-analytics?action=overview y pinta el ranking
// ABC de la cartera + KPIs (crece / decrece / dejó de comprar / nuevos) + ventas
// mensuales (12m vs 12m anteriores) + ventas por familia.
//
// El informe real de Mercado es un HTML renombrado a .xls, con ~18.700 líneas,
// números en formato "N,000000" (coma decimal) que SheetJS malinterpreta como
// miles → quedan multiplicados por 1.000.000; corregimos dividiendo (igual que
// el script Python original). Las ventas figuran con cantidad NEGATIVA.
import React, { useState, useEffect, useCallback, useRef } from 'react';
import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { getAuthHeaders, getOrgId } from '../lib/constants.js';

// Última vista guardada en ESTE navegador (por org). Al abrir la pestaña se pinta
// al instante lo último que se vio y se refresca por detrás; si el refresco falla
// o tarda, la información NO desaparece. Solo guarda el resumen ya calculado.
const cacheKey = () => 'pz-insights-' + getOrgId();
function cacheRead() {
  try { return JSON.parse(localStorage.getItem(cacheKey()) || 'null') || {}; } catch { return {}; }
}
function cacheWrite(patch) {
  try { localStorage.setItem(cacheKey(), JSON.stringify({ ...cacheRead(), ...patch })); } catch { /* sin espacio → sin caché */ }
}
function cacheClear() { try { localStorage.removeItem(cacheKey()); } catch { /* noop */ } }
const ovKey = (canal, corte, rango, vendedor) => [canal || '', corte || '', rango || '12m', vendedor || ''].join('|');

const G = '#3a7d1e';
const CHUNK = 2500;                       // filas por tanda (server tope 3000)
const CLASE_COLOR = { A: '#059669', B: '#d97706', C: '#9ca3af' };
// Tonos del bloque "Para esta semana" (hallazgos con acción).
const TONE = {
  alert: { bg: '#fef2f2', bd: '#fecaca', fg: '#dc2626' },
  warn:  { bg: '#fffbeb', bd: '#fde68a', fg: '#b45309' },
  good:  { bg: '#f0fdf4', bd: '#bbf7d0', fg: '#15803d' },
};

// Buckets de los KPI: mismo criterio que el server (a=ventas12, b=ventas0), para
// poder filtrar el ranking al clickear una tarjeta y mostrar QUIÉNES son.
const KPI_DEF = {
  activos:  { label: 'Clientes activos',   pred: (x) => x.ventas12 > 0 },
  crecen:   { label: 'Creciendo',          pred: (x) => x.ventas0 > 0 && x.ventas12 > x.ventas0 * 1.1 },
  decrecen: { label: 'Decreciendo',        pred: (x) => x.ventas0 > 0 && x.ventas12 < x.ventas0 * 0.9 },
  perdidos: { label: 'Dejaron de comprar', pred: (x) => x.ventas0 > 0 && x.ventas12 <= 0 },
  nuevos:   { label: 'Nuevos',             pred: (x) => x.ventas0 <= 0 && x.ventas12 > 0 },
};
// Qué significa cada bucket y qué hacer con esos clientes (se muestra al filtrar).
const KPI_DESC = {
  activos:  'Compraron al menos una vez en los últimos 12 meses.',
  crecen:   'Compran 10%+ que el período anterior. Buen momento para ofrecerles más.',
  decrecen: 'Compran 10%+ menos que antes. Conviene contactarlos antes de perderlos.',
  perdidos: 'Venían comprando y este período no compraron nada. Entrá a cada uno para ver qué dejó de llevar.',
  nuevos:   'Empezaron a comprar este período. Reforzá el vínculo para que repitan.',
};

const two = (v) => String(v).padStart(2, '0');
const fmtMoney = (n) => '$ ' + Math.round(Number(n) || 0).toLocaleString('es-UY');
const fmtMes = (ym) => {
  const [, m] = ym.split('-');
  return ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][Number(m) - 1] || ym;
};

// Opciones del selector de período: fin de cada mes entre 'desde' y 'hasta'
// (más reciente primero). value = 'YYYY-MM-DD' (último día del mes) para ?corte=.
function monthEndOptions(desde, hasta) {
  if (!desde || !hasta) return [];
  const start = new Date(desde + 'T00:00:00Z');
  const end = new Date(hasta + 'T00:00:00Z');
  const sy = start.getUTCFullYear(), sm = start.getUTCMonth();
  let y = end.getUTCFullYear(), m = end.getUTCMonth();
  const out = [];
  while (y > sy || (y === sy && m >= sm)) {
    const d = new Date(Date.UTC(y, m + 1, 0));
    const ym = d.getUTCFullYear() + '-' + two(d.getUTCMonth() + 1);
    out.push({ value: ym + '-' + two(d.getUTCDate()), label: fmtMes(ym) + ' ' + d.getUTCFullYear() });
    m--; if (m < 0) { m = 11; y--; }
  }
  return out;
}

// ── Excel de la ficha (exceljs, estilo del script original) ──
const BROWN = 'FF7A3E1D', GREY = 'FF595959';
const NUMFMT = '#,##0;\\(#,##0\\);\\-';
async function descargarFichaExcel(ficha) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Pazque';
  const titulo = ficha.nombre || ficha.rs;

  const fillH = { type: 'pattern', pattern: 'solid', fgColor: { argb: BROWN } };
  const border = { top: { style: 'thin', color: { argb: 'FFD9D9D9' } }, bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } }, left: { style: 'thin', color: { argb: 'FFD9D9D9' } }, right: { style: 'thin', color: { argb: 'FFD9D9D9' } } };
  const headerRow = (ws, cells, r) => {
    const row = ws.getRow(r);
    cells.forEach((v, i) => {
      const c = row.getCell(i + 1);
      c.value = v; c.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = fillH; c.border = border; c.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
    });
    row.height = 24;
  };

  // ── Resumen ──
  const R = wb.addWorksheet('Resumen', { views: [{ showGridLines: false }] });
  R.columns = [{ width: 46 }, { width: 24 }, { width: 16 }, { width: 16 }, { width: 12 }];
  R.getCell('A1').value = 'Ficha de cliente · ' + titulo;
  R.getCell('A1').font = { name: 'Arial', size: 16, bold: true, color: { argb: BROWN } };
  R.getCell('A2').value = `Clase ${ficha.clase}${ficha.puesto ? ' · puesto #' + ficha.puesto : ''} · corte ${ficha.corte}`;
  R.getCell('A2').font = { name: 'Arial', size: 9, color: { argb: GREY } };
  if (ficha.nombre && ficha.nombre !== ficha.rs) { R.getCell('A3').value = ficha.rs; R.getCell('A3').font = { name: 'Arial', size: 9, color: { argb: GREY } }; }

  let r = 5;
  const sec = (ws, title) => { headerRow(ws, [title], r); r++; };
  const val = (label, value, money) => {
    const row = R.getRow(r);
    row.getCell(1).value = label; row.getCell(1).font = { name: 'Arial', size: 10, bold: true, color: { argb: GREY } };
    const c = row.getCell(2); c.value = value;
    if (money) c.numFmt = NUMFMT;
    c.font = { name: 'Arial', size: 10 };
    r++;
  };
  sec(R, 'Ventas');
  val('Últimos 12 meses', Math.round(ficha.v12), true);
  val('12 meses anteriores', Math.round(ficha.v0), true);
  val('Variación', ficha.v0 > 0 ? Math.round((ficha.v12 / ficha.v0 - 1) * 100) + '%' : 'cliente nuevo');
  val('Última compra', ficha.ultima);
  val('Días sin comprar', ficha.diasSinComprar);
  r++;

  sec(R, 'Análisis');
  ficha.analisis.forEach((line) => {
    const row = R.getRow(r); const c = row.getCell(1);
    c.value = line; c.font = { name: 'Arial', size: 9 }; c.alignment = { wrapText: true, vertical: 'top' };
    R.mergeCells(r, 1, r, 5); row.height = Math.max(16, Math.ceil(line.length / 90) * 14);
    r++;
  });
  r++;

  const twoColTable = (title, rows, difLabel) => {
    sec(R, title);
    headerRow(R, ['Producto', difLabel], r); r++;
    if (!rows.length) { R.getCell(r, 1).value = '(nada relevante)'; R.getCell(r, 1).font = { name: 'Arial', size: 9, color: { argb: GREY } }; r++; }
    rows.forEach((x) => {
      const row = R.getRow(r);
      row.getCell(1).value = x.producto; row.getCell(1).font = { name: 'Arial', size: 10 }; row.getCell(1).border = border;
      const c = row.getCell(2); c.value = Math.round(x.dif); c.numFmt = NUMFMT; c.border = border;
      c.font = { name: 'Arial', size: 10, color: { argb: x.dif < 0 ? 'FFC00000' : 'FF00803C' } };
      r++;
    });
    r++;
  };
  twoColTable('Lo que dejó de llevar', ficha.perdidos, 'Diferencia anual');
  twoColTable('Lo que creció', ficha.crecidos, 'Diferencia anual');

  sec(R, 'Lo que más compra (12m)');
  headerRow(R, ['Producto', 'Importe 12m'], r); r++;
  ficha.topProductos.forEach((x) => {
    const row = R.getRow(r);
    row.getCell(1).value = x.producto; row.getCell(1).font = { name: 'Arial', size: 10 }; row.getCell(1).border = border;
    const c = row.getCell(2); c.value = Math.round(x.importe); c.numFmt = NUMFMT; c.border = border; c.font = { name: 'Arial', size: 10 };
    r++;
  });

  // ── Compras por mes (12m vs año anterior) ──
  const CO = wb.addWorksheet('Compras por mes', { views: [{ showGridLines: false }] });
  CO.columns = [{ width: 14 }, { width: 18 }, { width: 18 }, { width: 12 }];
  headerRow(CO, ['Mes', 'Este período', 'Año anterior', 'Variación'], 1);
  ficha.meses.forEach((m, i) => {
    const row = CO.getRow(i + 2);
    row.getCell(1).value = fmtMes(m) + ' ' + m.slice(2, 4);
    const a = Math.round(ficha.mesActual[m] || 0), p = Math.round(ficha.mesPrev[m] || 0);
    row.getCell(2).value = a; row.getCell(2).numFmt = NUMFMT;
    row.getCell(3).value = p; row.getCell(3).numFmt = NUMFMT;
    row.getCell(4).value = p > 0 ? Math.round((a / p - 1) * 100) / 100 : null; row.getCell(4).numFmt = '0%';
    [1, 2, 3, 4].forEach((j) => { row.getCell(j).border = border; row.getCell(j).font = { name: 'Arial', size: 10 }; });
  });

  // ── Familias ──
  const FA = wb.addWorksheet('Familias', { views: [{ showGridLines: false }] });
  FA.columns = [{ width: 36 }, { width: 16 }, { width: 16 }, { width: 12 }];
  headerRow(FA, ['Familia', '12m', '12m ant.', 'Variación'], 1);
  (ficha.familias || []).forEach((f, i) => {
    const row = FA.getRow(i + 2);
    row.getCell(1).value = f.familia || '(sin familia)';
    row.getCell(2).value = Math.round(f.actual); row.getCell(2).numFmt = NUMFMT;
    row.getCell(3).value = Math.round(f.previo); row.getCell(3).numFmt = NUMFMT;
    row.getCell(4).value = f.previo > 0 ? Math.round((f.actual / f.previo - 1) * 100) / 100 : null; row.getCell(4).numFmt = '0%';
    [1, 2, 3, 4].forEach((j) => { row.getCell(j).border = border; row.getCell(j).font = { name: 'Arial', size: 10 }; });
  });

  // ── Notas de visita (plantilla en blanco) ──
  const NV = wb.addWorksheet('Notas de visita', { views: [{ showGridLines: false }] });
  NV.columns = [{ width: 22 }, { width: 18 }, { width: 20 }, { width: 55 }, { width: 40 }];
  NV.getCell('A1').value = 'Cliente y visitas · ' + titulo;
  NV.getCell('A1').font = { name: 'Arial', size: 14, bold: true, color: { argb: BROWN } };
  headerRow(NV, ['Fecha', 'Tipo (visita / llamada / WhatsApp)', 'Con quién', 'Qué se habló', 'Acuerdos / pedido'], 3);
  for (let i = 4; i < 24; i++) for (let j = 1; j <= 5; j++) {
    const c = NV.getRow(i).getCell(j); c.border = border; c.font = { name: 'Arial', size: 10 }; c.alignment = { wrapText: true, vertical: 'top' };
  }

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Ficha_' + titulo.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) + '.xlsx';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ── parse del informe Mercado (todo client-side) ──
function dateYMD(v) {
  if (v instanceof Date) return v.getFullYear() + '-' + two(v.getMonth() + 1) + '-' + two(v.getDate());
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (m) return m[1] + '-' + two(m[2]) + '-' + two(m[3]);
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (m) { let y = m[3]; if (y.length === 2) y = '20' + y; return y + '-' + two(m[2]) + '-' + two(m[1]); }
  return null;
}
function parseNum(v) {
  if (typeof v === 'number') return v;
  const n = parseFloat(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}
function median(arr) {
  if (!arr.length) return 0;
  const a = arr.slice().sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}
function parseInforme(arrayBuffer) {
  // El informe de ventas llega en dos formas según cómo lo exporte el ERP:
  //  • HTML de Mercado (Windows-1252): se decodifica a texto para no romper los
  //    acentos de las razones sociales (claves del ranking).
  //  • Excel real .xlsx (ZIP, magic "PK") o .xls viejo (OLE/CFB, magic "ÐÏ"):
  //    es binario y hay que leerlo como array; si se decodificaba como texto,
  //    SheetJS intentaba descomprimir el ZIP corrupto y tiraba "Bad compressed
  //    size" (error críptico que veía el usuario al subir un .xlsx).
  const bytes = new Uint8Array(arrayBuffer);
  const esBinario =
    (bytes[0] === 0x50 && bytes[1] === 0x4b) ||   // PK → .xlsx
    (bytes[0] === 0xd0 && bytes[1] === 0xcf);     // ÐÏ → .xls
  let wb;
  try {
    wb = esBinario
      ? XLSX.read(arrayBuffer, { type: 'array', cellDates: true })
      : XLSX.read(new TextDecoder('windows-1252').decode(arrayBuffer), { type: 'string', cellDates: true });
  } catch {
    throw new Error('No pudimos leer el archivo. Subí el informe de ventas del ERP (Excel .xls o .xlsx, o el export HTML de Mercado).');
  }
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw new Error('El archivo no tiene ninguna hoja de datos.');
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

  let hdr = aoa.findIndex((r, i) => i < 15 && typeof r[0] === 'string' && r[0].trim().toLowerCase().startsWith('fecha'));
  if (hdr < 0) hdr = 3;
  const body = aoa.slice(hdr + 1);

  // Corrección x1.000.000: algunos exports traían los importes en "micro-unidades"
  // (enteros escalados x1e6). Se detecta SOLO por la columna de plata (importe r[5]):
  // una línea real ronda miles de $ (mediana ~2k, máx <1M); si la mediana supera
  // 100 millones, el archivo está escalado y hay que dividir.
  // OJO: NO mirar el código de producto (r[7]) ni la cantidad — los códigos son
  // números grandes por naturaleza (p.ej. 4.5M) y no dicen nada del monto; mirarlos
  // prendía el fix por error y aplastaba las ventas reales a $0 en el ranking.
  const imps = [];
  for (const r of body) {
    const i = parseNum(r[5]);
    if (Number.isFinite(i)) imps.push(Math.abs(i));
  }
  const fix = median(imps) > 1e8;

  const rows = [];
  for (const r of body) {
    const fecha = dateYMD(r[0]);
    const rs = String(r[1] || '').trim();
    const producto = String(r[3] || '').trim();
    if (!fecha || !rs || !producto) continue;
    let cant = parseNum(r[4]), imp = parseNum(r[5]);
    if (!Number.isFinite(cant)) cant = 0;
    if (!Number.isFinite(imp)) imp = 0;
    if (fix) { cant /= 1e6; imp /= 1e6; }
    rows.push({
      fecha,
      rs,
      nombre: String(r[2] || '').trim(),
      producto,
      familia: String(r[6] || '').trim(),
      cantidad: -cant,                         // en Mercado la venta es negativa
      importe: imp,
      codigo: r[7] != null && r[7] !== '' ? String(Math.round(parseNum(r[7]) / (fix ? 1e6 : 1))) : '',
    });
  }
  return rows;
}

// Hallazgos "con acción" derivados del overview (0 costo de LLM: todo del SQL que
// ya devolvió /api/sales-analytics). Priorizados: primero lo que hace perder plata.
function buildHallazgos(overview, ranking, kpi) {
  const out = [];
  const plural = (n) => (n > 1 ? 's' : '');

  // 1) Dejaron de comprar — recuperables (lo más urgente).
  const perdidos = ranking.filter(KPI_DEF.perdidos.pred);
  if (perdidos.length) {
    const val = perdidos.reduce((s, x) => s + (x.ventas0 || 0), 0);
    out.push({
      key: 'perdidos', tone: 'alert',
      titulo: `${perdidos.length} cliente${plural(perdidos.length)} dejaron de comprar`,
      sub: `Compraban ${fmtMoney(val)} en el período anterior y ahora no compraron nada. Entrá a cada uno y mirá qué dejó de llevar.`,
      cta: 'Ver quiénes son', filtro: 'perdidos',
    });
  }

  // 2) Clientes grandes (A/B) cayendo — plata en riesgo.
  const decr = ranking.filter((x) => (x.clase === 'A' || x.clase === 'B') && KPI_DEF.decrecen.pred(x));
  if (decr.length) {
    const val = decr.reduce((s, x) => s + Math.max(0, (x.ventas0 || 0) - (x.ventas12 || 0)), 0);
    out.push({
      key: 'decrecen', tone: 'warn',
      titulo: `${decr.length} cliente${plural(decr.length)} importante${plural(decr.length)} cayendo`,
      sub: `Clase A/B comprando menos — ${fmtMoney(val)} menos que el período anterior. Contactalos antes de perderlos.`,
      cta: 'Ver clientes', filtro: 'decrecen',
    });
  }

  // 3) Familia que más cae (−10%+).
  if (overview.familias?.length) {
    const fam = overview.familias
      .filter((f) => f.previo > 0 && f.actual < f.previo * 0.9)
      .map((f) => ({ ...f, caida: f.previo - f.actual }))
      .sort((a, b) => b.caida - a.caida)[0];
    if (fam && fam.caida > 0) {
      const pct = Math.round((fam.actual / fam.previo - 1) * 100);
      out.push({
        key: 'familia', tone: 'warn',
        titulo: `${fam.familia || 'Una familia'} cae ${pct}%`,
        sub: `${fmtMoney(fam.caida)} menos que el período anterior. Revisá precio, stock o si un competidor te la está comiendo.`,
        cta: null,
      });
    }
  }

  // 4) Nuevos — afianzarlos.
  if (kpi.nuevos > 0) {
    out.push({
      key: 'nuevos', tone: 'good',
      titulo: `${kpi.nuevos} cliente${plural(kpi.nuevos)} nuevo${plural(kpi.nuevos)}`,
      sub: 'Empezaron a comprar este período. Reforzá el vínculo para que repitan.',
      cta: 'Ver nuevos', filtro: 'nuevos',
    });
  }

  // 5) Creciendo — momento de ofrecerles más.
  if (kpi.crecen > 0) {
    out.push({
      key: 'crecen', tone: 'good',
      titulo: `${kpi.crecen} cliente${plural(kpi.crecen)} creciendo`,
      sub: 'Compran 10%+ que antes. Buen momento para ofrecerles más surtido.',
      cta: 'Ver clientes', filtro: 'crecen',
    });
  }

  return out;
}

// Números que se le mandan a la IA para que redacte el resumen (todo del overview
// que ya está en pantalla). Se usa también como clave de caché: mismo snapshot =
// no se re-llama a la IA.
function buildResumen(overview, ranking, kpi) {
  const perdidos = ranking.filter(KPI_DEF.perdidos.pred);
  const fam = (overview.familias || [])
    .filter((f) => f.previo > 0 && f.actual < f.previo * 0.9)
    .map((f) => ({ familia: f.familia || '(sin familia)', pct: (f.actual / f.previo - 1) * 100, caida: f.previo - f.actual }))
    .sort((a, b) => b.caida - a.caida)[0] || null;
  const top = ranking[0] || null;
  return {
    corte: overview.corte,
    ventana: overview.ventana || 'últimos 12 meses',
    ventas12: Math.round(kpi.ventas12 || 0),
    ventas0: Math.round(kpi.ventas0 || 0),
    deltaPct: kpi.ventas0 > 0 ? Math.round((kpi.ventas12 - kpi.ventas0) / kpi.ventas0 * 100) : null,
    totalClientes: overview.totalClientes,
    activos: ranking.filter((x) => x.ventas12 > 0).length,
    crecen: kpi.crecen, decrecen: kpi.decrecen, perdidos: kpi.perdidos, nuevos: kpi.nuevos,
    perdidosVal: Math.round(perdidos.reduce((s, x) => s + (x.ventas0 || 0), 0)),
    topFamiliaCaida: fam ? { familia: fam.familia, pct: Math.round(fam.pct), caida: Math.round(fam.caida) } : null,
    topCliente: top ? { nombre: top.nombre || top.rs, ventas12: Math.round(top.ventas12 || 0) } : null,
  };
}

// Clientes del hallazgo (del ranking que el panel ya tiene), ordenados por
// relevancia para "resolver a fondo". Se le pasan a la IA junto al detalle del #1.
function clientesDeHallazgo(tipo, ranking) {
  let list = [];
  if (tipo === 'perdidos') list = ranking.filter(KPI_DEF.perdidos.pred).sort((a, b) => b.ventas0 - a.ventas0);
  else if (tipo === 'decrecen') list = ranking.filter((x) => (x.clase === 'A' || x.clase === 'B') && KPI_DEF.decrecen.pred(x)).sort((a, b) => (b.ventas0 - b.ventas12) - (a.ventas0 - a.ventas12));
  else if (tipo === 'nuevos') list = ranking.filter(KPI_DEF.nuevos.pred).sort((a, b) => b.ventas12 - a.ventas12);
  else if (tipo === 'crecen') list = ranking.filter(KPI_DEF.crecen.pred).sort((a, b) => (b.ventas12 - b.ventas0) - (a.ventas12 - a.ventas0));
  return list.slice(0, 8).map((x) => ({ nombre: x.nombre || x.rs, rs: x.rs, ventas12: Math.round(x.ventas12 || 0), ventas0: Math.round(x.ventas0 || 0) }));
}

export default function SalesInsights({ isAdmin, page }) {
  // Arranca con lo último guardado (si hay) → la pestaña abre con datos al instante.
  const [status, setStatus] = useState(() => cacheRead().status || undefined);   // undefined=cargando, null=sin datos, obj=con datos
  const [overview, setOverview] = useState(() => (cacheRead().overviews || {})[ovKey('', '', '12m', '')] || null);
  const [loadErr, setLoadErr] = useState(false);       // el último refresco falló (se muestra lo guardado)
  const [open, setOpen] = useState(!!page);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState('');
  const [err, setErr] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [filtroClase, setFiltroClase] = useState('');
  const [busq, setBusq] = useState('');                // buscador de clientes
  const [filtroKpi, setFiltroKpi] = useState('');       // '' | activos | crecen | decrecen | perdidos | nuevos
  const [canal, setCanal] = useState('');              // '' = todos · 'mercado' · 'portal'
  const [corte, setCorte] = useState('');              // '' = último mes completo
  const [rango, setRango] = useState('12m');           // 12m · 6m · 3m · ytd
  const [vendedor, setVendedor] = useState('');        // '' = toda la compañía · email · 'sin-asignar'
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [ficha, setFicha] = useState(null);           // detalle de cliente abierto
  const [fichaLoading, setFichaLoading] = useState(false);
  const [reading, setReading] = useState('');          // resumen en texto (IA)
  const [readingLoading, setReadingLoading] = useState(false);
  const [resolver, setResolver] = useState(null);      // "resolver a fondo" de un hallazgo
  const fileRef = useRef(null);
  const rankingRef = useRef(null);

  const abrirFicha = useCallback(async (rs) => {
    setFicha(null); setFichaLoading(true);
    try {
      const qs = new URLSearchParams({ action: 'ficha', rs });
      if (canal) qs.set('canal', canal);
      if (corte) qs.set('corte', corte);
      const r = await fetch('/api/sales-analytics?' + qs.toString(), { headers: getAuthHeaders() });
      if (r.ok) setFicha(await r.json());
    } catch { /* noop */ } finally { setFichaLoading(false); }
  }, [canal, corte]);

  // "Resolver a fondo": la IA arma un plan de acción + un WhatsApp para el grupo
  // del hallazgo. Reusa el ranking (ya en memoria) y la ficha del #1 (endpoint
  // existente); cachea por snapshot. Degradación suave si la IA no responde.
  const abrirResolver = useCallback(async (h, ov) => {
    const clientes = clientesDeHallazgo(h.key, ov.ranking || []);
    setResolver({ tipo: h.key, titulo: h.titulo, loading: true, clientes });
    const snapKey = 'pazque-action-v1-' + JSON.stringify({ t: h.key, c: corte, ca: canal, r: rango, v: vendedor, n: clientes.map((x) => x.rs) });
    try {
      const cached = localStorage.getItem(snapKey);
      if (cached) { const d = JSON.parse(cached); setResolver({ tipo: h.key, titulo: h.titulo, loading: false, clientes, plan: d.plan, mensaje: d.mensaje }); return; }
    } catch { /* private mode */ }
    // Detalle del cliente #1 (qué dejó de llevar / qué más compra) para concretar.
    let top = null;
    try {
      if (clientes[0]) {
        const qs = new URLSearchParams({ action: 'ficha', rs: clientes[0].rs });
        if (canal) qs.set('canal', canal);
        if (corte) qs.set('corte', corte);
        const rf = await fetch('/api/sales-analytics?' + qs.toString(), { headers: getAuthHeaders() });
        if (rf.ok) { const f = await rf.json(); top = { nombre: f.nombre || f.rs, perdidos: f.perdidos, top: f.topProductos, analisis: f.analisis }; }
      }
    } catch { /* sin ficha → la IA trabaja con los números del grupo igual */ }
    try {
      const r = await fetch('/api/sales-action', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ tipo: h.key, ventana: ov.ventana, clientes, top }),
      });
      const d = r.ok ? await r.json() : null;
      if (d && Array.isArray(d.plan)) {
        setResolver({ tipo: h.key, titulo: h.titulo, loading: false, clientes, plan: d.plan, mensaje: d.mensaje || '' });
        try { localStorage.setItem(snapKey, JSON.stringify({ plan: d.plan, mensaje: d.mensaje || '' })); } catch { /* noop */ }
      } else {
        setResolver({ tipo: h.key, titulo: h.titulo, loading: false, clientes, error: true });
      }
    } catch { setResolver({ tipo: h.key, titulo: h.titulo, loading: false, clientes, error: true }); }
  }, [canal, corte, rango, vendedor]);

  const loadStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/sales-analytics?action=status', { headers: getAuthHeaders() });
      // Si falla, NO borramos lo que ya se ve: queda lo último y se avisa.
      if (!r.ok) { setStatus(prev => prev || null); setLoadErr(true); return; }
      const d = await r.json();
      const st = d.lines > 0 ? d : null;
      setStatus(st);
      if (st) cacheWrite({ status: st }); else cacheClear();
    } catch { setStatus(prev => prev || null); setLoadErr(true); }
  }, []);

  const loadOverview = useCallback(async (canalArg = '', corteArg = '', rangoArg = '12m', vendedorArg = '') => {
    setOverviewLoading(true);
    const key = ovKey(canalArg, corteArg, rangoArg, vendedorArg);
    // Lo último guardado para ESTE filtro se pinta ya; el server refresca por detrás.
    const guardado = (cacheRead().overviews || {})[key];
    if (guardado) setOverview(guardado);
    try {
      const qs = new URLSearchParams({ action: 'overview' });
      if (canalArg) qs.set('canal', canalArg);
      if (corteArg) qs.set('corte', corteArg);
      if (rangoArg && rangoArg !== '12m') qs.set('rango', rangoArg);
      if (vendedorArg) qs.set('vendedor', vendedorArg);
      const r = await fetch('/api/sales-analytics?' + qs.toString(), { headers: getAuthHeaders() });
      if (!r.ok) { setLoadErr(true); return; }
      const d = await r.json();
      setLoadErr(false);
      setOverview(d.empty ? null : d);
      if (!d.empty) {
        // Guardamos solo los últimos filtros vistos (tope 6) para no llenar el navegador.
        const prev = Object.entries(cacheRead().overviews || {}).filter(([k]) => k !== key).slice(-5);
        cacheWrite({ overviews: Object.fromEntries([...prev, [key, d]]) });
      }
    } catch { setLoadErr(true); } finally { setOverviewLoading(false); }
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);
  // Depende de SI hay datos (no del objeto status): así el refresco del status no
  // dispara una segunda bajada del resumen cuando ya arrancamos con lo guardado.
  const hayDatos = !!(status && status.lines > 0);
  useEffect(() => { if (hayDatos && (open || page)) loadOverview(canal, corte, rango, vendedor); }, [hayDatos, open, page, canal, corte, rango, vendedor, loadOverview]);

  // Resumen en texto (IA): cuando hay overview, lo redacta el server a partir de
  // los números que YA tenemos. Se cachea por snapshot de datos en localStorage →
  // mismo período/cifras no re-llama a la IA (costo acotado). Degradación suave:
  // si falla o no hay key, no se muestra el bloque.
  useEffect(() => {
    if (!overview || !(open || page)) { setReading(''); return; }
    const kpiL = overview.kpi, rankL = overview.ranking || [];
    const resumen = buildResumen(overview, rankL, kpiL);
    const key = 'pazque-reading-v1-' + JSON.stringify(resumen);
    let cached = null;
    try { cached = localStorage.getItem(key); } catch { /* private mode */ }
    if (cached) { setReading(cached); setReadingLoading(false); return; }
    let cancelled = false;
    setReading(''); setReadingLoading(true);
    (async () => {
      try {
        const r = await fetch('/api/sales-reading', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ resumen }),
        });
        const d = r.ok ? await r.json() : null;
        if (cancelled) return;
        const texto = d?.texto || '';
        setReading(texto);
        if (texto) { try { localStorage.setItem(key, texto); } catch { /* noop */ } }
      } catch { if (!cancelled) setReading(''); }
      finally { if (!cancelled) setReadingLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [overview, open, page]);

  async function onFile(e) {
    const file = e.target.files?.[0];
    if (file) { if (fileRef.current) fileRef.current.value = ''; }
    if (!file) return;
    setErr(''); setBusy(true); setProg('Leyendo archivo…');
    try {
      const buf = await file.arrayBuffer();
      const rows = parseInforme(buf);
      if (!rows.length) throw new Error('No se encontraron líneas de ventas en el archivo.');

      const batchId = (crypto.randomUUID && crypto.randomUUID()) ||
        'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });

      const total = rows.length;
      let sent = 0;
      for (let i = 0; i < total; i += CHUNK) {
        const chunk = rows.slice(i, i + CHUNK);
        const isLast = i + CHUNK >= total;
        setProg(`Subiendo ${Math.min(i + chunk.length, total).toLocaleString('es-UY')} de ${total.toLocaleString('es-UY')} líneas…`);
        const r = await fetch('/api/sales-import', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            batch_id: batchId,
            rows: chunk.map((x) => ({
              fecha: x.fecha, rs: x.rs, nombre: x.nombre, producto: x.producto,
              familia: x.familia, cantidad: x.cantidad, importe: x.importe, codigo: x.codigo,
            })),
            commit: isLast,
          }),
        });
        if (!r.ok) {
          const t = await r.json().catch(() => ({}));
          throw new Error(t.error || `Error al subir (${r.status})`);
        }
        const d = await r.json();
        sent += d.inserted || 0;
      }
      setProg('Procesando…');
      cacheClear();                      // informe nuevo → lo guardado ya no vale
      setOverview(null);
      setCanal(''); setCorte(''); setFiltroKpi('');   // informe nuevo → vista completa por defecto
      await loadStatus();
      setOpen(true);                     // el efecto recarga el overview
      setProg(`Listo: ${sent.toLocaleString('es-UY')} líneas importadas.`);
      setTimeout(() => setProg(''), 4000);
    } catch (e2) {
      setErr(e2.message || 'No se pudo importar el informe.');
      setProg('');
    } finally {
      setBusy(false);
    }
  }

  if (status === undefined) return null;   // primer render, sin parpadeo

  const kpi = overview?.kpi;
  const ranking = overview?.ranking || [];
  const activosCount = ranking.filter((x) => x.ventas12 > 0).length;
  // Buscador: por nombre o razón social, sin importar mayúsculas ni tildes. Busca en
  // TODA la cartera (ignora clase/KPI) y muestra hasta 8 coincidencias; tocar una
  // abre la ficha del cliente.
  const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const busqN = norm(busq).trim();
  const busqPalabras = busqN ? busqN.split(/\s+/) : [];
  const busqHits = busqPalabras.length
    ? ranking.filter((x) => { const h = norm((x.nombre || '') + ' ' + x.rs); return busqPalabras.every((w) => h.includes(w)); })
    : [];
  const rankFiltered = ranking.filter((x) =>
    (!filtroClase || x.clase === filtroClase) &&
    (!filtroKpi || KPI_DEF[filtroKpi].pred(x)));
  // "Dejaron de comprar" tienen ventas12=0 → el orden por ventas12 no dice nada.
  // Los ordenamos por lo que compraban antes (mayor primero): primero el grande.
  if (filtroKpi === 'perdidos') rankFiltered.sort((a, b) => b.ventas0 - a.ventas0);
  // Si filtramos por un KPI, mostramos TODOS los clientes de ese bucket (el punto
  // es ver quiénes son); si no, el top 12 con botón "ver más".
  const rankShown = (showAll || filtroKpi) ? rankFiltered : rankFiltered.slice(0, 12);
  const maxMes = overview ? Math.max(1, ...overview.meses.map((m) => Math.max(overview.mesActual[m] || 0, overview.mesPrev[m] || 0))) : 1;
  const isOpen = page || open;                                   // en pestaña siempre abierto
  const hallazgos = overview ? buildHallazgos(overview, ranking, kpi) : [];
  const winShort = ({ '12m': '12m', '6m': '6m', '3m': '3m', ytd: 'año' })[overview?.rango] || '12m';

  // Clickear una tarjeta filtra el ranking al bucket correspondiente y baja la
  // vista a la tabla → el dueño ve QUIÉNES son esos clientes (y entra a la ficha).
  const verKpi = (key) => {
    setFiltroKpi((prev) => {
      const next = prev === key ? '' : key;
      if (next) setTimeout(() => rankingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      return next;
    });
    setFiltroClase('');
    setShowAll(false);
  };
  const card = (key, label, value, color, sub) => {
    const active = filtroKpi === key;
    const n = typeof value === 'number' ? value : 0;
    return (
      <div onClick={() => n > 0 && verKpi(key)}
        style={{ background: active ? '#f8faf5' : '#fff', borderRadius: 10, padding: '14px 16px',
          border: '1px solid ' + (active ? G : '#f0f0ef'), cursor: n > 0 ? 'pointer' : 'default',
          transition: 'border-color .12s' }}
        onMouseEnter={(e) => { if (n > 0 && !active) e.currentTarget.style.borderColor = '#d6d6d4'; }}
        onMouseLeave={(e) => { if (!active) e.currentTarget.style.borderColor = '#f0f0ef'; }}>
        <div style={{ fontSize: 11, fontWeight: 700, color, marginBottom: 4 }}>{label}</div>
        <div style={{ fontSize: 24, fontWeight: 800, color: '#1a1a1a' }}>{value}</div>
        {sub && <div style={{ fontSize: 11, color: '#9a9a98', marginTop: 2 }}>{sub}</div>}
        {n > 0 && <div style={{ fontSize: 11, fontWeight: 600, color: active ? G : '#c0c0be', marginTop: 6 }}>{active ? '✓ viendo abajo' : 'ver clientes ›'}</div>}
      </div>
    );
  };

  return (
    <div style={{ marginTop: page ? 0 : 24, background: '#fff', borderRadius: 12, padding: page ? '22px 24px' : 20, boxShadow: '0 1px 4px rgba(0,0,0,.06)' }}>
      <div style={{ display: 'flex', alignItems: page ? 'flex-start' : 'center', gap: 10, flexWrap: 'wrap' }}>
        {page ? (
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontFamily: 'Playfair Display,serif', fontSize: 22, color: '#1a1a18' }}>Inteligencia de negocio</div>
            <div style={{ fontSize: 12.5, color: '#9a9a98', marginTop: 3 }}>
              {status
                ? `${status.clientes} clientes · ${status.lines.toLocaleString('es-UY')} líneas de venta · tocá una tarjeta o fila para ver el detalle`
                : 'Todavía no hay datos de ventas cargados'}
            </div>
          </div>
        ) : (
        <button onClick={() => setOpen((o) => !o)}
          style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left', flex: 1 }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={G} strokeWidth="2" strokeLinecap="round"><path d="M3 3v18h18" /><path d="m19 9-5 5-4-4-3 3" /></svg>
          <span style={{ fontFamily: 'Inter,sans-serif', fontSize: 13, fontWeight: 600, color: '#1a1a18' }}>
            Inteligencia de clientes
            {status
              ? <span style={{ marginLeft: 8, fontSize: 11, color: '#9a9a98' }}>{status.clientes} clientes · {status.lines.toLocaleString('es-UY')} líneas</span>
              : <span style={{ marginLeft: 8, fontSize: 11, color: '#9a9a98' }}>sin datos cargados</span>}
          </span>
          <span style={{ fontSize: 11, color: '#9ca3af' }}>{open ? '▲' : '▼'}</span>
        </button>
        )}
        {isAdmin && (
          <>
            <input ref={fileRef} type="file" accept=".xls,.xlsx,.htm,.html" onChange={onFile} style={{ display: 'none' }} />
            <button disabled={busy} onClick={() => fileRef.current?.click()}
              style={{ background: status ? '#fff' : G, color: status ? G : '#fff', border: `1px solid ${G}`, padding: '7px 14px', borderRadius: 8, cursor: busy ? 'wait' : 'pointer', fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap' }}>
              {busy ? '⏳ Importando…' : status ? '↻ Actualizar historial' : '↑ Importar historial ERP'}
            </button>
          </>
        )}
      </div>

      {prog && <div style={{ marginTop: 12, fontSize: 12, color: G }}>{prog}</div>}
      {err && <div style={{ marginTop: 12, fontSize: 12, color: '#dc2626', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '8px 12px' }}>{err}</div>}

      {isOpen && !status && !busy && (
        <div style={{ marginTop: 16, textAlign: 'center', padding: '28px 20px', color: '#6b7280', fontSize: 13 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Todavía no hay datos de ventas</div>
          Se arma solo con los <b>pedidos del portal</b>: a medida que tus clientes compran, vas viendo
          el ranking ABC de la cartera, quién crece, quién dejó de comprar y las ventas mes a mes.<br />
          <span style={{ fontSize: 12, color: '#9a9a98' }}>
            ¿Ya tenés historial en un ERP? Si bajás el informe <b>“Movimiento de productos”</b> lo sumás
            de una (opcional).
          </span>
        </div>
      )}

      {isOpen && status && (
        <div style={{ marginTop: 16, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 4 }}>
            {[['12m', '12 meses'], ['6m', '6 meses'], ['3m', '3 meses'], ['ytd', 'Este año']].map(([v, lbl]) => (
              <button key={v} onClick={() => { setRango(v); setFiltroKpi(''); setShowAll(false); }}
                style={{ fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 20, cursor: 'pointer', border: '1px solid ' + (rango === v ? G : '#e5e7eb'), background: rango === v ? G : '#fff', color: rango === v ? '#fff' : '#6b7280' }}>
                {lbl}
              </button>
            ))}
          </div>
          {status.canales?.portal > 0 && (
            <div style={{ display: 'flex', gap: 4 }}>
              {[['', 'Todos'], ['mercado', 'Mercado'], ['portal', 'Portal']].map(([v, lbl]) => (
                <button key={v || 'all'} onClick={() => { setCanal(v); setFiltroKpi(''); setShowAll(false); }}
                  style={{ fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 20, cursor: 'pointer', border: '1px solid ' + (canal === v ? G : '#e5e7eb'), background: canal === v ? G : '#fff', color: canal === v ? '#fff' : '#6b7280' }}>
                  {lbl}
                </button>
              ))}
            </div>
          )}
          {status.vendedores?.length > 0 && (
            <label style={{ fontSize: 12, color: '#6b7280', display: 'flex', alignItems: 'center', gap: 6 }}>
              Vendedor
              <select value={vendedor} onChange={(e) => { setVendedor(e.target.value); setFiltroKpi(''); setShowAll(false); }}
                style={{ fontSize: 12, padding: '4px 8px', borderRadius: 8, border: '1px solid #e5e7eb', background: '#fff', color: '#374151', cursor: 'pointer' }}>
                <option value="">Toda la compañía</option>
                {status.vendedores.map((v) => <option key={v.id} value={v.id}>{v.label} · {v.nClientes}</option>)}
                {status.sinAsignar > 0 && <option value="sin-asignar">Sin asignar · {status.sinAsignar}</option>}
              </select>
            </label>
          )}
          {(() => {
            const opts = monthEndOptions(status.desde, status.hasta);
            return opts.length > 1 ? (
              <label style={{ fontSize: 12, color: '#6b7280', display: 'flex', alignItems: 'center', gap: 6 }}>
                Período hasta
                <select value={corte} onChange={(e) => { setCorte(e.target.value); setFiltroKpi(''); setShowAll(false); }}
                  style={{ fontSize: 12, padding: '4px 8px', borderRadius: 8, border: '1px solid #e5e7eb', background: '#fff', color: '#374151', cursor: 'pointer' }}>
                  <option value="">Último mes completo</option>
                  {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
            ) : null;
          })()}
          {overviewLoading && <span style={{ fontSize: 11, color: '#9a9a98' }}>actualizando…</span>}
          {!overviewLoading && loadErr && overview && (
            <span style={{ fontSize: 11, color: '#b45309' }}>
              No se pudo actualizar; ves lo último cargado.{' '}
              <button type="button" onClick={() => { setLoadErr(false); loadStatus(); loadOverview(canal, corte, rango, vendedor); }}
                style={{ background: 'none', border: 'none', padding: 0, color: '#b45309', textDecoration: 'underline', cursor: 'pointer', fontSize: 11 }}>Reintentar</button>
            </span>
          )}
        </div>
      )}

      {isOpen && status && overview && (
        <div style={{ position: 'relative', marginTop: 12, maxWidth: 420 }}>
          <input type="search" value={busq} onChange={(e) => setBusq(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setBusq('');
              if (e.key === 'Enter' && busqHits.length) { abrirFicha(busqHits[0].rs); setBusq(''); }
            }}
            placeholder="Buscar un cliente…" aria-label="Buscar un cliente"
            style={{ width: '100%', boxSizing: 'border-box', fontSize: 13, padding: '8px 12px', borderRadius: 10, border: '1px solid #e5e7eb', background: '#fff', color: '#1a1a1a', outline: 'none' }} />
          {busqN && (
            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.10)', zIndex: 20, overflow: 'hidden' }}>
              {busqHits.slice(0, 8).map((x) => {
                const delta = x.ventas0 > 0 ? ((x.ventas12 - x.ventas0) / x.ventas0) * 100 : null;
                const col = delta == null ? '#9a9a98' : delta >= 0 ? '#059669' : '#dc2626';
                return (
                  <button type="button" key={x.rs} onClick={() => { abrirFicha(x.rs); setBusq(''); }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = '#fafafa'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = '#fff'; }}
                    style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '8px 12px', background: '#fff', border: 'none', borderTop: '1px solid #f4f4f2', cursor: 'pointer', fontSize: 12 }}>
                    <span style={{ background: CLASE_COLOR[x.clase] || '#9ca3af', color: '#fff', fontSize: 10, fontWeight: 800, padding: '2px 7px', borderRadius: 10 }}>{x.clase}</span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontWeight: 600, color: '#1a1a1a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.nombre || x.rs}</span>
                      <span style={{ display: 'block', fontSize: 10, color: '#9a9a98' }}>Puesto {x.puesto} · {fmtMoney(x.ventas12)}</span>
                    </span>
                    <span style={{ fontWeight: 700, color: col }}>{delta == null ? (x.ventas12 > 0 ? 'nuevo' : '—') : (delta >= 0 ? '+' : '') + delta.toFixed(0) + '%'}</span>
                  </button>
                );
              })}
              {busqHits.length === 0 && (
                <div style={{ padding: '10px 12px', fontSize: 12, color: '#9a9a98' }}>Ningún cliente coincide con “{busq.trim()}”.</div>
              )}
              {busqHits.length > 8 && (
                <div style={{ padding: '7px 12px', fontSize: 11, color: '#9a9a98', borderTop: '1px solid #f4f4f2' }}>{busqHits.length - 8} más · seguí escribiendo para afinar</div>
              )}
            </div>
          )}
        </div>
      )}

      {isOpen && status && !overview && overviewLoading && (
        <div style={{ marginTop: 16, textAlign: 'center', color: '#9a9a98', fontSize: 13, padding: 20 }}>
          Cargando tus ventas…
        </div>
      )}

      {isOpen && status && !overview && !overviewLoading && (
        <div style={{ marginTop: 16, textAlign: 'center', color: '#9a9a98', fontSize: 13, padding: 20 }}>
          {loadErr ? (
            <>
              No se pudieron cargar las ventas. Tus datos siguen guardados.{' '}
              <button type="button" onClick={() => { setLoadErr(false); loadStatus(); loadOverview(canal, corte, rango, vendedor); }}
                style={{ background: 'none', border: 'none', padding: 0, color: G, textDecoration: 'underline', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Reintentar</button>
            </>
          ) : 'Sin datos de ventas para este filtro.'}
        </div>
      )}

      {isOpen && status && overview && (
        <div style={{ marginTop: 14 }}>
          {/* Resumen del período en lenguaje natural (IA, cacheado por snapshot) */}
          {(reading || readingLoading) && (
            <div style={{ marginBottom: 18, background: '#f8faf5', border: '1px solid #e3edd8', borderRadius: 10, padding: '14px 16px' }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, color: G, letterSpacing: '.4px', marginBottom: 7, display: 'flex', alignItems: 'center', gap: 6 }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={G} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3a6 6 0 0 0-6 6c0 2 1 3 2 4.5.5.8.5 1.5.5 2.5h7c0-1 0-1.7.5-2.5C17 12 18 11 18 9a6 6 0 0 0-6-6Z" /><path d="M9 21h6" /></svg>
                RESUMEN DEL PERÍODO
              </div>
              {readingLoading && !reading
                ? <div style={{ fontSize: 13, color: '#9a9a98' }}>Leyendo los números…</div>
                : <div style={{ fontSize: 13.5, color: '#374151', lineHeight: 1.55 }}>{reading}</div>}
              {reading && <div style={{ fontSize: 10.5, color: '#b7c3ad', marginTop: 8 }}>Generado por Pazque AI a partir de tus datos</div>}
            </div>
          )}

          {/* Para esta semana — hallazgos con acción (derivados del overview, sin LLM) */}
          {hallazgos.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#374151', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={G} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" /></svg>
                Para esta semana
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 10 }}>
                {hallazgos.slice(0, 4).map((h) => {
                  const c = TONE[h.tone];
                  return (
                    <div key={h.key} style={{ border: `1px solid ${c.bd}`, background: c.bg, borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: c.fg }}>{h.titulo}</div>
                      <div style={{ fontSize: 12, color: '#6b7280', lineHeight: 1.45, flex: 1 }}>{h.sub}</div>
                      {h.filtro && (
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                          <button onClick={() => verKpi(h.filtro)}
                            style={{ background: '#fff', border: `1px solid ${c.bd}`, color: c.fg, fontSize: 11, fontWeight: 700, padding: '5px 11px', borderRadius: 8, cursor: 'pointer' }}>
                            {h.cta} ›
                          </button>
                          <button onClick={() => abrirResolver(h, overview)}
                            style={{ background: c.fg, border: `1px solid ${c.fg}`, color: '#fff', fontSize: 11, fontWeight: 700, padding: '5px 11px', borderRadius: 8, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5 }}>
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" /></svg>
                            ¿Qué hago?
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* KPIs */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 12, marginBottom: 18 }}>
            {card('activos', `Clientes activos (${winShort})`, activosCount, '#374151', `${overview.totalClientes} en total`)}
            {card('crecen', 'Creciendo', kpi.crecen, '#059669', 'vs período anterior')}
            {card('decrecen', 'Decreciendo', kpi.decrecen, '#d97706', 'vs período anterior')}
            {card('perdidos', 'Dejaron de comprar', kpi.perdidos, '#dc2626', 'compraban y pararon')}
            {card('nuevos', 'Nuevos', kpi.nuevos, G, 'empezaron este período')}
          </div>

          {/* Ventas 12m vs 12m anteriores */}
          <div style={{ display: 'flex', gap: 16, alignItems: 'baseline', marginBottom: 18, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 11, color: '#9a9a98', fontWeight: 600 }}>{('VENTAS ' + (overview.ventana || 'últimos 12 meses')).toUpperCase()}</div>
              <div style={{ fontSize: 26, fontWeight: 800, color: '#1a1a1a' }}>{fmtMoney(kpi.ventas12)}</div>
            </div>
            {(() => {
              const delta = kpi.ventas0 > 0 ? ((kpi.ventas12 - kpi.ventas0) / kpi.ventas0) * 100 : null;
              const col = delta == null ? '#9a9a98' : delta >= 0 ? '#059669' : '#dc2626';
              return (
                <div>
                  <div style={{ fontSize: 11, color: '#9a9a98', fontWeight: 600 }}>PERÍODO ANTERIOR: {fmtMoney(kpi.ventas0)}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: col }}>
                    {delta == null ? '—' : (delta >= 0 ? '▲ +' : '▼ ') + delta.toFixed(1) + '%'}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Ventas mensuales (barras) */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 8 }}>Ventas mensuales <span style={{ fontWeight: 400, color: '#9a9a98' }}>(verde = este período · gris = año anterior)</span></div>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 110 }}>
              {overview.meses.map((m) => {
                const a = overview.mesActual[m] || 0, p = overview.mesPrev[m] || 0;
                return (
                  <div key={m} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
                    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 1, height: 90, width: '100%', justifyContent: 'center' }}>
                      <div title={'Año anterior: ' + fmtMoney(p)} style={{ width: '42%', height: (p / maxMes * 90) + 'px', background: '#e5e7eb', borderRadius: '2px 2px 0 0' }} />
                      <div title={'Este período: ' + fmtMoney(a)} style={{ width: '42%', height: (a / maxMes * 90) + 'px', background: G, borderRadius: '2px 2px 0 0' }} />
                    </div>
                    <div style={{ fontSize: 9, color: '#9a9a98' }}>{fmtMes(m)}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Ranking ABC */}
          <div ref={rankingRef} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#374151' }}>Ranking ABC de la cartera</div>
            <div style={{ display: 'flex', gap: 4 }}>
              {['', 'A', 'B', 'C'].map((c) => (
                <button key={c || 'all'} onClick={() => { setFiltroClase(c); setFiltroKpi(''); setShowAll(false); }}
                  style={{ fontSize: 11, fontWeight: 700, padding: '3px 10px', borderRadius: 20, cursor: 'pointer', border: '1px solid ' + (filtroClase === c ? (CLASE_COLOR[c] || '#374151') : '#e5e7eb'), background: filtroClase === c ? (CLASE_COLOR[c] || '#374151') : '#fff', color: filtroClase === c ? '#fff' : '#6b7280' }}>
                  {c || 'Todos'}
                </button>
              ))}
            </div>
            {filtroKpi && (
              <button onClick={() => setFiltroKpi('')}
                style={{ fontSize: 11, fontWeight: 700, padding: '3px 10px 3px 12px', borderRadius: 20, cursor: 'pointer', border: '1px solid ' + G, background: G, color: '#fff', display: 'flex', alignItems: 'center', gap: 6 }}>
                {KPI_DEF[filtroKpi].label} ({rankFiltered.length}) <span style={{ fontSize: 13, lineHeight: 1 }}>×</span>
              </button>
            )}
          </div>
          {filtroKpi && (
            <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 8, lineHeight: 1.45 }}>{KPI_DESC[filtroKpi]}</div>
          )}
          <div style={{ border: '1px solid #f0f0ef', borderRadius: 10, overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ background: '#fafafa', color: '#6b7280', textAlign: 'left' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 600, width: 36 }}>#</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Cliente</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, width: 44 }}>Clase</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Ventas {winShort}</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Previo</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right', width: 70 }}>Var.</th>
                </tr>
              </thead>
              <tbody>
                {rankShown.map((x) => {
                  const delta = x.ventas0 > 0 ? ((x.ventas12 - x.ventas0) / x.ventas0) * 100 : null;
                  const col = delta == null ? '#9a9a98' : delta >= 0 ? '#059669' : '#dc2626';
                  return (
                    <tr key={x.rs} onClick={() => abrirFicha(x.rs)} style={{ borderTop: '1px solid #f0f0ef', cursor: 'pointer' }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = '#fafafa'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>
                      <td style={{ padding: '7px 10px', color: '#9a9a98' }}>{x.puesto}</td>
                      <td style={{ padding: '7px 10px', color: '#1a1a1a' }}>
                        <div style={{ fontWeight: 600 }}>{x.nombre || x.rs}</div>
                        {x.nombre && x.nombre !== x.rs && <div style={{ fontSize: 10, color: '#9a9a98' }}>{x.rs}</div>}
                      </td>
                      <td style={{ padding: '7px 10px' }}>
                        <span style={{ background: CLASE_COLOR[x.clase] || '#9ca3af', color: '#fff', fontSize: 10, fontWeight: 800, padding: '2px 7px', borderRadius: 10 }}>{x.clase}</span>
                      </td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 600, color: '#1a1a1a' }}>{fmtMoney(x.ventas12)}</td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', color: '#9a9a98' }}>{fmtMoney(x.ventas0)}</td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 700, color: col }}>{delta == null ? '—' : (delta >= 0 ? '+' : '') + delta.toFixed(0) + '%'}</td>
                    </tr>
                  );
                })}
                {rankShown.length === 0 && (
                  <tr><td colSpan={6} style={{ padding: 16, textAlign: 'center', color: '#9a9a98' }}>{filtroKpi ? 'Ningún cliente en este grupo.' : 'Sin clientes en esta clase.'}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {!filtroKpi && rankFiltered.length > 12 && (
            <button onClick={() => setShowAll((s) => !s)}
              style={{ marginTop: 10, background: 'none', border: 'none', color: G, cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
              {showAll ? 'Ver menos' : `Ver los ${rankFiltered.length} clientes`}
            </button>
          )}

          {/* Ventas por familia */}
          {overview.familias?.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 8 }}>Ventas por familia <span style={{ fontWeight: 400, color: '#9a9a98' }}>({overview.ventana || 'últimos 12 meses'} vs período anterior)</span></div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {overview.familias.slice(0, 12).map((f) => {
                  const delta = f.previo > 0 ? ((f.actual - f.previo) / f.previo) * 100 : null;
                  const col = delta == null ? '#9a9a98' : delta >= 0 ? '#059669' : '#dc2626';
                  return (
                    <div key={f.familia} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12 }}>
                      <div style={{ flex: 1, color: '#374151' }}>{f.familia || '(sin familia)'}</div>
                      <div style={{ width: 110, textAlign: 'right', fontWeight: 600, color: '#1a1a1a' }}>{fmtMoney(f.actual)}</div>
                      <div style={{ width: 60, textAlign: 'right', fontWeight: 700, color: col }}>{delta == null ? '—' : (delta >= 0 ? '+' : '') + delta.toFixed(0) + '%'}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ fontSize: 11, color: '#9ca3af', fontStyle: 'italic', marginTop: 16 }}>
            Corte: {overview.corte}. {canal === 'portal'
              ? 'Pedidos del portal.'
              : canal === 'mercado'
                ? 'Informe de Mercado (importes netos, sin IVA).'
                : 'Mercado (neto, sin IVA) + pedidos del portal.'}
          </div>
        </div>
      )}

      {(ficha || fichaLoading) && (
        <FichaModal ficha={ficha} loading={fichaLoading} onClose={() => { setFicha(null); setFichaLoading(false); }} />
      )}

      {resolver && (
        <ResolverModal data={resolver} onClose={() => setResolver(null)} onVerClientes={(k) => { setResolver(null); verKpi(k); }} />
      )}
    </div>
  );
}

// ── Modal: "resolver a fondo" un hallazgo (plan de acción + WhatsApp de la IA) ──
function ResolverModal({ data, onClose, onVerClientes }) {
  const [copiado, setCopiado] = useState(false);
  const copiar = () => {
    try {
      navigator.clipboard.writeText(data.mensaje || '');
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1800);
    } catch { /* clipboard bloqueado */ }
  };
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 9000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '6vh 16px', overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 560, boxShadow: '0 12px 40px rgba(0,0,0,.25)' }}>
        <div style={{ padding: '18px 22px', borderBottom: '1px solid #f0f0ef', display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, color: G, letterSpacing: '.4px', marginBottom: 4 }}>PLAN DE ACCIÓN</div>
            <div style={{ fontFamily: 'Playfair Display,serif', fontSize: 19, color: '#1a1a1a', lineHeight: 1.2 }}>{data.titulo}</div>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 22, color: '#9a9a98', cursor: 'pointer', lineHeight: 1 }}>×</button>
        </div>

        <div style={{ padding: 22 }}>
          {data.loading && (
            <div style={{ padding: '24px 0', textAlign: 'center', color: '#9a9a98', fontSize: 13 }}>Pensando el plan…</div>
          )}
          {!data.loading && data.error && (
            <div style={{ fontSize: 13, color: '#6b7280' }}>No pude armar el plan ahora. Probá de nuevo en un momento.</div>
          )}
          {!data.loading && !data.error && (
            <>
              {data.plan?.length > 0 && (
                <ol style={{ margin: '0 0 18px', paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {data.plan.map((p, i) => (
                    <li key={i} style={{ fontSize: 13.5, color: '#374151', lineHeight: 1.5 }}>{p}</li>
                  ))}
                </ol>
              )}

              {data.mensaje && (
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#374151', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="#25D366" stroke="none"><path d="M12 2a10 10 0 0 0-8.6 15l-1.3 4.7 4.8-1.3A10 10 0 1 0 12 2Z" /></svg>
                    Mensaje para {data.clientes?.[0]?.nombre || 'el cliente'}
                  </div>
                  <div style={{ background: '#f6f8f4', border: '1px solid #e3edd8', borderRadius: 10, padding: '12px 14px', fontSize: 13, color: '#1a1a1a', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{data.mensaje}</div>
                  <button onClick={copiar}
                    style={{ marginTop: 8, background: copiado ? G : '#fff', color: copiado ? '#fff' : G, border: `1px solid ${G}`, fontSize: 12, fontWeight: 700, padding: '6px 14px', borderRadius: 8, cursor: 'pointer' }}>
                    {copiado ? '✓ Copiado' : 'Copiar mensaje'}
                  </button>
                </div>
              )}

              {data.clientes?.length > 0 && (
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#9a9a98', marginBottom: 6 }}>CLIENTES DEL GRUPO</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {data.clientes.slice(0, 6).map((x) => (
                      <div key={x.rs} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, padding: '3px 0', borderBottom: '1px solid #f5f5f4' }}>
                        <span style={{ color: '#374151' }}>{x.nombre}</span>
                        <span style={{ color: '#9a9a98', whiteSpace: 'nowrap' }}>{fmtMoney(x.ventas12)}</span>
                      </div>
                    ))}
                  </div>
                  <button onClick={() => onVerClientes(data.tipo)}
                    style={{ marginTop: 10, background: 'none', border: 'none', color: G, cursor: 'pointer', fontSize: 12, fontWeight: 600, padding: 0 }}>
                    Ver todos en la tabla ›
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Modal: ficha de un cliente ──
function FichaModal({ ficha, loading, onClose }) {
  const maxMes = ficha ? Math.max(1, ...ficha.meses.map((m) => Math.max(ficha.mesActual[m] || 0, ficha.mesPrev[m] || 0))) : 1;
  const delta = ficha && ficha.v0 > 0 ? ((ficha.v12 - ficha.v0) / ficha.v0) * 100 : null;
  const deltaCol = delta == null ? '#9a9a98' : delta >= 0 ? '#059669' : '#dc2626';
  const ddmmyy = (iso) => { if (!iso) return '—'; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 9000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '4vh 16px', overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 760, boxShadow: '0 12px 40px rgba(0,0,0,.25)' }}>
        {loading && !ficha && (
          <div style={{ padding: 48, textAlign: 'center', color: '#9a9a98', fontSize: 13 }}>Cargando ficha…</div>
        )}
        {ficha && (
          <>
            {/* header */}
            <div style={{ padding: '20px 24px', borderBottom: '1px solid #f0f0ef', display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ background: CLASE_COLOR[ficha.clase] || '#9ca3af', color: '#fff', fontSize: 11, fontWeight: 800, padding: '2px 9px', borderRadius: 10 }}>Clase {ficha.clase}</span>
                  {ficha.puesto && <span style={{ fontSize: 12, color: '#9a9a98' }}>#{ficha.puesto} de la cartera</span>}
                </div>
                <div style={{ fontFamily: 'Playfair Display,serif', fontSize: 22, color: '#1a1a1a', marginTop: 6 }}>{ficha.nombre || ficha.rs}</div>
                {ficha.nombre && ficha.nombre !== ficha.rs && <div style={{ fontSize: 12, color: '#9a9a98' }}>{ficha.rs}</div>}
              </div>
              <button onClick={() => descargarFichaExcel(ficha)} title="Descargar ficha en Excel"
                style={{ background: '#fff', color: G, border: `1px solid ${G}`, padding: '7px 12px', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap' }}>
                ↓ Excel
              </button>
              <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 22, color: '#9a9a98', cursor: 'pointer', lineHeight: 1 }}>×</button>
            </div>

            <div style={{ padding: 24 }}>
              {/* ventas + delta */}
              <div style={{ display: 'flex', gap: 24, alignItems: 'baseline', marginBottom: 18, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: 11, color: '#9a9a98', fontWeight: 600 }}>ÚLTIMOS 12 MESES</div>
                  <div style={{ fontSize: 24, fontWeight: 800, color: '#1a1a1a' }}>{fmtMoney(ficha.v12)}</div>
                </div>
                <div>
                  <div style={{ fontSize: 11, color: '#9a9a98', fontWeight: 600 }}>12M ANTERIORES: {fmtMoney(ficha.v0)}</div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: deltaCol }}>{delta == null ? 'cliente nuevo' : (delta >= 0 ? '▲ +' : '▼ ') + delta.toFixed(1) + '%'}</div>
                </div>
                <div style={{ fontSize: 12, color: '#6b7280' }}>
                  Última compra: <b>{ddmmyy(ficha.ultima)}</b>{ficha.diasSinComprar > 0 && <> · hace {ficha.diasSinComprar} días</>}
                </div>
              </div>

              {/* barras mensuales */}
              <div style={{ marginBottom: 18 }}>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 80 }}>
                  {ficha.meses.map((m) => {
                    const a = ficha.mesActual[m] || 0, p = ficha.mesPrev[m] || 0;
                    return (
                      <div key={m} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
                        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 1, height: 64, width: '100%', justifyContent: 'center' }}>
                          <div title={'Año ant.: ' + fmtMoney(p)} style={{ width: '42%', height: (p / maxMes * 64) + 'px', background: '#e5e7eb', borderRadius: '2px 2px 0 0' }} />
                          <div title={'Este período: ' + fmtMoney(a)} style={{ width: '42%', height: (a / maxMes * 64) + 'px', background: G, borderRadius: '2px 2px 0 0' }} />
                        </div>
                        <div style={{ fontSize: 9, color: '#9a9a98' }}>{fmtMes(m)}</div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* análisis 5 líneas */}
              <div style={{ background: '#f8faf5', border: '1px solid #e3edd8', borderRadius: 10, padding: '14px 16px', marginBottom: 18 }}>
                {ficha.analisis.map((line, i) => {
                  const [head, ...rest] = line.split(':');
                  return (
                    <div key={i} style={{ fontSize: 12.5, color: '#374151', lineHeight: 1.5, marginBottom: i < ficha.analisis.length - 1 ? 8 : 0 }}>
                      <b style={{ color: '#1a1a18' }}>{head}:</b>{rest.join(':')}
                    </div>
                  );
                })}
              </div>

              {/* perdidos / crecidos */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 16, marginBottom: 18 }}>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#dc2626', marginBottom: 6 }}>Lo que dejó de llevar</div>
                  {ficha.perdidos.length ? ficha.perdidos.map((x, i) => (
                    <div key={i} style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 0', borderBottom: '1px solid #f5f5f4' }}>
                      <span style={{ color: '#374151' }}>{x.producto}</span>
                      <span style={{ color: '#dc2626', fontWeight: 600, whiteSpace: 'nowrap' }}>−{fmtMoney(-x.dif).replace('$ ', '')}</span>
                    </div>
                  )) : <div style={{ fontSize: 12, color: '#9a9a98' }}>Nada relevante.</div>}
                </div>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#059669', marginBottom: 6 }}>Lo que creció</div>
                  {ficha.crecidos.length ? ficha.crecidos.map((x, i) => (
                    <div key={i} style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 0', borderBottom: '1px solid #f5f5f4' }}>
                      <span style={{ color: '#374151' }}>{x.producto}</span>
                      <span style={{ color: '#059669', fontWeight: 600, whiteSpace: 'nowrap' }}>+{fmtMoney(x.dif).replace('$ ', '')}</span>
                    </div>
                  )) : <div style={{ fontSize: 12, color: '#9a9a98' }}>Nada relevante.</div>}
                </div>
              </div>

              {/* top productos */}
              {ficha.topProductos?.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#374151', marginBottom: 6 }}>Lo que más compra (12m)</div>
                  {ficha.topProductos.slice(0, 10).map((x, i) => (
                    <div key={i} style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 0', borderBottom: '1px solid #f5f5f4' }}>
                      <span style={{ color: '#374151' }}>{x.producto}</span>
                      <span style={{ color: '#1a1a1a', fontWeight: 600, whiteSpace: 'nowrap' }}>{fmtMoney(x.importe)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
