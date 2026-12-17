import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')

test('Captura rápida queda visible para Admin y Vendedor', () => {
  const navegacion = leer('lib/navegacion/configuracion.ts')
  assert.match(navegacion, /tab: 'captura'.*roles: \['Admin', 'Vendedor'\]/)
  assert.match(leer('app/page.tsx'), /tab === 'captura'[\s\S]*<ModoCapturaRapida/)
})

test('el alta desde catálogo vuelve a comprobar duplicados antes de crear', () => {
  const pagina = leer('app/page.tsx')
  const inicio = pagina.indexOf('const crearProductoDesdeCatalogo')
  const fin = pagina.indexOf('const guardarProveedor', inicio)
  const flujo = pagina.slice(inicio, fin)
  assert.ok(inicio >= 0 && fin > inicio)
  assert.match(flujo, /from\('productos'\)[\s\S]*eq\('codigo_barras', codigoBarras\)/)
  assert.ok(flujo.indexOf("eq('codigo_barras', codigoBarras)") < flujo.indexOf("fetch('/api/productos'"))
  assert.match(flujo, /rpc\('asignar_codigo_barras_producto'/)
})

test('la captura conserva pendientes, exporta CSV y bloquea solicitudes simultáneas', () => {
  const modo = leer('components/captura-rapida/ModoCapturaRapida.tsx')
  const hook = leer('hooks/useSesionCaptura.ts')
  assert.match(hook, /localStorage\.setItem/)
  assert.match(modo, /pendientesACsv/)
  assert.match(modo, /clasificandoRef\.current/)
  assert.match(modo, /busquedaVigenteRef\.current !== busquedaId/)
  assert.match(modo, /creandoDesdeCatalogo/)
})

test('un alta parcial identifica el producto y no muestra éxito ni reintenta otra alta', () => {
  const pagina = leer('app/page.tsx')
  const modo = leer('components/captura-rapida/ModoCapturaRapida.tsx')
  assert.match(pagina, /estado: 'parcial'[\s\S]*producto: creado[\s\S]*No vuelvas a crear el producto/)
  assert.match(modo, /resultadoCreacion\?\.estado === 'parcial'/)
  assert.match(modo, /mostrarMensaje\('error', resultadoCreacion\.mensaje\)/)
  assert.match(modo, /setCandidatoParaCrear\(null\)/)
})

test('un resultado de proveedor requiere confirmación y Vendedor no puede crear', () => {
  const resultado = leer('components/captura-rapida/ResultadoCatalogo.tsx')
  const modo = leer('components/captura-rapida/ModoCapturaRapida.tsx')
  assert.match(resultado, /disabled={!esAdmin}/)
  assert.match(resultado, /onClick={onCrearProducto}/)
  assert.match(modo, /setCandidatoParaCrear\(candidato\)/)
  assert.match(modo, /<ConfirmarCrearDesdeCatalogo/)
})
