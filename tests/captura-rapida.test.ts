import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')

test('Captura rápida queda visible para Admin y Vendedor y actualiza inventario local', () => {
  assert.match(leer('lib/navegacion/configuracion.ts'), /tab: 'captura'.*roles: \['Admin', 'Vendedor'\]/)
  const pagina = leer('app/page.tsx')
  assert.match(pagina, /tab === 'captura'[\s\S]*<ModoCapturaRapida/)
  assert.match(pagina, /onProductoGuardado=[\s\S]*setProductos/)
})

test('cada escaneo consulta inventario y catálogo y resuelve primero vínculos existentes', () => {
  const utilidad = leer('utils/capturaRapida.ts')
  assert.match(utilidad, /consultarCatalogo\(deps\.supabase, normalizado\)/)
  assert.ok(utilidad.indexOf('consultarCatalogo(deps.supabase, normalizado)') < utilidad.indexOf('if (inventario.length === 1) {'))
  assert.match(utilidad, /idsVinculados[\s\S]*const vinculado[\s\S]*if \(vinculado\) return/)
  const modo = leer('components/captura-rapida/ModoCapturaRapida.tsx')
  assert.match(modo, /busquedaVigenteRef/)
  assert.match(modo, /clasificandoRef\.current/)
})

test('Vendedor sólo genera propuesta local y el costo permanece protegido', () => {
  const modo = leer('components/captura-rapida/ModoCapturaRapida.tsx')
  const campos = leer('components/captura-rapida/CamposRevisionProducto.tsx')
  assert.match(modo, /if \(rol === 'Vendedor'\)[\s\S]*original\.costo = null[\s\S]*propuesta\.costo = null/)
  assert.match(modo, /usuarioRol !== 'Admin'/)
  assert.match(campos, /rol === 'Admin'[\s\S]*Costo[\s\S]*Protegido/)
})

test('guardado separa metadata, barcode, stock y vínculo con confirmaciones estrictas', () => {
  const guardado = leer('utils/guardadoCapturaRapida.ts')
  assert.match(guardado, /actualizar_producto_admin|operacion: 'EDITAR'/)
  assert.match(guardado, /asignar_codigo_barras_producto/)
  assert.match(guardado, /cambiar_stock_producto[\s\S]*p_stock_esperado/)
  assert.match(guardado, /recibir_mercancia_producto[\s\S]*p_idempotency_key/)
  assert.match(guardado, /operacion: 'VINCULAR'/)
  assert.match(guardado, /CODIGO_BARRAS_DUPLICADO/)
  assert.match(guardado, /STOCK_CAMBIO/)
})

test('alta nueva conserva UUID y producto creado para reanudar sin duplicar', () => {
  const guardado = leer('utils/guardadoCapturaRapida.ts')
  const tipos = leer('types/capturaRapida.ts')
  assert.match(tipos, /solicitudCreacionId[\s\S]*idempotenciaStockId[\s\S]*productoCreadoId[\s\S]*pasosCompletados/)
  assert.match(guardado, /if \(borrador\.operacion\.productoCreadoId\) producto = await obtenerProducto/)
  assert.match(guardado, /solicitudId: borrador\.operacion\.solicitudCreacionId/)
  assert.match(guardado, /conPaso\(borrador, 'PRODUCTO', producto\.id\)/)
})

test('pendientes v2 migran v1, conservan resueltos y CSV neutraliza fórmulas', () => {
  const utilidad = leer('utils/capturaRapida.ts')
  const hook = leer('hooks/useSesionCaptura.ts')
  assert.match(utilidad, /export function migrarPendientesCaptura/)
  assert.match(utilidad, /item\.version === 2/)
  assert.match(utilidad, /formulaExcel = \/\^\[\\t\\r\\n \]\*\[=\+\\-@\]/)
  assert.match(utilidad, /original_/)
  assert.match(utilidad, /propuesta_/)
  assert.match(hook, /fl-captura-pendientes-v2/)
  assert.match(hook, /resolvedAt/)
  assert.match(hook, /quitarPendiente/)
})

test('sin cambios sólo marca revisado y correcciones de catálogo siguen pendientes', () => {
  const modo = leer('components/captura-rapida/ModoCapturaRapida.tsx')
  assert.match(modo, /sinCambios[\s\S]*sesion\.marcarRevisado[\s\S]*return/)
  assert.match(modo, /correccionesCatalogoPendientes[\s\S]*'PENDIENTE'/)
  assert.match(modo, /no existe|aún no existe/i)
})
