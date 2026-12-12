# Eval del intérprete de pedidos

Mide qué tan bien el asistente convierte un pedido en lenguaje natural ("sucio",
como lo escribe un cliente real) en líneas de carrito correctas. Es el termómetro
del nivel **world-class** (ver `docs/spec-asistente-compra.md` §11–§12): se corre
antes de cada cambio del intérprete; si baja el puntaje, algo se rompió.

Prueba la función real `interpretarPedido()` de `api/_wa-interpret.js` — la misma
que usan el portal y el bot de WhatsApp.

## Correrlo

```bash
# Validar el harness SIN gastar (no llama a Claude):
node evals/pedidos/run.js --dry

# Medir de verdad (llama a Claude, ~1 llamada por caso → cuesta):
ANTHROPIC_KEY=... node evals/pedidos/run.js

# Probar con otro modelo:
node evals/pedidos/run.js --model claude-sonnet-4-6
```

Salida: una fila por caso (✅ ok / ❌ falló con el detalle) y abajo el resumen:
`Casos: X/N · Ítems: Y/M (Z%)`.

## Sumar casos reales (lo más valioso)

El eval vale lo que valen sus casos. Lo que mueve la aguja es cargar **pedidos
reales y sucios** de los clientes de Eric en `casos.js`:

- Capturas de WhatsApp pasadas a texto, listas tipeadas, audios transcriptos.
- Fotos de listas: agregá `imagenPath: './fotos/lista1.jpg'` al caso; el runner
  la lee y se la pasa al intérprete igual que en producción.

Para cada caso, escribí en `expect` qué productos/cantidades debería dar, y qué
debería quedar en "elegí" (ambiguos), "consultar" (sinPrecio) o "no lo tengo"
(sinMatch).

## Catálogo

`catalogo.sample.js` es un catálogo sintético realista. Para medir sobre datos
reales, exportá el catálogo de un cliente real (sin tocar precios) y apuntá
`casos.js`/`run.js` a él. **No subas precios reales a un repo público.**

## Qué NO es

No crea pedidos, no escribe en la base, no toca la cuenta de Eric. Es solo
medición, aislada.
