# Spec — App Asistente Móvil de Pazque ("Pazque en el bolsillo")

> Estado: **propuesta / pensarlo bien antes de código.** Captura las decisiones de la sesión del 2026-12-02.
> Relacionado: copiloto Pazque AI (tool-use) ya SHIPPED en prod; este doc define la superficie móvil que lo aloja.

## 1. Qué es y por qué
Una **superficie móvil propia (PWA)** para el equipo del distribuidor, **enfocada** (consultar / decidir / reaccionar), **separada** del admin desktop pesado. El chat de **Pazque AI vive acá** — NO en WhatsApp (Zapia fue echada de WhatsApp por políticas de Meta; no construimos el core sobre terreno alquilado).

**Benchmark probado:** es exactamente lo que hacen Shopify (app móvil "Grow your business on the go" + Sidekick con voz) y Amazon Seller. No inventamos; copiamos el playbook de los que invirtieron millones.

## 2. Principios rectores
- **Mostrar la excepción, no la tabla.** En el cel: "estas 3 cosas necesitan algo tuyo hoy", no "tus 400 clientes".
- **Solo datos que aplican.** Cada tarjeta aparece sólo si la org tiene ese dato (meta sólo si se configura; ranking fuera; etc.). Nada vacío ni inventado.
- **Cada número con su acción** al lado (ver, llamar, recordar, reponer, pedir).
- **Pazque AI es el cerebro:** cura la home (qué importa hoy) **y** es el chat.
- **Línea desktop / móvil:** móvil = consultar/decidir/reaccionar; **desktop = cargar/configurar** (catálogo, precios, facturación, config profunda).

## 3. Benchmark — qué robamos y qué NO
**Shopify (robamos):** compañero móvil enfocado · push en cada evento (venta) · contadores accionables de un vistazo ("pedidos a preparar: 7") · pedidos/fulfillment en el cel · **IA embebida + voz (Sidekick)** · rol-scoped (staff accounts).

**Amazon Seller (robamos):**
- **Escanear código de barras** con la cámara → ver stock/precio/empezar reposición. Muy práctico en depósito (Eric, 2000m²); Pazque ya tiene módulo Scanner.
- **Alertas accionables** ("account health" / inventario bajo) — exception-first.
- **Responder mensajes del cliente** desde el cel (enlaza con WhatsApp).
- **Visibilidad de fees/margen** — saber qué deja plata de verdad (refuerza la tool `rentabilidad`).

**NO robamos (no aplica a una distribuidora B2B):** POS / tap-to-pay (mostrador retail) · FBA / logística Amazon · publicidad/PPC · dinámica de marketplace (buy box) · Apple Watch · fotos de producto con IA · social selling / marketplaces. **Lección de Amazon: NO copiar su densidad** — mantener la claridad tipo Shopify.

## 4. Arquitectura
- **Una sola app role-aware.** El **rol** (vive en `brandcfg.custom_roles`, [[project_roles_permisos]]) decide **home + tools del copiloto + acciones**. El portal `/vendedor` deja de ser app aparte → pasa a ser "la vista del vendedor" dentro de esta.
- **Fuente de verdad única de permisos:** hoy `_toolDefs(role)` usa nombres de rol hardcodeados; unificar para que el rol (incluso custom) defina todo desde un solo lado.
- **Datos vía servidor:** las tools del copiloto deben **consultar al backend** (tool-use de backend), scopeado por **org + rol server-side** (seguridad: el vendedor no puede pedir data de otro; escala: no bajar 3.000 clientes al cel). OJO [[project_service_role_key_rota]] puede romper reads con RLS → resolver primero.
- **PWA instalable**, reusa el patrón del portal/vendedor ([[project_portal_app_movil.md]]).

## 5. Matriz: rol → qué cura Pazque AI / tarjetas / acciones

| Rol | Pazque AI cura (hero "hoy") | Tarjetas (sólo si hay dato) | Acciones 1-tap | El gancho |
|---|---|---|---|---|
| **Dueño** | deuda vencida, stock en cero, cliente enfriado, caída de ventas | Ventas (hoy/mes + comparativo) · Deuda total/vencida · **Margen** · Activos vs enfriados | exportar, ver cliente, recordatorio masivo | lo que no ve: margen, riesgo de concentración, tendencia |
| **Vendedor** | a quién venderle hoy (ritmo / enfriados / "pide los martes") | Mis ventas (+ meta *si existe*) · Mi cartera (activos/fríos) | **pasar pedido**, llamar/WhatsApp, "volver a pedir lo de siempre" | vendedor digital: a quién y qué vender hoy |
| **Contador** | qué vence hoy/semana, vencido, top deudores priorizados | Deuda total · Vencido · Cobrado mes · Próximos vencimientos | recordatorio de cobro (plantilla), registrar cobro, estado de cuenta | a quién perseguir primero + aviso antes de vencer |
| **Operador/Depósito** | pedidos a preparar, en cero/bajo mínimo, recepciones | A preparar · Stock crítico · **Lotes por vencer** · Recepciones | marcar preparado, registrar recepción, **escanear código** | reponer antes del quiebre + cortar merma |

## 6. Pazque AI (el cerebro)
- **Cura la home:** briefing por rol — SQL/lógica, **costo cero** (sin LLM).
- **Chat con tool-use** (ya construido): por texto y **voz** (Web Speech API del navegador, gratis).
- **Streaming** de respuestas (se escriben solas — salto de sensación, costo cero).
- **Respuestas accionables** (botones embebidos: exportar, ver, recordar).

## 7. Proactividad / notificaciones
- **Push por evento:** pedido nuevo, cobro, stock crítico, cliente que se enfrió. Web Push (ya cableado para el comprador, [[project_push_comprador]]) extendido al equipo.
- **WhatsApp = sólo el empujón** (plantilla aprobada) que **linkea a la app**. El chat de IA NO va por WhatsApp.

## 8. Barra de UX (nivel profesional, innegociable)
Grado Shopify: se siente **app nativa**, no admin encogido. Transiciones fluidas, touch targets ≥44px, estados de carga/streaming, dark mode, fixes mobile-native (sin zoom en inputs, sin tap-highlight, safe-area/notch, sin pull-to-refresh que rompa scroll). Benchmark UX = Amazon/Shopify ([[feedback_criterio_amazon_ux]]).

## 9. Qué YA existe vs qué falta
**Existe:** copiloto tool-use (7 tools + rentabilidad), briefing proactivo, historial persistente, sistema de roles/permisos, portal vendedor, PWA, Web Push.
**Falta:** caparazón móvil (home por rol), voz, streaming, **tool-use de backend** (desbloquea móvil + escala), extender push al equipo. Datos que faltan: **meta de ventas** (opcional, nuevo concepto), **ventas atribuidas al vendedor** (hueco de dato ya conocido), **costos cargados** (para margen).

## 10. Fases de construcción (propuesta)
- **Fase 0 — Tool-use de backend.** Las tools consultan al servidor, scopeadas por org+rol. Desbloquea móvil y escala. (Resolver service-role/RLS.)
- **Fase 1 — PWA Asistente + home del dueño + chat (texto).** El caparazón, instalable.
- **Fase 2 — Roles.** Vendedor/contador/operador: su home, sus tools, sus acciones (unifica `/vendedor`).
- **Fase 3 — Pulido Zapia/Shopify.** Voz + streaming + push proactivo al equipo + escaneo de código.

## Costo
La inteligencia (briefings, rankings, reposición, deuda) es **SQL/lógica = barato**. La IA es **Sonnet, ~2 llamadas por pregunta, user-initiated** ([[feedback_costo_agentes_llm]]). El tool-use de backend baja costo a escala (sólo trae lo que la pregunta pide).
