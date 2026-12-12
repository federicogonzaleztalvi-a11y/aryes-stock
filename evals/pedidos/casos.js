// evals/pedidos/casos.js — casos de prueba del intérprete de pedidos
// ============================================================================
// Cada caso describe un pedido "sucio" como lo escribiría un cliente real, y lo
// que esperamos que el intérprete produzca. El runner (run.js) compara.
//
// Shape de un caso:
//   {
//     id,            // identificador corto
//     desc,          // qué está probando (para el reporte)
//     texto,         // el pedido tal cual lo diría el cliente
//     habituales?,   // true → pasa los habituales de muestra (para "lo de siempre")
//     expect: {
//       items:    [{ nombre: <substring>, qty }],  // deben aparecer en lineas
//       ambiguos?:  [<substring>],  // textos que deben quedar como "elegí entre opciones"
//       sinMatch?:  [<substring>],  // textos sin candidato razonable
//       sinPrecio?: [<substring>],  // matcheado pero sin precio → consultar
//       exactoItems?: true,         // además, NO debe haber líneas de más (anti-alucinación)
//     }
//   }
//
// matching: un item esperado se da por cumplido si alguna línea producida tiene
// `nombre` que incluye el substring (case-insensitive) y la misma qty.
//
// CÓMO SUMAR CASOS REALES (lo más valioso): pegá acá pedidos de verdad de los
// clientes de Eric — capturas de WhatsApp pasadas a texto, listas, audios
// transcriptos. Cuantos más casos reales y sucios, mejor mide. Para fotos de
// listas, ver el campo `imagenPath` (comentado al final).
// ============================================================================

export const casos = [
  {
    id: 'basico',
    desc: 'Pedido directo con dos ítems y cantidades',
    texto: 'mandame 10 bolsas de harina 000 y 6 bidones de aceite de girasol',
    expect: { items: [{ nombre: 'Harina 000', qty: 10 }, { nombre: 'Aceite de girasol', qty: 6 }], exactoItems: true },
  },
  {
    id: 'typos',
    desc: 'Con errores de tipeo ("aceiet", "asucar")',
    texto: '5 de aceiet girasol y 8 de asucar',
    expect: { items: [{ nombre: 'Aceite de girasol', qty: 5 }, { nombre: 'Azúcar', qty: 8 }] },
  },
  {
    id: 'abreviado',
    desc: 'Abreviaturas y sin unidades ("harina x10")',
    texto: 'harina 0000 x10, arroz x4',
    expect: { items: [{ nombre: 'Harina 0000', qty: 10 }, { nombre: 'Arroz', qty: 4 }] },
  },
  {
    id: 'ambiguo-marca',
    desc: '"fideos" sin marca → debe ofrecer opciones (Adria/Matarazzo)',
    texto: '3 cajas de fideos',
    expect: { ambiguos: ['fideos'] },
  },
  {
    id: 'ambiguo-tamano',
    desc: '"agua" sin tamaño → ambiguo; "agua chica" → match',
    texto: '2 de agua y 1 caja de agua chica',
    expect: { items: [{ nombre: '500ml', qty: 1 }], ambiguos: ['agua'] },
  },
  {
    id: 'media-docena',
    desc: 'Unidad hablada: "media docena de huevos" → qty 6... o 0.5 docena',
    texto: 'media docena de huevos y 2 mantecas',
    // Aceptamos qty 6 (unidades) como lo natural; si el modelo devuelve 0.5 docena, se verá en el reporte.
    expect: { items: [{ nombre: 'Huevos', qty: 6 }, { nombre: 'Manteca', qty: 2 }] },
  },
  {
    id: 'sin-match',
    desc: 'Producto que no existe en el catálogo → sinMatch (no inventar)',
    texto: '10 de harina 000 y 5 de lavandina',
    expect: { items: [{ nombre: 'Harina 000', qty: 10 }], sinMatch: ['lavandina'] },
  },
  {
    id: 'sin-precio',
    desc: 'Producto en catálogo pero sin precio del cliente → consultar, no inventar',
    texto: '2 baldes de dulce de leche repostero',
    expect: { sinPrecio: ['Dulce de leche'] },
  },
  {
    id: 'variante',
    desc: 'Variante especificada ("servilletas kraft") → match a esa variante',
    texto: '4 paquetes de servilletas kraft',
    expect: { items: [{ nombre: 'Kraft', qty: 4 }] },
  },
  {
    id: 'variante-sin-elegir',
    desc: 'Producto con variantes sin elegir color → ambiguo (que elija)',
    texto: '4 de servilletas',
    expect: { ambiguos: ['servilleta'] },
  },
  {
    id: 'lo-de-siempre',
    desc: '"lo de siempre" + un ítem explícito → expande habituales y suma el extra',
    texto: 'mandame lo de siempre y sumá 4 de arroz',
    habituales: true,
    expect: { items: [
      { nombre: 'Harina 000', qty: 10 },
      { nombre: 'Aceite de girasol', qty: 6 },
      { nombre: 'Azúcar', qty: 8 },
      { nombre: 'Arroz', qty: 4 },
    ] },
  },
  {
    id: 'ruido',
    desc: 'Saludos y cortesía mezclados con el pedido (ignorar el ruido)',
    texto: 'buenas! todo bien? necesito 6 de coca y 10 de harina 000, gracias!',
    expect: { items: [{ nombre: 'Coca', qty: 6 }, { nombre: 'Harina 000', qty: 10 }], exactoItems: true },
  },
];

// Para casos con FOTO de lista (el intérprete también lee imágenes):
//   { id:'foto-lista', desc:'...', imagenPath:'./fotos/lista1.jpg', expect:{...} }
// run.js detecta imagenPath, lee el archivo y lo pasa como `imagen` a interpretarPedido.
