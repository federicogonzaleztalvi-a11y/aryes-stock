/**
 * Tests de fichaProducto() — la ficha que usa la herramienta detalle_producto
 * del asistente para responder dudas. Función pura: no toca red ni Claude.
 *
 * Cubre lo que importa para no romper la confianza: el dato sale del catálogo,
 * el guardrail de gluten (solo desde atributos), el match por código y la
 * ambigüedad (varios candidatos para que el agente pregunte).
 */
import { describe, it, expect } from 'vitest';
import { fichaProducto } from './_ficha.js';

const CAT = [
  {
    id: 'u1', nombre: 'Harina 000 Cañuelas 25kg', codigo: 'HAR000', unidad: 'bolsa',
    categoria: 'Almacén', marca: 'Cañuelas', precio: 18900, available_stock: 40, stock: 40,
    peso_kg: 25, descripcion: 'Harina de trigo tipo 000.',
    atributos: [{ k: 'Gluten', v: 'Contiene (trigo)' }, { k: 'Origen', v: 'Uruguay' }],
  },
  {
    id: 'u2', nombre: 'Aceite de girasol 10L', codigo: 'ACGIR', unidad: 'bidón',
    categoria: 'Almacén', marca: 'Natura', precio: 9450, available_stock: 0, stock: 0,
    peso_kg: null, descripcion: '', atributos: [],
  },
  {
    id: 'u3', nombre: 'Fideos Adria tallarín 500g', codigo: 'FIDADR', unidad: 'caja',
    categoria: 'Pastas', marca: 'Adria', precio: 4300, available_stock: 12, stock: 12, atributos: [],
  },
  {
    id: 'u4', nombre: 'Fideos Matarazzo tallarín 500g', codigo: 'FIDMAT', unidad: 'caja',
    categoria: 'Pastas', marca: 'Matarazzo', precio: 4600, available_stock: 8, stock: 8, atributos: [],
  },
];

describe('fichaProducto', () => {
  it('devuelve la ficha con presentación, precio y stock desde el catálogo', () => {
    const { matches } = fichaProducto(CAT, 'harina 000');
    expect(matches.length).toBeGreaterThanOrEqual(1);
    const f = matches[0];
    expect(f.id).toBe('u1');
    expect(f.presentacion).toBe('bolsa · 25 kg');
    expect(f.precio).toBe(18900);
    expect(f.hay_precio).toBe(true);
    expect(f.hay_stock).toBe(true);
    expect(f.stock_disponible).toBe(40);
  });

  it('expone el gluten SOLO cuando está en atributos (y no lo inventa)', () => {
    const conGluten = fichaProducto(CAT, 'harina 000').matches[0];
    expect(conGluten.atributos).toContainEqual({ k: 'Gluten', v: 'Contiene (trigo)' });

    // Aceite no tiene atributos cargados → ficha sin dato de gluten (el agente
    // debe responder "no lo tengo confirmado", no deducirlo del nombre).
    const sinAtrib = fichaProducto(CAT, 'aceite').matches[0];
    expect(sinAtrib.atributos).toEqual([]);
  });

  it('marca sin stock cuando available_stock es 0', () => {
    const f = fichaProducto(CAT, 'aceite de girasol').matches[0];
    expect(f.hay_stock).toBe(false);
    expect(f.stock_disponible).toBe(0);
  });

  it('match exacto por código devuelve solo ese producto', () => {
    const { matches } = fichaProducto(CAT, 'FIDMAT');
    expect(matches).toHaveLength(1);
    expect(matches[0].id).toBe('u4');
  });

  it('nombre genérico ("fideos") devuelve varios candidatos para desambiguar', () => {
    const { matches } = fichaProducto(CAT, 'fideos');
    const ids = matches.map((m) => m.id);
    expect(ids).toContain('u3');
    expect(ids).toContain('u4');
  });

  it('matchea pese a acentos y mayúsculas ("cañuelas" ~ "CAÑUELAS")', () => {
    const { matches } = fichaProducto(CAT, 'Cañuelas');
    expect(matches[0].id).toBe('u1');
  });

  it('matchea con palabras intercaladas y orden distinto (tokens)', () => {
    // "harina 000 DE cañuelas" — la preposición intercalada no debe romper el match.
    const conDe = fichaProducto(CAT, 'harina 000 de cañuelas');
    expect(conDe.matches[0].id).toBe('u1');
    // Orden invertido: "tallarín matarazzo" ~ "Fideos Matarazzo tallarín".
    const invertido = fichaProducto(CAT, 'tallarín matarazzo');
    expect(invertido.matches[0].id).toBe('u4');
  });

  it('sin query o sin catálogo → matches vacío', () => {
    expect(fichaProducto(CAT, '').matches).toEqual([]);
    expect(fichaProducto([], 'harina').matches).toEqual([]);
  });

  it('producto inexistente → matches vacío (no inventa)', () => {
    expect(fichaProducto(CAT, 'lavandina en polvo xyz').matches).toEqual([]);
  });
});
