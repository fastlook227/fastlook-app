# FAST LOOK Vision · Reporte

Fecha: 2026-12-29 · rama `main`, **sin commit, sin push, sin despliegue, sin SQL ejecutado en producción**.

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

## Búsqueda externa en internet

Investigado. Opciones:

- **OpenAI Responses `web_search_preview` tool**: disponible como `tools: [{ type: 'web_search_preview' }]`. Se puede añadir al `responses.parse` existente. Precio documentado por OpenAI: ~25 USD por 1000 consultas (más tokens). No se habilita por defecto: con 2 USD de presupuesto sólo caben ~80 llamadas con búsqueda, y el objetivo primario es identificar por inventario interno primero.
- **API externa (Tavily/Serper/Brave)**: requeriría nueva credencial y adaptador. Sin ventaja clara sobre la anterior en este caso.

**Decisión**: no cablear la búsqueda externa en esta entrega. El endpoint está listo para aceptar un flag `usar_internet=true` en un siguiente paso; la integración son ~10 líneas en `lib/vision/identificar.ts` (añadir `tools` al `responses.parse`) + 1 flag en el body de la ruta + 1 checkbox en la UI. Los resultados externos deben:

1. Marcarse `fuente: externa` (nunca mezclarse con candidatos internos).
2. Mostrar la URL de cada fuente (fabricante o catálogo del proveedor preferido).
3. No crear ni modificar productos automáticamente.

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
