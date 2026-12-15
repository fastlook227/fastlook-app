// FAST LOOK 3D · nombres y códigos automáticos (V1-A1 «Compartimento superior 1», IND-001…) e interfaz simplificada del mapa.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { Ubicacion } from '../types/ubicaciones.ts'
import type { ObjetoPlano } from '../utils/nombresUbicaciones.ts'
import './resolver-ts.mjs'

const { proponerNombres, operacionesNombres, cuentaProvisionales, prefijoMueble, distribucionCompartimentos } = await import('../utils/nombresUbicaciones' + '.ts') as typeof import('../utils/nombresUbicaciones')
const { codigoProvisional, NOMBRE_SIN_ASIGNAR } = await import('../utils/importadorSh3d' + '.ts') as typeof import('../utils/importadorSh3d')
const fuente = (r: string) => readFileSync(new URL(`../${r}`, import.meta.url), 'utf8')

const obj = (id: string, nombre: string, x: number, y: number, elevacion = 0, alto = 20, angulo = 0, ancho = 20, profundo = 20): ObjetoPlano => ({ id, nombre, x, y, elevacion, angulo, ancho, profundo, alto })
let n = 0
const ubi = (objetoId: string | null, tipo: Ubicacion['tipo'], codigo: string, nombre: string, padre_id: string | null = null): Ubicacion => ({
  id: `u${++n}`, codigo, nombre, tipo, padre_id, instrucciones: null, observaciones: null, foto_ruta: null, miniatura_ruta: null, orden: 0,
  referencia_3d: objetoId ? { objeto_id: objetoId } : null, activa: true, version: 3, updated_at: '',
})

// Como el V1 real: girado 90° (frente hacia −x), 3 filas × 9 columnas; quien lo mira tiene la columna 1 en la y menor.
function vitrinaV1(codigoMueble = codigoProvisional('v1', 'M')) {
  const objetos = [obj('v1', 'V1', 1152, 510, 0, 230, Math.PI / 2, 300, 47)]
  const mueble = ubi('v1', 'MUEBLE', codigoMueble, 'V1')
  const cajas: Ubicacion[] = []
  for (const [fila, elevacion] of [[0, 75], [1, 45], [2, 10]] as const) for (let c = 0; c < 9; c++) {
    const id = `caja-${fila}-${c}`
    objetos.push(obj(id, 'FL_COMPARTIMENTO', 1139 + (c % 2), 378 + c * 33, elevacion + (c % 3), 25))
    cajas.push(ubi(id, 'COMPARTIMENTO', codigoProvisional(id, 'C'), NOMBRE_SIN_ASIGNAR, mueble.id))
  }
  return { objetos, ubicaciones: [mueble, ...cajas] }
}

test('V1: 27 compartimentos → V1-A1…C9 con superior / medio / inferior, columnas de izquierda a derecha vistas desde el frente', () => {
  const { objetos, ubicaciones } = vitrinaV1()
  const p = proponerNombres(ubicaciones, objetos)
  const por = new Map(p.map((x) => [x.id, x.propuesto]))
  assert.deepEqual(por.get(ubicaciones[0].id), { codigo: 'V1', nombre: 'V1' })
  const caja = (fila: number, c: number) => por.get(ubicaciones.find((u) => (u.referencia_3d as { objeto_id: string }).objeto_id === `caja-${fila}-${c}`)!.id)
  assert.deepEqual(caja(0, 0), { codigo: 'V1-A1', nombre: 'Compartimento superior 1' })
  assert.deepEqual(caja(1, 4), { codigo: 'V1-B5', nombre: 'Compartimento medio 5' })
  assert.deepEqual(caja(2, 8), { codigo: 'V1-C9', nombre: 'Compartimento inferior 9' })
  assert.equal(new Set(p.map((x) => x.propuesto.codigo)).size, 28)
  // Las desigualdades de pocos cm (cajas no alineadas a mano) no parten una fila en dos.
  assert.deepEqual([...new Set([...distribucionCompartimentos(objetos.slice(1), objetos[0]).values()].map((l) => l.filas))], [3])
})

test('independientes: IND-001… en orden de planta, «Ubicación independiente N»; los números ocupados se saltan', () => {
  const objetos = [obj('s1', 'FL_COMPARTIMENTO', 500, 100), obj('s2', 'FL_COMPARTIMENTO', 300, 400), obj('s3', 'FL_COMPARTIMENTO', 100, 100)]
  const ocupado = ubi(null, 'COMPARTIMENTO', 'IND-002', 'Ya existía')
  const sueltas = objetos.map((o) => ubi(o.id, 'COMPARTIMENTO', codigoProvisional(o.id, 'C'), NOMBRE_SIN_ASIGNAR))
  const p = proponerNombres([ocupado, ...sueltas], objetos)
  assert.deepEqual(p.map((x) => [(sueltas.find((u) => u.id === x.id)!.referencia_3d as { objeto_id: string }).objeto_id, x.propuesto.codigo, x.propuesto.nombre, x.grupo]), [
    ['s3', 'IND-001', 'Ubicación independiente 1', 'Independientes'],
    ['s1', 'IND-003', 'Ubicación independiente 3', 'Independientes'],
    ['s2', 'IND-004', 'Ubicación independiente 4', 'Independientes'],
  ])
  assert.ok(p.every((x) => x.datos.padre_id === null), 'siguen sin mueble')
})

test('lo editado a mano se respeta; sin colisiones con códigos existentes; repetir después de aplicar no propone nada', () => {
  const { objetos, ubicaciones } = vitrinaV1()
  const manual = ubicaciones[1], soloNombre = ubicaciones[2]
  manual.codigo = 'V1-BUJIAS'; manual.nombre = 'Bujías'
  soloNombre.nombre = 'Filtros de aceite' // código provisional, nombre puesto a mano
  const ajena = ubi(null, 'ZONA', 'V1-A3', 'Otra cosa que ya se llama así')
  const p = proponerNombres([...ubicaciones, ajena], objetos)
  assert.ok(!p.some((x) => x.id === manual.id), 'código y nombre manuales intactos')
  const s = p.find((x) => x.id === soloNombre.id)!
  assert.equal(s.propuesto.nombre, 'Filtros de aceite'); assert.equal(s.propuesto.codigo, 'V1-A2')
  assert.ok(!p.some((x) => x.propuesto.codigo === 'V1-A3'), 'V1-A3 ya es de otra ubicación')
  assert.ok(p.some((x) => x.propuesto.codigo === 'V1-A3-2'))
  const todos = new Map([...ubicaciones, ajena].map((u) => [u.id, u.codigo])); for (const x of p) todos.set(x.id, x.propuesto.codigo)
  assert.equal(new Set(todos.values()).size, todos.size, 'ningún código repetido')
  // Aplicar (como hace la base) y volver a proponer: nada.
  const aplicadas = [...ubicaciones, ajena].map((u) => { const x = p.find((q) => q.id === u.id); return x ? { ...u, ...x.propuesto, version: u.version + 1 } : u })
  assert.deepEqual(proponerNombres(aplicadas, objetos), [])
  assert.equal(cuentaProvisionales(aplicadas), 0); assert.equal(cuentaProvisionales(ubicaciones), 27)
})

test('mueble ya con código: se usa de prefijo; muebles sin código: prefijo legible y numerado si se repite', () => {
  const { objetos, ubicaciones } = vitrinaV1('VITRINA1')
  assert.ok(proponerNombres(ubicaciones, objetos).every((x) => x.propuesto.codigo.startsWith('VITRINA1-')))
  assert.equal(prefijoMueble('FastLook_Caja_Carton'), 'CAJAC'); assert.equal(prefijoMueble('FastLook_Estante_3_Niveles'), 'ESTAN3N')
  assert.equal(prefijoMueble('V1'), 'V1'); assert.equal(prefijoMueble('FastLook_Zona_Z'), 'ZONAZ'); assert.equal(prefijoMueble('Vitrina Pequeña'), 'VITRIP')
  const cajas = [obj('k1', 'FastLook_Caja_Carton', 10, 50), obj('k2', 'FastLook_Caja_Carton', 10, 10)]
  const p = proponerNombres(cajas.map((o) => ubi(o.id, 'MUEBLE', codigoProvisional(o.id, 'M'), 'Caja Carton')), cajas)
  assert.deepEqual(p.map((x) => [x.propuesto.codigo, x.propuesto.nombre]).sort(), [['CAJAC-1', 'Caja Carton 1'], ['CAJAC-2', 'Caja Carton 2']])
})

test('operaciones: «editar» con versión (no pisa cambios ajenos), mismo padre, sin tocar productos ni el vínculo 3D', () => {
  const { objetos, ubicaciones } = vitrinaV1()
  const ops = operacionesNombres(proponerNombres(ubicaciones, objetos))
  assert.equal(ops.length, 28)
  assert.ok(ops.every((o) => o.op === 'editar' && o.version === 3))
  const caja = ops.find((o) => o.op === 'editar' && o.datos.codigo === 'V1-A1')!
  assert.ok(caja.op === 'editar' && caja.datos.padre && 'id' in caja.datos.padre && caja.datos.padre.id === ubicaciones[0].id)
  assert.ok(!ops.some((o) => o.op === 'asignar' || o.op === 'vincular' || o.op === 'crear'))
})

test('interfaz: sin creación manual, sin Explorar, sin calidad/diagnóstico; nombres sólo con vista previa y confirmación', () => {
  const mapa = fuente('components/mapa3d/MapaFastLook.tsx'), loc = fuente('components/ubicaciones/LocalizacionFastLook.tsx')
  const admin = fuente('components/ubicaciones/AdministrarUbicaciones.tsx'), agregar = fuente('components/ubicaciones/AgregarProductosUbicacion.tsx')
  const org = fuente('components/ubicaciones/OrganizarNombres.tsx'), editar = fuente('components/ubicaciones/EditarUbicacion.tsx'), css = fuente('app/globals.css')
  for (const t of ['Nueva ubicación', 'Crear ubicación para este mueble', 'Marcar un compartimento con un punto', 'Nuevo compartimento dentro']) {
    for (const [nombre, s] of [['mapa', mapa], ['admin', admin], ['agregar', agregar], ['localización', loc]]) assert.ok(!s.includes(t), `${nombre}: «${t}»`)
  }
  assert.ok(!/'explorar'|>Explorar<|vistaExplorar/.test(loc), 'sin pestaña Explorar')
  assert.match(loc, /verEnMapa/, 'buscar producto → ubicar en el mapa')
  assert.match(mapa, /<details className="fl-mapa-avanzado">/, 'corregir el vínculo queda fuera del flujo normal')
  assert.match(mapa, /Editar datos|EditarUbicacion/); assert.match(mapa, /AgregarProductosUbicacion/)
  assert.ok(!/calidad|Diagnóstico/.test(mapa))
  // Abrir la vista no guarda: la única escritura está detrás de «Sí, guardar N nombres».
  assert.equal(org.match(/method: 'POST'/g)?.length, 1)
  assert.match(org, /onClick=\{\(\) => void aplicar\(\)\}>Sí, guardar/)
  assert.match(org, /accion: 'importar'/, 'reutiliza la ruta del importador (KIKEADMIN en servidor y base)')
  // Editar datos: sólo desplaza el panel que lo contiene, no tapa el encabezado ni la barra inferior, y enfoca el primer campo.
  assert.match(editar, /panel\.scrollTo\(/); assert.match(editar, /focus\(\{ preventScroll: true \}\)/)
  assert.match(editar, /if \(r\.top < 100 \|\| r\.bottom > window\.innerHeight - 90\) el\.scrollIntoView/)
  assert.match(css, /\.fl-ubi-editar\{scroll-margin-top:calc\(var\(--fl-header-height\)/)
  assert.match(css, /\.fl-mapa\.editando \.fl-mapa-escena\{position:sticky/, 'en el teléfono el objeto sigue a la vista mientras se edita')
  // El carrito flotante se oculta sólo mientras el formulario está abierto (clase «editando»), sin tocar su componente.
  assert.match(css, /body:has\(\.fl-mapa\.editando\) \.fl-global-cart\{visibility:hidden\}/)
  assert.match(fuente('components/mapa3d/MapaFastLook.tsx'), /className=\{`fl-mapa\$\{editando \? ' editando' : ''\}`\}/)
  assert.match(editar, /useEffect\(\(\) => \(\) => onAbierto\?\.\(false\), \[onAbierto\]\)/, 'al cerrarse o desmontarse, el carrito vuelve')
})
