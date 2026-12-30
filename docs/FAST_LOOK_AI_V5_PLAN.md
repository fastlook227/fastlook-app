# FAST LOOK AI V5 · Plan de ejecución

Fecha: 2026-12-29 · rama `feat/fastlook-vision`. Base: commit V4 `dc367e4`.

> Este documento define el alcance de V5. Para lo **entregado** en este commit, ver [FAST_LOOK_AI_V5_REPORT.md](FAST_LOOK_AI_V5_REPORT.md).

## Objetivo general

Convertir FAST LOOK Vision en una plataforma operativa: reconocimiento, venta asistida, conocimiento comercial, asignación de tareas, con auditoría y presupuestos separados. Trabajar únicamente en `feat/fastlook-vision`, sin tocar `main`, SQL de producción, inventario, precios, stock ni ubicaciones.

## Arquitectura resumida

```
┌─────────────────────────────────────────────────────────────────────┐
│                          FAST LOOK AI V5                            │
├─────────────────────────────────────────────────────────────────────┤
│  Vision (V4)        Conocimiento        Tareas        Publicaciones │
│  ┌──────────┐       ┌───────────┐       ┌──────┐      ┌──────────┐  │
│  │ Identif. │       │ CRUD admin│       │ CRUD │      │ Borrador │  │
│  │ + match  │       │ GET lectura│      │ RLS  │      │ + aprob. │  │
│  │ + índice │       │ RLS       │       │      │      │          │  │
│  └─────┬────┘       └─────┬─────┘       └───┬──┘      └────┬─────┘  │
│        │                  │                 │               │       │
│        ▼                  ▼                 ▼               ▼       │
│                     Supabase (auth, RLS, pgvector)                  │
│                                                                     │
│  OpenAI vision ◄── /api/vision/identificar                          │
│  Cohere embed  ◄── /api/vision/indexar + /identificar?modo_visual   │
│  (futuro) GCP  ◄── /api/vision/buscar-externo                       │
│                                                                     │
│  Presupuesto persistente (vision_consumo) con tope 2 USD            │
└─────────────────────────────────────────────────────────────────────┘
```

## Fases, estado y dependencias

| Fase | Entrega | Estado en V5 | Bloquea |
|---|---|---|---|
| **0** Auditoría + plan | Este documento | ✅ Completo | — |
| **1.1** Reconocimiento avanzado | V3.1 ya endurecido en V4 | ✅ Completo | — |
| **1.2** Comparación visual global | pgvector + Cohere | 🔧 Infra lista en V4; proveedor pendiente | Autorización Cohere/Vertex |
| **1.3** Panel admin indexación | Dashboard KIKEADMIN | 📐 Diseñado; endpoint listo, UI pendiente | Dependiente de 1.2 activado |
| **2** Búsqueda externa (Google) | Lens / WEB_DETECTION | 📐 Diseñado; no cableado | Autorización GCP + presupuesto |
| **3** Vision en Ventas | Botón IA junto al escáner | ✅ Completo | — |
| **4** Conocimiento comercial | Tabla + endpoints | 🔧 SQL + API listos; UI admin pendiente | Aplicar SQL |
| **5.A** Cambiar precios | Asistente con confirmación | 📐 Diseñado; no implementado | Tocar precios reales → requiere auditoría + pruebas |
| **5.B** Arreglar fotos | Edición IA | 📐 Diseñado; no implementado | Proveedor de edición de imágenes + UX antes/después |
| **5.C** Crear publicaciones | Borradores IA | 📐 Diseñado; no implementado | Bajo prioridad; empezar por plantillas |
| **5.D** Tareas a empleados | Tabla + API CRUD | 🔧 SQL + API listos; UI pendiente | Aplicar SQL |
| **6** Chat unificado | Asistente operativo | 📐 Diseñado; no implementado | Fases 4, 5.A, 5.D activas primero |
| **7** Animaciones | CSS ligero con reduced-motion | ✅ Completo (set mínimo) | — |
| **8** Seguridad/auditoría | JWT, RLS, rate-limit | ✅ Reforzado en cada endpoint nuevo | — |
| **9** Pruebas | Node --test | ✅ 43/43 | — |
| **10** Documentación | Plan + reporte | ✅ Completo | — |

Leyenda: ✅ listo · 🔧 infraestructura lista, falta un paso de activación · 📐 diseñado, no implementado

## Decisiones arquitectónicas

1. **Un solo endpoint multimodal (`/api/vision/identificar`)**, con flags opt-in (`comparar_visual`, `modo_visual_indice`), en vez de rutas separadas. Facilita presupuesto único y evita duplicar validación.
2. **Escrituras sensibles sólo via `service_role`**, nunca `authenticated` directo. La API en servidor valida rol antes de escribir. RLS es la segunda red.
3. **`SECURITY DEFINER` + `search_path = ''`** en toda RPC nueva, consistente con el patrón de `fastlook_vision_consumo.sql`.
4. **Cero gasto por defecto**: cualquier integración de pago arranca con el proveedor en `none`. Se activa con env var después de autorización.
5. **No auto-acciones**: ni el POS agrega al carrito, ni el asistente cambia precios, ni se publican redes sin confirmación humana explícita por el Admin.

## Modelo de permisos

| Acción | Vendedor | Admin |
|---|---|---|
| Identificar con IA (`/vision/identificar`) | ✅ | ✅ |
| Búsqueda visual en índice | ✅ (lectura) | ✅ |
| Indexar inventario (`/vision/indexar`) | ❌ 403 | ✅ |
| Leer conocimiento aprobado | ✅ | ✅ |
| Leer borradores de conocimiento | ❌ | ✅ |
| Crear/editar conocimiento | ❌ 403 | ✅ |
| Leer tareas propias | ✅ | ✅ |
| Leer todas las tareas | ❌ | ✅ |
| Crear tarea | ❌ 403 | ✅ |
| Marcar tarea como iniciada/terminada | ✅ (si es responsable) | ✅ |
| Cambiar precio por asistente | ❌ | 🟡 planificado con confirmación |
| Aprobar edición de fotos | ❌ | 🟡 planificado |

## Presupuestos separados

| Partida | Variable env | Default | Nota |
|---|---|---|---|
| OpenAI vision (identificar) | `OPENAI_VISION_PRESUPUESTO_USD` | 2 | Compartido con comparación visual |
| Embeddings (Cohere/Vertex) | `OPENAI_VISION_PRESUPUESTO_USD` | ← mismo pool | Cobramos conservador como llamada estándar |
| Búsqueda externa (futuro) | `VISION_EXTERNO_PRESUPUESTO_USD` | — | Pendiente de implementar aislado |
| Edición de fotos (futuro) | `VISION_EDICION_PRESUPUESTO_USD` | — | Pendiente |

Decisión ponytail: mientras no esté todo activo, un solo contador global en `vision_consumo` evita bugs de distribución. Al activar el segundo proveedor, se separan.

## Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Vendedor compromete sesión y escribe a `vision_tareas_empleados` | RLS: `revoke insert/update/delete` a `authenticated`; sólo `service_role` escribe |
| Instrucción maliciosa en una foto de internet se usa como comando | Las fotos no modifican datos; el asistente nunca ejecuta acciones a partir de texto de imágenes |
| Indexación agota presupuesto | Lotes <= 25 por llamada; presupuesto `vision_consumo` detiene al llegar al tope |
| Dos admins editan conocimiento a la vez | `actualizado_at` + último escribe gana (aceptable en V5 con un solo dueño); mejorar con optimistic locking si hay conflictos |
| Dim del vector cambia por proveedor | SQL fija `vector(1024)`; documentado qué cambiar para Vertex (1408) o CLIP-L/14 (768) |

## Cómo seguir

Prioridad sugerida tras este commit:
1. Aplicar `fastlook_ai_v5.sql` cuando el dueño apruebe (habilita conocimiento y tareas).
2. Decidir proveedor de embeddings visuales (Cohere es la ruta más corta).
3. Construir UI admin para **Conocimiento** (listado, formulario) y **Tareas** (bandeja Admin + bandeja Vendedor).
4. Fase 5.A (precios) sólo tras auditoría concreta del flujo actual de edición de precio.
