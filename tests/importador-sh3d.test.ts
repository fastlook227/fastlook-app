// FAST LOOK 3D · importador desde Sweet Home 3D: lectura del .sh3d, nombres «CODIGO | DESCRIPCION», plan y aplicación.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { EntradaPlan, OpImportacion } from '../utils/importadorSh3d.ts'
import './resolver-ts.mjs'

// Node ejecuta TypeScript nativo y requiere la extensión explícita; los tipos vienen del import type de arriba.
const {
  analizarHomeXml, codigoPadre, ejecutarImportacion, leerComplemento, leerNombreUbicacion, leerSh3d, lotesImportacion, operacionesElegidas,
  planificarImportacion, productosDeDescripcion, resolverReferencias, codigoProvisional, esCodigoProvisional, esCajaCompartimento, operacionesCompartimentos,
  NOMBRE_SIN_ASIGNAR, PATRON_CODIGO_UBICACION,
} = await import('../utils/importadorSh3d' + '.ts') as typeof import('../utils/importadorSh3d')

const raiz = (r: string) => new URL(`../${r}`, import.meta.url)
const publicado = JSON.parse(readFileSync(raiz('mapa-3d/fastlook/distribucion.json'), 'utf8'))

test('lee el .sh3d real: ids únicos y estables; los objetos que siguen en el mapa publicado conservan su id; cajas reconocidas', async () => {
  // El modelo lo sigue editando el dueño: no se fija el número de objetos, sólo lo que debe cumplirse siempre.
  const datos = readFileSync(raiz('mapa-fastlook/fastlookmodel1COMPARTIMIENTOS.sh3d'))
  const objetos = await leerSh3d(new Uint8Array(datos))
  const ids = objetos.map((o) => o.id)
  assert.ok(ids.every(Boolean)); assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual((await leerSh3d(new Uint8Array(datos))).map((o) => o.id), ids, 'leer dos veces da los mismos ids')
  const enModelo = new Set(ids), sigue = publicado.muebles.filter((m: { id: string }) => enModelo.has(m.id))
  assert.ok(sigue.length >= publicado.muebles.length * 0.8, 'la mayoría de los objetos publicados siguen con el mismo id')
  const plan = planificarImportacion({ objetos, ubicaciones: [], asignaciones: [], productos: [], publicado })
  assert.equal(plan.compartimentos.length, objetos.filter((o) => esCajaCompartimento(o.nombre) && o.etiqueta === 'pieceOfFurniture').length)
  assert.equal(plan.malEscritos.length, 0)
})

test('nombres: CODIGO | DESCRIPCION, compartimentos y nombres mal escritos', () => {
  assert.deepEqual(leerNombreUbicacion('V1 | Vitrina 1'), { codigo: 'V1', descripcion: 'Vitrina 1' })
  assert.deepEqual(leerNombreUbicacion(' v1-a2 |  Filtros   de aceite '), { codigo: 'V1-A2', descripcion: 'Filtros de aceite' })
  for (const n of ['E6 | Seguros de cadena 428H', 'Z7 | Bodega', 'M2 | Redes de colores', 'R10.3 | Repisa']) assert.ok(!('error' in leerNombreUbicacion(n)!), n)
  assert.equal(leerNombreUbicacion('FastLook_Vitrina_1'), null)
  for (const n of ['V1 | a | b', 'V#1 | Mal', 'V1 |   ', `V1 | ${'x'.repeat(121)}`, ' | Sin código']) assert.ok('error' in leerNombreUbicacion(n)!, n)
  assert.equal(codigoPadre('V1-A2'), 'V1'); assert.equal(codigoPadre('V1-A2-3'), 'V1-A2'); assert.equal(codigoPadre('V1'), null)
  assert.deepEqual(productosDeDescripcion('Filtros\nproductos: FL-01, 7501234 ; FL-02'), ['FL-01', '7501234', 'FL-02'])
  assert.deepEqual(productosDeDescripcion('Filtros de aceite'), [])
  const csv = leerComplemento('ubicacion,producto,papel\nv1-a2,FL-01,principal\nE6,FL-02,almacén\nE6\nE6,FL-01,raro\n')
  assert.deepEqual(csv.filas.map((f) => [f.ubicacion, f.producto, f.rol]), [['V1-A2', 'FL-01', 'PRINCIPAL'], ['E6', 'FL-02', 'ALMACEN']])
  assert.equal(csv.errores.length, 2)
})

// Modelo sintético: vitrina con compartimento visible, volumen invisible, grupo, duplicado, nombre malo, sin código.
const pieza = (id: string, name: string, extra = '') => `<pieceOfFurniture id='${id}' name='${name}' x='100' y='200' width='50' depth='40' height='90' ${extra}/>`
const XML = `<?xml version='1.0'?><home version='7400'>
  ${pieza('p-v1', 'V1 | Vitrina 1')}
  ${pieza('p-a1', 'V1-A1 | Bujías', "description='productos: FL-01'")}
  ${pieza('p-a2', 'V1-A2 | Filtros de aceite', "visible='false' description='Filtros&#10;productos: fl-02, 999, FL-0'")}
  <furnitureGroup id='g-e6' name='E6 | Estante 6' x='0' y='0' width='10' depth='10' height='10'>
    ${pieza('p-e6a', 'E6-1 | Seguros de cadena 428H')}
    ${pieza('p-e6b', 'Repisa sin código')}
  </furnitureGroup>
  ${pieza('p-d1', 'M2 | Redes')}${pieza('p-d2', 'm2 | Redes de colores')}
  ${pieza('p-mal', 'V9 | a | b')}
  ${pieza('p-libre', 'FastLook_Bolsa_Negra')}
  <doorOrWindow id='p-puerta' name='Puerta' x='0' y='0' width='90' depth='10' height='210'/>
</home>`
const objetos = analizarHomeXml(XML)
const productos = [
  { id: 'prod-1', codigo: 'FL-01', nombre: 'Bujía', archivado: false, codigo_barras: null },
  { id: 'prod-2', codigo: 'FL-02', nombre: 'Filtro', archivado: false, codigo_barras: null },
  { id: 'prod-3', codigo: 'A', nombre: 'Uno', archivado: false, codigo_barras: '999' },
  { id: 'prod-4', codigo: 'B', nombre: 'Dos', archivado: false, codigo_barras: '999' },
  { id: 'prod-5', codigo: 'FL-03', nombre: 'Archivado', archivado: true, codigo_barras: null },
]

// Base de datos en memoria que imita guardar_ubicacion / vincular_ubicacion_3d / asignar_producto_ubicacion.
function baseFalsa() {
  const ubicaciones: EntradaPlan['ubicaciones'] = [], asignaciones: EntradaPlan['asignaciones'] = [], llamadas: string[] = []
  let n = 0
  const rpc = async (nombre: string, p: Record<string, unknown>) => {
    llamadas.push(nombre)
    if (nombre === 'guardar_ubicacion') {
      const d = p.p_datos as { codigo: string; nombre: string; tipo: string; padre_id: string | null }
      if (ubicaciones.some((u) => u.codigo === d.codigo && u.id !== p.p_id)) throw new Error('CODIGO_REPETIDO: ya existe')
      if (p.p_id) { const u = ubicaciones.find((x) => x.id === p.p_id)!; if (u.version !== p.p_version) throw new Error('VERSION_DESACTUALIZADA'); Object.assign(u, d, { padre_id: d.padre_id, version: u.version + 1 }); return { id: u.id } }
      const u = { id: `u${++n}`, ...d, version: 1, activa: true, referencia_3d: null, instrucciones: null, observaciones: null, orden: 0 } as unknown as EntradaPlan['ubicaciones'][number]
      ubicaciones.push(u); return { id: u.id }
    }
    if (nombre === 'vincular_ubicacion_3d') { const u = ubicaciones.find((x) => x.id === p.p_id)!; u.referencia_3d = p.p_referencia as never; u.version++; return null }
    if (nombre === 'asignar_producto_ubicacion') {
      if (!asignaciones.some((a) => a.producto_id === p.p_producto_id && a.ubicacion_id === p.p_ubicacion_id)) asignaciones.push({ producto_id: p.p_producto_id, ubicacion_id: p.p_ubicacion_id, rol: p.p_rol } as never)
      return null
    }
    throw new Error(`RPC inesperada ${nombre}`)
  }
  return { ubicaciones, asignaciones, llamadas, rpc }
}
const planDe = (db: ReturnType<typeof baseFalsa>, objs = objetos, extra: Partial<EntradaPlan> = {}) =>
  planificarImportacion({ objetos: objs, ubicaciones: db.ubicaciones, asignaciones: db.asignaciones, productos, publicado: null, ...extra })
const todo = (plan: ReturnType<typeof planificarImportacion>) => operacionesElegidas(plan, new Set(plan.cambios.filter((c) => c.marcado).map((c) => c.clave))).ops

test('plan: nuevas, jerarquía, volúmenes, grupos, duplicados, mal escritos y productos', () => {
  const plan = planDe(baseFalsa())
  const u = Object.fromEntries(plan.ubicaciones.map((x) => [x.codigo, x]))
  assert.deepEqual(Object.keys(u).sort(), ['E6', 'E6-1', 'V1', 'V1-A1', 'V1-A2'])
  assert.equal(u.V1.tipo, 'MUEBLE'); assert.equal(u['V1-A1'].padre, 'V1'); assert.equal(u['V1-A2'].tipo, 'COMPARTIMENTO'); assert.equal(u['V1-A2'].volumen, true)
  assert.equal(u['E6-1'].padre, 'E6', 'el grupo con código es la ubicación superior')
  assert.deepEqual(plan.duplicados.map((d) => d.codigo), ['M2'])
  assert.deepEqual(plan.malEscritos.map((m) => m.id), ['p-mal'])
  assert.deepEqual(plan.sinIdentificar.map((s) => s.id).sort(), ['p-e6b', 'p-libre'], 'la puerta no cuenta como objeto sin código')
  const crear = plan.cambios.filter((c) => c.tipo === 'crear').map((c) => c.op.op === 'crear' && c.op.ref)
  assert.ok(crear.indexOf('V1') < crear.indexOf('V1-A2') && crear.indexOf('E6') < crear.indexOf('E6-1'), 'padres antes que hijos')
  // Productos: sólo código exacto (sin distinguir mayúsculas) o código de barras único; nunca por la descripción.
  assert.deepEqual(plan.productos.exactos.map((p) => `${p.ubicacion}:${p.codigo}`).sort(), ['V1-A1:FL-01', 'V1-A2:FL-02'])
  assert.deepEqual(plan.productos.ambiguos.map((a) => a.codigo), ['999'])
  assert.deepEqual(plan.productos.noEncontrados.map((x) => x.codigo), ['FL-0'])
  assert.ok(plan.productos.noEncontrados[0].sugerencias.length > 0)
  assert.ok(plan.avisos.some((a) => /mapa publicado/.test(a)))
})

test('aplicar y volver a importar: no duplica, conserva asignaciones; mover/renombrar/desaparecer se detecta', async () => {
  const db = baseFalsa()
  const r = await ejecutarImportacion(todo(planDe(db)), db.rpc)
  assert.equal(r.error, null)
  assert.deepEqual([r.creadas, r.asignadas], [5, 2])
  assert.equal(db.ubicaciones.find((x) => x.codigo === 'V1-A2')!.padre_id, db.ubicaciones.find((x) => x.codigo === 'V1')!.id)
  assert.ok(!db.llamadas.some((l) => /stock|precio|producto(?!_ubicacion)/.test(l)), 'sólo funciones de ubicaciones')
  const otra = planDe(db)
  assert.equal(otra.cambios.length, 0, 'importar dos veces no propone nada')
  assert.equal(otra.sinCambios.length, 5); assert.equal(otra.productos.yaAsociados.length, 2)

  // Renombrar en SH3D (mismo id de objeto): edición sin marcar; quitar un objeto: se reporta, no se borra.
  const xml2 = XML.replace("'V1-A1 | Bujías'", "'V1-B1 | Bujías NGK'").replace(pieza('p-e6a', 'E6-1 | Seguros de cadena 428H'), '')
  const plan2 = planDe(db, analizarHomeXml(xml2), { publicado: { muebles: objetos.map((o) => ({ ...o, x: o.id === 'p-v1' ? 0 : o.x })) } })
  const editar = plan2.cambios.find((c) => c.tipo === 'editar')!
  assert.match(editar.texto, /V1-A1 → V1-B1/); assert.equal(editar.marcado, false)
  assert.ok(!plan2.cambios.some((c) => c.tipo === 'crear'), 'un renombre no crea otra ubicación')
  assert.deepEqual(plan2.desaparecidas.map((d) => d.codigo), ['E6-1'])
  assert.ok(plan2.visuales.some((v) => v.objetoId === 'p-v1' && /se movió 100 cm/.test(v.texto)))
  assert.ok(plan2.visuales.some((v) => v.objetoId === 'p-e6a' && /Ya no está/.test(v.texto)))
  const antes = db.asignaciones.length
  await ejecutarImportacion(operacionesElegidas(plan2, new Set(plan2.cambios.map((c) => c.clave))).ops, db.rpc)
  assert.equal(db.ubicaciones.length, 5, 'nada se borra ni duplica')
  const op = editar.op
  assert.ok(op.op === 'editar')
  assert.equal(db.ubicaciones.find((x) => x.id === op.id)!.codigo, 'V1-B1')
  assert.equal(db.asignaciones.length, antes, 'la asignación sigue en la misma ubicación (mismo id)')
})

test('conflicto: un objeto vinculado a otra ubicación con el código pedido se bloquea', async () => {
  const db = baseFalsa()
  await ejecutarImportacion(todo(planDe(db)), db.rpc)
  const plan = planDe(db, analizarHomeXml(XML.replace("'V1-A1 | Bujías'", "'V1 | Bujías'").replace(pieza('p-v1', 'V1 | Vitrina 1'), '')))
  assert.equal(plan.conflictos.length, 1)
  assert.ok(!plan.cambios.some((c) => c.texto.includes('Bujías') && c.tipo !== 'asignar'))
})

test('dependencias, lotes y referencias entre lotes', async () => {
  const plan = planDe(baseFalsa())
  const sinV1 = operacionesElegidas(plan, new Set(plan.cambios.filter((c) => c.clave !== 'crear:V1').map((c) => c.clave)))
  assert.ok(sinV1.omitidos.some((o) => /V1-A1/.test(o)), 'sin crear V1 no se crean sus hijos')
  assert.ok(!sinV1.ops.some((o) => o.op === 'crear' && o.ref.startsWith('V1')))
  const ops = todo(plan)
  assert.deepEqual(lotesImportacion(ops, 3).map((l) => l.length), [3, 3, 1])
  // Lote por lote, como el navegador: los ids creados antes sustituyen a las referencias.
  const db = baseFalsa(), ids: Record<string, string> = {}
  for (const lote of lotesImportacion(ops, 1)) {
    const r = await ejecutarImportacion(resolverReferencias(lote, ids), db.rpc)
    assert.equal(r.error, null); Object.assign(ids, r.ids)
  }
  assert.equal(db.ubicaciones.length, 5); assert.equal(db.asignaciones.length, 2)
  // Un lote con una referencia que nadie creó se detiene sin inventar.
  const huerfana: OpImportacion = { op: 'asignar', productoId: 'prod-1', ubicacion: { ref: 'NO' }, rol: 'PRINCIPAL' }
  assert.match((await ejecutarImportacion([huerfana], db.rpc)).error!, /no se creó/)
})

test('se detiene en el primer error y lo informa', async () => {
  const db = baseFalsa()
  const r = await ejecutarImportacion(todo(planDe(db)), async (n, p) => { if (n === 'guardar_ubicacion' && (p.p_datos as { codigo: string }).codigo === 'V1') throw new Error('SOLO_KIKEADMIN: no'); return db.rpc(n, p) })
  assert.match(r.error!, /V1: no$/)
  assert.ok(r.hechos < r.total)
})

test('servidor: «importar» sólo después de exigir KIKEADMIN y validado con zod estricto', () => {
  const ruta = readFileSync(raiz('app/api/ubicaciones/route.ts'), 'utf8')
  const kike = ruta.lastIndexOf('await exigirKikeadminNomina(request)'), importar = ruta.indexOf("case 'importar'")
  assert.ok(kike > 0 && importar > kike)
  assert.match(ruta, /accion: z\.literal\('importar'\), operaciones: z\.array\(operacionImportacion\)\.min\(1\)\.max\(1000\)/)
  const ui = readFileSync(raiz('components/ubicaciones/AdministrarUbicaciones.tsx'), 'utf8')
  assert.match(ui, /vista === 'importar' && <ImportarSh3d/)
  const lib = readFileSync(raiz('utils/importadorSh3d.ts'), 'utf8')
  assert.deepEqual([...new Set(lib.match(/rpc\('([a-z_0-9]+)'/g))].sort(), ["rpc('asignar_producto_ubicacion'", "rpc('guardar_ubicacion'", "rpc('vincular_ubicacion_3d'"])
})

// ---------- Cajas FL_COMPARTIMENTO: identidad por id interno, mueble por posición ----------
// Vitrina girada 90° (como V1 real) y un estante; dos repisas encimadas (ambigüedad real del modelo: 4 «Repisa_2m» en el mismo punto).
const cajaXml = (id: string, x: number, y: number, elev = 52, extra = '') => `<pieceOfFurniture id='${id}' name='FL_COMPARTIMENTO' x='${x}' y='${y}' elevation='${elev}' angle='1.5707964' width='140' depth='44' height='44' ${extra}/>`
const MUEBLES_XML = `<pieceOfFurniture id='m-vitrina' name='FastLook_Vitrina_1' x='1152.4' y='510.8' angle='1.5707964' width='300' depth='47' height='100'/>
  <pieceOfFurniture id='m-estante' name='E6 | Estante 6' x='500' y='500' width='200' depth='50' height='180'/>
  <pieceOfFurniture id='m-repisa-a' name='FastLook_Repisa_2m' x='997.7' y='956.4' width='200' depth='40' height='200'/>
  <pieceOfFurniture id='m-repisa-b' name='FastLook_Repisa_2m' x='997.7' y='954.7' width='200' depth='40' height='200'/>`
const modeloCajas = (cajas: string) => analizarHomeXml(`<home>${MUEBLES_XML}${cajas}</home>`)
const CAJAS = cajaXml('caja-a1', 1152.4, 435.8) + cajaXml('caja-a2', 1152.4, 585.8) + cajaXml('caja-e6', 500, 500, 100) + cajaXml('caja-repisa', 997.7, 955, 100) + cajaXml('caja-suelta', 2000, 2000, 0)
const decidirTodo = (plan: ReturnType<typeof planificarImportacion>, extra: Record<string, object> = {}) => {
  const generales = operacionesElegidas(plan, new Set(plan.cambios.filter((c) => c.marcado).map((c) => c.clave))).ops
  const cajas = operacionesCompartimentos(plan, extra, generales)
  return { ops: [...generales, ...cajas.ops], omitidos: cajas.omitidos }
}

test('código provisional: estable, válido para la base y distinto por caja; no es un nombre comercial', () => {
  assert.equal(codigoProvisional('pieceOfFurniture-07145ad2-f571', 'C'), codigoProvisional('pieceOfFurniture-07145ad2-f571', 'C'))
  assert.notEqual(codigoProvisional('caja-a1', 'C'), codigoProvisional('caja-a2', 'C'))
  for (const c of [codigoProvisional('x', 'C'), codigoProvisional('x', 'M'), codigoProvisional('x', 'C', true)]) { assert.match(c, PATRON_CODIGO_UBICACION); assert.ok(esCodigoProvisional(c)) }
  assert.ok(!esCodigoProvisional('V1-A1'))
  assert.ok(esCajaCompartimento(' fl_compartimento ')); assert.ok(!esCajaCompartimento('FL_COMPARTIMENTO 2'))
  assert.notEqual(NOMBRE_SIN_ASIGNAR, '')
})

test('cajas: mueble por posición; la ambigua pide elección; la suelta es ubicación independiente; nada se inventa', () => {
  const plan = planificarImportacion({ objetos: modeloCajas(CAJAS), ubicaciones: [], asignaciones: [], productos: [], publicado: null })
  assert.equal(plan.sinIdentificar.filter((s) => /FL_COMPARTIMENTO/.test(s.nombre)).length, 0, 'las cajas no son «sólo dibujo»')
  const c = Object.fromEntries(plan.compartimentos.map((x) => [x.objetoId, x]))
  assert.equal(c['caja-a1'].sugerido.mueble, 'm-vitrina'); assert.equal(c['caja-a2'].sugerido.mueble, 'm-vitrina')
  assert.equal(c['caja-e6'].sugerido.mueble, 'm-estante')
  assert.deepEqual(c['caja-repisa'].candidatos.map((m) => m.objetoId).sort(), ['m-repisa-a', 'm-repisa-b'])
  assert.equal(c['caja-repisa'].sugerido.mueble, undefined, 'ambigua: KIKEADMIN elige')
  // Fuera de todo mueble: independiente (sin padre) por omisión; los cercanos quedan como opción, no como obligación.
  assert.equal(c['caja-suelta'].sugerido.mueble, null); assert.ok(c['caja-suelta'].candidatos.every((m) => !m.contiene))
  const { ops, omitidos } = decidirTodo(plan)
  assert.equal(omitidos.length, 1, 'lo ambiguo no se aplica hasta decidir')
  const crear = ops.filter((o) => o.op === 'crear')
  // E6 tiene código en Sweet Home 3D; la vitrina no: recibe un M- provisional con su nombre del modelo, una sola vez.
  assert.deepEqual(crear.map((o) => o.op === 'crear' && `${o.datos.tipo}:${o.datos.codigo}:${o.datos.nombre}`).sort(), [
    `COMPARTIMENTO:${c['caja-a1'].codigo}:${NOMBRE_SIN_ASIGNAR}`, `COMPARTIMENTO:${c['caja-a2'].codigo}:${NOMBRE_SIN_ASIGNAR}`, `COMPARTIMENTO:${c['caja-e6'].codigo}:${NOMBRE_SIN_ASIGNAR}`,
    `COMPARTIMENTO:${c['caja-suelta'].codigo}:${NOMBRE_SIN_ASIGNAR}`,
    'MUEBLE:E6:Estante 6', `MUEBLE:${codigoProvisional('m-vitrina', 'M')}:Vitrina 1`].sort())
  assert.ok(crear.findIndex((o) => o.op === 'crear' && o.datos.tipo === 'MUEBLE') < crear.findIndex((o) => o.op === 'crear' && o.datos.tipo === 'COMPARTIMENTO'))
  assert.ok(!crear.some((o) => o.op === 'crear' && /^V\d|-A\d/.test(o.datos.codigo)), 'no inventa códigos tipo V1-A1')
  const suelta = crear.find((o) => o.op === 'crear' && o.datos.codigo === c['caja-suelta'].codigo)
  assert.ok(suelta?.op === 'crear' && suelta.datos.padre === null, 'sin mueble padre')
  // Decidir la ambigua y la suelta (sin mueble) las incluye.
  const decidido = decidirTodo(plan, { 'caja-repisa': { mueble: 'm-repisa-b' }, 'caja-suelta': { mueble: null } })
  assert.equal(decidido.omitidos.length, 0)
  assert.equal(decidido.ops.filter((o) => o.op === 'crear' && o.datos.tipo === 'COMPARTIMENTO').length, 5)
})

test('cajas: aplicar en lote, reimportar conserva nombres/productos; mover cambia sólo el mueble; cortar/pegar se confirma', async () => {
  const db = baseFalsa()
  const entrada = (xml: string, publicadoCajas: EntradaPlan['publicado'] = null) => planificarImportacion({ objetos: modeloCajas(xml), ubicaciones: db.ubicaciones, asignaciones: db.asignaciones, productos, publicado: publicadoCajas })
  const r = await ejecutarImportacion(decidirTodo(entrada(CAJAS), { 'caja-repisa': { mueble: 'm-repisa-a' }, 'caja-suelta': { mueble: null } }).ops, db.rpc)
  assert.equal(r.error, null); assert.equal(r.creadas, 8, '5 cajas + vitrina (M-) + E6 + la repisa elegida')
  const a1 = db.ubicaciones.find((u) => (u.referencia_3d as { objeto_id?: string })?.objeto_id === 'caja-a1')!
  assert.equal(db.ubicaciones.find((u) => u.id === a1.padre_id)!.codigo, codigoProvisional('m-vitrina', 'M'))
  // KIKEADMIN le pone nombre y código comercial y le asocia un producto (desde el mapa).
  await db.rpc('guardar_ubicacion', { p_id: a1.id, p_version: a1.version, p_datos: { codigo: 'BUJIAS-1', nombre: 'Bujías', tipo: 'COMPARTIMENTO', padre_id: a1.padre_id } })
  await db.rpc('asignar_producto_ubicacion', { p_producto_id: 'prod-1', p_ubicacion_id: a1.id, p_rol: 'PRINCIPAL' })
  const otra = entrada(CAJAS)
  assert.equal(decidirTodo(otra).ops.length, 0, 'reimportar el mismo modelo no propone nada (la independiente sigue sin mueble)')
  assert.equal(otra.compartimentos.find((c) => c.objetoId === 'caja-a1')!.codigo, 'BUJIAS-1', 'el nombre y código de Supabase mandan')

  // Mover A1 (arrastrando: mismo id) al estante E6: sólo cambia su mueble; nombre, código y productos se quedan.
  const movido = entrada(CAJAS.replace(cajaXml('caja-a1', 1152.4, 435.8), cajaXml('caja-a1', 480, 500, 20)))
  const ops = decidirTodo(movido).ops
  assert.equal(ops.length, 1); assert.equal(ops[0].op, 'editar')
  assert.ok(ops[0].op === 'editar' && ops[0].datos.codigo === 'BUJIAS-1' && ops[0].datos.nombre === 'Bujías')
  await ejecutarImportacion(ops, db.rpc)
  assert.equal(db.ubicaciones.find((u) => u.id === a1.id)!.padre_id, db.ubicaciones.find((u) => u.codigo === 'E6')!.id)

  // Cortar/pegar A2: Sweet Home 3D le da otro id. Se propone recuperar, pero no se aplica sin confirmar.
  const publicadoAntes = { muebles: modeloCajas(CAJAS) }
  const a2 = db.ubicaciones.find((u) => (u.referencia_3d as { objeto_id?: string })?.objeto_id === 'caja-a2')!
  await db.rpc('asignar_producto_ubicacion', { p_producto_id: 'prod-2', p_ubicacion_id: a2.id, p_rol: 'PRINCIPAL' })
  const pegado = CAJAS.replace(cajaXml('caja-a1', 1152.4, 435.8), cajaXml('caja-a1', 480, 500, 20)).replace(cajaXml('caja-a2', 1152.4, 585.8), cajaXml('caja-a2-pegada', 1152.4, 590))
  const plan = entrada(pegado, publicadoAntes)
  const nueva = plan.compartimentos.find((c) => c.objetoId === 'caja-a2-pegada')!
  assert.deepEqual(nueva.recuperables.map((x) => x.ubicacion.id), [a2.id]); assert.equal(nueva.recuperables[0].productos, 1)
  assert.equal(nueva.sugerido.identidad, undefined, 'nunca se transfiere sola')
  assert.ok(plan.desaparecidas.some((x) => x.codigo === a2.codigo), 'la desaparecida se reporta; no se borra')
  assert.equal(decidirTodo(plan).ops.length, 0)
  const recuperar = decidirTodo(plan, { 'caja-a2-pegada': { identidad: a2.id } }).ops
  assert.deepEqual(recuperar.map((o) => o.op), ['vincular'], 'mismo mueble: sólo se vuelve a vincular')
  await ejecutarImportacion(recuperar, db.rpc)
  assert.equal((db.ubicaciones.find((u) => u.id === a2.id)!.referencia_3d as { objeto_id: string }).objeto_id, 'caja-a2-pegada')
  assert.equal(db.asignaciones.filter((x) => x.ubicacion_id === a2.id).length, 1, 'sus productos siguen ahí')
  const total = db.ubicaciones.length
  assert.equal(decidirTodo(entrada(pegado, publicadoAntes)).ops.length, 0)
  assert.equal(db.ubicaciones.length, total, 'nada se borra ni duplica')

  // Dos cajas nuevas no pueden recuperar la misma identidad.
  const dos = entrada(pegado.replace(cajaXml('caja-a2-pegada', 1152.4, 590), cajaXml('nueva-1', 1152.4, 590) + cajaXml('nueva-2', 1152.4, 595)), publicadoAntes)
  const choque = decidirTodo(dos, { 'nueva-1': { identidad: a2.id }, 'nueva-2': { identidad: a2.id } })
  assert.equal(choque.ops.filter((o) => o.op === 'vincular').length, 1); assert.ok(choque.omitidos.some((o) => /ya se recuperó/.test(o)))
})

test('convertidor: FL_COMPARTIMENTO (visible o no) es volumen de selección sin modelo; nada se escribe en el repositorio', async () => {
  const { spawnSync } = await import('node:child_process')
  const { mkdtempSync, mkdirSync, copyFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const python = ['python', 'python3'].find((p) => spawnSync(p, ['--version']).status === 0)
  if (!python) return
  const dir = mkdtempSync(join(tmpdir(), 'fl-sh3d-'))
  try {
    mkdirSync(join(dir, 'scripts')); mkdirSync(join(dir, 'mapa-fastlook'))
    copyFileSync(raiz('scripts/preparar_mapa_3d.py'), join(dir, 'scripts/preparar_mapa_3d.py'))
    copyFileSync(raiz('mapa-fastlook/FastLook_Cascos_Lite.zip'), join(dir, 'mapa-fastlook/FastLook_Cascos_Lite.zip'))
    const xml = `<?xml version='1.0'?><home version='7400' wallHeight='250'><wall id='w1' xStart='0' yStart='0' xEnd='500' yEnd='0' thickness='10'/>
      <pieceOfFurniture id='caja-visible' name='FL_COMPARTIMENTO' model='0' x='10' y='20' width='30' depth='40' height='50' color='#FF00FF00'/>
      <pieceOfFurniture id='caja-oculta' name='fl_compartimento' model='0' x='60' y='20' width='30' depth='40' height='50' visible='false'/></home>`
    const r = spawnSync(python, ['-I', '-c', 'import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1],"w") as z: z.writestr("Home.xml", sys.argv[2])', join(dir, 'mapa-fastlook/m.sh3d'), xml])
    assert.equal(r.status, 0, String(r.stderr))
    const c = spawnSync(python, ['-I', join(dir, 'scripts/preparar_mapa_3d.py'), join(dir, 'mapa-fastlook/m.sh3d')], { encoding: 'utf8' })
    assert.equal(c.status, 0, c.stderr + c.stdout)
    const d = JSON.parse(readFileSync(join(dir, 'mapa-3d/fastlook/distribucion.json'), 'utf8'))
    assert.deepEqual(d.muebles.map((m: { id: string; tipo: string; modelo: string | null }) => [m.id, m.tipo, m.modelo]), [['caja-visible', 'VOLUMEN', null], ['caja-oculta', 'VOLUMEN', null]])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('mueble llamado «V1» sin «|»: si FAST LOOK ya tiene V1 sin objeto, se vincula en vez de duplicarla', async () => {
  const db = baseFalsa()
  await db.rpc('guardar_ubicacion', { p_id: null, p_version: null, p_datos: { codigo: 'V1', nombre: 'Vitrina 1', tipo: 'MUEBLE', padre_id: null } })
  const objetos = analizarHomeXml(`<home>${MUEBLES_XML.replace("name='FastLook_Vitrina_1'", "name='V1'")}${cajaXml('caja-a1', 1152.4, 435.8)}</home>`)
  const plan = planificarImportacion({ objetos, ubicaciones: db.ubicaciones, asignaciones: [], productos: [], publicado: null })
  const { ops } = decidirTodo(plan)
  assert.deepEqual(ops.map((o) => o.op === 'crear' ? `crear ${o.datos.codigo}` : o.op), ['crear E6', 'vincular', `crear ${codigoProvisional('caja-a1', 'C')}`], 'E6 viene con código en el modelo; V1 se vincula')
  await ejecutarImportacion(ops, db.rpc)
  assert.deepEqual(db.ubicaciones.filter((u) => u.tipo === 'MUEBLE').map((u) => u.codigo).sort(), ['E6', 'V1'])
  assert.equal(db.ubicaciones.find((u) => u.tipo === 'COMPARTIMENTO')!.padre_id, db.ubicaciones.find((u) => u.codigo === 'V1')!.id)
})

test('importación cortada entre crear y vincular: la siguiente sólo vincula, no duplica', async () => {
  const db = baseFalsa()
  let fallas = 1
  const rpcQueFalla = async (n: string, p: Record<string, unknown>) => { if (n === 'vincular_ubicacion_3d' && (p.p_referencia as { objeto_id: string }).objeto_id === 'caja-a2' && fallas-- > 0) throw new Error('red caída'); return db.rpc(n, p) }
  const plan = () => planificarImportacion({ objetos: modeloCajas(cajaXml('caja-a1', 1152.4, 435.8) + cajaXml('caja-a2', 1152.4, 585.8)), ubicaciones: db.ubicaciones, asignaciones: db.asignaciones, productos: [], publicado: null })
  const r = await ejecutarImportacion(decidirTodo(plan()).ops, rpcQueFalla)
  assert.match(r.error!, /red caída/)
  const antes = db.ubicaciones.length
  const otra = plan(), a2 = otra.compartimentos.find((c) => c.objetoId === 'caja-a2')!
  assert.ok(a2.sinVincular); assert.equal(a2.codigo, codigoProvisional('caja-a2', 'C'))
  const ops = decidirTodo(otra).ops
  assert.ok(!ops.some((o) => o.op === 'crear'), 'no se vuelve a crear'); assert.ok(ops.some((o) => o.op === 'vincular'))
  assert.equal((await ejecutarImportacion(ops, db.rpc)).error, null)
  assert.equal(db.ubicaciones.length, antes)
  assert.equal(decidirTodo(plan()).ops.length, 0)
  assert.deepEqual(lotesImportacion(Array(28).fill(ops[0])).map((l) => l.length), [20, 8], 'lotes de 20')
})

test('servidor: antes de importar comprueba la Fase B sin escribir nada', () => {
  const ruta = readFileSync(raiz('app/api/ubicaciones/route.ts'), 'utf8')
  const sonda = ruta.indexOf("ejecutarRpc(request, 'vincular_ubicacion_3d', { p_id: '00000000-0000-0000-0000-000000000000', p_referencia: null })")
  assert.ok(sonda > ruta.indexOf("case 'importar'") && sonda < ruta.indexOf('ejecutarImportacion(d.operaciones'))
})
