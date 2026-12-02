# Catálogo de proveedores y venta flexible

`fastlook_catalogo_proveedores.sql` crea el catálogo externo (REMO MOTOS, CEDIS, AQUILA MOTOPARTES) separado de `public.productos`. Toda importación entra como `VISTA_PREVIA`; nada se publica ni toca inventario automáticamente. Se conservan código original, descripción, imágenes con certeza, categorías y escalas de descuento.

**Precio sugerido = costo efectivo × 1.30.** El costo efectivo ya incluye el descuento del proveedor (nivel configurable); el 30 % es margen comercial, no descuento. Un Admin puede fijar un precio oficial por artículo externo sólo aprobando una sugerencia (`precio_venta_override`). Catálogo, venta y aprendizaje usan la misma oferta vigente (`_oferta_vigente_catalogo`): el precio mostrado es el cobrado.

## Preparar una vista previa

```powershell
python -m pip install -r scripts/requirements-catalogos.txt
python scripts/preparar_catalogos_proveedores.py CEDIS "ruta\archivo.xlsx" preview-cedis.json
python scripts/preparar_catalogos_proveedores.py REMO "ruta\archivo.pdf" preview-remo.json
python scripts/preparar_catalogos_proveedores.py AQUILA "ruta\archivo.pdf" preview-aquila.json
```

Cargar lotes de máximo 500 registros mediante `/api/catalogo-proveedores` y revisar los ambiguos antes de publicar. **No ejecutar todavía una importación masiva en producción.**

## Interruptor `NEXT_PUBLIC_VENTA_FLEXIBLE`

Se lee **al compilar**: cambiarlo en Vercel no tiene efecto hasta volver a desplegar (Redeploy sin caché de build).

| Valor | Carrito | Lectura de tickets externos |
|---|---|---|
| ausente / `0` | Formato antiguo `{producto_id, cantidad}`; sin precio editable; sin venta de proveedor; respeta el stock disponible como antes. El menú del Catálogo y las Sugerencias de Precio permanecen ocultos y no consultan RPC pendientes. | Sí (PDF, reimpresión, Movimientos, Devoluciones, Corte) |
| `1` | Precio editable con motivo obligatorio, artículos de proveedor y stock cero/negativo | Sí |

| Frontend | RPC | Resultado |
|---|---|---|
| Producción actual (sin cambios) | original o nuevo | cobra |
| Nuevo, interruptor apagado | original o nuevo | cobra |
| Nuevo, interruptor encendido | nuevo | cobra |
| Nuevo, interruptor encendido (pestaña vieja) | revertido | `VERSION_INCOMPATIBLE`: recargar la página |

## Compuertas de seguridad de la migración

Las definiciones originales no estaban versionadas; se obtuvieron de producción el 2026-11-19 con `consultas/diagnostico_rpc_ventas_flexibles.sql` y `tests/sql/esquema_base_prueba.sql` contiene su transcripción para las pruebas. Aun así `fastlook_venta_flexible_proveedores.sql` aborta sin modificar nada si:

- `CONTRATO_RPC_DISTINTO`: los originales respaldados no contienen todas las marcas del contrato que el RPC nuevo reproduce (folio `FLV-YYYYMMDD-…`, movimiento `'Venta'` / `'Salida por venta'` / `'SISTEMA'`, advisory lock con `hashtextextended`, `unique_violation`, `for update`, `costo_unitario` y los prefijos de error que traduce la aplicación).
- `DEFINICION_INESPERADA`: `procesar_devolucion` no contiene la validación de stock que se ajusta.
- `RESTRICCION_INCOMPATIBLE` / `TRIGGER_POR_REVISAR`: un CHECK o trigger impediría stock negativo o el movimiento.
- `DEPENDENCIA`: falta una tabla, función o columna.

Si aborta, enviar el resultado de `consultas/diagnostico_rpc_ventas_flexibles.sql` para adaptar la migración. No forzarla.

## Procedimiento de publicación

1. **Respaldar**
   - Confirmar un punto de restauración reciente (Backups/PITR de Supabase) en producción.
   - Ejecutar `consultas/diagnostico_rpc_ventas_flexibles.sql` bloque por bloque en producción y guardar los resultados. El bloque 2 debe dar `presente = true` en todas las filas y el 3 debe dar `true`. Si no, detenerse aquí.
   - En Vercel, confirmar que no existen `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` en Production: sin ellas la app usa la URL de producción fija en `lib/supabase.ts`.
2. **Staging**
   1. Restaurar en staging una copia del esquema de producción (o aplicar el mismo historial de migraciones) y crear un Vendedor y un Admin de prueba.
   2. Aplicar ahí el SQL en el orden de abajo.
   3. Ejecutar `consultas/verificacion_staging_venta_flexible.sql`: todo `ok = true`.
   4. Ejecutar `node scripts/staging/prueba-venta-flexible-staging.mjs`; requiere `STAGING_*`, ver el encabezado del script. Debe terminar en «Todas las pruebas pasaron» y la línea INFO dirá si `cambiar_stock_producto` acepta saldos negativos.
   5. Publicar un preview de Vercel con `NEXT_PUBLIC_SUPABASE_URL`/`NEXT_PUBLIC_SUPABASE_ANON_KEY` de staging y `NEXT_PUBLIC_VENTA_FLEXIBLE=1`. Probar a mano: cobro normal, precio manual, artículo externo, ticket mixto, devolución externa parcial, Movimientos, PDF, reimpresión en el POS y Corte de caja.
3. **Frontend a producción con el interruptor apagado.** Desplegar sin `NEXT_PUBLIC_VENTA_FLEXIBLE` (o con `0`). Cobra con los RPC actuales.
4. **SQL en producción** (manual, en este orden; cada archivo debe terminar en `COMMIT`):
   0. Requisito: `fastlook_seguridad_tablas_operativas.sql` ya aplicada y verificada (ver `docs/seguridad-supabase.md`).
   1. `fastlook_ventas_tickets_estado.sql` y `fastlook_devoluciones_personalizadas.sql`, si aún no están aplicados.
   2. `fastlook_inventario_stock_negativo.sql` (respalda y ajusta `actualizar_producto_admin` y `cambiar_stock_producto`).
   3. `fastlook_catalogo_proveedores.sql`.
   4. `fastlook_venta_flexible_proveedores.sql`.
   5. `consultas/verificacion_staging_venta_flexible.sql` (sólo lectura): todo `ok = true`.
5. **Comprobar con el interruptor apagado:** una venta real normal, su PDF, su reimpresión y su aparición en Corte.
6. **Activar:** definir `NEXT_PUBLIC_VENTA_FLEXIBLE=1` en Vercel Production y redesplegar. Comprobar una venta con precio manual (motivo registrado), una venta de proveedor, su PDF, su reimpresión y el Corte.
7. **POS Bridge (opcional):** recompilar e instalar `fastlook-pos-bridge` para que la reimpresión térmica muestre DEVUELTO/NETO. Un bridge anterior ignora el campo y sigue imprimiendo el ticket original.

## Reversión

1. Quitar `NEXT_PUBLIC_VENTA_FLEXIBLE` (o ponerlo en `0`) y redesplegar. Con el RPC nuevo sigue cobrando; con el original también.
2. Aplicar `fastlook_venta_flexible_proveedores_rollback.sql`:
   - Restaura `procesar_devolucion` y `procesar_devolucion_mixta` exactamente como estaban.
   - Ejecuta el `procesar_venta` / `procesar_venta_mixta` original detrás de una guardia `SECURITY INVOKER` que rechaza el formato nuevo.
   - Retira la ejecución de los RPC de sugerencias.
   - No borra tablas, filas, columnas ni políticas de lectura: tickets de proveedor, sus devoluciones e historiales siguen en PDF, reimpresión, Movimientos y Corte.
3. Comprobar una venta normal y la lectura de un ticket de proveedor anterior.

**Consecuencia del contrato original:** el `procesar_venta` de producción rechaza con `STOCK_INVALIDO` todo producto con stock < 0. Tras revertir la venta flexible, esos productos no se venden hasta registrar una entrada. Antes de revertir, ejecutar `select id, codigo, nombre, stock from public.productos where stock < 0;` y decidir. Conviene mantener `fastlook_inventario_stock_negativo.sql` aplicada (es independiente) para poder recibir mercancía y ajustar desde negativo.

El rollback es repetible y la migración puede reaplicarse después: los respaldos usan `on conflict do nothing`. `fastlook_inventario_stock_negativo_rollback.sql` restaura los dos RPC de inventario respaldados y conserva `inventario_recepciones`.

## Pruebas

- `node --test tests/*.test.ts`: unitarias y estáticas.
- `npm i --no-save @electric-sql/pglite` y `node --test tests/sql/integracion-venta-flexible.mjs`: todas las migraciones, el diagnóstico, la verificación y los escenarios corren en Postgres real (WASM) sobre `tests/sql/esquema_base_prueba.sql`.
  - Los RPC originales de ese esquema son aproximaciones.
  - Una sola conexión: **no prueba concurrencia, RLS de Supabase ni JWT reales**.
- `scripts/staging/prueba-venta-flexible-staging.mjs`: concurrencia, RLS y JWT reales; sólo staging.
- `cd fastlook-pos-bridge && npm test`: ticket térmico con devoluciones.

## Fase E: preparación de catálogos e imágenes (reproducible, sin tocar producción)

Niveles comerciales confirmados (2026-11-20): **REMO = LISTA, AQUILA = 15 %, CEDIS = MAYOREO**. Precio sugerido =
`costo del nivel x 1.30`, en centavos con redondeo a la mitad hacia arriba, igual en Python (`Decimal`), navegador
(centavos enteros) y PostgreSQL (`numeric`). Ejemplo: 16.15 x 1.30 = 20.995 → **21.00**; la aritmética flotante daría 20.99.

Fuentes en `C:\DOWLAND\Trabajo\FAST LOOK\Cotizaciones y proveedores`; salidas en `C:\DOWLAND\Trabajo\FAST LOOK\Catalogos FAST LOOK`.

```powershell
# 1. Vista previa (aplica el nivel comercial; registros sin costo en ese nivel quedan bloqueados)
python scripts/preparar_catalogos_proveedores.py CEDIS "<fuente>.xlsx" vistas-previas/preview-cedis.json
# 2. Verificación INDEPENDIENTE contra la fuente → preview-*.json.verificacion.json (requisito para cargar)
python scripts/verificar_catalogo_contra_fuente.py CEDIS "<fuente>.xlsx" vistas-previas/preview-cedis.json
# 3. Fotos originales: asociación por celda o posición, WebP, manifest con estado y confianza
python scripts/preparar_imagenes_catalogos.py CEDIS "<fuente>.xlsx" vistas-previas/preview-cedis.json imagenes
# 4. Piloto: sólo códigos limpios y de bajo costo
python scripts/armar_piloto_catalogo.py vistas-previas/preview-cedis.json piloto-fase-e/piloto-cedis.json ABR3-022,AJU1-032 --tope-costo 300
# 5. Simulaciones (no usan red)
node scripts/subir-imagenes-catalogo.mjs imagenes/manifest-cedis.json --codigos ABR3-022,AJU1-032
node scripts/importar-catalogo-proveedor.mjs simular piloto-fase-e/piloto-cedis.json --imagenes imagenes/manifest-cedis.json
```

Estados de imagen: `ASIGNABLE` (una sola imagen en la celda o franja del producto, no compartida; única que se publica),
`COMPARTIDA` (la misma foto en 2 a 19 códigos: revisión), `GENERICA` (en 20 o más códigos: marcador "NO IMAGEN" del proveedor),
`AMBIGUA`, `SIN_IMAGEN` e `INVALIDA`. Una foto nunca se usa para deducir código, variante ni compatibilidades. Sin foto
verificada, la tarjeta muestra el marcador neutral "Sin fotografía del proveedor".

Storage: bucket público `catalogo-proveedores` (`fastlook_catalogo_imagenes_storage.sql`).
- Rutas: `<PROVEEDOR>/<sha16>-principal.webp` y `-miniatura.webp`. El nombre es el hash del original: estable, sin duplicados y reintentable.
- Sólo un Admin activo sube; nadie actualiza, borra ni lista por la API.
- Límites: 512 KB por archivo y sólo WebP.
- Las fotos del inventario FAST LOOK (bucket `productos`) no se tocan.

Pruebas: `python -m unittest discover -s tests/catalogos` (con `FASTLOOK_CATALOGOS_FUENTES` también lee los originales) y
`node --test tests/sql/integracion-catalogo-piloto.mjs` (PGlite). PGlite no prueba el servicio real de Storage, PostgREST, JWT ni concurrencia.

## Importación completa por partes (CEDIS, AQUILA y REMO)

El piloto usó una importación por archivo. Para miles de artículos eso no es seguro: `publicar_importacion_catalogo` procesa toda la importación en **una sola transacción**, con comprobaciones por fila, y Supabase corta cada RPC de `authenticated` a los 8 s. Además, un solo registro ambiguo PENDIENTE bloquea la publicación de todo el archivo. Por eso cada proveedor se divide en **partes de 250 artículos limpios**, y cada parte es una importación propia. No cambia ningún SQL de Production ni la app.

| Pieza | Archivo |
|---|---|
| Armar partes, revisión y reporte (sin red) | `scripts/armar_lotes_catalogo.py` |
| Cargar, aprobar, publicar y verificar parte a parte | `scripts/importar-catalogo-proveedor.mjs partes` |
| Preflight y verificación (solo lectura) | `consultas/preflight_importacion_completa.sql`, `consultas/verificacion_importacion_completa.sql` |
| ¿Production tiene las versiones locales de las migraciones? | `consultas/auditoria_migraciones_instaladas.sql` |
| Pruebas | `tests/sql/integracion-importacion-completa.mjs` (PGlite: interrupción, reanudación, coincidencia, doble ejecución), `tests/catalogos/test_armar_lotes_catalogo.py` |

**Garantías:**

- Solo entran registros limpios. Los ambiguos, los de código repetido, los de código con `* ( )` (la base de datos los marcaría ambiguos), los que no tienen costo en el nivel confirmado y los que exceden un límite de la API van a `revision.json` y **no se cargan**.
- Los artículos del piloto se excluyen; volver a publicarlos duplicaría sus ofertas.
- Cada registro de una parte debe ser **idéntico** al de la vista previa verificada contra la fuente. Si la vista previa cambió después de verificarla, no se carga.
- Las partes son deterministas: su identidad es el SHA-256 de sus registros, e INICIAR reutiliza la importación. Repetir no crea nada nuevo, y una parte PUBLICADA se comprueba y se salta. `plan.json` impide rearmar las partes con otro contenido.
- Si se interrumpe, se reanuda desde `<parte>.estado.json`. Se aprueban solo los PENDIENTES, y una parte no se publica a medias.
- La ejecución se detiene **antes de publicar** una parte con códigos que ya existen en el inventario, e imprime el comando `resolver` de cada uno. Tú decides si es el mismo producto o uno distinto.
- La sesión se renueva sola en corridas de más de una hora.
- Nunca se tocan `productos`, ventas, tickets, devoluciones, movimientos ni el Corte. La «linea base» del preflight debe salir idéntica en cada verificación.

**Orden:** REMO → CEDIS → AQUILA.

- REMO tiene los datos más uniformes (un nivel, sin ambiguos ni duplicados): valida el proceso a escala con el menor riesgo. Hay un punto de control tras su primera parte.
- CEDIS tiene la carga más pesada (9 niveles: 16,533 ofertas).
- AQUILA solo publica sus 315 artículos limpios. Sus 317 ambiguos requieren revisión manual en otra fase.

### Secuencia (requiere autorización en cada paso)

```powershell
# 0. (Ya hecho localmente; repetible, mismo resultado) Armar partes. B = carpeta de catálogos.
$B = 'C:\DOWLAND\Trabajo\FAST LOOK\Catalogos FAST LOOK'
foreach ($p in 'remo','cedis','aquila') {
  python -I scripts/armar_lotes_catalogo.py "$B\vistas-previas\preview-$p.json" "$B\imagenes\manifest-$p.json" "$B\importacion-completa" --piloto "$B\piloto-fase-e\piloto-$p.json"
}
```

1. **SQL Editor (solo lectura):** `consultas/auditoria_migraciones_instaladas.sql` y `consultas/preflight_importacion_completa.sql`. Todas las filas deben salir en `ok`. Guarda la «linea base».
2. **SQL Editor (solo lectura):** `importacion-completa\<PROVEEDOR>\coincidencias.sql`. Lista los códigos que ya existen en el inventario; ve decidiendo cada uno (vincular o distinto).
3. **Variables de la sesión.** Usa comillas simples. La contraseña se pide oculta y no queda en el historial:

```powershell
$env:FASTLOOK_URL='https://<app>.vercel.app'; $env:SUPABASE_URL='https://<ref>.supabase.co'; $env:SUPABASE_ANON_KEY='<anon o publishable>'; $env:FASTLOOK_EMAIL='<correo Admin>'
$s = Read-Host 'Contraseña FAST LOOK' -AsSecureString; $env:FASTLOOK_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)); Remove-Variable s
```

4. **Por proveedor** (REMO: `remo`/`REMO`, 3108 fotos; CEDIS: 1661; AQUILA: 332):

```powershell
# 4a. Fotos: simular y luego subir (se detiene al primer fallo; reanudable con el mismo comando)
node scripts/subir-imagenes-catalogo.mjs "$B\imagenes\manifest-remo-completo.json"
node scripts/subir-imagenes-catalogo.mjs "$B\imagenes\manifest-remo-completo.json" --esperar 3108 --ejecutar
# 4b. Partes: simular (sin red), punto de control con la parte 1, revisar la app, y luego el resto
node scripts/importar-catalogo-proveedor.mjs partes "$B\importacion-completa\REMO\plan.json" --imagenes "$B\imagenes\manifest-remo-completo.json"
node scripts/importar-catalogo-proveedor.mjs partes "$B\importacion-completa\REMO\plan.json" --imagenes "$B\imagenes\manifest-remo-completo.json" --hasta 1 --ejecutar
node scripts/importar-catalogo-proveedor.mjs partes "$B\importacion-completa\REMO\plan.json" --imagenes "$B\imagenes\manifest-remo-completo.json" --ejecutar
```

   - La simulación sin red muestra el estado **local** (`<parte>.estado.json`). `--comprobar` (sólo lectura, con credenciales) lo contrasta con Production. Con `--ejecutar`, antes de escribir en cada parte, el script lee Production y exige que la importación del estado local sea esa misma parte (SHA-256 y proveedor). Si el estado local dice publicada y Production no, o si el identificador no existe o es de otra parte, se detiene con `INCONSISTENCIA` sin escribir nada.
   - **Omitir lo que ya existe en el inventario.** Esta decisión corresponde al dueño. Los artículos omitidos no se vinculan y el producto del inventario no se toca.
     1. Ejecuta `coincidencias-json.sql` del plan (solo lectura) y guarda la celda como `exclusiones-inventario.json`.
     2. Vuelve a armar en una carpeta **nueva** con `--excluir <ese archivo> --manifest-salida <imagenes>\manifest-<prov>-sin-coincidencias.json`.
     - Las partes modificadas reciben un nuevo SHA-256. Las fotos de los artículos omitidos no entran en el nuevo manifiesto.
     - `revision.json` los registra como `EXCLUIDO_INVENTARIO`, con el producto del inventario con el que coinciden.
     - `verificacion.sql` es la verificación general con las cifras de ese plan solo para ese proveedor, más una fila que exige que ninguno de los códigos omitidos se haya publicado.
     - El plan anterior no se usa: si se usara, se detendría por coincidencias antes de publicar.
   - `partes --ejecutar` se niega a publicar una parte con fotos del manifest que aún no se han subido y verificado. `--sin-fotos` lo permite a propósito.
   - **Fotos de una parte ya publicada** (por ejemplo, REMO 7–9): `imagenes <parte-NNN.json> --imagenes <manifest-completo.json>`. Primero lee y muestra el plan. Con `--ejecutar`, solo llama a `asignar_imagen_catalogo`, que cambia la foto y la miniatura de ese artículo.
     - Antes de escribir exige: la importación de esa parte en estado PUBLICADA, el código aprobado en ella, el artículo del mismo proveedor, no ambiguo y sin otra foto (nunca la reemplaza), y la foto verificada con el SHA-256 del manifest.
     - Después relee cada artículo. Si se repite, no cambia nada.
   - Si se detiene por coincidencias (código de salida 2), ejecuta los `resolver … --ejecutar` que imprime, según tu decisión, y repite el último comando.
   - Al terminar cada proveedor, ejecuta `consultas/verificacion_importacion_completa.sql`. Ese proveedor debe salir `COMPLETO`, las demás filas en `ok` y la «linea base» idéntica.

5. **Al final:** `Remove-Item Env:FASTLOOK_PASSWORD, Env:SUPABASE_ANON_KEY, Env:FASTLOOK_EMAIL, Env:SUPABASE_URL, Env:FASTLOOK_URL`.

**Detente si:**

- alguna fila del preflight o de la verificación no está en `ok`;
- la «linea base» cambia;
- aparece `DIFERENTE`;
- el script reporta publicados ≠ esperados, registros rechazados o ambiguos en la base de datos;
- o falla la subida de una foto.

**Reversión:** `fastlook_catalogo_revertir_importacion.sql`, una parte a la vez, con el `importacionId` de `<parte>.estado.json`. Borra la parte si sus artículos no tienen ventas, devoluciones ni historial; si los tienen, los desactiva. Nunca toca el inventario. Las fotos de Storage no se borran: no tienen otro efecto que ocupar espacio.

## Buscador universal y escáner por fotografía

- **Generar venta** (rápida y normal) busca en el inventario y, con `NEXT_PUBLIC_VENTA_FLEXIBLE=1`, también en el catálogo de proveedores.
  - Los resultados de proveedor se muestran debajo de los del inventario, con tarjeta amarilla y el botón «AGREGAR».
  - Se consultan en el servidor con `buscar_catalogo_venta`: 12 por página, 300 ms después de dejar de escribir y desde 2 caracteres.
  - Un artículo vinculado a un producto que ya aparece en los resultados del inventario no se repite.
  - Agregar reutiliza `agregarCatalogoAlCarrito`: el artículo externo no descuenta existencias, y el vinculado se vende como producto FAST LOOK.
- **Orden de los resultados:** exacta (clave original o código de barras, sin importar mayúsculas, espacios ni separadores), después prefijo de la clave, después parcial. En la parcial, cada palabra debe aparecer en el nombre, la clave, las barras, la marca, la categoría, la descripción o la compatibilidad.
- **Costos:** la función nunca devuelve costos ni ofertas. El buscador independiente de proveedores (`obtener_catalogo_proveedores`) no cambia.
- **Botón «Foto»:** está en Generar venta, Inventario, Lista de precios y Catálogo de proveedores.
  - Lee códigos de barras (detector del navegador o ZXing) y claves impresas (OCR con `tesseract.js`, en el dispositivo).
  - La imagen no se sube ni se guarda. La cámara se pide solo al pulsar «Tomar foto»; «Elegir imagen» usa una foto existente.
  - Muestra primero las coincidencias exactas. Las que solo coinciden confundiendo O/0 o I/L/1 aparecen como «Sugerencia aproximada».
  - Al elegir una coincidencia o una clave detectada se llena el buscador. Nunca agrega al carrito.
  - La primera lectura de texto descarga el motor OCR desde `cdn.jsdelivr.net` (unos 4 MB, que el navegador guarda).
- **Instalación (manual, en el SQL Editor):** `fastlook_buscador_universal.sql`, luego `consultas/verificacion_buscador_universal.sql`, con todas las filas en `ok`.
  - Sin esa migración, la sección de proveedores en Generar venta muestra «El buscador de proveedores aún no está instalado»; la venta de inventario sigue igual.
  - Reversión: `fastlook_buscador_universal_rollback.sql`.

## Enviar a caja principal, propuestas de precio y reglas de precio

- **Enviar a caja principal** (`fastlook_carritos_caja.sql`):
  - El teléfono envía el carrito activo, que queda `PENDIENTE` en `carritos_caja`. No se registra venta ni se toca el inventario.
  - La clave de envío se guarda en la venta pendiente: reintentar el mismo carrito no lo duplica.
  - La caja ve «Carritos recibidos». La bandeja se consulta cada 20 s con la pestaña visible y avisa de los nuevos sin interrumpir.
  - **Aceptar:** primero revalida precio y existencias, y después lo toma de forma atómica (`tomar_carrito_caja`; si dos cajas lo intentan, solo una lo consigue). Lo abre en una venta **nueva**, sin tocar la venta abierta, y se cobra e imprime con el flujo normal.
  - Rechazar lo puede hacer la caja; cancelar, solo el remitente. Caduca a las 8 h.
- **Proponer como precio oficial** (`fastlook_propuestas_precio.sql`):
  - En el carrito, una línea con precio editado ofrece el botón. La propuesta queda `PENDIENTE` y el precio permanente no cambia.
  - Solo Admin aprueba o rechaza (Inventario → «Propuestas de precio oficial»).
  - Aprobar cambia `productos.precio` o `catalogo_productos.precio_venta_override` solo para ventas nuevas y deja historial.
  - Si el precio oficial cambió desde la propuesta, la aprobación falla con `PRECIO_CAMBIO`: no se sobrescribe en silencio.
- **Reglas de precio** (`utils/reglasPrecios.ts`):
  - **Prioridad:** precio manual de la venta > precio oficial aprobado > regla > costo × 1.30.
  - **Chicote no universal:** costo ≤ $40 → $45; costo > $40 → costo × 1.30.
  - **Balata de disco especial:** máx($45, costo × 1.30). Las demás balatas de disco: máx($60, costo × 1.30).
  - **Clasificación:** la categoría del proveedor (CEDIS) se acepta. Si solo lo dice el nombre (REMO), queda marcado para revisión. Las balatas especiales solo salen de una lista explícita de códigos.
  - **Nada se aplica sin aprobación:** `node scripts/simular_reglas_precios.mjs <vistas-previas> <salida> [--inventario candidatos.json] [--especiales codigos.txt]` genera el CSV para revisar.
  - **Inventario:** el JSON para `--inventario` sale de `consultas/exportar_candidatos_reglas_inventario.sql`. Contiene costos: guárdalo fuera del repositorio.
