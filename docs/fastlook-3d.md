# FAST LOOK 3D — Localización inteligente

## Fase A (implementada en local)

- **Datos:** `fastlook_ubicaciones.sql`.
  - Tablas nuevas: `ubicaciones`, `ubicaciones_productos`, `productos_alias`, `ubicaciones_reportes` y `ubicaciones_historial`.
  - Bucket privado `ubicaciones`.
  - No modifica `productos`. La columna de texto `productos.ubicacion` se conserva tal como está y solo se muestra como «nota anterior sin verificar».
- **Permisos:**
  - Las tablas no tienen permisos directos; todo pasa por RPC `SECURITY DEFINER`.
  - Consultar, confirmar «lo vi aquí» y reportar: cualquier Admin o Vendedor activo.
  - Organizar: sólo KIKEADMIN. Se exige en tres lugares: en la ruta (`exigirKikeadminNomina`), en la base de datos (`_kikeadmin_ubicaciones`) y en la interfaz, que oculta los controles.
- **Confirmación física:** confirmar que un producto está en un lugar (`confirmado_at`) no cambia el stock. «Registrado en sistema» (el stock) y «visto por última vez» se muestran por separado.
- **Pantalla:** menú «¿Dónde está?».
  - Secciones disponibles: Buscar producto, Explorar establecimiento y Administrar ubicaciones.

## Visor 3D del modelo real (implementado en local)

- **Fuente:** `mapa-fastlook/fastlookmodel1.sh3d` (Sweet Home 3D, Home.xml versión 7400). Se convierte sin inventar geometría:
  `python scripts/preparar_mapa_3d.py mapa-fastlook/fastlookmodel1.sh3d` → `mapa-3d/fastlook/distribucion.json` + `modelos/<n>/*.obj|.mtl` (57 piezas, 14 paredes, 18 modelos, ~8.4 MB).
  El script se detiene si encuentra algo que no sabe reproducir (niveles, cuartos, grupos, texturas, paredes curvas, rotaciones de modelo).
  Si el dueño cambia el plano, se vuelve a correr y se publica la carpeta generada.
- **Colocación:** igual que Sweet Home 3D: cada modelo se escala a su caja ancho × alto × profundo, se centra, se apoya en su elevación, espejo con escala −x y giro −ángulo. Las puertas cortan su pared y dejan dintel. `tests/mapa3d.test.ts` lo comprueba con los OBJ reales.
- **Navegación:** vista aérea (girar, acercar, mover, tocar un mueble) y primera persona (W A S D / flechas, Q/E, R/F, Shift, arrastrar para mirar, joystick en teléfono) con colisiones contra paredes y muebles de piso. La cámara de recorrido del .sh3d está fuera de las paredes, así que el inicio se calcula (`ajustado=true`). «Caminar aquí» se para frente al mueble, aunque sea detrás de una vitrina.
- **Carga:** three.js (dependencia nueva) va en un trozo aparte que sólo se descarga al abrir «Mapa 3D». Sin WebGL o con poca memoria se muestra el plano 2D (SVG) con la misma selección.
- **Vínculo con ubicaciones:** `ubicaciones.referencia_3d = { "version": 1, "objeto_id": "…", "objeto_nombre": "…", "punto": [x, y, z] }` (cm). Un compartimento sin objeto propio hereda el mueble de su ubicación superior o lleva un punto marcado por KIKEADMIN sobre el mueble.
- **Etiquetas QR:** apuntan a `<dirección pública>/?ubicacion=<uuid>` (`NEXT_PUBLIC_FASTLOOK_URL` o la dirección abierta; sólo https público). La etiqueta de prueba M2 contiene `FASTLOOK:UBI:4c94110e-a698-4a63-adf8-e517eab66e22`, que no es dirección y no existe: hay que reimprimirla.
- **Protección:** el modelo vive en `mapa-3d/fastlook/` (fuera de `public/`) y sólo lo entrega `app/api/mapa-3d/[...ruta]` a un trabajador activo (Admin o Vendedor) con sesión; lista blanca de archivos, caché privada del navegador y compresión opcional (`X-Mapa-Gzip`) para no rebasar el límite de ~4.5 MB por respuesta de Vercel. `next.config.ts` (`outputFileTracingIncludes`) lo incluye en esa función.

## Fase B — operaciones (SQL listo, sin instalar)

`fastlook_ubicaciones_fase_b.sql` (requiere la Fase A): vínculo 3D, «Llegó mercancía» (`registrar_acomodo`, no cambia existencias), nuevos tipos de reporte y solicitudes de búsqueda (una persona por tarea, evidencia, revisión de KIKEADMIN). Sin instalar, la app muestra el mapa y la búsqueda y avisa que lo demás no está disponible.

## Publicación segura (cuando se autorice)

Producción no tiene respaldo, PITR ni staging, así que cada paso es manual y verificado.

1. En el SQL Editor de Production, ejecutar `consultas/preflight_ubicaciones.sql` (solo lectura). Todas las filas deben salir `ok = true`; revisar también las filas informativas.
2. Ejecutar `fastlook_ubicaciones.sql`. Es atómico y repetible, y solo crea objetos nuevos.
3. Ejecutar `consultas/verificacion_ubicaciones.sql`. Todo debe salir `ok = true`.
4. Hacer commit selectivo solo de los archivos del módulo, con hunks separados en `types/index.ts`, `lib/navegacion/configuracion.ts`, `app/page.tsx` y `app/globals.css`. Luego hacer push y comprobar que Vercel quede Ready.
5. Hacer una prueba manual con KIKEADMIN y con un Vendedor (ver el reporte de entrega).
6. Fase B, con el mismo método: `consultas/preflight_ubicaciones_fase_b.sql` → `fastlook_ubicaciones_fase_b.sql` → `consultas/verificacion_ubicaciones_fase_b.sql`. Reversión: `fastlook_ubicaciones_fase_b_rollback.sql` con `set fastlook.confirmar_borrado_fase_b = 'BORRAR_FASE_B'`.
7. **Reversión:** primero el código (revert del commit). Después, `fastlook_ubicaciones_rollback.sql`.
   - Si ya hay datos, se niega a borrar. Exporta primero y confirma con `set fastlook.confirmar_borrado_ubicaciones = 'BORRAR_UBICACIONES'`.
   - El bucket se vacía desde el panel de Supabase.
