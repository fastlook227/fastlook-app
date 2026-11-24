# Costos de proveedor protegidos con el botón de ojo

El precio de venta siempre se ve. Los costos de proveedor solo se muestran a un **Admin activo** que haya escrito la contraseña. El permiso dura **15 minutos** y solo sirve para **esa sesión**.

**La base de datos lo hace cumplir**, no solo la pantalla. Una llamada directa a Supabase con la anon key tampoco obtiene costos sin permiso.

## Piezas

| Pieza | Archivo |
|---|---|
| Migración: tablas, RPC del ojo, catálogo y sugerencias protegidos, `devoluciones` por columnas | `fastlook_costos_proveedor_protegidos.sql` |
| Reversión a la Fase D | `fastlook_costos_proveedor_protegidos_rollback.sql` |
| Correctiva: mínimo 8 caracteres (antes 12), con su reversión | `fastlook_costos_contrasena_8.sql`, `fastlook_costos_contrasena_8_rollback.sql`, `consultas/preflight_costos_contrasena_8.sql`, `consultas/verificacion_costos_contrasena_8.sql` |
| Preflight y verificación (solo lectura) | `consultas/preflight_costos_proveedor.sql`, `consultas/verificacion_costos_proveedor.sql` |
| Botón de ojo compartido | `components/costos/ControlCostosProveedor.tsx` (Catálogo y Sugerencias de precio) |
| Fijar o cambiar la contraseña | `scripts/configurar-contrasena-costos.mjs` |
| Pruebas | `tests/sql/integracion-costos-proveedor.mjs` (PGlite, roles y acceso directo), `tests/costos-proveedor.test.ts` |

## Cómo funciona

- **Contraseña.**
  - De 8 a 200 caracteres (lo exigen el script y la base de datos).
  - Se guarda solo su hash bcrypt (pgcrypto, costo 12) en `costos_proveedor_config`, una tabla sin permisos para la app.
  - Nunca está en el código, en GitHub ni en Vercel.
- **Fijarla o cambiarla.**
  - El dueño, desde el SQL Editor, autoriza a un Admin durante 10 minutos con `autorizar_contrasena_costos_proveedor('<correo>')`. La app no puede ejecutar esa función.
  - Ese Admin corre `scripts/configurar-contrasena-costos.mjs`, que pide su contraseña de cuenta y la de costos sin mostrarlas. Ninguna va en variables de entorno: PowerShell expande `$` y `` ` `` entre comillas dobles y guarda cada comando en su historial en texto plano.
  - La autorización se consume al usarla, y cambiar la contraseña cierra todos los permisos abiertos.
- **Desbloquear** (`desbloquear_costos_proveedor`).
  - Solo para un Admin activo; un Vendedor recibe 42501.
  - El permiso queda atado al `session_id` del JWT de Supabase. Otra sesión u otro dispositivo no lo comparte, y al cerrar sesión deja de servir.
  - Tras 5 fallos, ese usuario queda bloqueado 15 minutos. El bloqueo se guarda en la base de datos, así que vale para todos los servidores. Al vencer, el conteo empieza de nuevo.
  - Cada evento (desbloqueo, fallo, bloqueo, cierre, autorización, cambio de contraseña) queda en `costos_proveedor_eventos`.
- **Ocultar** (`bloquear_costos_proveedor`). Borra el permiso de inmediato. Al vencer los 15 minutos, la pantalla también vuelve a consultar.
- **Falla cerrado.** Sin contraseña configurada, el ojo no aparece y nadie ve costos, tampoco Admin.

## Qué protege

| Vía | Antes (Fase D/E) | Con la migración |
|---|---|---|
| `obtener_catalogo_proveedores` (API y llamada directa) | Admin recibía ofertas, nivel y precio sugerido | Solo con permiso; Vendedor nunca |
| `obtener_sugerencias_precio_admin` (llamada directa desde el navegador) | Admin recibía el costo y el margen de artículos externos | Solo con permiso (el costo de inventario propio sigue igual) |
| `devoluciones.costo_revertido` / `utilidad_revertida` (lectura directa) | Cualquier usuario `authenticated` los leía; una devolución de un artículo externo revelaba su costo | Retirados a `authenticated` |
| Tablas `catalogo_*`, `historial_precios_catalogo`, `costo_unitario` de ventas y devoluciones externas | Ya sin permisos (Fase E) | Sin cambio (se verifica) |
| Corte de caja | Lee costos en el servidor con su propia credencial | Sin cambio |

No cambia: el precio de venta, `costo × 1.30`, la oferta vigente, las ventas, los tickets, las devoluciones (los RPC siguen registrando el costo) ni el Corte.

## Riesgos y límites

1. **Quien entra al Dashboard de Supabase ve todo.** La protección es contra usuarios de la app (Admin y Vendedor), no contra el dueño del proyecto.
2. **El precio deja ver el costo.** Si un artículo externo no tiene precio aprobado a mano, `precio_venta = costo × 1.30`, así que el costo ≈ precio / 1.30. Es una consecuencia de la regla comercial. La migración ya no envía `precio_venta_sugerido` sin permiso, que lo revelaba cuando había precio aprobado.
3. **La contraseña viaja a Supabase** por HTTPS como parámetro del RPC, igual que cualquier inicio de sesión. Supabase no registra los parámetros por defecto. Si algún día se activa `pgaudit` o se registran sentencias, hay que revisarlo.
4. **El costo de inventario propio no cambia.** `productos.costo`, `ventas.costo_unitario` y `devoluciones_detalle` siguen como estaban, y el preflight y la verificación los listan. Si también debe ocultarse, es otra fase.
5. **Orden de despliegue.** La app debe ir **antes** de la migración, porque deja de usar `select('*')` en `devoluciones`. Con la app vieja y la migración ya aplicada, la pantalla de Devoluciones fallaría.

## Instalación (requiere autorización en cada paso)

1. **Commit selectivo y push** de la app, sin `git add .`. Vercel despliega.
   - Con la base de datos todavía en la Fase D, la app oculta los costos del catálogo por su cuenta y el ojo no aparece.
   - Comprueba que Devoluciones, Ventas, tickets y el Corte funcionan.
2. **Preflight** (`consultas/preflight_costos_proveedor.sql`): todas las filas deben dar `ok`. Guarda la «linea base».
3. **Migración**: `fastlook_costos_proveedor_protegidos.sql` en el SQL Editor. Es atómica.
4. **Verificación**:
   - Bloque 1: todas las filas en `ok`, y la «linea base» idéntica a la del preflight.
   - Bloque 2, completo: debe terminar sin `FUGA_*`.
5. **Configurar la contraseña**:
   - En el SQL Editor: `select public.autorizar_contrasena_costos_proveedor('<tu correo>');`
   - Antes de 10 minutos, en tu terminal: `node scripts/configurar-contrasena-costos.mjs`. Las instrucciones están en su encabezado.
   - Luego ejecuta `Clear-Host`.
6. **Pruebas manuales**:
   - **Admin:** al entrar no ve costos. Con la contraseña incorrecta aparece un mensaje con los intentos restantes; al quinto, el bloqueo de 15 minutos. Con la correcta ve los costos en Catálogo y en Sugerencias. «Ocultar costos» los quita de inmediato. Desde otro navegador no los ve.
   - **Vendedor:** no ve el ojo ni costos.
   - **DevTools → Network:** con el ojo cerrado, `ofertas: []`.

## Reversión

`fastlook_costos_proveedor_protegidos_rollback.sql`:

- Restaura las 2 funciones originales desde `fastlook_migracion_respaldos`. Con eso, Admin vuelve a ver los costos sin contraseña, como en la Fase D.
- Retira las funciones del ojo y vuelve a dar a `authenticated` la lectura por tabla de `devoluciones`.
- Conserva las tablas `costos_proveedor_*`, así que se puede reinstalar sin reconfigurar. El borrado definitivo es opcional y está comentado al final del archivo.
- Es repetible. La app nueva sigue funcionando: el ojo desaparece y la API oculta los costos por su cuenta.

## Cambio a mínimo 8 caracteres (requiere autorización en cada paso)

Solo cambia `configurar_contrasena_costos_proveedor`. El hash guardado, el desbloqueo, los 15 minutos y el bloqueo tras 5 fallos siguen igual.

1. **Preflight** (`consultas/preflight_costos_contrasena_8.sql`): todas las filas en `ok`.
2. **Migración** `fastlook_costos_contrasena_8.sql` en el SQL Editor. Es atómica y repetible.
3. **Verificación** (`consultas/verificacion_costos_contrasena_8.sql`): todas las filas en `ok`.
4. **Configurar la contraseña** (paso 5 de la instalación):
   - SQL Editor: `select public.autorizar_contrasena_costos_proveedor('<tu correo>');`
   - Antes de 10 minutos, en PowerShell, desde la carpeta del proyecto. Usa comillas simples y escribe solo valores públicos:

     ```powershell
     $env:SUPABASE_URL='https://<ref>.supabase.co'
     $env:SUPABASE_ANON_KEY='<anon o publishable>'
     $env:FASTLOOK_EMAIL='<tu correo Admin>'
     node scripts/configurar-contrasena-costos.mjs
     ```

   - Teclea las contraseñas cuando te las pida; no se muestran. Ctrl+C cancela. No lo ejecutes con tubería (`|`).
   - Luego: `Remove-Item Env:SUPABASE_ANON_KEY, Env:FASTLOOK_EMAIL, Env:SUPABASE_URL; Clear-Host`.

**Reversión:** `fastlook_costos_contrasena_8_rollback.sql` vuelve a exigir 12 caracteres para *fijar* una contraseña nueva. La de 8 ya configurada sigue desbloqueando.
