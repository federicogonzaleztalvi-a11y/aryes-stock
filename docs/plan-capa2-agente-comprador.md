# Plan Capa 2 — Agente del comprador (dentro de Pazque)

**Qué es:** un asistente conversacional en el portal del cliente que entiende lenguaje
natural y arma el pedido por él — *"reponé lo del mes pasado y sumá 3 cajas de Chantilly"* →
carrito listo para confirmar. Agentic commerce **dentro** de Pazque: nosotros controlamos
auth, datos y fraude. No es abrir el checkout a agentes externos de internet.
Fecha: 2026-12-11.

---

## 1. La buena noticia: ~70% ya está construido

No arrancamos de cero. El portal ya tiene las piezas pesadas:

| Pieza existente | Qué hace | Archivo |
|---|---|---|
| **Pedido por voz/texto** | El comprador dicta/escribe y se convierte en líneas de carrito | `api/voz-pedido.js` (ya usado en `PedidosPage.jsx:5858`) |
| **Intérprete NL → pedido** | Mapea texto libre contra el catálogo con los precios de ESE cliente | `interpretarPedido()` en `api/_wa-interpret.js` |
| **"Lo de siempre" / reorder** | Trae el último pedido del cliente | `getUltimoPedido()` en `api/_ultimo-pedido.js` |
| **Recomendados / volver a pedir / co-compra** | Ya se calculan server-side por cliente | `api/catalogo.js` (`buyAgain`, `recommended`, `coBuy`) |
| **Crear pedido atómico** | Reserva stock, push+mail, detección de anomalías, idempotencia | `createB2BOrder()` en `api/_create-order.js` |
| **Molde de agente con tool-use** | Loop de herramientas server-side contra Supabase, scopeado | `api/copilot.js` (hoy es del DUEÑO) |

**Lo que falta es el salto de "una tirada" a "conversación":** hoy `voz-pedido` es un disparo
único (texto → líneas). La Capa 2 lo vuelve un agente multi-turno que pregunta, aclara,
sugiere y arma el carrito paso a paso — reusando todas esas piezas como *herramientas*.

---

## 2. Qué construir

**Un endpoint agente para el comprador** — `api/comprador-agente.js` — con el mismo patrón de
tool-use que `copilot.js`, pero:
- Identidad por **sesión de portal** (`validatePortalSession`, OTP), no por `users`/rol.
- org_id y cliente_id **derivados de la sesión** (nunca del body) — defensa IDOR, igual que
  `voz-pedido.js` y `catalogo.js`.
- Un set de herramientas acotado al comprador (abajo).

**Las herramientas del agente (todas reusan lo que ya existe):**

| Tool | Hace | Reusa |
|---|---|---|
| `buscar_productos(query)` | Busca en el catálogo del cliente | `getCatalogoCliente` |
| `interpretar_pedido(texto)` | Texto libre → líneas | `interpretarPedido` |
| `lo_de_siempre()` | Trae el último pedido | `getUltimoPedido` |
| `recomendados()` | Cross-sell / volver a pedir | `buyAgain`, `coBuy` de catalogo |
| `agregar_al_carrito(lineas)` | **Propone** líneas al carrito del portal | estado del carrito |
| `ver_carrito()` | Lee el carrito actual | estado del carrito |

**Lo que el agente NUNCA hace solo: confirmar el pedido.** `createB2BOrder` se dispara con el
botón **"Confirmar"** que toca el comprador — igual que hoy. El agente arma; la persona
aprueba. (Es lo correcto en seguridad y en confianza: nadie quiere que un bot le mande un
pedido sin verlo.)

**UI:** un chat dentro del portal `/pedidos` (burbuja/panel), mobile-first. Reusa el carrito
y el checkout que ya existen — el agente solo los llena.

---

## 3. Arquitectura (máximo nivel, sin inventar)

```
Comprador (portal /pedidos)
   │  "reponé lo de siempre y sumá 3 Chantilly"
   ▼
POST /api/comprador-agente   (sesión OTP → org + cliente)
   │  loop de tool-use (Claude Sonnet)
   ├─ lo_de_siempre()        → getUltimoPedido()
   ├─ interpretar_pedido()   → interpretarPedido()  (precios del cliente)
   ├─ recomendados()         → coBuy / buyAgain
   └─ agregar_al_carrito()   → devuelve líneas al front
   ▼
Front: pinta el carrito armado  →  botón "Confirmar" (humano)
   ▼
POST /api/pedido → createB2BOrder()   (reserva + push + mail)
```

- **Server-side** (como `copilot.js`): el catálogo no baja entero al browser; el agente lo
  consulta scopeado por org/cliente.
- **Precios**: siempre los del cliente logueado (sesión). Nunca se filtran a otro tenant.
- **Prepara la Capa 3**: estas mismas herramientas, expuestas por MCP, son después el
  "catálogo conectable" para agentes de terceros. Construir esto bien es el cimiento de la 3.

---

## 4. Seguridad y costo (lo que me importa cuidar)

**Seguridad**
- Identidad derivada de la sesión (IDOR-safe), igual que el resto del portal.
- El agente **propone**, el humano **confirma**. Cero auto-compra.
- `createB2BOrder` ya trae detección de anomalías + idempotencia → un pedido raro queda
  marcado para revisión del admin.

**Costo** (bancás de bolsillo, ~$38/mes — lo tengo presente)
- **Sonnet, nunca Opus.** Cada turno = 1 llamada.
- Rate-limit por sesión (el patrón ya existe en `voz-pedido.js`: 20/min) + tope de turnos por
  conversación.
- **Flag por-org, opt-in** (`brandcfg.asistenteCompra`), default **apagado**: solo paga LLM la
  org que lo prende. Genérico, nada hardcodeado a Eric.

---

## 5. Fases

| Fase | Qué entrega | Esfuerzo |
|---|---|---|
| **A — Agente de armado** | Chat en el portal que busca, interpreta, repone "lo de siempre" y arma el carrito. Confirma el humano | ~2-3 días |
| **B — Proactivo** | Sugerencias en contexto ("hace 3 semanas pediste X, ¿repongo?"), cross-sell en el carrito | ~1-2 días |
| **C — Voz** | Entrada por voz (ya hay base en `voz-pedido`), manos libres para el mostrador | ~1 día |

Fase A es el 80% del valor. B y C son incrementos sobre la misma base.

---

## 6. Decisiones que necesito de vos

1. **¿Fase A sola primero** (armar el carrito por chat), y vemos resultados antes de B/C? (Recomiendo sí.)
2. **Default del flag:** opt-in apagado, lo prendemos para Eric como prueba. ¿Va?
3. **Alcance de la confirmación:** el humano siempre confirma. ¿De acuerdo, o querés explorar
   un "confirmar por voz" más adelante (sigue siendo acción explícita del comprador)?
4. **Entrada:** ¿chat de texto primero, y voz en Fase C? ¿O voz desde el arranque?

---

## 7. Por qué esta capa vale la pena ahora

- Es **defensible**: controlás auth y datos; no exponés el checkout a agentes random.
- Es **monetizable**: es una razón concreta para que el portal "valga pagarlo solo" y actúe
  como vendedor (upsell/cross-sell), que es tu norte de producto.
- **Reusa el 70%** ya construido → esfuerzo real bajo para el salto de valor.
- **Prepara la Capa 3** (MCP / API para terceros) sin comprometerte todavía a abrir nada.
