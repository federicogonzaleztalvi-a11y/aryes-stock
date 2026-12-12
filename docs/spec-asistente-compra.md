# Spec — Asistente de compra (ecommerce) + omnicanal

**Una página. Versión de diseño. Autor: Federico + Claude. Dic 2026.**
Mockup visual: artifact "Asistente de compra — mockup ecommerce Pazque".

---

## 1. Qué es y por qué

El portal del comprador suma un **asistente de compra**: una forma de armar el pedido
*conversando* (texto, foto de la lista, audio) además de navegar el catálogo.
Pensado para el mayorista HORECA que **ya sabe qué quiere** y hoy pierde tiempo
tipeando producto por producto.

Benchmark: Choco / Rekki (B2B comida), Yalo (conversational LATAM), el patrón de
sparkle-IA de Gemini/Copilot. Ninguno de los grandes de retail deja armar el pedido
por foto/audio — es nuestra diferencia, pero copiamos su disciplina de UX.

## 2. Principio rector (no negociable)

> **Una sola tienda, un solo carrito, muchas puertas. El asistente PROPONE un
> borrador; el humano revisa y confirma. Nada se arma "solo".**

De acá sale todo lo demás. Si esto se rompe, genera desconfianza y el comprador no lo usa.

## 3. Las puertas de entrada (todas al mismo carrito)

| Puerta | Para qué momento | Estado |
|---|---|---|
| **Catálogo + buscador + botón "+"** | navegar, descubrir, agregar suelto, upsell | vive hoy |
| **Burbuja del asistente** (abajo a la derecha, donde estaba el carrito) | volcar la lista rápido: texto/foto/audio | Capa 2 Fase A viva (flag) |
| **WhatsApp** | el canal que el cliente ya usa | Fase 2, atado a Meta App Review |

El **carrito sube a la barra de arriba** (como Amazon/ML). La burbuja ocupa el lugar
que dejó: en reposo es solo el círculo con el sparkle de IA; **cada ~9s se abre sola**
y asoma "Armá tu pedido", después se cierra.

## 4. UX clave (lo que evita la confusión)

1. **El asistente propone, no ejecuta.** Lee la lista y arma un **borrador**:
   muestra ✓ lo que encontró con el precio del cliente, ⚠ lo que tiene dudas
   (ej. 2 presentaciones → "Elegí"), ✕ lo que no tiene ("no lo tengo → Buscar").
   **Nada entra al carrito** hasta que el comprador toca **"Revisar y agregar"**.
2. **Un solo carrito.** El asistente deja los productos en el carrito de siempre
   (editable, con cantidades), el badge de arriba se actualiza, y **confirma el humano**.
   Nunca un "carrito del bot" aparte.
3. **Transparencia, no magia.** El asistente admite lo que no sabe (dudas, faltantes).
   Eso genera confianza; es lo que hacen Choco y Rekki.
4. **Idioma:** borrador / revisá / confirmás vos. Nunca "automático" ni "el bot pidió por vos".

## 5. Arquitectura — un motor, muchas puertas

```
        Catálogo        Burbuja IA        WhatsApp (F2)
            \               |               /
             \              |              /
          ┌───────────────────────────────────┐
          │   MOTOR DE INTAKE (channel-agnostic) │  ← un solo cerebro
          │   parseo (texto/foto/audio) + match  │
          │   contra catálogo + precio x cliente │
          └───────────────────────────────────┘
                            |
             catálogo · precio/stock x cliente ·
             carrito · historial · admin de Eric   ← compartido
```

- El **cerebro es uno solo**: mismo matcheo, mismo precio del cliente, mismo carrito,
  venga de la PWA o de WhatsApp. **No construir dos sistemas** y pegarlos después.
- Reusar lo que ya existe: `api/comprador-agente.js` + `src/components/AsistenteCompra.jsx`
  (Capa 2 Fase A). Extraer el núcleo de crear-pedido (`api/_create-order.js`) para que
  portal + bot lo compartan. Catálogo y precio por cliente salen de `api/_catalog.js`.
- **Continuidad entre canales** (cuando entre WhatsApp): empieza por un canal, recibe un
  link, sigue en el otro con el **mismo** carrito. Un pedido, un estado. Todos los pedidos
  (cualquier puerta) caen en el **mismo admin** de Eric.

## 6. Fases

- **Fase 1 — Portal (ahora):** burbuja + flujo propone/revisá/confirmá, sobre el catálogo.
  Channel-agnostic desde el día 1 para que WhatsApp enchufe sin reescribir.
- **Fase 2 — WhatsApp:** misma lógica como segunda puerta. **Bloqueada por Meta App Review**
  (en trámite) + plantillas aprobadas.
- **Fase 3 — Continuidad + loop de vuelta:** avisos de estado por el canal del cliente,
  "repetí lo de siempre" unificado entre canales.

## 7. Reglas de la casa

- **Genérico por-org** (flag/config), **nunca hardcodear a Eric**. Hoy el flag va ON solo
  para él como design partner.
- **Costo:** preferir SQL/lógica y Sonnet; el parseo multimodal es lo caro → medir y cachear.
- **No tocar** datos/catálogo que cargó Eric.
- **Público sin precios:** el asistente no revela precios antes del login.

## 8. Qué NO hacer

- ❌ Un carrito separado para el asistente.
- ❌ Home convertido en chatbot (la tienda sigue siendo el catálogo).
- ❌ Que el asistente adivine cantidades/productos y los meta sin confirmación.
- ❌ Dos cerebros (uno web, uno WhatsApp) "por ahora".

## 9. Hecho = (criterio de aceptación Fase 1)

Un comprador puede: abrir la burbuja desde el catálogo → mandar su lista por texto/foto/audio
→ ver un borrador con encontrados/dudas/faltantes → tocar "Revisar y agregar" → caer en el
carrito de siempre con el precio de su cliente → editar cantidades → **confirmar él**.
Todo por-org detrás de un flag.
