# Pazque — App móvil única (criterio Shopify)

**Decisión (Federico, 2026-12-02):** una sola app, un solo ingreso. Según quién se
loguea, el **rol** decide qué ve. El vendedor también recibe overview + IA + briefing.
Se terminan las dos apps separadas (`/asistente` del dueño y `/vendedor`).

---

## 1. Un login, una entrada

- **Hoy:** dos sesiones distintas — `aryes-session` (admin, en /asistente) y
  `pazque-vendedor-session` (vendedor, en /vendedor). Dos manifests, dos íconos.
- **Objetivo:** un único login (email + contraseña → Supabase Auth) que resuelve el
  **rol** del usuario (`users.role`). Una sola sesión, un solo ícono en el cel.
- **Ruta:** la app vive en `/app-movil` (nombre neutro). `/asistente` y `/vendedor`
  quedan como **redirect** a ella, para no romper los PWAs ya instalados.

## 2. El rol decide qué ve (misma app, distinta cara)

| | Dueño / Admin | Contador | Operador | Vendedor |
|---|---|---|---|---|
| **Home** | Overview completo | Cobranzas primero | Stock/reposición | Su cartera + "por visitar" |
| **Pasar pedido** | — | — | — | ✅ nativo (lo que ya tiene) |
| **Datos** (clientes/cobranzas/stock/ventas) | Todo | Cobranzas/clientes | Stock/ventas | Su cartera |
| **Pazque AI** | ✅ todo el negocio | ✅ su alcance | ✅ su alcance | ✅ su cartera |
| **Briefing del día** | ✅ todo | ✅ deuda | ✅ stock | ✅ sus fríos / por visitar |
| **Push proactivo** | ✅ | ✅ | ✅ | ✅ (su cartera) |

- El **scope de datos ya existe** en el backend: `/api/copilot` filtra por org, y por
  vendedor (`vendedor_id = su email`) cuando el rol es vendedor. La IA y el briefing
  ya respetan el rol. No hay que inventar permisos nuevos.

## 3. Lo bueno pasa a ser de todos (servicios compartidos)

Hoy la IA/briefing/overview viven sólo en el asistente del dueño. Pasan a ser
**servicios de la app**, disponibles para cualquier rol:
- **Pazque AI** (chat) — ya es role-aware en el backend.
- **Briefing del día** — ya es role-aware (`handleHome`).
- **Push proactivo** — ya desplegado; se extiende a vendedor (su cartera).
- **Pantallas de datos** (data-first) — ya existen; se muestran según el rol.

El vendedor **suma** encima su flujo propio: clientes asignados, alta de cliente,
pasar pedido por el cliente, mis pedidos, por visitar. **No se reescribe** — es la
app más completa hoy; se reusa tal cual dentro del shell único.

## 4. Migración sin romper

- `/asistente` y `/vendedor` → redirect a `/app-movil`.
- Manifests: un solo manifest neutro (nombre = marca de la org). Los íconos ya
  instalados siguen abriendo (vía redirect) la app única.
- Las sesiones viejas se migran al primer ingreso (si hay `pazque-vendedor-session`
  o `aryes-session` válida, se adopta; si no, login).

## 5. Plan por partes (para construir y verificar de a poco)

1. **Shell + login único + ruteo por rol.** Una entrada que, tras login, resuelve
   rol y monta la cara correcta (reusando asistente para overview y vendedor para
   su flujo). Redirects de las rutas viejas.
2. **IA + briefing + push para el vendedor.** Enganchar los servicios compartidos en
   la cara del vendedor (hoy sólo los tiene el dueño).
3. **Pulido de navegación** (una barra inferior / tabs según rol) y retiro de la
   duplicación de login/manifest.
4. **Verificar por rol** con cuentas reales (admin, vendedor; contador/operador si
   existen) antes de dar por cerrado.

---

**Qué NO cambia:** el admin de escritorio (`/app`) sigue igual (desktop-only por
diseño). Esto es sólo la **app móvil** unificada.
