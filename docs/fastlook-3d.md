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
  - Secciones disponibles: Mapa 3D (la vista principal), Buscar producto («Ver en el mapa») y Administrar ubicaciones. «Explorar establecimiento» se quitó: todo «ver ubicación» lleva al mapa.

## Visor 3D del modelo real (implementado en local)

- **Fuente oficial:** `mapa-fastlook/fastlookmodel1COMPARTIMIENTOS.sh3d` (Sweet Home 3D, Home.xml versión 7400). `fastlookmodel1.sh3d` queda como respaldo (sólo las 27 cajas de V1); no se sobrescribe. Se convierte sin inventar geometría:
  `python scripts/preparar_mapa_3d.py mapa-fastlook/fastlookmodel1COMPARTIMIENTOS.sh3d` → `mapa-3d/fastlook/distribucion.json` + `modelos/<n>/*.obj|.mtl` (188 piezas con 127 compartimentos, 14 paredes, 16 modelos, ~2.0 MB).
  El script se detiene si encuentra algo que no sabe reproducir (niveles, cuartos, texturas, paredes curvas, rotaciones de modelo). Los grupos se aplanan (se comprueba que cada objeto caiga dentro de su grupo) y el grupo queda como `GRUPO` sin dibujarse; un objeto invisible con código queda como `VOLUMEN` (ver abajo).
  Si el dueño cambia el plano, se vuelve a correr y se publica la carpeta generada. Sólo reemplaza `distribucion.json` y `modelos/`: `ATRIBUCIONES.md` se conserva.
- **Modelos ligeros:** `SUSTITUCIONES` del script cambia la geometría de un mueble por un ZIP ligero (`FastLook_Cascos` → `mapa-fastlook/FastLook_Cascos_Lite.zip`, 4.2 MB → 88 KB; desde dic-2026 el dueño quitó Cascos, Guantes, Accesorios, TV y Esquinera del plano para aligerarlo, así que hoy no se aplica). El mueble conserva id, posición, giro y medidas; el script se detiene si la caja del ligero no es proporcional a la del original. Se aplica en cada regeneración.
- **Colocación:** igual que Sweet Home 3D: cada modelo se escala a su caja ancho × alto × profundo, se centra, se apoya en su elevación, espejo con escala −x y giro −ángulo. Las puertas cortan su pared y dejan dintel. `tests/mapa3d.test.ts` lo comprueba con los OBJ reales.
- **Navegación:** vista aérea (girar, acercar, mover, tocar un mueble) y primera persona (W A S D / flechas, Q/E, R/F, **mantener ESPACIO para ir 2.5× más rápido**, arrastrar para mirar, joystick en teléfono) con colisiones contra paredes y muebles de piso. ESPACIO no desplaza la página mientras se camina, pero en botones, enlaces y campos conserva su función normal. El paso se divide en tramos de 11 cm (la mitad del radio de una persona), así que ni corriendo ni con cuadros lentos se atraviesa una pared.
- **«Caminar aquí» ≠ «Enfocar»:** enfocar mueve la cámara aérea; caminar aquí lleva a la persona, en primera persona, a un lugar donde podría estar de pie. Usa una malla de navegación (celdas de 12 cm, calculada una vez y sin three.js): transitable = cabe una persona sin tocar paredes ni muebles y está dentro del rectángulo de las paredes (el plano deja abierto el frente de la tienda). Desde donde está la persona se recorre la malla (vecinos, sin cruzar paredes) y se elige la celda conectada más cercana a unos 60 cm del mueble, de preferencia por su frente, con vista sin paredes hasta el objeto (y, si se puede, sin muebles). Al llegar mira hacia el compartimento, hacia arriba o abajo según su altura. Si no hay lugar conectado (habitación cerrada, pasillo donde no cabe una persona) avisa «No se encontró un punto accesible para caminar hasta esta ubicación» y no mueve a nadie. En el modelo real los 127 compartimentos y todos los muebles tienen punto (≤ 4 ms cada uno); con el método anterior, 78 objetos quedaban detrás de una pared.
- **Carga:** three.js (dependencia nueva) va en un trozo aparte que sólo se descarga al abrir «Mapa 3D». Sin WebGL o con poca memoria se muestra el plano 2D (SVG) con la misma selección.
- **Vínculo con ubicaciones:** `ubicaciones.referencia_3d = { "version": 1, "objeto_id": "…", "objeto_nombre": "…", "punto": [x, y, z] }` (cm). Un compartimento sin objeto propio hereda el mueble de su ubicación superior o lleva un punto marcado por KIKEADMIN sobre el mueble.
- **Etiquetas QR:** apuntan a `<dirección pública>/?ubicacion=<uuid>` (`NEXT_PUBLIC_FASTLOOK_URL` o la dirección abierta; sólo https público). La etiqueta de prueba M2 contiene `FASTLOOK:UBI:4c94110e-a698-4a63-adf8-e517eab66e22`, que no es dirección y no existe: hay que reimprimirla.
- **Protección:** el modelo vive en `mapa-3d/fastlook/` (fuera de `public/`) y sólo lo entrega `app/api/mapa-3d/[...ruta]` a un trabajador activo (Admin o Vendedor) con sesión; lista blanca de archivos, caché privada del navegador y compresión opcional (`X-Mapa-Gzip`) para no rebasar el límite de ~4.5 MB por respuesta de Vercel. `next.config.ts` (`outputFileTracingIncludes`) lo incluye en esa función.
- **Rendimiento:** OBJLoader crea una llamada de dibujo por cada cambio de material del OBJ (el Cascos original: 23 444). El motor junta los triángulos de un mismo material por modelo (`fusionarPorMaterial`): de ~11 300 a ~340 llamadas por cuadro sin cambiar la geometría. Además dibuja sólo cuando algo cambia (en reposo, 0 cuadros), reutiliza la geometría de marcadores y libera la GPU al salir.
- **Calidad:** siempre automática (se quitaron el selector y el botón «Diagnóstico»). Sólo cambia la resolución interna. Arranca según núcleos y memoria, mide el cuadro típico en movimiento (p75) y baja 15 % si pasa de 28 ms o sube 10 % tras 3 s bajo 18 ms, con un máximo de 1.5× y el cambio aplicado en la siguiente pausa para que no se note. Si bajar no ayuda (pantalla a 30 Hz), regresa y deja de bajar.
- **Registro rápido de productos (KIKEADMIN):** en el mapa (objeto seleccionado con ubicación registrada): «Agregar producto» → «Guardar en» (el mueble o uno de sus compartimentos) → buscar, escribir el código + Enter o escanear → «Guardar ubicación». Se queda abierto para el siguiente y muestra la lista de lo guardado. Usa sólo `asignar` (no duplica: único por ubicación + producto); no crea productos ni cambia stock, precios o costos. Si el producto ya tiene principal en otro lugar, sugiere secundaria.

## Ubicaciones desde Sweet Home 3D (implementado en local)

**Fuentes de verdad:** el `.sh3d` manda la posición física (dónde está cada mueble y cada compartimento). Supabase manda el nombre, el código, la descripción (`instrucciones`), las notas (`observaciones`) y los productos. Sin migración nueva.

**Compartimentos — cajas `FL_COMPARTIMENTO`:**
- Dentro del mueble se coloca una **Caja** del catálogo (`eTeks#texturableBox`) del tamaño del hueco y se llama `FL_COMPARTIMENTO`. Todas se llaman igual; no se numeran.
- FAST LOOK las distingue por su **id interno**. Comprobado con Sweet Home 3D 7.5 (sus propias clases, sobre una copia del modelo): el id se conserva al guardar y abrir, mover, girar, cambiar medidas o elevación, renombrar, ocultar, agrupar, desagrupar y borrar + deshacer. **Cambia** (objeto nuevo) con copiar/pegar, cortar/pegar, «Duplicar», arrastrar con Alt o borrar y poner otra caja.
- Su mueble se calcula por posición: el mueble cuya caja (girada) contiene el centro de la caja. Si la contienen varios (p. ej. repisas encimadas), KIKEADMIN elige en la vista previa. Si no la contiene ninguno es una **ubicación independiente** (mercancía colgada, apoyada o en el suelo): se registra sin padre, salvo que KIKEADMIN elija uno de los muebles cercanos. La decisión queda guardada como su ubicación superior (`padre_id`, que puede ser nula) y se respeta al reimportar. Una independiente se edita igual que un compartimento.
- En el mapa la caja no se dibuja (volumen invisible: 0 llamadas de dibujo); sirve para tocar, resaltar y enfocar. El vidrio (opacidad < 0.5) no tapa el toque. Al tocarla, la cámara aérea se desliza hasta un punto con vista libre, del lado del frente de su mueble (Sweet Home 3D orienta los modelos con el frente hacia +y local); en primera persona sólo gira la mirada.
- Al importar se registran en lote como ubicaciones internas: tipo `COMPARTIMENTO`, nombre «Compartimento sin nombre» y **código provisional** `C-XXXXXXXX` que sale del id interno (siempre el mismo para la misma caja; si chocara, se alarga). Un mueble sin ubicación recibe `M-XXXXXXXX` con su nombre del modelo; si se llama igual que una ubicación existente sin vincular (p. ej. «V1»), se vincula a ella en vez de duplicarla. No se inventan códigos comerciales.
- Reimportar: las cajas que ya existen no cambian de nombre, código ni productos; sólo se propone cambiar su mueble si se movió a otro. Una caja que ya no está se reporta (nunca se borra). Si apareció una caja nueva parecida a una desaparecida (mismo mueble o medidas parecidas y cerca), se **propone** recuperar su identidad; no se aplica hasta que KIKEADMIN elige «Es la misma que…». Dos cajas no pueden recuperar la misma.
- **Recomendación de uso:** mover las cajas arrastrándolas o con «Modificar»; evitar cortar/pegar.

**Muebles (opcional):** `CODIGO | DESCRIPCION` en el nombre, p. ej. `V1 | Vitrina 1`, le da ese código a su ubicación. Las cajas con nombre `V1-A2 | …` también siguen funcionando.

**Las ubicaciones se crean sólo con «Importar Sweet Home 3D».** Se quitaron de la interfaz normal «Nueva ubicación», «Crear ubicación para este mueble», «Marcar un compartimento con un punto» y «Nuevo compartimento dentro de…» (no se borraron datos ni funciones SQL). Corregir a mano el vínculo de un objeto (desvincular / «Vincular una ubicación existente…») queda en el mapa, plegado en «Corrección avanzada del vínculo».

**Desde el mapa (KIKEADMIN):** al seleccionar la caja: «Editar datos» (nombre, código, descripción, notas y mueble que la contiene), cambiar el papel de cada producto (principal, secundaria, almacenamiento), quitar productos y «Agregar producto». El vendedor sólo consulta. Todo pasa por las funciones existentes (`guardar_ubicacion`, `vincular_ubicacion_3d`, `asignar_producto_ubicacion`, `quitar_producto_ubicacion`), que exigen KIKEADMIN en el servidor y en la base; no tocan stock, precios ni costos. «Editar datos» desplaza sólo el panel lateral hasta el formulario y enfoca el primer campo; en el teléfono el mapa queda fijo arriba (34 % de la pantalla) para no perder de vista el objeto, y el formulario respeta el encabezado y la barra inferior.

**Nombres automáticos (KIKEADMIN → Administrar → «Organizar nombres»):** si hay ubicaciones con código provisional aparece «Organizar nombres automáticamente». Es una vista previa; nada se guarda al abrirla ni al cargar la página. Propone:
- compartimentos de un mueble: `<código del mueble>-<fila><columna>`, filas por altura de arriba a abajo (A, B, C…) y columnas de izquierda a derecha vistas desde el frente del mueble: V1-A1 «Compartimento superior 1», V1-B1 «Compartimento medio 1», V1-C1 «Compartimento inferior 1» (con más de 3 filas, «nivel B»…);
- muebles sin código: prefijo legible del nombre del modelo (Caja_Carton → CAJAC, numerado CAJAC-1, CAJAC-2… si hay varios);
- ubicaciones independientes: IND-001 «Ubicación independiente 1»…, en orden de planta.

Sólo cambia el código si es provisional y el nombre si sigue siendo el automático: lo editado a mano no se toca. Los códigos no chocan con ninguno existente (se agrega -2). Se guarda con «Revisar y guardar» → «Sí, guardar N nombres», como operaciones `editar` del importador con la versión vista (si alguien la cambió mientras tanto, se detiene sin pisarla). No toca productos, padre ni el id de Sweet Home 3D; reimportar después no duplica ni recodifica. La importación sigue dejando códigos provisionales a propósito: son los que permiten reanudar una importación cortada.

**Importar (KIKEADMIN → Ubicaciones → «Importar Sweet Home 3D»):** el `.sh3d` se lee en el navegador (no se sube). Vista previa con casillas: ubicaciones con código, cajas nuevas, cajas que cambian de mueble, elecciones pendientes (mueble ambiguo, «¿es la misma caja?»), productos por código exacto, duplicados, conflictos, desaparecidas y cambios visuales. Nada se guarda hasta «Revisar y aplicar» → «Sí, aplicar». El servidor (`accion: 'importar'`, zod estricto, máx. 1000 operaciones) exige KIKEADMIN; el navegador manda lotes de 20 y se detiene en el primer error (lo aplicado queda; reimportar completa lo que falte).

**Publicar el dibujo:** las cajas aparecen en el mapa cuando se regenera y se publica: `python scripts/preparar_mapa_3d.py mapa-fastlook/fastlookmodel1COMPARTIMIENTOS.sh3d` (convierte `FL_COMPARTIMENTO` en `VOLUMEN`).

**Asignar productos por compartimento (KIKEADMIN → Administrar → «Asignar productos»):** recorrido con flechas grandes, «Compartimento N de M» y selector con búsqueda, sincronizados con el 3D (enfoca y resalta la caja) y con el minimapa (el plano 2D; tocar un compartimento lo elige, tocar un mueble elige su primero). Orden físico, nunca el de creación (`recorridoCompartimentos`, mismos criterios que los códigos): muebles en orden de planta, dentro de cada uno filas de arriba a abajo y columnas de izquierda a derecha; las 28 independientes al final. Modos «Toda la tienda» (127) y «Por mueble». Las flechas se detienen en el primero y el último (no dan la vuelta). Navegar no guarda nada: el producto elegido se conserva y sólo se asigna con «Asignar «producto» a CÓDIGO» (el mismo formulario del Mapa 3D, `accion: 'asignar'`). Un compartimento sin objeto en el modelo publicado no se recorre: se lista en rojo para vincularlo en «Corrección avanzada». «Pendientes» y «Reportes → Corregir» abren esta vista con el producto preseleccionado; «Palabras alternativas» sigue debajo.

**Mensaje «Mueve o quita primero los productos de esta ubicación»:** lo genera la base (`cambiar_estado_ubicacion`, TIENE_PRODUCTOS) al pulsar «Desactivar» en una ubicación con productos. La validación se mantiene; el aviso ya no se queda en pantalla al cambiar de pestaña o de vista.

**Buscar en Administrar → Ubicaciones:** filtra por código, nombre, mueble, instrucciones y observaciones (todas las palabras deben coincidir) y muestra «N de M ubicaciones coinciden».

**Permisos por rol:**

| Rol | Puede |
|---|---|
| Vendedor | Consultar ubicaciones y «¿Dónde está?». |
| Admin | Lo anterior y «Asignar lugar»: la primera ubicación de un producto, sólo en un compartimento activo. |
| KIKEADMIN | Todo lo anterior. Además edita, mueve, elimina y desactiva ubicaciones, organiza nombres y administra el mapa 3D. |

**Botones en las tarjetas de venta (no tocan la venta ni el carrito):**

- Rojo «¿Dónde está?» (todos): aparece si el producto tiene una ubicación activa. Abre el mapa 3D en la principal; los chips de arriba muestran las secundarias.
- Azul «Asignar lugar» (Admin y KIKEADMIN): aparece si el producto no tiene ninguna ubicación válida. Abre el formulario visual con el producto preseleccionado y sólo crea la asignación (`accion: 'asignar-lugar'`, RPC `asignar_lugar_producto`). Al guardar, el botón azul se cambia por el rojo.

**Instalación de «Asignar lugar»** (requiere Fase A y Fase B):

1. `consultas/preflight_ubicaciones_asignar_admin.sql`: solo lectura, todo debe salir `ok = true`.
2. `fastlook_ubicaciones_asignar_admin.sql`: atómico y repetible. Crea `_admin_ubicaciones()` y `asignar_lugar_producto(...)`; no toca tablas ni datos.
3. `consultas/verificacion_ubicaciones_asignar_admin.sql`: todo debe salir `ok = true`.

Sin instalar, el API responde `NO_INSTALADO` y no guarda nada. Reversión: `fastlook_ubicaciones_asignar_admin_rollback.sql`, que borra sólo las dos funciones y conserva las asignaciones ya hechas.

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
