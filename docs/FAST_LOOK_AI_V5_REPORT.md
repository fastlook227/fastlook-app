# FAST LOOK AI V5 · Reporte final

Fecha: 2026-12-29 · rama `feat/fastlook-vision`. Plan maestro: [FAST_LOOK_AI_V5_PLAN.md](FAST_LOOK_AI_V5_PLAN.md).

## Resumen honesto

| Categoría | Cantidad |
|---|---|
| ✅ Implementado y probado | 4 piezas |
| 🔧 Implementado pero pendiente de activación | 2 piezas |
| 📐 Diseñado pero no implementado | 5 piezas |
| 🚫 Bloqueado por permisos / credenciales | 3 piezas |

---

## ✅ Implementado y probado

### 1. Fase 3 — Vision en Venta normal y rápida (prioritaria)
- Importado `BotonVisionIA` en [app/page.tsx](app/page.tsx).
- El botón se renderiza junto al OCR local en la barra de acciones del buscador de Venta (normal y rápida).
- `onElegir` pega el código o término en el buscador existente (`setBusquedaVenta`); el vendedor confirma tocando el resultado. **No hay auto-carrito ni cambio de precios.**
- Reutiliza el mecanismo oficial del POS (`agregarProductoVentaRapida`, etc.), nada paralelo.

### 2. Fase 7 — Animaciones ligeras del panel de visión
- `@keyframes fl-vision-fade-in` (aparición suave del modal) y `fl-vision-pulse` (ícono de aviso) en [app/globals.css](app/globals.css).
- Cards escalonadas (0.04 s por tarjeta).
- Bloque `@media (prefers-reduced-motion: reduce)` que apaga todas las animaciones.

### 3. Fase 8 — Seguridad reforzada en endpoints nuevos
- JWT validado vía `obtenerPerfilAutenticado` en cada ruta.
- Rol verificado en servidor: `/vision/conocimiento` y `/vision/tareas` rechazan Vendedor con 403 para operaciones admin.
- Validación de entrada con zod (UUID, longitudes, enums, formato fecha).
- Escritura sólo via `service_role` (nunca desde el navegador).
- Tabla no instalada responde 503 con mensaje accionable, nunca filtra el error crudo.

### 4. Fase 9 — Pruebas (43/43 verde, build limpio)
- 7 nuevas de V5:
  - La IA se ofrece junto al escáner en Venta.
  - Vendedor no puede escribir conocimiento (403).
  - `GET conocimiento` exige `producto_id` UUID.
  - Vendedor no puede crear tareas (403).
  - `PATCH tarea` sin id → 400.
  - SQL declara RLS y revoca escrituras directas.
  - CSS tiene keyframes con respeto a `prefers-reduced-motion`.
- `npm run build` limpio en worktree aislado.

---

## 🔧 Implementado pero pendiente de activación

### A. Fase 4 — Conocimiento de ventas
Qué está listo:
- Tabla `vision_conocimiento_ventas` con 12 campos (título, descripción, beneficios, características, compatibilidades, FAQs, objeciones, instalación, venta cruzada, advertencias, aprobación, auditoría).
- RLS: lectura `authenticated` filtra `aprobado = true` salvo Admin. Escritura revocada de `authenticated`.
- Endpoint [app/api/vision/conocimiento/route.ts](app/api/vision/conocimiento/route.ts):
  - `GET ?producto_id=…` lectura filtrada por RLS.
  - `POST` crear/actualizar (Admin).
  - `DELETE ?id=…` (Admin).

Pasos para activar:
1. Aplicar [fastlook_ai_v5.sql](fastlook_ai_v5.sql) en Supabase.
2. (Opcional) Construir UI admin para redactar entradas y consulta del vendedor.

### B. Fase 5.D — Tareas a empleados
Qué está listo:
- Tabla `vision_tareas_empleados` con responsable, creador, producto, ubicación, descripción, prioridad, fecha límite, estado (`pendiente|en_curso|completada|cancelada`), observaciones, evidencia.
- RPC `contar_tareas_pendientes_propias` (SECURITY DEFINER) para badge en UI.
- Endpoint [app/api/vision/tareas/route.ts](app/api/vision/tareas/route.ts):
  - `GET` lista tareas visibles al usuario (propias; Admin ve todas).
  - `POST` crea tarea validando que el responsable exista y esté activo (Admin).
  - `PATCH ?id=…` responsable/creador/Admin cambian estado y observaciones.
- **Campo `notificado_externamente: false` en la respuesta**: nunca afirmamos que el empleado recibió notificación externa.

Pasos para activar:
1. Aplicar [fastlook_ai_v5.sql](fastlook_ai_v5.sql).
2. (Opcional) UI en la bandeja del vendedor.
3. (Posterior) Integración WhatsApp/push — requiere permisos y proveedor.

---

## 📐 Diseñado pero no implementado (documentado en el plan)

- **1.3** Panel admin de indexación visual. Endpoint `GET /api/vision/indexar` ya devuelve estado; falta UI dedicada.
- **5.A** Cambiar precios por asistente. Requiere flujo robusto de confirmación, auditoría antes/después y validación de permisos. No lo escribí sin auditar primero el flujo actual de edición de precio.
- **5.B** Arreglar fotografías con IA. Requiere elegir proveedor de edición (DALL-E inpaint, Replicate, etc.) y cuidar que no invente etiquetas/marcas. Mejor fase separada.
- **5.C** Crear publicaciones. Boceto: `POST /api/vision/publicaciones` que llama a OpenAI con el producto + conocimiento y guarda un borrador. No lo entregué para no inflar este commit sin UI que lo explote.
- **6** Chat unificado. Requiere orquestador con herramientas registradas (price_set, task_create, publish_draft, etc.) y validación por tool-call. Esquema diseñado, código no.

---

## 🚫 Bloqueado por permisos / credenciales / servicios externos

- **Proveedor de embeddings visuales activo** (Cohere o Vertex). Hasta que el dueño apruegue, `VISION_EMBEDDING_PROVIDER=none` y la búsqueda visual global devuelve `omitido_sin_proveedor` con aviso claro.
- **Búsqueda externa Google** (Vision WEB_DETECTION o similar). No se cablea sin cuenta GCP y tope de gasto explícito.
- **Publicación automática a redes sociales**. No se hace sin API oficial, autorización por página y confirmación por publicación.

---

## Migraciones SQL pendientes (no ejecutadas)

| Archivo | Qué hace |
|---|---|
| [fastlook_ai_v5.sql](fastlook_ai_v5.sql) | Crea `vision_conocimiento_ventas` + `vision_tareas_empleados` + RLS + RPC `contar_tareas_pendientes_propias` |
| [fastlook_ai_v5_rollback.sql](fastlook_ai_v5_rollback.sql) | Revierte |

Pendientes anteriores (de V3/V4, aún no ejecutadas):
- `fastlook_vision_indice.sql` — pgvector + índice visual.

---

## Variables de entorno

Nuevas en V5: ninguna obligatoria. Reutiliza las de V4 (`OPENAI_API_KEY`, `OPENAI_VISION_*`, `VISION_EMBEDDING_PROVIDER` / `COHERE_API_KEY` si se activa).

---

## Costos estimados

Sin cambios respecto a V4:
- OpenAI `gpt-4o-mini` multimodal: ~$0.003 USD por identificación.
- Comparación visual opt-in (OpenAI): ~$0.003 extra.
- Embeddings Cohere (si se activa): ~$0.0001 USD por imagen.
- Conocimiento de ventas: 0 USD (sólo lecturas/escrituras Supabase).
- Tareas: 0 USD.

---

## Pruebas realizadas

Todas automatizadas, ninguna contra servicios reales:
- `node --test tests/vision-identificar.test.ts` → **43/43**.
- `npm run build` → **limpio** en worktree aislado.
- Verificación estructural de SQL: RLS, revocaciones, RPCs.
- Verificación de UI: botón en Venta importado y conectado al buscador existente.

---

## Pasos para probar desde móvil

1. Esperar que Vercel regenere Preview (push dispara deploy automáticamente).
2. Abrir el Preview en el teléfono, autenticarse.
3. **Fase 3 (Venta)**: ir a Generar Venta → verás dos botones nuevos junto al buscador: 📷 "Foto o etiqueta" (OCR local) y ✨ "IA". Pulsa IA, toma foto de una pieza, elige un candidato: la búsqueda se llena. Confirma tocando la tarjeta del producto para agregar al carrito.
4. **Fase 7 (animaciones)**: al abrir el modal de IA, nota la aparición suave y las cards escalonadas. Si tienes "Reducir movimiento" activo en iOS/Android, verás todo sin animación.
5. **Conocimiento y tareas**: no hay UI todavía; para probarlas aplica primero `fastlook_ai_v5.sql` y usa cURL o Postman.

## Instrucciones para KIKEADMIN

- Para activar conocimiento: aplicar SQL y luego `POST /api/vision/conocimiento` con tu JWT Admin.
- Para asignar tarea: `POST /api/vision/tareas {"responsable_id":"<uuid>","descripcion":"Acomoda estante A1","prioridad":"alta"}`.
- El sistema **nunca** cambia precios ni ubicaciones automáticamente. Cualquier acción destructiva pedirá confirmación explícita cuando se implemente.

## Instrucciones para vendedores

- En Venta, usa el nuevo botón **IA** cuando no conozcas el código del producto. La foto llena el buscador; el vendedor sigue tocando para agregar como siempre.
- Las tareas asignadas por el Admin aparecerán en tu bandeja una vez que la UI esté lista (en breve).

## Limitaciones conocidas

1. La integración de Vision en Venta sólo **llena el buscador**, no agrega al carrito automáticamente — por seguridad.
2. No hay UI de Conocimiento ni Tareas todavía; los endpoints funcionan por API hasta que armemos la UI.
3. La búsqueda visual global requiere activar un proveedor; mientras tanto el flag se ignora con aviso.
4. No hay auditoría con historial antes/después todavía; las tablas tienen `creado_at`/`actualizado_at` como mínimo.
5. Tareas quedan guardadas pero **no notifican externamente**. Nunca decimos lo contrario.

## Riesgos que debes saber

- Si por error apruebas y aplicas `fastlook_ai_v5.sql` sin querer, las tablas se crean vacías — no afectan ninguna otra tabla. El rollback es inmediato con `fastlook_ai_v5_rollback.sql`.
- Las policies verifican `rol = 'Admin' AND activo = true` directo contra `public.usuarios`. Si existieran filas con rol escrito en minúsculas o distintos ("admin", "ADMIN"), nadie pasaría la policy — por eso uso el mismo literal que ya usa el resto del repo.
- `revoke insert, update, delete ... from authenticated` no afecta a `service_role`; sigue habiendo escritura legítima desde la API server-side. Pero si por descuido alguien añadiera un `GRANT`, abriría escritura directa al navegador.

---

## Backlog priorizado para V5.1

1. **UI admin de Conocimiento** (bandeja + editor).
2. **UI de Tareas** (admin crea; vendedor marca).
3. **Activar proveedor de embeddings** + indexar inventario.
4. **5.C Publicaciones** (endpoint + plantillas + bandeja de borradores).
5. **1.3 Panel indexación** (dashboard de estado).
6. **5.A Precios con confirmación** (requiere auditoría previa del flujo actual).
7. **Chat unificado** (último, una vez estable el resto).
