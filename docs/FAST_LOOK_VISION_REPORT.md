# FAST LOOK Vision · Reporte

Fecha: 2026-12-29 · rama `feat/fastlook-vision`, **sin commit a main, sin SQL ejecutado en producción, sin cambios en inventario**.

## V4 — Búsqueda visual global por embeddings (29-dic-2026)

Problema: el matching V3.1 depende de que OpenAI genere palabras que existan en el nombre del producto. Si un protector real se llama `"ACM-01 rojo"` en inventario, ninguna palabra coincide y queda invisible para la IA. V4 añade un camino independiente del texto: embeddings visuales + pgvector.

### Arquitectura

```
Foto del usuario ──► POST /api/vision/identificar?modo_visual_indice=1
                     │
                     ├─► OpenAI multimodal (observación V3.1, matching textual)
                     │
                     └─► Proveedor de embeddings visuales ──► vector
                                                               │
                                                               ▼
                                                     Supabase pgvector
                                                     (vision_indice_productos)
                                                               │
                                                               ▼
                                              RPC buscar_vecinos_visuales
                                              (coseno, top-5, dist ≤ 0.6)
                                                               │
                                                               ▼
                                             Candidatos tipo="visual"
                                             Confianza por distancia:
                                               ≤0.15 alta · ≤0.35 media · resto baja
```

### Tecnología y costos (referencia, pendiente de autorización)

| Proveedor | Modelo | Dim | Costo por imagen | Notas |
|---|---|---|---|---|
| Cohere | `embed-v4.0` (image) | 1024 | ~$0.0001 (0.10 USD / 1M tokens equiv.) | Recomendado por simplicidad: solo API key |
| Google Vertex AI | `multimodalembedding@001` | 1408 | ~$0.0001 | Más preciso, pero requiere service-account y ajustar `vector(1408)` en el SQL |
| OpenAI | — | — | — | **No ofrece embeddings de imagen.** Nunca sustituir por embeddings de texto |

**Default implementado**: `VISION_EMBEDDING_PROVIDER=none` — infraestructura completa sin gasto. Hasta que apruebes, ninguna llamada facturable se dispara.

### Entregado en este commit

1. **SQL preparado, no aplicado**: [fastlook_vision_indice.sql](fastlook_vision_indice.sql) + [fastlook_vision_indice_rollback.sql](fastlook_vision_indice_rollback.sql). Habilita `vector`, crea `vision_indice_productos(producto_id PK, imagen_hash, embedding vector(1024), modelo, version, dim, indexado_at)`, índice IVFFLAT coseno, RLS lectura `authenticated`, 3 RPCs (`buscar_vecinos_visuales`, `estado_indice_visual`, `upsert_vision_indice`) con `SECURITY DEFINER` + `search_path = ''`. `upsert_vision_indice` solo `service_role`.
2. **`lib/vision/embeddingImagen.ts`**: interfaz `generarEmbeddingImagen(buffer, mime) → {vector, modelo, version, dim}` con switch Cohere / Vertex / none. `hashImagen` (SHA-256) para deduplicación.
3. **`lib/vision/indiceVisual.ts`**: `buscarPorEmbedding` consume la RPC, filtra distancia >0.6, mapea a `CandidatoVision` con `tipo: 'visual'` y `confianza_match` por distancia. `leerEstadoIndice` para dashboards admin.
4. **`/api/vision/indexar`** (Admin, POST): lotes de hasta 25 por llamada (default 10). Idempotente: salta productos cuyo `imagen_hash` no cambió. Descarga la miniatura (`imagen_thumbnail_url` si existe, si no `imagen_url`). Reintentos por fallo transitorio quedan al cliente que llama. Vendedor → 403. Sin proveedor → 503.
5. **Extensión a `/api/vision/identificar`**: nuevo flag `modo_visual_indice=1`. Genera embedding de la foto subida y añade vecinos del índice como candidatos, deduplicando con los textuales. Nuevo campo de respuesta `indice_visual` con `{solicitado, proveedor, estado, vecinos_encontrados, motivo}`. Si el proveedor o la migración no existen, el flujo V3.1 sigue funcionando y la UI muestra el motivo.
6. **UI**: nuevo checkbox "Buscar por similitud visual en el inventario indexado". La respuesta muestra una línea de advertencia cuando el índice no está disponible.

### No entregado (consciente, documentado)

- **Confirmaciones del trabajador para retroalimentación**: pendiente SQL (`vision_confirmaciones` con `producto_id`, `imagen_hash`, `decision 'match'|'reject'`, `confirmado_por`, `confirmado_en`). No lo escribí porque implica otro proceso administrativo y no hay vector claro sin el feedback loop previo. Si apruebas el proveedor, lo entrego en el siguiente commit con el SQL + endpoint + UI.
- **Progreso en vivo durante indexación masiva**: ahora mismo `/api/vision/indexar` procesa un lote por llamada y devuelve el estado. Un cliente admin puede llamar repetidamente hasta que `estado.pendientes === 0`. Si quieres una vista "ejecutándose", es otra pantalla.
- **Cableado real del proveedor Vertex**: dejé la rama como stub documentado. Cohere es trivial de activar (API key); Vertex necesita service-account OAuth2 y cambiar dimensión a 1408 en el SQL.
- **Análisis de costos por lote del inventario completo**: depende de cuántos productos con imagen tenga (`GET /api/vision/indexar` lo reporta cuando el proveedor esté configurado y la migración aplicada). Con Cohere @ $0.0001/img: 1000 fotos ≈ $0.10 USD. 10 000 fotos ≈ $1 USD. El tope actual de `vision_consumo` es $2 USD estimado — quedarse corto es probable si hay mucho inventario; subir el tope a $5 USD cubre con holgura.

### Cómo activar la búsqueda visual real

1. **Decide proveedor** (recomendado: Cohere). Crea la cuenta y genera la API key.
2. **Aplica SQL** en Supabase producción: `fastlook_vision_indice.sql`. Con Cohere la dimensión 1024 queda; con Vertex, cambia `vector(1024)` → `vector(1408)` antes de aplicar.
3. **Añade envs** en Vercel: `VISION_EMBEDDING_PROVIDER=cohere`, `COHERE_API_KEY=...`.
4. **Indexa** desde el panel admin llamando `POST /api/vision/indexar` con `{"lote": 10}` repetidamente hasta que `estado.pendientes === 0`. También puedes forzar reindexar todo con `{"lote": 10, "forzar": true}`.
5. **Prueba** desde el modal de IA con el nuevo checkbox "Buscar por similitud visual…".

### Pruebas (36/36 verde, build limpio)

Nuevos tests V4: proveedor `none` lanza error claro; `hashImagen` determinista; `buscarPorEmbedding` mapea a `CandidatoVision` con confianza por distancia; `PGRST202` → `no_instalado`; distancias altas se descartan (no hay falsos positivos); indexar con Vendedor → 403; indexar sin proveedor → 503; el SQL declara pgvector + tabla + 3 RPCs + RLS.

### Lo que NO cambió

Ventas, precios, stock, códigos, ubicaciones, columna `productos.ubicacion`, flujo de confirmación manual (sigue siendo el trabajador quien confirma tocando un candidato). Presupuesto `vision_consumo` intacto; la indexación es facturable **sólo** si se configura un proveedor, y entonces cada lote cuenta como una llamada del tope estándar (conservador — el costo real del embedding es mucho menor que $0.003).

---

## V3.1 — Correcciones a falsos positivos (29-dic-2026)

Dos casos reales en el teléfono dispararon este cambio:

- **Protectores/cubremanos negro-rojo → focos y barras LED**. El prompt generaba `terminos_busqueda: ["protector","moto","LED"]` y el buscador textual del asistente arrastraba cualquier producto con "moto" o "LED" en nombre/descripción.
- **Gomas estriadas multicolor → "tapete antideslizante ODYSSEA"**. El OCR leyó una marca en relieve y el matching la tomó como marca confirmada, pisando la geometría real (perfil interior en U, estrías, sin adhesivo).

Causa raíz: **palabras genéricas colaban al buscador** y **no había verificación función↔candidato**. Además, la etiqueta "Identificación confiable" se basaba únicamente en la confianza visual del modelo, sin considerar si el candidato realmente encajaba.

Correcciones aplicadas:

1. **Prompt endurecido** (`lib/vision/identificar.ts`). Observa GEOMETRÍA, PUNTOS DE MONTAJE y FUNCIÓN mecánica antes de leer texto. Texto en relieve, invertido o parcialmente visible → `nombres_comerciales_posibles` (hipótesis) y `es_etiqueta_legible=false`, nunca `marca` confirmada. `terminos_busqueda` prohibe palabras sueltas genéricas (moto, LED, goma, plástico, universal, colores sueltos).
2. **Stop-words en matching** (`lib/vision/matching.ts`). Antes de pasar al buscador textual, `filtrarTerminos` descarta términos de UNA palabra que sean genéricos. Frases con contexto específico ("goma de estribo") se conservan.
3. **Verificación de hipótesis**. Función `esCompatibleConHipotesis`: al menos una palabra significativa de `tipo_pieza`/`funcion_probable` debe aparecer en el nombre o categoría del candidato. Los focos no comparten "protector" ni "manubrio" → descartados.
4. **Marca sólo si es legible**. Si `es_etiqueta_legible=false`, `marca` y `modelo` NO se incorporan al término de búsqueda; la marca queda como hipótesis en la UI. Evita que ODYSSEA en relieve traiga el tapete.
5. **Dos confianzas separadas** en la API y la UI: `nivel_incertidumbre` (confianza visual del modelo sobre QUÉ pieza es) y `confianza_match: 'alta'|'media'|'baja'` por candidato (qué tan bien encaja). La etiqueta "Identificación confiable" sólo aparece cuando ambas son altas. Cualquier otro caso muestra "parcial · verifica" o "incierta".
6. **OCR tentativo**. Cuando `es_etiqueta_legible=false`, la UI muestra la marca bajo "Nombres posibles" (hipótesis), no bajo "Lectura de etiqueta".
7. **Diagnóstico visual seguro** en la respuesta del route (`diagnostico_visual`): `{solicitado, candidatos_total, candidatos_con_imagen, imagenes_comparadas, resultado, motivo}`. Nunca expone `OPENAI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` ni ningún token.
8. **Recuperación alternativa cuando no hay texto**: si los términos filtrados y la marca legible quedan vacíos, el matching devuelve 0 candidatos con aviso explícito (`"No encontramos una coincidencia confiable..."`). Objetivo 10 cumplido: **cero candidatos es una respuesta válida**. No enviamos todo el inventario al modelo; una estrategia por embeddings visuales queda **documentada como mejora futura**, no cableada.
9. **Tests de regresión** (`tests/vision-identificar.test.ts`): protector vs iluminación, goma de estribo vs tapete, marca en relieve ignorada, confianza_match de códigos exactos, 0 candidatos legítimos, forma del diagnóstico visual, prompt pide geometría/montaje/función. 28/28 verde. Build limpio (`npm run build`).

Lo que **no** cambió: presupuesto persistente en Supabase, RLS, permisos, rate-limit, modelos permitidos, cómo se registra el consumo.


## Qué funciona realmente hoy

En la pestaña **¿Dónde está? → Buscar producto** hay cuatro vías para identificar una pieza y ver sus ubicaciones:

1. **Escribir** (el buscador textual de siempre).
2. **Escanear código** con la cámara (`ScannerCodigoBarras`, BarcodeDetector nativo ↔ ZXing).
3. **Foto o etiqueta** · `BotonEscanerFoto`. Totalmente en el dispositivo: barcode + OCR Tesseract + match con inventario y proveedores. No gasta IA.
4. **Identificar con IA** · `BotonVisionIA` **(persistente, con jerarquía de coincidencias)**. Sube foto comprimida a `/api/vision/identificar`, que:
   - Valida el modelo contra una lista permitida (`gpt-4o-mini`, `gpt-4o`, `gpt-4.1-mini`, `gpt-4.1`).
   - Valida JWT y perfil activo.
   - Registra consumo y rate-limit **en Supabase**, atómicamente (RPC bajo lock).
   - Si la migración no está aplicada, **rechaza con 503 e instrucciones claras**. No cae en memoria.
   - Llama al modelo con `responses.parse` + zod schema.
   - Clasifica los candidatos por jerarquía (ver abajo).
   - Devuelve observación, hasta 5 candidatos tipados, ambigüedad explícita, modelo, latencia y estado del presupuesto.

Tarjeta de producto resultante: foto, código FL, precio, stock, todas las asignaciones de ubicación, botón **Ver en mapa** (abre `MapaFastLook` 3D con `enfocar`), y **Asignar lugar** disponible por pestaña para quien tiene `panel.puede_asignar`.

## Jerarquía de coincidencias ([lib/vision/matching.ts](../lib/vision/matching.ts))

| Prioridad | Tipo | Puntaje | Fuente |
|---|---|---|---|
| 1 | `codigo_barras_exacto` | 1.00 | `productos.codigo_barras` igual al código impreso/leído |
| 2 | `codigo_interno_exacto` | 0.95 | `productos.codigo` igual al código impreso/leído |
| 3 | `ambiguo` | 0.90 | El mismo código es barras de un producto Y código interno de OTRO: devuelve **ambos** y marca `ambiguo: true`. El aviso de UX lo señala explícitamente. |
| 4 | `textual` | del asistente | Búsqueda textual del buscador del asistente con los términos de la IA |
| 5 | `parecido` | ≤ 0.62 | Fallback por similitud (último recurso) |

No se agregan productos al carrito, no se cambian precios/stock/ubicaciones automáticamente.

Los códigos pasan por un alfabeto seguro (`^[A-Za-z0-9][A-Za-z0-9 ._/-]{1,63}$`) antes de usarse en el filtro PostgREST; un código con comas o paréntesis se descarta (probado).

## Seguridad y control de consumo

- **Clave API sólo en servidor**: `lib/openai.ts` lanza si falta `OPENAI_API_KEY`. Nunca llega al navegador.
- **Modelo controlado en el servidor**: `OPENAI_VISION_MODEL` se valida contra lista permitida; si falla, 500 con mensaje de configuración. El cliente no puede enviar su propio modelo.
- **Autenticación**: `obtenerPerfilAutenticado` exige JWT Supabase + perfil activo (Admin o Vendedor).
- **Presupuesto persistente y atómico**: tabla `vision_consumo` + función `registrar_vision_consumo(usuario, usd, modelo, tope, limite_hora)` con `LOCK TABLE ... IN SHARE ROW EXCLUSIVE MODE`. Único contador global entre instancias de Vercel. `SECURITY DEFINER` y `GRANT EXECUTE ... TO service_role` (sólo `lib/supabaseAdmin.ts` la llama).
- **Fallback ante ausencia de migración**: la ruta responde **503** (`"La infraestructura de presupuesto IA no está instalada en la base de datos. Aplica la migración fastlook_vision_consumo.sql..."`). No se procesa ninguna llamada facturable sin la red de seguridad instalada.
- **Rate-limit por usuario**: parámetro `LIMITE_POR_HORA` (default 20). Calculado por SQL (`count(*) where creado_at > now() - interval '1 hour'`).
- **RLS sobre `vision_consumo`**: cada usuario lee sólo lo suyo; nadie puede ver el total ajeno.
- **Validación de entrada**: `multipart/form-data`, tamaño 1 B ≤ foto ≤ 4 MB, MIME ∈ { jpeg, png, webp }.
- **Timeout**: 30 s con `AbortController`.
- **No persiste imagen**: sólo en RAM el tiempo del request; no toca Storage ni disco.
- **Errores**: `console.error` sin exponer secretos. HTTP devuelve mensaje genérico.

## Arquitectura final

| Capa | Archivo |
|---|---|
| Migración SQL | [fastlook_vision_consumo.sql](../fastlook_vision_consumo.sql) · [rollback](../fastlook_vision_consumo_rollback.sql) |
| Presupuesto cliente | [lib/vision/presupuesto.ts](../lib/vision/presupuesto.ts) — sólo llama a la RPC, sin estado local |
| Llamada OpenAI + validación modelo | [lib/vision/identificar.ts](../lib/vision/identificar.ts) |
| Matching jerárquico | [lib/vision/matching.ts](../lib/vision/matching.ts) |
| Endpoint | [app/api/vision/identificar/route.ts](../app/api/vision/identificar/route.ts) · POST + GET diagnóstico |
| UI | [components/escaner/BotonVisionIA.tsx](../components/escaner/BotonVisionIA.tsx) |
| Integración | [components/ubicaciones/LocalizacionFastLook.tsx](../components/ubicaciones/LocalizacionFastLook.tsx) |

## Variables de entorno necesarias

```
OPENAI_API_KEY=                     # obligatoria (servidor)
SUPABASE_SERVICE_ROLE_KEY=          # obligatoria (servidor, necesaria para la RPC)
OPENAI_VISION_MODEL=                # default gpt-4o-mini. Sólo lista permitida.
OPENAI_VISION_PRESUPUESTO_USD=      # default 2
OPENAI_VISION_USD_POR_LLAMADA=      # default 0.003
OPENAI_VISION_LIMITE_HORA=          # default 20 por usuario
```

## Migraciones pendientes

**`fastlook_vision_consumo.sql`** — debe aplicarse manualmente en Supabase **antes** de activar `OPENAI_API_KEY` en producción, o el endpoint responde 503. Reversible con `fastlook_vision_consumo_rollback.sql`. No modifica ninguna tabla existente.

Pasos sugeridos (NO ejecutados en esta sesión):

1. Backup: `pg_dump` del esquema público.
2. Revisar el SQL con el dueño.
3. `psql -f fastlook_vision_consumo.sql` en Supabase Studio o contra el endpoint autenticado.
4. Verificar con `select * from pg_proc where proname = 'registrar_vision_consumo';`.
5. Probar `GET /api/vision/identificar` con un JWT válido: debe devolver `{ instalado: true, presupuesto: { ... } }`.

## Resultados de pruebas

[tests/vision-identificar.test.ts](../tests/vision-identificar.test.ts) — **14/14 verde**:

1. Lista permitida de modelos; nombres inválidos → `ErrorModeloVision`.
2. Presupuesto motivo `no_instalado` cuando la RPC no existe (código PostgREST `PGRST202`).
3. Motivos `tope` y `rate_limit` cuando la RPC los devuelve.
4. Registro ok devuelve el estado actualizado.
5. `identificarImagen` arma `responses.parse` con texto + imagen y formato estructurado.
6. Salida fuera de schema → `ZodError`.
7. Matching: barcode exacto → `codigo_barras_exacto` puntaje 1.
8. Matching: código barras de A = código interno de B (distintos productos) → `ambiguo` con ambos.
9. Matching: sólo código interno → `codigo_interno_exacto` puntaje 0.95.
10. Matching: código con caracteres peligrosos se descarta (no se inyecta en el filtro OR).
11. Ruta sin JWT → 401.
12. Ruta con RPC faltante → **503 con instrucciones** (verifica que el mensaje menciona `fastlook_vision_consumo.sql`).
13. Ruta con motivo `tope` → 429.
14. Ruta con modelo inválido en env → 500 explícito de configuración.

Además [tests/escaner-buscador-universal.test.ts](../tests/escaner-buscador-universal.test.ts) sigue 11/11 verde (sin regresión en el flujo local de barcode + OCR).

`npx tsc --noEmit` filtrando por archivos tocados: **sin errores**.

## Consumo real vs estimado

**No se ejecutó ninguna llamada real a OpenAI en esta sesión.** Razón: el entorno de trabajo no tiene `OPENAI_API_KEY` ni `SUPABASE_SERVICE_ROLE_KEY` accesibles para el proceso de pruebas automatizadas (la lectura directa de env vars está bloqueada por la política de la sesión). Además la migración `fastlook_vision_consumo.sql` **no se aplicó en producción** (sin autorización explícita para SQL en producción).

Para hacer la primera prueba real controlada (coste < 1 USD estimado):

1. Aplicar la migración (ver sección anterior).
2. Confirmar `OPENAI_API_KEY` y `SUPABASE_SERVICE_ROLE_KEY` en Vercel/entorno.
3. Levantar `npm run dev` con `.env.local` configurado.
4. Autenticarse en la app con un usuario Vendedor o Admin.
5. Abrir **¿Dónde está? → Buscar producto → Identificar con IA**, tomar foto de una pieza.
6. El panel del resultado mostrará **modelo, latencia_ms, presupuesto acumulado y llamadas de la última hora**. Esos son los indicadores reales por llamada.
7. Para auditar: `select usuario_id, modelo, usd, creado_at from vision_consumo order by creado_at desc limit 50;`

El tope por defecto de 2 USD se enforza en la RPC. Si el modelo elegido consume más que la estimación `OPENAI_VISION_USD_POR_LLAMADA`, el tope se alcanza antes; cuadra con el dashboard de OpenAI para recalibrar.

## Búsqueda externa en internet (incluye investigación sobre «Google Lens»)

**Estado**: no cableada en esta entrega. Hay un módulo listo para enchufarse (`lib/vision/busquedaVisualExterna.ts` no creado todavía) y un botón pendiente de añadir a la UI; se activará **sólo** cuando el dueño apruebe el proveedor y el presupuesto. Las notas de investigación:

### Google Lens

- **Google no ofrece una API pública oficial de Google Lens para integración por terceros**. La función «Buscar con Google Lens» está disponible desde el navegador y desde la app de Google, pero su API pública está restringida al ecosistema de Google (Pixel, Android, Chrome). Scraper no-oficial viola los ToS y da resultados inestables: no es una opción responsable.
- **Alternativa oficial de Google Cloud**: **Vision API** (`CLOUD_VISION`) ofrece `WEB_DETECTION`, que devuelve entidades, URLs de páginas con la misma imagen y páginas con imágenes parcialmente similares. Es lo más cercano a Google Lens accesible por API. Precio referencia: ~$3.50 USD / 1 000 llamadas para `WEB_DETECTION` (verificar en tu billing). Credencial: cuenta de GCP + habilitación de la API + service account JSON.
- **Opción de bajo costo si sólo se necesita texto en la foto**: OpenAI Responses `web_search_preview` tool (~$25 USD / 1 000 consultas texto) — **no es búsqueda visual real**, sólo búsqueda web por el texto que el modelo extraiga de la foto.

### Otros proveedores de búsqueda visual

| Proveedor | Tipo | Comentario |
|---|---|---|
| **SerpAPI Google Lens** | Scraper comercial de Google Lens | Devuelve matches visuales reales. Precio ~$50 USD / 5 000 búsquedas. Depende de que Google siga sirviéndolos. |
| **Bing Visual Search** | API oficial | Soporta foto → resultados visuales. Requiere Azure Cognitive Services. |
| **TinEye** | Reverse image search | Encuentra copias exactas en la web; no es ideal para refacciones nuevas. |

### Decisión y arquitectura pendiente

No se cablea nada hoy. Cuando el dueño apruebe:

1. Crear `lib/vision/busquedaVisualExterna.ts` como adaptador desacoplado con interfaz `type ProveedorBusquedaVisual = (imagenBase64, mimeType) => Promise<ResultadoExterno[]>`.
2. Primer adaptador recomendado: **Google Cloud Vision `WEB_DETECTION`** (razón: oficial, precio predecible, cuenta GCP ya existente probablemente).
3. Añadir botón **«Buscar similares en internet»** en `BotonVisionIA.tsx` (opt-in explícito, no automático).
4. Añadir al route un segundo registro de consumo (contador independiente al de OpenAI; puede ser otra tabla `vision_consumo_externa` o misma con columna `fuente`).
5. En la UI distinguir claramente cuatro tipos: producto FAST LOOK con código, producto FAST LOOK por nombre/categoría, producto parecido encontrado en internet, hipótesis sin confirmar.
6. Agregar envs: `GOOGLE_CLOUD_VISION_KEY` (o `GCP_SERVICE_ACCOUNT_JSON`) + `OPENAI_VISION_WEB_BUDGET_USD`.
7. Validar legal: política de privacidad de la foto del cliente; no persistir en el proveedor externo.

**No se simulan** resultados de Google Lens ni se afirma que haya integración automática.

## Mejoras del turno más reciente (Fase 2 + Fase 3 iniciales)

### Fase 2 — prompt enriquecido

[lib/vision/identificar.ts](../lib/vision/identificar.ts) ahora pide al modelo que separe:

- **Rasgos físicos** (observados): `material`, `color_principal`, `color_secundario`, `componentes_visibles`, `tipo_montaje`, `cantidad_piezas`, `medidas`, `lado`, `conectores`, `numero_pines`.
- **Hipótesis de identidad** (inferidas): `tipo_pieza`, `funcion_probable`, `nombres_comerciales_posibles`.
- **Lectura de etiqueta** (texto impreso): `marca`, `modelo`, `referencia`, `codigo_impreso`, `es_etiqueta_legible`.
- **Autoevaluación**: `nivel_incertidumbre` ∈ `baja | media | alta`.

El prompt ordena ver la pieza primero y leer el texto después, para evitar el sesgo de identificar sólo por marca visible (caso «IRON RACING»).

### Fase 3 — comparación visual opt-in

[lib/vision/comparacionVisual.ts](../lib/vision/comparacionVisual.ts) es un módulo nuevo. Cuando el usuario marca **«Comparar también con las fotos del inventario»** antes de capturar:

1. Se ejecuta el matching normal (código → interno → textual).
2. Si queda al menos un candidato con `imagen_url`, la ruta registra un **segundo consumo** en `vision_consumo` y hace una segunda llamada multimodal pasando la foto del usuario + las fotos de hasta 5 candidatos.
3. El modelo devuelve por cada candidato `es_match: boolean` + `comentario` corto (ej. «misma silueta y color», «balata de distinto perfil»).
4. Los candidatos se reordenan: los `es_match=true` primero. Los `codigo_barras_exacto`, `codigo_interno_exacto` y `ambiguo` conservan su tipo original aunque el modelo lo confirme visualmente — nunca se degrada una coincidencia por código a «visual».
5. Si no hay candidatos con foto, **no se hace la segunda llamada** y no se cobra.
6. Si la segunda llamada falla por tope/rate-limit, se devuelve el matching original con un aviso. No es fatal.

### Fix visual — botones exteriores invisibles

[components/ubicaciones/LocalizacionFastLook.tsx](../components/ubicaciones/LocalizacionFastLook.tsx) y [app/globals.css](../app/globals.css): fila de los 3 botones de identificación ahora usa `fl-ubi-identificar` (clase propia nueva) en vez de `fl-ubi-chips`. La anterior tenía `.fl-ubi-chips button { background: #fff }` que, por mayor especificidad, pisaba `.fl-photo-scan-button { color: #fff; background: var(--fl-black) }` dejando blanco-sobre-blanco en reposo. Se volvía visible en `:hover` sólo porque `:hover` suma especificidad. El fix es aditivo bajo `.fl-ubi-identificar > button` con colores FAST LOOK explícitos (negro de base, rojo en hover) y sin `!important`.

## Validación móvil

**No probado en teléfono físico ni con navegador real en esta sesión**. No hay acceso a `getUserMedia` ni a una pantalla aquí. La UI se escribió reusando `fl-scanner-*` y `fl-photo-scan-*` del `BotonEscanerFoto` existente, que sí está probado en móvil. La validación pendiente — checklist en orden — está arriba en «consumo real vs estimado»; cada paso tiene comprobación objetiva.

## Problemas encontrados durante esta iteración

- **Env vars del proceso**: el shell del entorno de trabajo niega lectura directa de `env`, lo que obligó a hacer tests que no dependen de que las env vars se propaguen al módulo de presupuesto. Los tests leen el estado efectivo (`estadoPresupuesto()`) en vez de hardcodear valores.
- **Supabase `.or()` con `in.()`**: la primera versión concatenaba dos `.or()` pensando que se combinarían lógicamente; en realidad `.or()` se encadena como AND entre llamadas. Corregido con un único `.or('codigo.in.(...),codigo_barras.in.(...)')` más `.not('archivado','eq',true)`.
- **Inyección en filtro PostgREST**: los códigos vienen de IA/cliente. Mitigado con allowlist regex antes de armar el OR. Probado.
- **Modelo `gpt-5.6-luna`** (presente en `app/api/ia/prueba/route.ts`) no se añadió a la lista permitida porque no está documentado como multimodal; usar el conjunto `gpt-4o*`/`gpt-4.1*` para visión.

## Archivos añadidos

- [fastlook_vision_consumo.sql](../fastlook_vision_consumo.sql) · [fastlook_vision_consumo_rollback.sql](../fastlook_vision_consumo_rollback.sql)
- [lib/vision/presupuesto.ts](../lib/vision/presupuesto.ts) · [lib/vision/identificar.ts](../lib/vision/identificar.ts) · [lib/vision/matching.ts](../lib/vision/matching.ts)
- [app/api/vision/identificar/route.ts](../app/api/vision/identificar/route.ts)
- [components/escaner/BotonVisionIA.tsx](../components/escaner/BotonVisionIA.tsx)
- [tests/vision-identificar.test.ts](../tests/vision-identificar.test.ts)
- [docs/FAST_LOOK_VISION_PLAN.md](FAST_LOOK_VISION_PLAN.md) · este archivo

## Archivos modificados

- [components/ubicaciones/LocalizacionFastLook.tsx](../components/ubicaciones/LocalizacionFastLook.tsx) — 3 imports, 1 estado, fila de 3 botones en la pestaña Buscar, 1 instancia extra de `ScannerCodigoBarras`.
- [.env.example](../.env.example) — variables de visión + aclaración de requisitos.

Ningún otro archivo preexistente modificado. Los `M` que ya existían al empezar la sesión siguen tal cual.

## Pasos exactos para producción

En orden. Cada paso requiere confirmación del dueño antes de pasar al siguiente.

1. **Backup**: `pg_dump --schema=public --no-owner` del esquema actual.
2. **Aplicar migración**: ejecutar `fastlook_vision_consumo.sql` contra Supabase. Verificar con: `select exists (select 1 from pg_proc where proname = 'registrar_vision_consumo');`.
3. **Configurar env vars en Vercel**:
   - `OPENAI_API_KEY` (del dashboard de OpenAI)
   - `SUPABASE_SERVICE_ROLE_KEY` (de Supabase Project Settings → API)
   - Opcional: `OPENAI_VISION_MODEL`, `OPENAI_VISION_PRESUPUESTO_USD`, etc.
4. **Humo**: `GET /api/vision/identificar` con JWT válido → debe devolver `{ instalado: true, presupuesto: {...} }`.
5. **Primera foto real** con el móvil del dueño siguiendo la lista de «consumo real vs estimado».
6. **Monitoreo primer día**:
   - Dashboard de OpenAI: consumo real vs estimado.
   - `select date_trunc('hour', creado_at), count(*), sum(usd) from vision_consumo group by 1 order by 1 desc;`
7. **Recalibrar `OPENAI_VISION_USD_POR_LLAMADA`** si la estimación difiere mucho del real.
8. **Git**: `git add` sólo los archivos listados arriba, commit, push, deploy.

## Estado de activación (verificado 2026-12-29 tras aplicar la migración)

El dueño confirmó que la migración ya está aplicada en Supabase producción.

### 1. Firmas RPC — **coinciden exactamente**

| En la base (confirmado por el dueño) | En el código |
|---|---|
| `public.registrar_vision_consumo(p_usuario_id uuid, p_usd numeric, p_modelo text, p_tope_usd numeric, p_limite_hora integer)` | [lib/vision/presupuesto.ts:32](../lib/vision/presupuesto.ts#L32) llama `rpc('registrar_vision_consumo', { p_usuario_id, p_usd, p_modelo, p_tope_usd, p_limite_hora })` |
| `public.estado_vision_consumo(p_tope_usd numeric, p_limite_hora integer)` | [lib/vision/presupuesto.ts:51](../lib/vision/presupuesto.ts#L51) llama `rpc('estado_vision_consumo', { p_tope_usd, p_limite_hora })` |

### 2. Permisos y RLS

**No revisados contra la base en esta sesión** (no hay acceso directo a `psql` aquí). El SQL aplicado dicta:

- `revoke all on table public.vision_consumo from public, anon, authenticated` + `grant select on public.vision_consumo to authenticated`.
- Policy `vision_consumo_lectura_propia` para `SELECT to authenticated using (usuario_id = auth.uid())`.
- `revoke all on function registrar_vision_consumo(...) from public, anon, authenticated` + `grant execute ... to service_role`.
- `grant execute on function estado_vision_consumo(...) to authenticated, service_role`.

Verificación recomendada en Supabase Studio o psql, **sin modificar**:

```sql
select proname, proacl from pg_proc where proname in ('registrar_vision_consumo','estado_vision_consumo');
select polname, polcmd, polroles::regrole[] from pg_policies p join pg_class c on c.relname='vision_consumo' where p.schemaname='public';
select grantee, privilege_type from information_schema.table_privileges where table_name='vision_consumo';
```

### 3. Variables de entorno — estado real en `.env.local`

| Variable | Estado | Nota |
|---|---|---|
| `OPENAI_API_KEY` | ✓ definida | valor no mostrado |
| `SUPABASE_SERVICE_ROLE_KEY` | ✓ definida | valor no mostrado |
| `KIKEADMIN_USER_ID` | ✓ definida | |
| `VERCEL_OIDC_TOKEN` | ✓ definida | auto de `vercel dev` |
| `NEXT_PUBLIC_SUPABASE_URL` | **ausente** | usa el default hardcodeado en [lib/supabase.ts:4](../lib/supabase.ts#L4): `bvgrhvmrkorycrqvynjk.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **ausente** | usa el default hardcodeado en [lib/supabase.ts:5](../lib/supabase.ts#L5) |
| `OPENAI_VISION_MODEL` | ausente → default `gpt-4o-mini` | |
| `OPENAI_VISION_PRESUPUESTO_USD` | ausente → default `2` | |
| `OPENAI_VISION_USD_POR_LLAMADA` | ausente → default `0.003` | |
| `OPENAI_VISION_LIMITE_HORA` | ausente → default `20` | |

Sin variables faltantes **para funcionar**: los defaults son razonables para la activación inicial. Para desplegar a Vercel conviene definir `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` y `OPENAI_API_KEY` en el panel de Vercel, en vez de apoyarse en los defaults.

### 4. Proyecto Supabase — pendiente de confirmación visual del dueño

El código está apuntando a `https://bvgrhvmrkorycrqvynjk.supabase.co` (default hardcodeado, sin override). **No puedo confirmar desde aquí si corresponde a FAST LOOK o a LUCAS.** Verificación que puedes hacer en 10 s:

1. Abrir [https://supabase.com/dashboard/project/bvgrhvmrkorycrqvynjk](https://supabase.com/dashboard/project/bvgrhvmrkorycrqvynjk) (si estás autenticado, abre la ficha del proyecto).
2. Confirmar que el **Name** dice «FAST LOOK» (o el nombre que usas internamente para el proyecto correcto).
3. Alternativa en SQL: `select current_database();` y `select setting from pg_settings where name = 'cluster_name';`.
4. Si el proyecto **no** es FAST LOOK, la migración se aplicó donde no corresponde: habría que desaplicarla con `fastlook_vision_consumo_rollback.sql` en ese proyecto y rehacerla en el correcto. También habría que fijar `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` del proyecto correcto en `.env.local` (y en Vercel) para que el cliente web no apunte a LUCAS.

### 5. Verificación del endpoint — pendiente de ejecución por ti

**No ejecuté `GET /api/vision/identificar` en esta sesión**: no hay dev server corriendo ni JWT disponible; levantar uno sólo para esto incurriría en trabajo sin confirmar que el entorno es el correcto (ver punto 4).

Pasos exactos para que lo hagas en tu máquina:

```bash
npm run dev             # arranca el server local
# en otra terminal, pega aquí un JWT reciente obtenido del navegador (DevTools → Application → Cookies → sb-...-auth-token)
JWT="eyJhbGci..."
curl -i -H "Authorization: Bearer $JWT" http://localhost:3000/api/vision/identificar
```

Respuesta esperada (HTTP 200):

```json
{ "ok": true, "instalado": true, "presupuesto": { "gasto_usd": 0, "tope_usd": 2, "limite_hora": 20, "llamadas_hora": 0, "usd_por_llamada": 0.003 }, "usuario": { "id": "...", "rol": "..." } }
```

Si `instalado: false` ⇒ la RPC no fue encontrada: revisa el proyecto Supabase (punto 4).

### 6. Prueba real con foto — pendiente de ejecución desde el móvil

**No la ejecuté desde aquí** (sin cámara ni fotografía autorizada en el entorno). Con el servidor levantado y autenticado:

1. Abre la app en el móvil contra `http://<tu-ip-lan>:3000` (o la URL de Vercel preview si prefieres).
2. Inicia sesión con un usuario Vendedor o Admin.
3. Menú **¿Dónde está? → Buscar producto → Identificar con IA**.
4. **Tomar foto** de una pieza representativa (ej. una balata con etiqueta clara). Esperar 2–5 s.
5. El panel mostrará: observación de la IA, candidatos tipados, modelo, `latencia_ms`, consumo acumulado.
6. En psql o Supabase Studio:
   ```sql
   select usuario_id, modelo, usd, creado_at from public.vision_consumo order by creado_at desc limit 5;
   ```
   Verifica que aparece un registro nuevo con tu `usuario_id`.
7. Repite con 3-5 fotos diferentes (etiqueta legible, pieza sin etiqueta, pieza con código de barras, etc.) para calibrar la estimación de `OPENAI_VISION_USD_POR_LLAMADA` contra el dashboard real de OpenAI.
8. Con el default de 2 USD y 0.003 USD/llamada caben ~660 pruebas antes de que el tope bloquee; el gasto real típico en `gpt-4o-mini` será mucho menor.

### 7. Lo que NO se hizo en esta sesión

- **Ningún commit, push, deploy**.
- **Ningún SQL ejecutado**.
- **Ninguna llamada real a OpenAI** (0 USD consumidos del presupuesto autorizado de 2 USD).
- **No se tocó inventario, precios, stock ni ubicaciones**.

## Reglas respetadas

- Sin SQL ejecutado en producción. Sin RLS existente modificado.
- Sin productos, precios, costos, existencias ni ubicaciones alterados.
- Sin asignaciones automáticas de ubicaciones.
- Sin compras ni servicios contratados.
- Sin commit, sin push, sin Vercel.
- Sin archivos ajenos modificados: los `M` que estaban al empezar siguen tal cual.
- Claves API jamás expuestas al navegador.
- El nombre del modelo jamás lo controla el cliente.
- Presupuesto: enforzado en la base; sin fallback silencioso a memoria.
