// FAST LOOK 3D · nombres y códigos automáticos (V1-A1 «Compartimento superior 1», IND-001…) e interfaz simplificada del mapa.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { Ubicacion } from '../types/ubicaciones.ts'
import type { ObjetoPlano } from '../utils/nombresUbicaciones.ts'
import './resolver-ts.mjs'

const { proponerNombres, operacionesNombres, cuentaProvisionales, prefijoMueble, distribucionCompartimentos, recorridoCompartimentos } = await import('../utils/nombresUbicaciones' + '.ts') as typeof import('../utils/nombresUbicaciones')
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

test('recorrido de «Asignar productos»: orden físico (no el de creación), muebles en planta, independientes al final, sin vínculo aparte', () => {
  const { objetos, ubicaciones } = vitrinaV1('V1')
  // Un segundo mueble más arriba en el plano (y menor) va antes que V1 aunque se haya creado después.
  const objetos2 = [...objetos, obj('e1', 'Estante', 400, 100, 0, 200), obj('e1-a', 'FL_COMPARTIMENTO', 390, 100, 100), obj('e1-b', 'FL_COMPARTIMENTO', 410, 100, 100),
    obj('s1', 'FL_COMPARTIMENTO', 900, 700), obj('s2', 'FL_COMPARTIMENTO', 50, 20)]
  const e1 = ubi('e1', 'MUEBLE', 'E1', 'Estante')
  const extra = [e1, ubi('e1-b', 'COMPARTIMENTO', 'E1-A2', 'b', e1.id), ubi('e1-a', 'COMPARTIMENTO', 'E1-A1', 'a', e1.id), ubi('s1', 'COMPARTIMENTO', 'IND-002', 's1'), ubi('s2', 'COMPARTIMENTO', 'IND-001', 's2')]
  const roto = ubi('no-existe', 'COMPARTIMENTO', 'C-ROTO', 'x', e1.id), punto = { ...ubi(null, 'COMPARTIMENTO', 'C-PUNTO', 'y'), referencia_3d: { version: 1, punto: [1, 2, 3] } }
  const inactiva = { ...ubi('e1-a', 'COMPARTIMENTO', 'VIEJA', 'z', e1.id), activa: false }
  const { pasos, sinVinculo } = recorridoCompartimentos([...ubicaciones.reverse(), ...extra, roto, punto, inactiva], objetos2)
  const codigoDe = (objetoId: string) => { const caja = /^caja-(\d)-(\d)$/.exec(objetoId); return caja ? `V1-${'ABC'[+caja[1]]}${+caja[2] + 1}` : pasos.find((p) => p.objetoId === objetoId)!.ubicacion.codigo }
  assert.deepEqual(pasos.map((p) => codigoDe(p.objetoId)), ['E1-A1', 'E1-A2', ...['A', 'B', 'C'].flatMap((f) => Array.from({ length: 9 }, (_, i) => `V1-${f}${i + 1}`)), 'IND-001', 'IND-002'])
  assert.deepEqual(sinVinculo.map((u) => u.codigo).sort(), ['C-PUNTO', 'C-ROTO'], 'sin objeto en el modelo: se avisa, no se recorre')
  assert.ok(pasos.slice(-2).every((p) => p.muebleId === null) && pasos.slice(0, -2).every((p) => p.muebleId))
  // «Por mueble» = los del mismo mueble, en el mismo orden.
  const v1 = pasos.filter((p) => p.muebleId === ubicaciones.find((u) => u.tipo === 'MUEBLE')!.id)
  assert.equal(v1.length, 27); assert.deepEqual([v1[0].fila, v1[0].filas, v1[0].columna], [0, 3, 1])
})

test('real: las 127 cajas del modelo publicado entran al recorrido, una vez cada una', () => {
  const d = JSON.parse(fuente('mapa-3d/fastlook/distribucion.json')) as { muebles: (ObjetoPlano & { tipo: string })[] }
  const vol = d.muebles.filter((m) => m.tipo === 'VOLUMEN')
  const ubis = vol.map((m) => ubi(m.id, 'COMPARTIMENTO', `C-${m.id.slice(0, 8)}`, 'x'))
  const { pasos, sinVinculo } = recorridoCompartimentos(ubis, d.muebles)
  assert.equal(pasos.length, 127); assert.equal(sinVinculo.length, 0)
  assert.equal(new Set(pasos.map((p) => p.objetoId)).size, 127, 'ninguna repetida')
})

test('interfaz «Asignar productos»: flechas sin dar la vuelta, enfoque 3D, nada se guarda al navegar, accesos y error residual', () => {
  const asig = fuente('components/ubicaciones/AsignarPorCompartimento.tsx'), admin = fuente('components/ubicaciones/AdministrarUbicaciones.tsx')
  const agregar = fuente('components/ubicaciones/AgregarProductosUbicacion.tsx'), loc = fuente('components/ubicaciones/LocalizacionFastLook.tsx'), css = fuente('app/globals.css')
  assert.match(asig, /disabled=\{posicion <= 0\}/); assert.match(asig, /disabled=\{posicion >= lista\.length - 1\}/)
  assert.ok(!/% lista\.length|lista\[0\]\.ubicacion\.id\)/.test(asig), 'sin volver al inicio')
  assert.match(asig, /Compartimento \{posicion \+ 1\} de \{lista\.length\}/)
  assert.match(asig, /tipo: 'enfocar', objetoId: objetoActual/); assert.match(asig, /<PlanoMapa2D[^>]*seleccionId=\{actual\.objetoId\}/)
  assert.ok(!/operar\(/.test(asig), 'navegar no llama a operar: sólo el botón del formulario guarda')
  assert.match(asig, /<AgregarProductosUbicacion[^>]*destinoFijo=\{u!\.id\}[^>]*productoInicial=\{productoInicial\}/)
  assert.match(agregar, /if \(destinoPrevio !== destino\) \{ setDestinoPrevio\(destino\); if \(producto\) setRol/, 'cambiar de compartimento conserva el producto')
  assert.match(agregar, /Asignar «\{producto\.nombre\}» a \{codigoDe\(destino\)\}/)
  assert.equal(agregar.match(/accion: 'asignar'/g)?.length, 1, 'una sola lógica de asignación'); assert.ok(!/accion: 'asignar'/.test(admin.slice(admin.indexOf('const vistaAsignar'), admin.indexOf('const vistaPendientes'))))
  assert.match(admin, /onClick=\{\(\) => elegirProducto\(p\)\}/, 'Pendientes'); assert.match(admin, /elegirProducto\(productosPorId\.get\(r\.producto_id!\)!\)\}>Corregir/, 'Reportes → Corregir')
  assert.match(admin, /productoInicial=\{producto\}/); assert.match(admin, /accion: 'alias'/)
  // El TIENE_PRODUCTOS de «Desactivar» no se arrastra a otra vista (la validación de la base sigue).
  assert.match(admin, /const cambiarVista = \(v: Vista\) => \{ setVista\(v\); onError\(''\) \}/); assert.ok(!/onClick=\{\(\) => setVista\(/.test(admin))
  assert.match(loc, /onClick=\{\(\) => \{ setSeccion\(id\); setError\(''\); setProductoFoco\(null\) \}\}/)
  assert.match(fuente('fastlook_ubicaciones.sql'), /TIENE_PRODUCTOS: Mueve o quita primero los productos/)
  assert.match(css, /\.fl-asig-cuerpo\{display:grid;grid-template-columns:minmax\(0,1fr\) 380px/)
  assert.match(css, /\.fl-asig-nav\{position:sticky;top:var\(--fl-header-height\)/)
  assert.match(css, /body:has\(\.fl-asig\) \.fl-global-cart\{visibility:hidden\}/, 'el carrito no tapa el formulario (sin display:none)')
})

test('zoom del minimapa al mueble, «Ver tienda completa» en minimapa y 3D, compartimento activo resaltado', async () => {
  const { encuadreObjeto, esquinasMueble } = await import('../utils/mapa3d' + '.ts') as typeof import('../utils/mapa3d')
  const v1 = { x: 1152, y: 510, ancho: 300, profundo: 47, angulo: Math.PI / 2 }
  const e = encuadreObjeto(v1)
  for (const [x, y] of esquinasMueble(v1)) assert.ok(x > e.minX && x < e.maxX && y > e.minY && y < e.maxY, 'el mueble completo, con margen')
  assert.ok(e.maxX - e.minX >= 320 && e.maxY - e.minY >= 320 && e.maxX - e.minX < 600, 'acercado, no la tienda')
  const chico = encuadreObjeto({ x: 0, y: 0, ancho: 20, profundo: 20, angulo: 0 }); assert.equal(chico.maxX - chico.minX, 320, 'una caja suelta no queda en zoom extremo')
  const asig = fuente('components/ubicaciones/AsignarPorCompartimento.tsx'), plano = fuente('components/mapa3d/PlanoMapa2D.tsx')
  const visor = fuente('components/mapa3d/VisorMapa3D.tsx'), motor = fuente('components/mapa3d/motorMapa3D.ts')
  assert.match(asig, /encuadre=\{encuadre\}/); assert.match(asig, /Ver tienda completa/); assert.match(asig, /Acercar al mueble/)
  assert.match(asig, /completaEn === actual\.ubicacion\.id/, 'al cambiar de compartimento vuelve el zoom automático')
  assert.match(asig, /completa \? \{ tipo: 'general'/); assert.match(visor, /solicitud\.tipo === 'general'\) \{ m\.modo\('aerea'\); m\.general\(\) \}/)
  assert.match(motor, /general: \(\) => \{/); assert.ok(!/general: \(\) => \{[^}]*resaltar/.test(motor), 'la vista general no quita el resaltado')
  assert.match(plano, /const l = encuadre \?\? total/); assert.match(plano, /fillOpacity=\{elegido \? 0\.85/)
})
