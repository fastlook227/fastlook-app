// FAST LOOK 3D · botones de ubicación en ventas, «Asignar lugar» para Admin y buscador de Administrar → Ubicaciones.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { AsignacionUbicacion, Ubicacion } from '../types/ubicaciones.ts'
import './resolver-ts.mjs'

const { ubicacionesActivasDe } = await import('../utils/ubicaciones' + '.ts') as typeof import('../utils/ubicaciones')
const fuente = (r: string) => readFileSync(new URL(`../${r}`, import.meta.url), 'utf8')
const ubi = (id: string, codigo: string, activa = true): Ubicacion => ({ id, codigo, nombre: codigo, tipo: 'COMPARTIMENTO', padre_id: null, instrucciones: null, observaciones: null,
  foto_ruta: null, miniatura_ruta: null, orden: 0, referencia_3d: null, activa, version: 1, updated_at: '' })
const asig = (ubicacion_id: string, producto_id: string, rol: AsignacionUbicacion['rol']): AsignacionUbicacion =>
  ({ id: `${ubicacion_id}-${producto_id}`, ubicacion_id, producto_id, rol, notas: null, confirmado_at: null, confirmado_por_nombre: null })

test('ubicacionesActivasDe: sólo ubicaciones activas, la principal primero; sin ninguna → botón azul', () => {
  const panel = { ubicaciones: [ubi('a', 'V1-A1'), ubi('b', 'IND-001'), ubi('c', 'V1-C9', false)],
    asignaciones: [asig('b', 'p1', 'SECUNDARIA'), asig('a', 'p1', 'PRINCIPAL'), asig('c', 'p2', 'PRINCIPAL'), asig('c', 'p1', 'ALMACEN')] }
  assert.deepEqual(ubicacionesActivasDe(panel, 'p1').map((x) => x.ubicacion.codigo), ['V1-A1', 'IND-001'])
  assert.deepEqual(ubicacionesActivasDe(panel, 'p2'), [], 'sólo en una ubicación desactivada: no cuenta como válida')
  assert.deepEqual(ubicacionesActivasDe(panel, 'p3'), [])
  // Principal en una ubicación desactivada (sólo KIKEADMIN la corrige) + secundaria activa: «¿Dónde está?» muestra sólo la activa.
  const mixto = { ubicaciones: [ubi('x', 'V2-A1', false), ubi('y', 'V2-B1')],
    asignaciones: [asig('x', 'p4', 'PRINCIPAL'), asig('y', 'p4', 'SECUNDARIA')] }
  const r = ubicacionesActivasDe(mixto, 'p4')
  assert.deepEqual(r.map((x) => [x.ubicacion.codigo, x.asignacion.rol]), [['V2-B1', 'SECUNDARIA']],
    'principal inactiva ignorada; la secundaria activa es la que ve el vendedor')
})

test('permisos: «asignar-lugar» exige Admin en la API y la base; lo demás sigue sólo KIKEADMIN', () => {
  const api = fuente('app/api/ubicaciones/route.ts'), sql = fuente('fastlook_ubicaciones_asignar_admin.sql')
  const i = api.indexOf("if (d.accion === 'asignar-lugar')"), k = api.indexOf('await exigirKikeadminNomina(request)\n    switch')
  assert.ok(i > 0 && k > i, 'se atiende antes del corte de KIKEADMIN')
  assert.match(api.slice(i, k), /await exigirAdministrador\(request\)[\s\S]*'asignar_lugar_producto'/)
  assert.match(api, /panel\.puede_asignar = perfil\.rol === 'Admin'/)
  for (const accion of ['guardar', 'estado', 'asignar', 'quitar', 'mover', 'alias', 'importar', 'vincular-3d']) assert.ok(api.indexOf(`case '${accion}'`) > k, accion)
  assert.match(sql, /v_actor := public\._admin_ubicaciones\(\)/); assert.match(sql, /tipo = 'COMPARTIMENTO'/); assert.match(sql, /YA_TIENE_UBICACION/)
  assert.ok(!/update public\.|delete from public\./i.test(sql), 'sólo inserta')
  assert.match(sql, /grant execute on function public\.asignar_lugar_producto\(uuid, uuid\) to authenticated;/)
  assert.ok(!/grant execute on function public\._admin_ubicaciones/.test(sql))
})

test('ventas: rojo si tiene ubicación activa, azul sólo con puede_asignar; nunca tocan el carrito', () => {
  const acciones = fuente('components/ubicaciones/AccionesUbicacionProducto.tsx'), rapida = fuente('components/VentaRapida.tsx'), pagina = fuente('app/page.tsx')
  assert.match(acciones, /if \(ubicaciones\.length\) return <button[^>]*className="fl-ubi-venta ver"/)
  assert.match(acciones, /if \(panel\.puede_asignar\) return <button[^>]*className="fl-ubi-venta asignar"/)
  assert.ok(!/agregarAlCarrito|onAgregar|setCarrito|venta[A-Z]/.test(acciones), 'no llama al carrito ni a la venta')
  assert.match(acciones, /onAuthStateChange\(\(_evento, sesion\) => \{[\s\S]*?panelCompartido = null/, 'el panel (y puede_asignar) se descarta al cambiar de usuario y se vuelve a pedir al iniciar sesión')
  assert.equal(rapida.match(/<AccionesUbicacionProducto producto=\{producto\} \/>/g)?.length, 2, 'resultados y carruseles de Venta rápida')
  assert.match(pagina, /agregarAlCarrito\(producto\) \}\}><AccionesUbicacionProducto producto=\{p\} \/><\/TarjetaProducto>/, 'Venta normal')
  const oyente = pagina.slice(pagina.indexOf('const alPedir'), pagina.indexOf('window.addEventListener(EVENTO_UBICAR_PRODUCTO'))
  assert.match(oyente, /setTab\('ubicaciones'\)/); assert.ok(!/carrito|venta/i.test(oyente.replace('setUbicarProducto', '')), 'sólo cambia de pestaña')
  assert.match(pagina, /solicitudProducto=\{ubicarProducto\}/)
})

test('«¿Dónde está?» enfoca la principal y lista las secundarias; «Asignar lugar» abre la asignación visual en modo sólo crear', () => {
  const loc = fuente('components/ubicaciones/LocalizacionFastLook.tsx'), agregar = fuente('components/ubicaciones/AgregarProductosUbicacion.tsx')
  assert.match(loc, /setProductoFoco\(solicitudProducto\.productoId\); verEnMapa\(ubicaciones\[0\]\.ubicacion\.id\)/)
  assert.match(loc, /ubicacionesActivasDe\(panel, productoFoco\)/); assert.match(loc, /onClick=\{\(\) => verEnMapa\(u\.id\)\}/)
  assert.match(loc, /\{panel\?\.puede_asignar && pestana\('asignar'/)
  assert.match(loc, /seccion === 'asignar' && panel\.puede_asignar && [\s\S]*<AsignarPorCompartimento [^>]*productoInicial=\{productoAsignar\}[^>]*soloCrear \/>/)
  assert.match(loc, /publicarPanelUbicaciones\(recibido\)/, 'tras asignar se recarga y el botón azul pasa a rojo')
  assert.match(agregar, /\{ accion: 'asignar-lugar', productoId: producto\.id, ubicacionId: destino \}/)
  assert.match(agregar, /disabled=\{!destinoValido \|\| \(soloCrear \? !!yaUbicado/, 'un producto con ubicación no se reasigna')
  assert.match(fuente('components/ubicaciones/AsignarPorCompartimento.tsx'), /soloCrear=\{soloCrear\}/)
})

test('Administrar → Ubicaciones: buscador por código, nombre, mueble, instrucciones y observaciones con número de coincidencias', () => {
  const admin = fuente('components/ubicaciones/AdministrarUbicaciones.tsx')
  assert.match(admin, /\[u\.codigo, u\.nombre, padre\?\.codigo, padre\?\.nombre, u\.instrucciones, u\.observaciones\]/)
  assert.match(admin, /\{filas\.length\} de \{arbol\.length\} ubicaciones coinciden/)
  assert.match(admin, /filas\.map\(\(\{ u, nivel \}\)/); assert.match(admin, /u\.activa \? '' : ' inactiva'/, 'conserva la marca de inactiva')
  assert.match(admin, /aria-label=\{u\.activa \? `Desactivar \$\{u\.codigo\}`/, 'mismos botones de KIKEADMIN')
})
