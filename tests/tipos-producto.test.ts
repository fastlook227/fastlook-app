// FAST LOOK · buscador del selector «Tipo de producto»: acento-insensible, conserva el seleccionado.
import assert from 'node:assert/strict'
import test from 'node:test'
import './resolver-ts.mjs'

const { filtrarTiposProducto, TIPOS_PRODUCTO_APROBADOS, obtenerTiposProducto } = await import('../utils/tiposProducto' + '.ts') as typeof import('../utils/tiposProducto')

const todos = obtenerTiposProducto([])

test('filtro vacío devuelve la lista intacta', () => {
  assert.deepEqual(filtrarTiposProducto(todos, ''), todos)
  assert.deepEqual(filtrarTiposProducto(todos, '   '), todos)
})

test('filtro case-insensitive encuentra el tipo con acentos', () => {
  const r = filtrarTiposProducto(todos, 'bat')
  assert.ok(r.includes('BATERÍAS'), 'bat debe incluir BATERÍAS')
  assert.ok(r.length >= 1)
})

test('filtro acento-insensible: «BATERIAS» sin acento encuentra BATERÍAS', () => {
  const r = filtrarTiposProducto(todos, 'BATERIAS')
  assert.deepEqual(r, ['BATERÍAS'])
})

test('filtro acento-insensible: «camara», «electrico», «plasticos», «punos», «transmision»', () => {
  for (const [q, esperado] of [['camara', 'CÁMARAS'], ['electrico', 'ELÉCTRICO'], ['plasticos', 'PLÁSTICOS'], ['punos', 'PUÑOS'], ['transmision', 'TRANSMISIÓN']] as const) {
    assert.ok(filtrarTiposProducto(todos, q).includes(esperado), `${q} debe encontrar ${esperado}`)
  }
})

test('el valor seleccionado se reinyecta al principio aunque no case con el filtro', () => {
  const r = filtrarTiposProducto(todos, 'zzz-nada', 'CASCOS')
  assert.deepEqual(r, ['CASCOS'], 'si ningún tipo casa, conserva el seleccionado para no perderlo del <select>')
  const r2 = filtrarTiposProducto(todos, 'bat', 'CASCOS')
  assert.equal(r2[0], 'CASCOS', 'seleccionado va primero')
  assert.ok(r2.slice(1).includes('BATERÍAS'))
})

test('si el seleccionado ya está entre los resultados no se duplica', () => {
  const r = filtrarTiposProducto(todos, 'bat', 'BATERÍAS')
  assert.deepEqual(r, ['BATERÍAS'], 'no se agrega como "primero" porque ya está en los resultados')
})

test('filtro sin coincidencias y sin seleccionado devuelve []', () => {
  assert.deepEqual(filtrarTiposProducto(todos, 'zzz-nada'), [])
})

test('orden alfabético estable (localeCompare es-MX)', () => {
  const r = filtrarTiposProducto(todos, '')
  const ordenado = [...r].sort((a, b) => a.localeCompare(b, 'es-MX'))
  assert.deepEqual(r, ordenado)
})

test('obtenerTiposProducto incluye los 27 aprobados más los reales únicos (clave semántica sin acentos)', () => {
  // Confianza mínima en la fuente de datos usada por el test
  assert.ok(TIPOS_PRODUCTO_APROBADOS.includes('BATERÍAS'))
  const conExtra = obtenerTiposProducto(['NUEVO TIPO', 'baterias']) // «baterias» choca con BATERÍAS por clave semántica
  assert.ok(conExtra.includes('NUEVO TIPO'))
  assert.ok(conExtra.includes('BATERÍAS'))
  assert.ok(!conExtra.includes('BATERIAS'))
})
