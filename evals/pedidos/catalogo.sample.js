// evals/pedidos/catalogo.sample.js — catálogo de muestra para el eval del intérprete
// ============================================================================
// Catálogo sintético pero realista (rubro HORECA/food wholesale, estilo Eric).
// Mismo shape que el catálogo real que consume interpretarPedido:
//   [{ id, nombre, unidad, precio, categoria?, marca?, variants? }]
//
// Incluye a propósito casos que ponen a prueba al intérprete:
//   - precio 0 (→ debe caer en "sinPrecio", no inventar precio)
//   - dos marcas del mismo producto (→ "fideos" sin marca debe ser "ambiguos")
//   - varios tamaños de agua (→ "agua" sin tamaño = ambiguo; "agua chica" = match)
//   - un producto con variantes (color) para probar el aplanado de variantes
//
// Para el eval con datos REALES: reemplazá este archivo por un export del catálogo
// de un cliente real de Eric (sin tocar precios), o agregá un segundo archivo y
// apuntá casos.js a él. Nunca subas precios reales a un repo público.
// ============================================================================

export const catalogo = [
  { id: 'p-harina-000',   nombre: 'Harina 000 Cañuelas 25kg',        unidad: 'bolsa', precio: 18900, categoria: 'Almacén', marca: 'Cañuelas' },
  { id: 'p-harina-0000',  nombre: 'Harina 0000 Cañuelas 25kg',       unidad: 'bolsa', precio: 19500, categoria: 'Almacén', marca: 'Cañuelas' },
  { id: 'p-aceite-gir',   nombre: 'Aceite de girasol 10L',          unidad: 'bidón', precio: 9450,  categoria: 'Almacén', marca: 'Natura' },
  { id: 'p-aceite-oliva', nombre: 'Aceite de oliva 5L',             unidad: 'bidón', precio: 21000, categoria: 'Almacén', marca: 'Cocinero' },
  { id: 'p-azucar',       nombre: 'Azúcar Bella Unión 10kg',        unidad: 'bolsa', precio: 7200,  categoria: 'Almacén', marca: 'Bella Unión' },
  { id: 'p-arroz',        nombre: 'Arroz Blue Patna 10kg',          unidad: 'bolsa', precio: 6250,  categoria: 'Almacén', marca: 'Blue Patna' },
  { id: 'p-fideos-adria', nombre: 'Fideos Adria tallarín 500g',     unidad: 'caja',  precio: 4300,  categoria: 'Pastas',  marca: 'Adria' },
  { id: 'p-fideos-matar', nombre: 'Fideos Matarazzo tallarín 500g', unidad: 'caja',  precio: 4600,  categoria: 'Pastas',  marca: 'Matarazzo' },
  { id: 'p-agua-500',     nombre: 'Agua mineral 500ml x12',         unidad: 'caja',  precio: 1800,  categoria: 'Bebidas', marca: 'Salus' },
  { id: 'p-agua-15',      nombre: 'Agua mineral 1.5L x6',           unidad: 'caja',  precio: 2100,  categoria: 'Bebidas', marca: 'Salus' },
  { id: 'p-coca',         nombre: 'Coca Cola 2.25L x6',             unidad: 'caja',  precio: 5400,  categoria: 'Bebidas', marca: 'Coca Cola' },
  { id: 'p-huevos',       nombre: 'Huevos blancos (docena)',        unidad: 'docena', precio: 2600, categoria: 'Frescos', marca: 'Granja' },
  { id: 'p-manteca',      nombre: 'Manteca Conaprole 200g',         unidad: 'un',    precio: 980,   categoria: 'Frescos', marca: 'Conaprole' },
  { id: 'p-sal-fina',     nombre: 'Sal fina Celusal 500g',         unidad: 'un',    precio: 420,   categoria: 'Almacén', marca: 'Celusal' },
  // Precio 0 a propósito → el cliente lo pide, pero debe ir a "sinPrecio" (consultar), nunca inventar precio.
  { id: 'p-dulce-leche',  nombre: 'Dulce de leche repostero 10kg',  unidad: 'balde', precio: 0,     categoria: 'Repostería', marca: 'Manjar' },
  // Producto con variantes (prueba el aplanado de variantes del intérprete).
  { id: 'p-servilleta',   nombre: 'Servilletas tissue x100',        unidad: 'paquete', precio: 650, categoria: 'Descartables', marca: 'Elite',
    variants: { label: 'Color', options: [{ id: 'blanco', label: 'Blanco' }, { id: 'kraft', label: 'Kraft' }] } },
];

// Habituales de muestra (para probar "lo de siempre"): lo que ESTE cliente suele
// pedir, con su cantidad típica. Shape real de api/_habituales.js.
export const habituales = [
  { productId: 'p-harina-000', qtyTipica: 10 },
  { productId: 'p-aceite-gir', qtyTipica: 6 },
  { productId: 'p-azucar',     qtyTipica: 8 },
];
