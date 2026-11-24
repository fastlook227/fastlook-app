import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
import { ocultarCostosCatalogo } from '../utils/catalogoProveedores.ts'

// Las pruebas con roles, contraseña, bloqueo, expiración y acceso directo están en tests/sql/integracion-costos-proveedor.mjs (PGlite).
const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')
const migracion = leer('fastlook_costos_proveedor_protegidos.sql'), rollback = leer('fastlook_costos_proveedor_protegidos_rollback.sql')

test('respaldo de la API: sin confirmación de la base de datos no sale ningún costo; el precio de venta se conserva', () => {
  const catalogo = { es_admin: true, costos_visibles: undefined, proveedores: [{ id: 'p', clave: 'CEDIS', nombre: 'CEDIS', nivel_compra: 'MAYOREO' }],
    productos: [{ id: 'a', precio_venta: 15.89, precio_venta_sugerido: 15.89, ofertas: [{ nivel: 'MAYOREO', costo_efectivo: 12.22, precio_sugerido: 15.89, descuento_porcentaje: 0 }] }] }
  const oculto = ocultarCostosCatalogo(catalogo)
  assert.deepEqual(oculto.productos[0], { id: 'a', precio_venta: 15.89, precio_venta_sugerido: null, ofertas: [] })
  assert.deepEqual(oculto.proveedores[0], { id: 'p', clave: 'CEDIS', nombre: 'CEDIS', nivel_compra: null })
  assert.doesNotMatch(JSON.stringify(oculto), /costo_efectivo|12\.22|MAYOREO|descuento/)
  assert.equal(oculto.costos_visibles, false)
  assert.equal(catalogo.productos[0].ofertas.length, 1, 'no muta el original')
  const ruta = leer('app/api/catalogo-proveedores/route.ts')
  assert.match(ruta, /const catalogo = data\?\.costos_visibles === true \? data : ocultarCostosCatalogo\(data\)/)
  assert.doesNotMatch(ruta, /DESBLOQUEAR|contrasena|CATALOGO_COSTOS/, 'la API ya no maneja contraseñas: lo hace la base de datos')
})

test('migración: la base de datos decide; hash bcrypt, 15 minutos, 5 intentos, sesión del JWT y sin permisos directos', () => {
  for (const patron of [/extensions\.crypt\(p_contrasena, v_hash\) = v_hash/, /extensions\.gen_salt\('bf', 12\)/, /interval '15 minutes'/, /v_i\.fallos >= 5/,
    /auth\.jwt\(\)->>'session_id'/, /u\.rol = 'Admin'/, /'ofertas',case when v_costos/, /'precio_venta',coalesce\(p\.precio_venta_override,o\.precio_sugerido\)/,
    /case when e\.tipo = 'inventario' or v_costos then n\.costo end/, /revoke all on table public\.costos_proveedor_config, public\.costos_proveedor_permisos, public\.costos_proveedor_intentos,\s+public\.costos_proveedor_eventos from public, anon, authenticated/,
    /revoke all on function public\._costos_proveedor_expira\(\) from public, anon, authenticated/, /revoke all on function public\.autorizar_contrasena_costos_proveedor\(text\) from public, anon, authenticated/,
    /column_name not in \('costo_revertido', 'utilidad_revertida'\)/, /'costos_proveedor_protegidos_v1'/])
    assert.match(migracion, patron)
  assert.doesNotMatch(migracion, /service_role|NEXT_PUBLIC/)
  assert.match(rollback, /migracion = 'costos_proveedor_protegidos_v1'/); assert.match(rollback, /grant select on table public\.devoluciones to authenticated/)
})

test('el ojo es un componente compartido por Catálogo y Sugerencias; la contraseña sólo viaja al RPC', () => {
  const control = leer('components/costos/ControlCostosProveedor.tsx')
  assert.match(control, /supabase\.rpc\('desbloquear_costos_proveedor', \{ p_contrasena: clave \}\)/)
  assert.match(control, /supabase\.rpc\('bloquear_costos_proveedor'\)/)
  assert.match(control, /type="password"[^\n]*autoComplete="off"/)
  assert.doesNotMatch(control, /localStorage|sessionStorage|console\./)
  assert.match(leer('components/catalogo-proveedores/CatalogoProveedores.tsx'), /<ControlCostosProveedor estado=\{\{ disponible: Boolean\(catalogo\.desbloqueo_disponible\)/)
  const sugerencias = leer('components/SugerenciasPrecio.tsx')
  assert.match(sugerencias, /<ControlCostosProveedor estado=\{costos\}/)
  assert.match(sugerencias, /s\.margen_estimado_pct != null && \(s\.tipo === 'inventario' \|\| costos\.visibles\)/, 'sin permiso confirmado no se pinta el costo externo')
})

test('devoluciones se leen por columnas explícitas (sin costo_revertido ni utilidad_revertida)', () => {
  const pagina = leer('app/page.tsx')
  assert.doesNotMatch(pagina, /from\('devoluciones'\)\.select\('\*'\)/)
  for (const m of pagina.matchAll(/from\('devoluciones'\)\.select\('([^']+)'\)/g)) assert.doesNotMatch(m[1], /costo|utilidad/)
})

test('ningún archivo del navegador ni script contiene la contraseña, un hash o la service role', () => {
  const archivos = (dir: string): string[] => readdirSync(new URL(`../${dir}`, import.meta.url)).flatMap((n) => {
    const r = join(dir, n); return statSync(new URL(`../${r}`, import.meta.url)).isDirectory() ? archivos(r) : /\.(ts|tsx|mjs)$/.test(n) ? [r.replace(/\\/g, '/')] : []
  })
  for (const a of [...archivos('components'), ...archivos('app'), ...archivos('hooks'), ...archivos('utils')]) {
    const s = leer(a)
    assert.doesNotMatch(s, /\$2[abxy]\$\d\d\$/, `${a}: hash bcrypt`)
    assert.doesNotMatch(s, /CATALOGO_COSTOS/, a)
  }
  const script = leer('scripts/configurar-contrasena-costos.mjs')
  assert.match(script, /rol !== 'anon'/, 'rechaza service_role y sb_secret_')
  assert.match(script, /supabase\.rpc\('configurar_contrasena_costos_proveedor', \{ p_nueva: nueva \}\)/)
  assert.doesNotMatch(script, /console\.log\([^)]*nueva/, 'nunca imprime la contraseña')
  assert.match(script, /nueva\.length < 8 \|\| nueva\.length > 200/, 'mínimo 8 en el script, igual que en SQL')
  assert.match(leer('fastlook_costos_contrasena_8.sql'), /length\(p_nueva\) < 8 or length\(p_nueva\) > 200/)
  // PowerShell: contraseñas tecleadas ocultas (no en $env: ni en el historial), Ctrl+C sale, sin historial de líneas, sin tubería.
  assert.doesNotMatch(script, /process\.env\.FASTLOOK_PASSWORD/)
  assert.match(script, /password: cuenta/)
  assert.match(script, /rl\.on\('SIGINT'/)
  assert.match(script, /historySize: 0/)
  assert.match(script, /!process\.stdin\.isTTY/)
})
