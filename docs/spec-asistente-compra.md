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

## 4b. El límite con el checkout

**PWA (decidido 2026-12-12):** el chat **solo arma el carrito**. No cierra el pedido ni
reemplaza el checkout; se descartó el checkout conversacional en la PWA por ahora.
Catálogo, chat y WhatsApp caen en **un carrito** y **un checkout** (envío + datos del 1er
pedido + total con IVA + confirmar). Handoff de la mejor manera posible: el asistente deja
los productos en el carrito, el cliente **revisa ahí** (cantidades), y de ahí **un paso
claro** al checkout — sin dead-ends. Cliente que vuelve = checkout casi de un toque
(datos/envío en ficha); primer pedido = checkout completo. Mismo look para que el salto no
se sienta brusco.

**WhatsApp (DECIDIDO — cerrar el pedido dentro de WhatsApp):** la meta es **terminar el
pedido sin salir del canal**. Mandar a un link del portal rompe la gracia de "nunca salgo
de WhatsApp" y es el mayor punto de abandono en conversational commerce. Ventaja nuestra:
el checkout B2B **no cobra online** (factura después), así que no hay pasarela de pago que
obligue a salir — tenemos vía libre para cerrar el 100% en el chat, cosa que casi ningún
ecommerce puede. El cierre usa primitivas nativas de WhatsApp (botones de respuesta, list
messages para elegir envío, Flows para capturar datos). NO usar el carrito/catálogo nativo
de WhatsApp: nuestro precio es por-cliente, así que el **agente** es dueño del carrito.

Roadmap de cierre en WhatsApp:
- **V1:** el agente arma el carrito en el chat (motor ya vivo: `api/comprador-agente.js`),
  confirma con resumen + botones ("Confirmar" / "Editar"), envío con list message. Cliente
  que vuelve (datos+envío en ficha) cierra el **100% en WhatsApp** ya. Único bounce posible:
  datos del 1er pedido → un link corto y de una sola vez.
- **V2:** **WhatsApp Flows** (formularios nativos de Meta en el chat) reemplaza ese link →
  hasta el 1er pedido cierra sin salir.

Mismo motor de intake y mismo checkout lógico que la PWA; cambia solo **cómo se renderiza
por canal**. Fase 2, atada al App Review (enviado 2026-12-12).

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

## 10. El asistente también responde dudas (no solo arma pedidos)

Decidido 2026-12-12. El asistente pasa de "toma-pedidos" a **vendedor digital**: responde
preguntas de pre-venta como un vendedor de mostrador — "¿de cuánto viene?", "¿tiene
gluten?", "¿cuánto tardan los envíos?", "¿qué formulación de helado me sirve?". Reduce la
fricción que mata pedidos (una duda sin respuesta = carrito abandonado) y hace que el
catálogo se venda solo. Benchmark: Rufus (Amazon). Mismo asistente/burbuja, dos trabajos:
armar el pedido y responder dudas (y las dudas alimentan el pedido: "¿tiene gluten? → no →
dale, agregalo").

**Regla de oro — responder desde el dato real de Eric, NUNCA inventar:**
- Datos de producto (presentación/peso, código, precio del cliente, stock): salen de la
  ficha/lista, no del conocimiento general del modelo. Determinístico donde se pueda.
- Logística (envíos: métodos, demoras): de la config de envíos por-org.
- **Alérgenos / gluten / ingredientes = alto riesgo (seguridad + legal).** Solo afirmar
  desde el dato explícito del producto. Si no está cargado: "no lo tengo confirmado, te
  confirmo con el equipo" + queda como lead/alerta. **Nunca inferir del nombre.**
- Asesoría general / how-to ("¿cómo formulo una base de helado?", usos, recetas): **sí puede
  salir a la web** — es info educativa, no una afirmación sobre el SKU de Eric. Se etiqueta
  como "info general".

**Sí puede buscar afuera, con jerarquía de fuentes y etiquetando de dónde salió** (patrón
Perplexity; ya usamos Perplexity Sonar en prospección):
1. **Catálogo/ficha de Eric** — autoritativo.
2. **Ficha del fabricante** (fuente oficial): muchos productos de Eric son de marca
   (Cañuelas, Bella Unión…) y su ficha técnica existe online. Si el SKU matchea con
   confianza, trae la ficha oficial y **cita la fuente**.
3. **Web abierta** para asesoría general, etiquetada como tal.

Guardrail que no se mueve: una **afirmación vinculante sobre el SKU** (gluten/alérgeno/
formulación exacta de ese producto) solo si la fuente es oficial y el match es seguro. Si el
match no es confiable → no la afirma y ofrece confirmar con el equipo. Nunca del nombre,
nunca de una web random.

**Lo mejor: lo que encuentra se guarda.** Si trae la ficha del fabricante, se adjunta al
producto → la próxima vez ya es grounded y no se re-paga la búsqueda. Convierte preguntas en
datos (enriquecimiento). Gatear la web por costo: solo cuando no está en catálogo; cachear.

**Dependencia clave: la feature vale lo que valen los datos del producto.** Hoy hay nombre,
categoría, precio, descripción, código, stock. Para contestar gluten/peso/ficha hay que
enriquecer atributos — y **las preguntas que no puede contestar son el mapa de qué cargar**
(igual que las búsquedas sin resultado). V1: factual + logística, grounded y honesto cuando
falta. V2: asesoría con ficha técnica.

## 11. Nivel de calidad: world-class (Claude / Zapia)

El chat apunta a asistente **top mundial** (Claude, Zapia). Eso NO es UI más linda —los
mockups ya están— es el **motor**. Pilares:

1. **Entiende input real y sucio:** foto de lista a mano, nota de voz, abreviaturas, unidades
   mezcladas ("3 cajas y media docena"), typos, "lo de siempre". Es lo más difícil y lo más
   valioso en pedidos B2B.
2. **Grounded + honesto:** responde del dato real, cita, nunca inventa (§10, §4b).
3. **Memoria del cliente:** recuerda su historial, sus cantidades de siempre, su lista de
   precios, su nombre. "Para vos, ¿12 de harina como siempre?" — la magia tipo Zapia.
4. **Proactivo (vendedor):** sugiere, avisa "te queda poco de X", cross-sell suave. No pasivo.
5. **Tono:** cálido, conciso, rioplatense, con la marca del distribuidor. Escritura nivel Claude.
6. **Correctitud:** el pedido que arma está BIEN (producto/cantidad/precio). Un pedido mal
   armado es peor que no tener asistente. Innegociable en comercio.
7. **Latencia:** streaming, "escribiendo…", cero aire muerto. Se siente vivo.

**Cómo llegar sin reventar el costo** (Federico banca de bolsillo): modelo fuerte con
*scaffolding* excelente > modelo gigante. Sonnet (no Opus) + herramientas (buscar catálogo,
precio del cliente, historial, agregar al carrito, envío) + memoria + grounding = resultado
nivel Claude a costo sostenible. El scaffolding es donde se gana barato.

**Disciplina que lo vuelve world-class y lo MANTIENE:** un set de **evals** con listas/pedidos
reales y sucios de los clientes de Eric → se mide que el agente parsea bien antes de cada
cambio. Así no es "un buen prompt", es un nivel que no retrocede. Como trabajan los equipos de
Claude/Zapia.

## 12. Plan de construcción (para llegar a world-class)

Punto de partida (ya vivo, flag ON para Eric): `api/comprador-agente.js` (motor),
`AsistenteCompra.jsx` (UI con voz+texto+foto), `api/_catalog.js`. No arrancamos de cero.

**Dos capas que avanzan en paralelo:** el **motor** (las fases de abajo) y la **capa visible**
(los mockups de esta sesión → portal real). La capa visible hoy es **solo mockup, no está
implementada**:
- Mover el carrito a la barra de arriba + poner la **burbuja de IA** donde estaba el carrito.
- Las pantallas del flujo: propone → se agrega al carrito → responde dudas → carrito confirma.

Ojo: mover el carrito lo ven **todos** los compradores de Eric (no está gateado al asistente),
así que va junto con la burbuja y con cuidado. Es de bajo riesgo y no depende del motor, así
que puede ir temprano/en paralelo: es la cáscara donde el motor se enchufa.

**Fase 0 — Cimientos del motor (desbloquea todo).**
- Extraer `api/_create-order.js`: un solo motor de pedido que comparten portal, asistente y
  WhatsApp. Un carrito, un checkout, muchas puertas.
- Definir las **herramientas** del agente: buscar_producto, precio_del_cliente,
  historial_del_cliente, agregar_al_carrito, métodos_de_envío. Tool-use sobre datos reales =
  grounding por construcción (no inventa porque lee la fuente).
- System prompt fuerte: persona = el mejor vendedor del distribuidor, rioplatense, conciso,
  honesto, con las reglas (§10).

**Fase 1 — Entender input sucio (el corazón).** Lo más valioso y lo más difícil.
- Match robusto lista↔catálogo con confianza (exacto / probable / dudoso / no está) → es la
  pantalla "propone" que ya mockeamos.
- Cantidades y unidades mezcladas ("3 cajas", "media docena", "10 kg").
- **Eval set #1:** juntar 20–30 pedidos reales y sucios de los clientes de Eric (fotos,
  textos, audios) y medir cuánto parsea bien. Es el termómetro de todo lo demás.

**Fase 2 — Memoria del cliente (la magia Zapia).**
- Lee historial: "lo de siempre", cantidades típicas, última compra. "Para vos, ¿12 de
  harina como siempre?". Reusa la semilla "Volver a pedir".

**Fase 3 — Responde dudas (grounded + fuentes).**
- La pantalla 5: catálogo → ficha fabricante → web, con chips de fuente y el guardrail de
  gluten. Guarda lo que encuentra (enriquece el catálogo).

**Fase 4 — Proactivo + tono + polish.**
- Sugerencias y cross-sell suave; streaming + "escribiendo…" + micro-interacciones; tono
  afinado con la marca del distribuidor.

**Fase 5 — WhatsApp (Fase 2 del producto, atada al App Review).**
- Mismo motor, render nativo: botones/listas + Flows, cerrar en el canal (§4b).

**Transversal:** el eval set crece y se corre antes de cada cambio; modelo = Sonnet; costo
controlado. Eso lo mantiene world-class, no un prompt suelto.

**Por dónde arrancar:** Fase 0 + empezar a juntar pedidos reales (Eval set #1). Sin inputs
reales sucios estamos a ciegas.
