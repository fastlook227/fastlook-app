# FAST LOOK AI V5.1 · Reporte final

Fecha: 2026-12-30 · rama `feat/fastlook-vision`. Base V5: `18864e9`.

## En una línea

Centro FAST LOOK AI con chat administrativo, panel de conocimiento comercial y bandeja de tareas, con confirmación humana explícita antes de ejecutar cualquier acción que cambie estado. Nada se ejecuta a partir de texto libre sin que el Admin pulse "Confirmar".

---

## ✅ Implementado y probado

| Pieza | Archivo | Qué hace |
|---|---|---|
| **Motor de intenciones** | [lib/vision/asistenteAdmin.ts](lib/vision/asistenteAdmin.ts) | Convierte una orden natural en una propuesta estructurada con contrato zod cerrado (`crear_tarea`, `guardar_conocimiento`, `consulta_tareas`, `consulta_libre`, `no_entendido`). Nunca ejecuta |
| **Endpoint asistente** | [app/api/vision/asistente-admin/route.ts](app/api/vision/asistente-admin/route.ts) | Admin-only. Presupuesto, zod, OpenAI responses.parse. Resuelve nombres textuales contra `usuarios` y `productos` para que la UI elija si hay ambigüedad. 403 vendedor · 429 presupuesto · 503 migración faltante · 502 propuesta inválida |
| **Centro IA (shell)** | [components/fast-look-ai/CentroIA.tsx](components/fast-look-ai/CentroIA.tsx) | Tres pestañas: Chat (Admin), Conocimiento, Tareas. Vendedor arranca en Tareas; Admin en Chat |
| **Chat administrativo** | [components/fast-look-ai/ChatAdministrativo.tsx](components/fast-look-ai/ChatAdministrativo.tsx) | Historial local (últimos 6 mensajes al servidor), propuesta con selector cuando hay candidatos múltiples, botón explícito "Confirmar y ejecutar" |
| **Panel conocimiento** | [components/fast-look-ai/PanelConocimiento.tsx](components/fast-look-ai/PanelConocimiento.tsx) | Selector de producto, lista aprobada visible a cualquier rol, editor sólo Admin con campos: título, descripción, beneficios, compatibilidades, objeciones, venta cruzada, advertencias |
| **Panel tareas** | [components/fast-look-ai/PanelTareas.tsx](components/fast-look-ai/PanelTareas.tsx) | Filtro por estado (pendiente / en curso / completada / todas), estados avanzan con botón, Admin puede cancelar |
| **Entrada en nav** | [lib/navegacion/configuracion.ts](lib/navegacion/configuracion.ts) + [types/index.ts](types/index.ts) + [app/page.tsx](app/page.tsx) | Nueva tab `fast-look-ai` visible para Admin y Vendedor, con icono Sparkles |
| **Estilos** | [app/globals.css](app/globals.css) | Paleta FAST LOOK, tarjetas con prioridad, responsive móvil, `prefers-reduced-motion` respetado |
| **Tests** | [tests/vision-identificar.test.ts](tests/vision-identificar.test.ts) | **51/51 verde**. 8 nuevos V5.1: 403 vendedor, 503 migración, schema cerrado, intención inventada rechazada, fecha_limite válida, tab visible, historial recortado, confirmación obligatoria |

### Flujo "Dile a Kaminari que acomode los filtros de aceite en A1"
1. Admin pulsa pestaña Chat, escribe la orden.
2. UI → `POST /api/vision/asistente-admin` → propuesta `crear_tarea` + candidatos empleado/producto encontrados en Supabase.
3. UI muestra la propuesta. Si hay varios Kaminari, botones de radio para elegir. Igual con producto.
4. Admin pulsa **Confirmar y ejecutar**.
5. UI → `POST /api/vision/tareas` con `responsable_id` y `producto_id` reales. Devuelve `notificado_externamente: false`.
6. La tarea queda en bandeja; Kaminari la ve en su propia pestaña Tareas.

### Flujo "Guarda esta instrucción para vender los puños PROTAPER…"
1. Admin escribe la orden con el contenido.
2. Propuesta `guardar_conocimiento` + candidatos de producto.
3. Admin elige producto, pulsa **Confirmar**.
4. UI → `POST /api/vision/conocimiento` con `aprobado: true`.
5. Vendedores ven la entrada en su pestaña Conocimiento la próxima vez que seleccionen ese producto.

---

## 🔧 Implementado, pendiente de aplicar SQL

Las tablas `vision_conocimiento_ventas` y `vision_tareas_empleados` ya están diseñadas en [fastlook_ai_v5.sql](fastlook_ai_v5.sql) (de V5). Las APIs y la UI de V5.1 **las usan directamente**: sin aplicar el SQL, los endpoints responden 503 con mensaje claro y la UI muestra un aviso.

Para activar:
1. Aplicar `fastlook_ai_v5.sql` en Supabase producción.
2. Abrir **FAST LOOK AI** en el teléfono. Si la migración está, todo funciona.

---

## 📐 Diseñado pero no implementado (V5.2+)

- **Asignar tarea con evidencia fotográfica** — falta subir a storage privado. Diseñado en el plan V5; el campo `evidencia_url` existe pero no hay UI de upload todavía.
- **Historial de edición de conocimiento** (quién cambió qué y cuándo) — hoy sólo tenemos `actualizado_at` y `autor_id` del último cambio.
- **Cambiar precios con el chat** (intención `cambiar_precio`) — requiere auditar el flujo actual de precios. No añadí esa intención al contrato porque un bug ahí sería caro.
- **Editar fotografías con IA** — requiere proveedor externo + UX de antes/después.
- **Crear publicaciones** — borrador + guardado en tabla nueva; chico, queda para V5.2.
- **Notificaciones externas** (WhatsApp/push al empleado al asignar tarea) — la respuesta del endpoint ya trae `notificado_externamente: false` para dejarlo claro. Cuando se cablee, se cambia a `true` sólo si el envío real ocurrió.

---

## 🚫 Bloqueado por credenciales / autorización

- Proveedor de embeddings visuales (Cohere/Vertex) sigue en `none`.
- Google Lens / Vision WEB_DETECTION sin cuenta GCP.
- Publicación a redes sociales sin API oficial.
- Cualquier operación facturable masiva (indexación completa, generación de imágenes) espera autorización.

---

## Arquitectura

```
Admin teléfono
    │
    ▼
FAST LOOK AI (tab)
    ├─ Chat ──► POST /api/vision/asistente-admin
    │              ├─ OpenAI responses.parse (schema zod cerrado)
    │              ├─ Resolución Supabase (usuarios, productos)
    │              └─ Devuelve propuesta + candidatos; NO ejecuta
    │
    │     [Admin confirma manualmente]
    │
    ├─ ──► POST /api/vision/tareas        (si crear_tarea)
    ├─ ──► POST /api/vision/conocimiento  (si guardar_conocimiento)
    │
    ├─ Conocimiento ──► GET/POST/DELETE /api/vision/conocimiento
    └─ Tareas       ──► GET/POST/PATCH  /api/vision/tareas

Vendedor teléfono
    └─ FAST LOOK AI → Conocimiento (lectura aprobada) + Tareas (propias)
```

## Endpoints

| Ruta | Método | Rol | Qué hace |
|---|---|---|---|
| `/api/vision/asistente-admin` | POST | Admin | Convierte orden natural en propuesta (no ejecuta) |
| `/api/vision/conocimiento` | GET | Authenticated | Lista entradas aprobadas de un producto (Admin ve borradores) |
| `/api/vision/conocimiento` | POST | Admin | Crea/actualiza entrada |
| `/api/vision/conocimiento` | DELETE | Admin | Elimina entrada |
| `/api/vision/tareas` | GET | Authenticated | Propias; Admin ve todas |
| `/api/vision/tareas` | POST | Admin | Crea tarea tras validar responsable activo |
| `/api/vision/tareas` | PATCH | Responsable / Creador / Admin | Cambia estado y observaciones |

## Tablas requeridas (SQL ya preparado)

- `vision_conocimiento_ventas` — en [fastlook_ai_v5.sql](fastlook_ai_v5.sql)
- `vision_tareas_empleados` + tipos enum — en [fastlook_ai_v5.sql](fastlook_ai_v5.sql)
- `vision_consumo` — ya aplicada en producción (V2)

## Permisos

Mismo patrón que V5: RLS para lectura filtrada, escritura revocada de `authenticated`, API server-side valida rol antes de escribir vía `service_role`. El chat administrativo adicional comprueba rol `Admin` **antes** de llamar a OpenAI.

## Pruebas

```
node --test tests/vision-identificar.test.ts
─────────────────────────────────────────────
tests 51 · pass 51 · fail 0
```

Cobertura relevante V5.1:
- Vendedor no accede al asistente admin (403).
- Si la migración de presupuesto no está, responde 503 (no cae silencioso).
- El schema de propuestas rechaza intenciones inventadas ("borrar_todo") → prompt injection blindada.
- Formato de fecha validado (YYYY-MM-DD).
- La nav expone la tab para ambos roles.
- Historial recortado a 6 mensajes antes de ir al modelo.
- Confirmación explícita antes de ejecutar.

Además `npm run build` limpio.

## Costos

Una llamada al asistente admin ≈ **$0.003 USD** (gpt-4o-mini, ~600 output tokens máx). Cuenta contra el mismo tope `OPENAI_VISION_PRESUPUESTO_USD` (default $2). El tope detiene al llegar sin excepción.

Conocimiento y tareas: 0 USD (sólo Supabase).

## Limitaciones conocidas

1. El modelo puede proponer un empleado o producto que luego el servidor **no encuentre** en la base. La UI muestra "No encontramos …" y el Admin no puede confirmar. Sin ejecución falsa.
2. El historial del chat es local (no persiste entre sesiones). Para historial server-side habría que una tabla `vision_chat_mensajes`; no la añadí para no inflar el commit.
3. El chat **no transmite instrucciones a empleados** — la tarea queda en su bandeja. Para notificación push/WhatsApp hace falta integración aparte.
4. El selector de producto del formulario carga hasta 500 productos; para catálogos mayores conviene un autocompletar server-side.
5. No hay auditoría con "antes/después" en cambios de conocimiento — hoy sólo `actualizado_at` + `autor_id` del último cambio.
6. El Admin puede cambiar el estado de cualquier tarea (incluso cancelarla); el Vendedor sólo avanza las propias.

## Riesgos

- **Prompt injection vía orden del Admin**: dado que es Admin quien escribe, el riesgo es bajo. Aun así, el contrato cerrado de intenciones (zod discriminated union) impide que el modelo proponga acciones fuera de las 5 declaradas.
- **Confusión de empleados con el mismo nombre**: el endpoint devuelve hasta 5 candidatos; la UI pide elegir. Si eliges mal, la tarea va al empleado equivocado — pero queda en bandeja, no se ejecuta nada irreversible.
- **Un Admin comprometido puede asignar tareas en masa** — está logueado y es la autoridad; es el modelo esperado. Lo que impide un Vendedor comprometido escribir es la revocación de `insert` directa (sólo `service_role` escribe, y la API server-side exige `rol = Admin`).

## Pasos para probar desde móvil

1. Esperar Preview de Vercel (push automático).
2. Abrir el Preview, autenticarse como Admin.
3. En la navegación, pulsar **FAST LOOK AI**.
4. Pestaña **Chat**:
   - "Dile a Kaminari que acomode los filtros de aceite en A1." → propuesta → confirmar.
   - "¿Qué tareas tiene Kaminari?" → consulta.
   - "Guarda esta instrucción para vender los puños PROTAPER: pregunta siempre la moto del cliente y muestra los colores." → propuesta → confirmar.
5. Pestaña **Conocimiento**: elige un producto; crea una entrada; verifica que se vea aprobada.
6. Pestaña **Tareas**: filtra por pendientes; cambia el estado de una.
7. Autenticarse como Vendedor (otro usuario). Debería ver **FAST LOOK AI** con sólo Conocimiento y Tareas — sin Chat.

## Guía para KIKEADMIN

- **Darle instrucciones a la IA**: en Chat, escribe como si hablaras con un asistente humano. Siempre te va a pedir confirmación antes de guardar o crear.
- **Enseñar a vender un producto**: ve a Conocimiento → elige producto → Añadir entrada → llena los campos y guarda. Los vendedores verán la entrada aprobada en su propio panel.
- **Asignar una tarea**: en Chat di "Dile a <nombre> que …". Elige al empleado correcto si hay varios. Confirma. Nota que el empleado **no recibe notificación externa** por ahora — sólo la ve en su bandeja.
- **Revisar el trabajo**: ve a Tareas → filtra por **En curso** o **Completada** para ver qué está haciendo cada quien.

## Guía para vendedores

- **Consultar cómo vender un producto**: entra a FAST LOOK AI → Conocimiento → elige el producto. Verás sólo lo aprobado por el Admin.
- **Ver tus tareas**: Tareas → Pendiente. Pulsa "Marcar en curso" para comenzar, luego "Marcar completada".
- **No puedes editar** conocimiento ni asignar tareas: sólo el Admin.

## Próximas funciones (backlog V5.2)

1. Notificación push/WhatsApp del empleado al crearse una tarea (con autorización).
2. Historial de cambios de conocimiento.
3. Chat persistente (tabla `vision_chat_mensajes`).
4. Intención `cambiar_precio` tras auditar el flujo actual de precios.
5. Intención `crear_publicacion` + borradores guardados.
6. Panel admin de indexación visual (de V4).
7. Chat unificado con streaming.
