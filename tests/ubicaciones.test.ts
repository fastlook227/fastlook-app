// FAST LOOK 3D · Fase A: búsqueda «¿Dónde está?», árbol de ubicaciones y límites de seguridad de la interfaz/API.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import type { Producto } from '../types/index.ts'
import type { PanelUbicaciones, Ubicacion } from '../types/ubicaciones.ts'

const RAIZ = new URL('../', import.meta.url)
registerHooks({
  resolve(especificador, contexto, siguiente) {
    if (especificador.startsWith('@/')) {
      const archivo = ['.ts', '.tsx'].map((ext) => fileURLToPath(new URL(especificador.slice(2), RAIZ)) + ext).find((ruta) => existsSync(ruta))
      if (archivo) return { url: pathToFileURL(archivo).href, shortCircuit: true }
    }
    return siguiente(especificador, contexto)
  },
})
// @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
const U = await import('../utils/ubicaciones.ts')

const prod = (id: string, nombre: string, extra: Record<string, unknown> = {}) =>
  ({ id, codigo: `FL-${id}`, nombre, tipo: 'REFACCIONES', precio: 100, costo: 50, stock: 3, stock_minimo: 1, ubicacion: '', proveedor: 'REMO', imagen_url: '', archivado: false, ...extra }) as unknown as Producto
const PRODUCTOS = [
  prod('01', 'Chicote de clutch FT150', { tipo: 'CHICOTES' }),
  prod('02', 'Balata delantera DM150', { tipo: 'BALATAS', stock: 0, codigo_barras: '7501234567890' }),
  prod('03', 'Casco Kov Negro', { tipo: 'CASCOS', talla: 'L', certificacion: 'DOT' }),
  prod('04', 'Chicote viejo', { archivado: true }),
  prod('05', 'Foco H4 12V'),
]
const ubi = (id: string, codigo: string, padre: string | null, extra: Partial<Ubicacion> = {}) =>
  ({ id, codigo, nombre: `Nombre ${codigo}`, tipo: 'MUEBLE', padre_id: padre, instrucciones: null, observaciones: null, foto_ruta: null, miniatura_ruta: null, orden: 0, referencia_3d: null, activa: true, version: 1, updated_at: '', ...extra }) as Ubicacion
const PANEL: PanelUbicaciones = {
  es_kikeadmin: false,
  ubicaciones: [ubi('L', 'FL', null, { tipo: 'ESTABLECIMIENTO' }), ubi('V1', 'V1', 'L', { nombre: 'Vitrina 1' }), ubi('A2', 'V1-A2', 'V1', { tipo: 'COMPARTIMENTO' }), ubi('Z7', 'Z7', 'L'), ubi('E6', 'E6', 'L')],
  asignaciones: [
    { id: 'x1', ubicacion_id: 'Z7', producto_id: '01', rol: 'ALMACEN', notas: null, confirmado_at: null, confirmado_por_nombre: null },
    { id: 'x2', ubicacion_id: 'A2', producto_id: '01', rol: 'PRINCIPAL', notas: null, confirmado_at: '2026-12-10T12:00:00Z', confirmado_por_nombre: 'Ana' },
    { id: 'x3', ubicacion_id: 'A2', producto_id: '02', rol: 'SECUNDARIA', notas: null, confirmado_at: null, confirmado_por_nombre: null },
  ],
  alias: [{ producto_id: '05', palabras: 'faro, foco de cuarto' }],
  reportes: [],
}
const indice = U.indexarUbicaciones(PANEL)
const ids = (r: { producto: Producto }[]) => r.map((x) => x.producto.id)

test('búsqueda: sin acentos, mayúsculas ni espacios; varias palabras en cualquier orden', () => {
  assert.deepEqual(ids(U.buscarProductos(PRODUCTOS, indice, 'CLUTCH chicote')), ['01'])
  assert.deepEqual(ids(U.buscarProductos(PRODUCTOS, indice, 'ft 150')), ['01'], 'medida con espacio')
  assert.deepEqual(ids(U.buscarProductos(PRODUCTOS, indice, 'balatá dm150')), ['02'])
  assert.deepEqual(ids(U.buscarProductos(PRODUCTOS, indice, 'fl-03')), ['03'], 'por código')
  assert.deepEqual(ids(U.buscarProductos(PRODUCTOS, indice, '7501234567890')), ['02'], 'por código de barras')
  assert.deepEqual(ids(U.buscarProductos(PRODUCTOS, indice, 'kov l dot')), ['03'], 'características')
  assert.deepEqual(ids(U.buscarProductos(PRODUCTOS, indice, 'faro')), ['05'], 'nombre común del cliente')
  assert.deepEqual(ids(U.buscarProductos(PRODUCTOS, indice, 'v1 a2')).sort(), ['01', '02'], 'por código de ubicación')
  assert.deepEqual(ids(U.buscarProductos(PRODUCTOS, indice, 'chicote')), ['01'], 'nunca archivados')
  assert.deepEqual(U.buscarProductos(PRODUCTOS, indice, '   '), [])
  assert.deepEqual(U.buscarProductos(PRODUCTOS, indice, 'xyz inexistente'), [])
})

test('ubicaciones de un producto: principal primero; búsqueda de ubicación por código', () => {
  assert.deepEqual(indice.porProducto.get('01')!.map((a) => a.rol), ['PRINCIPAL', 'ALMACEN'])
  assert.deepEqual(U.buscarUbicaciones(indice, 'v1a2').map((u) => u.codigo), ['V1-A2'])
  assert.equal(U.buscarUbicaciones(indice, 'v1')[0].codigo, 'V1', 'coincidencia exacta primero')
  assert.deepEqual(U.buscarUbicaciones(indice, 'vitrina').map((u) => u.codigo), ['V1'])
})

test('árbol: ruta, descendientes, vacías y productos sin ubicación', () => {
  assert.equal(U.textoRuta(indice, 'A2'), 'FL › V1 › V1-A2')
  assert.deepEqual([...U.descendientes(indice, 'V1')].sort(), ['A2', 'V1'])
  assert.deepEqual(U.ubicacionesVacias(indice).map((u) => u.codigo), ['E6'], 'V1 y FL contienen productos dentro')
  assert.deepEqual(U.productosSinUbicacion(PRODUCTOS, indice).map((p) => p.id), ['03', '05'])
  // Un padre roto (inactivo, oculto al vendedor) no hace desaparecer a sus hijos: suben a la raíz.
  const huerfano = U.indexarUbicaciones({ ...PANEL, ubicaciones: [ubi('A9', 'A9', 'NO-VISIBLE')] })
  assert.deepEqual(huerfano.hijos.get(null)!.map((u) => u.codigo), ['A9'])
})

test('productosDeUbicacion: vacío, uno, varios, archivado se ignora y el producto puede estar en varias ubicaciones', () => {
  const porId = new Map(PRODUCTOS.map((p) => [p.id, p]))
  // Compartimento vacío (E6 no tiene asignaciones).
  assert.deepEqual(U.productosDeUbicacion(indice, porId, 'E6'), [])
  // Un producto (Z7 contiene sólo el chicote de clutch 01).
  assert.deepEqual(U.productosDeUbicacion(indice, porId, 'Z7'), [{ codigo: 'FL-01', nombre: 'Chicote de clutch FT150' }])
  // Varios productos (A2 contiene 01 y 02) ordenados por código FL.
  assert.deepEqual(U.productosDeUbicacion(indice, porId, 'A2').map((p) => p.codigo), ['FL-01', 'FL-02'])
  // El mismo producto (01) está en A2 y en Z7: aparece en la tarjeta de cada compartimento.
  assert.ok(U.productosDeUbicacion(indice, porId, 'A2').some((p) => p.codigo === 'FL-01'))
  assert.ok(U.productosDeUbicacion(indice, porId, 'Z7').some((p) => p.codigo === 'FL-01'))
  // Un producto archivado no aparece aunque tenga asignación.
  const conArchivado = U.indexarUbicaciones({ ...PANEL, asignaciones: [...PANEL.asignaciones, { id: 'x4', ubicacion_id: 'E6', producto_id: '04', rol: 'ALMACEN', notas: null, confirmado_at: null, confirmado_por_nombre: null }] })
  assert.deepEqual(U.productosDeUbicacion(conArchivado, porId, 'E6'), [])
  // Compartimento con muchos productos: deduplicados por producto_id.
  const repetidas = U.indexarUbicaciones({ ...PANEL, asignaciones: [...PANEL.asignaciones, { id: 'x5', ubicacion_id: 'A2', producto_id: '01', rol: 'SECUNDARIA', notas: null, confirmado_at: null, confirmado_por_nombre: null }] })
  assert.equal(U.productosDeUbicacion(repetidas, porId, 'A2').filter((p) => p.codigo === 'FL-01').length, 1)
})

test('productosPorZona: agrupa bajo un mueble, deduplica, incluye stock 0, ignora archivados y lista todas las ubicaciones', () => {
  const porId = new Map(PRODUCTOS.map((p) => [p.id, p]))
  // V1 abarca el compartimento A2. El producto 01 también está en Z7, pero Z7 NO está bajo V1 → sólo A2 para esa vuelta.
  const bajoV1 = U.productosPorZona(indice, porId, 'V1')
  assert.deepEqual(bajoV1.productos.map((p) => p.id).sort(), ['01', '02'])
  assert.equal(bajoV1.compartimientos, 1) // A2 es el único con productos
  assert.deepEqual(bajoV1.porProductoUbicaciones.get('01'), ['V1-A2'])
  // Producto con stock 0 (02) sí aparece.
  assert.ok(bajoV1.productos.some((p) => p.id === '02'))
  // FL (raíz del establecimiento) ve TODO: 01 aparece en A2 y en Z7, pero deduplicado y con ambas ubicaciones listadas.
  const todo = U.productosPorZona(indice, porId, 'L')
  const ids01 = todo.productos.filter((p) => p.id === '01')
  assert.equal(ids01.length, 1, 'un producto asignado a varias ubicaciones aparece una sola vez')
  assert.deepEqual(todo.porProductoUbicaciones.get('01')!.sort(), ['V1-A2', 'Z7'])
  // El archivado (04) no entra aunque se lo asigne.
  const conArchivado = U.indexarUbicaciones({ ...PANEL, asignaciones: [...PANEL.asignaciones, { id: 'ax', ubicacion_id: 'A2', producto_id: '04', rol: 'ALMACEN', notas: null, confirmado_at: null, confirmado_por_nombre: null }] })
  assert.ok(!U.productosPorZona(conArchivado, porId, 'V1').productos.some((p) => p.id === '04'))
  // Zona vacía: ni productos ni compartimentos con contenido.
  const vacia = U.productosPorZona(indice, porId, 'E6')
  assert.equal(vacia.productos.length, 0); assert.equal(vacia.compartimientos, 0)
  // Zona con un solo compartimento (Z7 es hoja activa con un producto).
  const z7 = U.productosPorZona(indice, porId, 'Z7')
  assert.equal(z7.productos.length, 1); assert.equal(z7.productos[0].id, '01')
  // Lecturas sucesivas: si cambia una asignación, la siguiente llamada lo refleja (nunca modifica inventario).
  const antes = U.productosPorZona(indice, porId, 'L').productos.length
  const nuevo = U.indexarUbicaciones({ ...PANEL, asignaciones: [...PANEL.asignaciones, { id: 'ay', ubicacion_id: 'E6', producto_id: '05', rol: 'PRINCIPAL', notas: null, confirmado_at: null, confirmado_por_nombre: null }] })
  assert.equal(U.productosPorZona(nuevo, porId, 'L').productos.length, antes + 1)
  // Sanidad: la función no muta PRODUCTOS, PANEL ni los productos devueltos.
  assert.equal(PRODUCTOS[0].stock, 3)
  assert.equal(PRODUCTOS[1].stock, 0)
})

test('EtiquetasProductosPorZona: reutiliza el selector/generador existente, visible a Admin y Vendedor, sin tocar inventario', () => {
  const nuevo = fuente('components/ubicaciones/EtiquetasProductosPorZona.tsx')
  const pagina = fuente('components/ubicaciones/LocalizacionFastLook.tsx')
  // Reutiliza el modal y el generador ya existentes; NO crea otro PDF.
  assert.match(nuevo, /from '@\/components\/codigos-barras\/SelectorPDFProductos'/)
  assert.match(nuevo, /productosPorZona/)
  // El selector recibe preselección total y las ubicaciones por producto para la vista previa.
  assert.match(nuevo, /seleccionInicial=\{new Set\(datosZona\.productos\.map/)
  assert.match(nuevo, /ubicacionesPorProducto=\{datosZona\.porProductoUbicaciones\}/)
  // La sección está disponible para quien ya ve el módulo de ubicaciones (Admin y Vendedor); no está gatillada por esAdmin.
  assert.match(pagina, /pestana\('etiquetas-productos'/)
  assert.doesNotMatch(pagina, /esAdmin && pestana\('etiquetas-productos'/)
  assert.doesNotMatch(pagina, /seccion === 'etiquetas-productos' && esAdmin/)
  // Nunca abre tablas sensibles ni toca stock/precio desde este archivo.
  assert.doesNotMatch(nuevo, /from\('productos'\)|operar_producto_admin|stock\s*:|precio\s*:|actualizar_stock/)
})

test('pdfEtiquetasUbicaciones: productos a mínimo 8pt, anuncia vacíos y usa anexo cuando sobran', () => {
  const pdf = fuente('utils/pdfEtiquetasUbicaciones.ts')
  assert.match(pdf, /interface EtiquetaUbicacion \{[\s\S]*?productos\?/, 'la etiqueta puede llevar productos')
  assert.match(pdf, /SIN PRODUCTOS REGISTRADOS/, 'etiqueta vacía con mensaje claro')
  assert.match(pdf, /FUENTE_PRODUCTO = 8\b/, 'productos a 8pt: el requisito de legibilidad del dueño')
  assert.match(pdf, /PRODUCTOS_EN_ETIQUETA_MAX = 2\b/, 'a 8pt sólo caben 2 líneas entre nombre y ruta; el resto va al anexo')
  assert.match(pdf, /ver anexo/, 'avisa el sobrante con anexo complementario')
  assert.match(pdf, /renderAnexos\(doc, anexos, anchoPagina, altoPagina\)/, 'genera página complementaria sólo si hay anexos')
  assert.match(pdf, /if \(!anexos\.length\) return/, 'no agrega página de anexo vacía')
  assert.match(pdf, /doc\.getTextWidth\(linea\) > ANCHO_PRODUCTOS/, 'nombres y códigos sin cortar: van al anexo si no caben')
})

test('confirmación: nunca afirma presencia física sin confirmar', () => {
  assert.equal(U.textoConfirmacion({ confirmado_at: null, confirmado_por_nombre: null }), 'Sin confirmación física')
  assert.equal(U.textoConfirmacion({ confirmado_at: '2026-12-10T12:00:00Z', confirmado_por_nombre: 'Ana' }, new Date('2026-12-12T13:00:00Z')), 'Visto hace 2 días por Ana')
  assert.equal(U.textoConfirmacion({ confirmado_at: '2026-12-12T12:00:00Z', confirmado_por_nombre: null }, new Date('2026-12-12T13:00:00Z')), 'Visto hoy')
})

const fuente = (ruta: string) => readFileSync(new URL(ruta, RAIZ), 'utf8')
test('seguridad: el módulo no escribe productos, organiza sólo KIKEADMIN y la ruta lo exige antes de las RPC de organización', async () => {
  const api = fuente('app/api/ubicaciones/route.ts'), fotos = fuente('app/api/ubicaciones/fotos/route.ts')
  const ui = ['components/ubicaciones/LocalizacionFastLook.tsx', 'components/ubicaciones/AdministrarUbicaciones.tsx', 'components/ubicaciones/comun.tsx', 'components/ubicaciones/AgregarProductosUbicacion.tsx'].map(fuente).join('\n')
  for (const texto of [api, fotos, ui]) {
    assert.doesNotMatch(texto, /from\('productos'\)|\.from\("productos"\)|operar_producto_admin|stock\s*:|precio\s*:/, 'nunca toca productos, stock ni precio')
    assert.doesNotMatch(texto, /from\('ubicaciones/, 'nunca consulta las tablas directo')
  }
  const corte = api.indexOf('await exigirKikeadminNomina(request)\n    switch')
  assert.ok(corte > 0 && corte > api.indexOf("'reportar'") && corte < api.indexOf("'guardar_ubicacion'"), 'confirmar/reportar antes; organizar después de exigir KIKEADMIN')
  assert.match(fotos, /await exigirKikeadminNomina\(request\)/)
  assert.match(ui, /const esAdmin = !!panel\?\.es_kikeadmin/)
  // Etiquetas QR y etiquetas por zona ya no están gatilladas por esAdmin: Admin y Vendedor las consultan e imprimen (sólo lectura de panel).
  assert.doesNotMatch(ui, /esAdmin && pestana\('etiquetas'/)
  assert.doesNotMatch(ui, /esAdmin && pestana\('etiquetas-productos'/)
  for (const s of ['solicitudes', 'administrar']) {
    assert.match(ui, new RegExp(`esAdmin && pestana\\('${s}'`), `pestaña ${s} sólo KIKEADMIN`)
    assert.match(ui, new RegExp(`seccion === '${s}' && esAdmin`), `vista ${s} sólo KIKEADMIN`)
  }
  // @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
  const { obtenerNavegacionVisible } = await import('../lib/navegacion/configuracion.ts')
  for (const rol of ['Admin', 'Vendedor'] as const) assert.ok((obtenerNavegacionVisible(rol, true, false, '2026-12-02') as { tab: string }[]).some((i) => i.tab === 'ubicaciones'))
})

// ---------- FAST LOOK 3D: QR, mapa y operaciones ----------
const ID = '4c94110e-a698-4a63-adf8-e517eab66e22'
test('QR: dirección permanente pública; lee la nueva y la de prueba M2; rechaza lo demás', () => {
  assert.equal(U.urlEtiquetaUbicacion('https://fastlook.example/', ID), `https://fastlook.example/?ubicacion=${ID}`)
  assert.equal(U.idUbicacionDeQr(`https://fastlook.example/?ubicacion=${ID.toUpperCase()}`), ID)
  assert.equal(U.idUbicacionDeQr(`FASTLOOK:UBI:${ID}`), ID, 'formato de la etiqueta M2')
  for (const malo of ['FASTLOOK:UBI:123', 'https://x/?ubicacion=no-es-uuid', '7501234567890', '']) assert.equal(U.idUbicacionDeQr(malo), null, malo)
  assert.equal(U.ubicacionDeUrl(`?atajo=venta&ubicacion=${ID}`), ID)
  for (const origen of ['https://fastlook.example', 'https://app.vercel.app']) assert.ok(U.origenValidoParaEtiquetas(origen), origen)
  for (const origen of ['http://fastlook.example', 'https://localhost:3000', 'https://192.168.1.20:3000', 'https://10.0.0.5', 'https://172.20.1.1', 'nada']) assert.ok(!U.origenValidoParaEtiquetas(origen), origen)
})

test('mapa: un compartimento hereda el mueble de su ubicación superior; marcadores sólo de activas con punto', () => {
  const ref = (objeto_id?: string, punto?: number[]) => ({ version: 1, ...(objeto_id ? { objeto_id } : {}), ...(punto ? { punto } : {}) })
  const i = U.indexarUbicaciones({ ...PANEL, ubicaciones: [
    ubi('V1', 'V1', null, { referencia_3d: ref('pieza-7') }), ubi('A2', 'V1-A2', 'V1'), ubi('A3', 'V1-A3', 'V1', { referencia_3d: ref('pieza-7', [10, 80, 20]) }),
    ubi('X', 'X', null, { referencia_3d: { version: 2, objeto_id: 'otra' } }), ubi('B', 'B', null, { activa: false, referencia_3d: ref(undefined, [1, 2, 3]) }),
  ] })
  const a2 = U.referenciaMapaDe(i, 'A2')!
  assert.equal(a2.objeto_id, 'pieza-7'); assert.equal(a2.heredada, true); assert.equal(a2.desde.codigo, 'V1')
  assert.deepEqual(U.referenciaMapaDe(i, 'A3')!.punto, [10, 80, 20])
  assert.equal(U.referenciaMapaDe(i, 'X'), null, 'versión desconocida se ignora')
  assert.deepEqual(U.ubicacionesDeObjeto(i, 'pieza-7').map((u) => u.codigo).sort(), ['V1', 'V1-A3'])
  assert.deepEqual(U.marcadoresMapa(i), [{ id: 'A3', punto: [10, 80, 20] }])
})

test('compartimentos invisibles: reutilizan la caja del mueble que los contiene (jamás inventada) y los huérfanos se listan aparte', () => {
  const caja = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, nombre: id, catalogo: null, tipo: 'MUEBLE', modelo: null, x: 100, y: 200, elevacion: 0, angulo: 0, ancho: 80, profundo: 40, alto: 180, espejo: false, color: null, ...extra })
  const distribucion = { version: 1, fuente: 't', sha256: '', unidades: 'cm', alto_paredes: 240, ambiente: { suelo: '#fff', cielo: '#fff' },
    camaras: { observador: null, aerea: null }, paredes: [],
    muebles: [caja('M1'), caja('V1', { tipo: 'VOLUMEN' }), caja('M2'), caja('G3', { tipo: 'GRUPO' })] }
  const ref = (objeto_id: string) => ({ version: 1, objeto_id })
  const indiceCI = U.indexarUbicaciones({ ...PANEL, ubicaciones: [
    ubi('L', 'FL', null, { tipo: 'ESTABLECIMIENTO' }),
    ubi('Zvol', 'Z-VOL', 'L', { tipo: 'COMPARTIMENTO', referencia_3d: ref('V1') }),         // ya visible como VOLUMEN: excluido
    ubi('Z1', 'Z-ALFA', 'L', { tipo: 'COMPARTIMENTO', referencia_3d: ref('M1') }),           // dibujar contorno sobre M1
    ubi('Z2', 'Z-ZETA', 'L', { tipo: 'COMPARTIMENTO', referencia_3d: ref('M2') }),           // dibujar contorno sobre M2
    ubi('Z3', 'Z-GAMA', 'L', { tipo: 'COMPARTIMENTO', referencia_3d: ref('G3') }),           // GRUPO también sirve
    ubi('Zh', 'Z-HER', 'Z1', { tipo: 'COMPARTIMENTO' }),                                      // hereda M1 del padre
    ubi('Zorf', 'Z-ORFA', 'L', { tipo: 'COMPARTIMENTO', referencia_3d: ref('MX') }),         // objeto ausente del modelo: sin posición
    ubi('Zsin', 'Z-SIN', 'L', { tipo: 'COMPARTIMENTO' }),                                     // sin referencia: sin posición
    ubi('Zoff', 'Z-OFF', 'L', { tipo: 'COMPARTIMENTO', activa: false, referencia_3d: ref('M1') }), // inactiva: no se marca
    ubi('Mno', 'Mno', 'L', { referencia_3d: ref('M1') }),                                     // MUEBLE (no compartimento): no se marca
  ] })
  const r = U.compartimentosInvisibles(indiceCI, distribucion as unknown as import('../utils/mapa3d.ts').DistribucionMapa)
  assert.deepEqual(r.conContorno.map((c: { ubicacion: Ubicacion }) => c.ubicacion.codigo), ['Z-ALFA', 'Z-GAMA', 'Z-HER', 'Z-ZETA'], 'ordenados por código; incluye herencia y GRUPO')
  assert.ok(!r.conContorno.some((c: { ubicacion: Ubicacion }) => c.ubicacion.codigo === 'Z-VOL'), 'VOLUMEN se dibuja como caja clickable, no como contorno')
  assert.equal(r.conContorno.find((c: { ubicacion: Ubicacion }) => c.ubicacion.codigo === 'Z-HER')!.mueble.id, 'M1', 'un compartimento sin referencia propia hereda la del padre')
  assert.deepEqual(r.sinPosicion.map((u: Ubicacion) => u.codigo), ['Z-ORFA', 'Z-SIN'])
})

test('mapa invisible UI: el motor expone contornos agrupados por mueble; MapaFastLook los dibuja y pide elegir cuando se superponen', () => {
  const motor = fuente('components/mapa3d/motorMapa3D.ts')
  assert.match(motor, /export interface ContornoMapa\b/, 'tipo exportado')
  assert.match(motor, /onContorno\?:\s*\(ubicaciones:\s*\{\s*id:\s*string;\s*codigo:\s*string\s*\}\[\]\)\s*=>\s*void/,
    'el callback entrega la lista de ubicaciones del contorno (puede ser >1 si comparten mueble)')
  assert.match(motor, /contornos:\s*\(lista:\s*ContornoMapa\[\]\)\s*=>\s*void/)
  assert.match(motor, /LineDashedMaterial/, 'contorno punteado')
  assert.match(motor, /grupoContornos/, 'grupo independiente para apagarlos')
  assert.match(motor, /contornoPick/, 'caja transparente clicable')
  const visor = fuente('components/mapa3d/VisorMapa3D.tsx')
  assert.match(visor, /contornos\?:\s*ContornoMapa\[\]/)
  assert.match(visor, /motor\.current\?\.contornos\(contornos\s*\?\?\s*\[\]\)/)
  const mapa = fuente('components/mapa3d/MapaFastLook.tsx')
  assert.match(mapa, /compartimentosInvisibles\(indice,\s*distribucion\)/)
  assert.match(mapa, /marcarInvisibles/)
  assert.match(mapa, /Sin posición 3D/)
  // Un contorno por mueble, no por compartimento: dos ubicaciones que heredan la misma caja comparten contorno y la UI pide elegir.
  assert.match(mapa, /porMueble\s*=\s*new Map/, 'agrupa por mueble')
  assert.match(mapa, /elegirInvisible/, 'estado del selector contextual')
  assert.match(mapa, /Varios compartimentos ocupan este espacio/, 'texto del diálogo')
  assert.match(mapa, /ubis\.length\s*===\s*1/, 'una sola ubicación entra directo; varias → diálogo')
  assert.doesNotMatch(mapa, /x:\s*0[.,]\s*y:\s*0/, 'nunca se inventan coordenadas')
})

test('ubicaciones anteriores: productos.ubicacion no se muestra; el visor 3D sólo se carga bajo demanda', () => {
  const ui = ['components/ubicaciones/LocalizacionFastLook.tsx', 'components/ubicaciones/LlegoMercancia.tsx', 'components/ubicaciones/TareasUbicaciones.tsx', 'components/mapa3d/MapaFastLook.tsx', 'components/ubicaciones/AgregarProductosUbicacion.tsx'].map(fuente).join('\n')
  assert.doesNotMatch(ui, /\b(producto|p|exacto)\.ubicacion\b/, 'nunca lee producto.ubicacion')
  assert.doesNotMatch(ui, /Nota anterior/)
  const mapa = fuente('components/mapa3d/MapaFastLook.tsx')
  assert.match(mapa, /dynamic\(\(\) => import\('@\/components\/mapa3d\/VisorMapa3D'\), \{\s*ssr: false/)
  for (const archivo of ['components/mapa3d/MapaFastLook.tsx', 'components/mapa3d/PlanoMapa2D.tsx', 'components/ubicaciones/LocalizacionFastLook.tsx', 'app/page.tsx'])
    assert.doesNotMatch(fuente(archivo), /from 'three'|motorMapa3D'/, `${archivo} no importa three.js de forma estática`)
})

test('operaciones: acomodar y responder no tocan existencias; crear/finalizar solicitudes después de exigir KIKEADMIN', () => {
  const api = fuente('app/api/ubicaciones/route.ts')
  const corte = api.indexOf('await exigirKikeadminNomina(request)\n    switch')
  for (const libre of ["'acomodar'", "'aceptar'", "'responder'"]) assert.ok(api.indexOf(libre) < corte, `${libre} para cualquier trabajador`)
  for (const admin of ["'crear_solicitud_busqueda'", "'finalizar_solicitud_busqueda'", "'vincular_ubicacion_3d'"]) assert.ok(api.indexOf(admin) > corte, `${admin} sólo KIKEADMIN`)
  const ops = ['components/ubicaciones/LlegoMercancia.tsx', 'components/ubicaciones/TareasUbicaciones.tsx', 'components/ubicaciones/EtiquetasQR.tsx', 'utils/pdfEtiquetasUbicaciones.ts'].map(fuente).join('\n')
  assert.doesNotMatch(ops, /from\('productos'\)|operar_producto_admin|stock\s*:|precio\s*:|actualizar_stock/)
  const sql = fuente('fastlook_ubicaciones_fase_b.sql')
  assert.doesNotMatch(sql, /update\s+public\.productos/i, 'la Fase B nunca modifica productos')
})

test('etiquetas: dirección oficial fija; el API sólo llama RPC instaladas por las Fases A y B', () => {
  assert.equal(U.ORIGEN_OFICIAL_FASTLOOK, 'https://fastlook-app.vercel.app')
  assert.ok(U.origenValidoParaEtiquetas(U.ORIGEN_OFICIAL_FASTLOOK))
  assert.equal(U.urlEtiquetaUbicacion(U.ORIGEN_OFICIAL_FASTLOOK, ID), `https://fastlook-app.vercel.app/?ubicacion=${ID}`)
  assert.match(fuente('components/ubicaciones/EtiquetasQR.tsx'), /NEXT_PUBLIC_FASTLOOK_URL\?\.trim\(\) \|\| ORIGEN_OFICIAL_FASTLOOK/)
  const sql = fuente('fastlook_ubicaciones.sql') + fuente('fastlook_ubicaciones_fase_b.sql') + fuente('fastlook_ubicaciones_asignar_admin.sql')
  const instaladas = new Set([...sql.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1]))
  const llamadas = ['app/api/ubicaciones/route.ts', 'app/api/ubicaciones/fotos/route.ts'].flatMap((r) => [...fuente(r).matchAll(/(?:ejecutarRpc\(request, |\.rpc\()'(\w+)'/g)].map((m) => m[1]))
  assert.ok(llamadas.length >= 20, `RPC encontradas: ${llamadas.length}`)
  for (const f of llamadas) assert.ok(instaladas.has(f), `${f} existe en la migración`)
  for (const f of llamadas) assert.ok(!f.startsWith('_'), `${f}: nunca una función interna`)
})

test('multiselección: por defecto (sin toggle) salvo en «sólo crear», conserva selección al buscar, dedupe por (producto, ubicación) y reporta parciales', () => {
  const ui = fuente('components/ubicaciones/AgregarProductosUbicacion.tsx')
  // Multiselección por defecto: se deriva directamente de `soloCrear`; ya no existe un estado/toggle `modoLote`.
  assert.match(ui, /const modoLote = !soloCrear/)
  assert.doesNotMatch(ui, /setModoLote|useState\(false\).*modoLote/)
  // Casilla visible por fila + chips removibles con miniatura + contador antes del botón de asignar.
  assert.match(ui, /type="checkbox" checked=\{marcado\}/)
  assert.match(ui, /fl-ubi-agregar-chips/)
  assert.match(ui, /\{seleccionados\.size\} seleccionado\(s\)/)
  assert.match(ui, /Asignar \{seleccionados\.size \|\| 0\} producto\(s\) a \{codigoDe\(destino\)\}/)
  // Protección contra doble clic: loteOcupado bloquea el botón mientras itera.
  assert.match(ui, /loteOcupado/)
  assert.match(ui, /setLoteOcupado\(true\)[\s\S]*setLoteOcupado\(false\)/)
  // Dedupe por (producto, ubicación) antes de llamar al servidor: no duplica asignaciones.
  assert.match(ui, /yaAqui = new Set\(\(indice\.porUbicacion\.get\(destino\) \|\| \[\]\)\.map\(\(a\) => a\.producto_id\)\)/)
  // Miniatura del producto en el selector y en los chips: reutiliza ImagenProducto.
  assert.match(ui, /import ImagenProducto from '@\/components\/ImagenProducto'/)
  assert.match(ui, /miniatura=\{p\.imagen_thumbnail_url\}/)
  // Conservar la selección al cambiar la búsqueda: guardarLote no toca `consulta`.
  const guardarLote = ui.slice(ui.indexOf('const guardarLote'), ui.indexOf('if (!abierto)'))
  assert.doesNotMatch(guardarLote, /setConsulta\(/, 'la selección no debe perderse por reescribir el filtro')
})

test('fotos del compartimiento ocultas: FotoUbicacion no renderiza y Administrar perdió el botón de cámara (datos y storage intactos)', () => {
  const comun = fuente('components/ubicaciones/comun.tsx')
  // El componente sigue exportándose para no romper llamadas; devuelve null para ocultar la foto en todos los sitios.
  assert.match(comun, /export function FotoUbicacion[\s\S]*?\{\s*return null\s*\}/)
  const admin = fuente('components/ubicaciones/AdministrarUbicaciones.tsx')
  assert.doesNotMatch(admin, /Camera/, 'ya no importa ni usa el ícono de cámara')
  assert.doesNotMatch(admin, /subirFoto|fl-ubi-subir/, 'la UI para subir fotografías del compartimiento se retiró')
  // El endpoint y la función de storage NO se tocan: se conservan para poder reactivar.
  const fotos = fuente('app/api/ubicaciones/fotos/route.ts')
  assert.match(fotos, /await exigirKikeadminNomina\(request\)/)
  assert.match(fotos, /BUCKET_FOTOS_UBICACIONES/)
})

test('plano 2D: zoom con botones, rueda y pellizco con límites 50–300 % y pan sólo cuando está ampliado', () => {
  const plano = fuente('components/mapa3d/PlanoMapa2D.tsx')
  assert.match(plano, /ZOOM_MIN = 0\.5, ZOOM_MAX = 3/, 'rango 50–300 %')
  assert.match(plano, /onWheel=\{alRueda\}/)
  assert.match(plano, /onPointerDown=\{alPunteroAbajo\}/)
  assert.match(plano, /aria-label="Acercar el mapa"/)
  assert.match(plano, /aria-label="Alejar el mapa"/)
  assert.match(plano, /aria-label="Restablecer vista"/)
  // Pellizco con dos dedos (pointer events) y pan sólo cuando hay zoom > 1: no se come un click normal.
  assert.match(plano, /'pellizco'/)
  assert.match(plano, /zoom > 1 \+ 1e-6/)
  // Cuando el padre fija un encuadre (p. ej. el minimapa del recorrido), el zoom interno se apaga para no pelear con él.
  assert.match(plano, /const permitirZoom = !encuadre/)
  // Si el gesto se convierte en arrastre consumimos el click siguiente para no seleccionar un mueble por accidente.
  assert.match(plano, /onClickCapture=\{[^}]*gestoConsumio\.current/)
})

test('registro rápido: destinos del mueble, papel sugerido y sólo asignar productos existentes (KIKEADMIN)', () => {
  const inactiva = U.indexarUbicaciones({ ...PANEL, ubicaciones: [...PANEL.ubicaciones, ubi('B3', 'V1-B3', 'V1', { activa: false })] })
  assert.deepEqual(U.destinosDesde(inactiva, ['V1']).map((u) => u.id), ['V1', 'A2'], 'el mueble y sus compartimentos activos, en orden de ruta')
  assert.deepEqual(U.destinosDesde(indice, []).map((u) => u.id), [], 'objeto sin ubicación: se registra con «Importar Sweet Home 3D»')
  assert.equal(U.rolSugerido(indice, '05', 'A2'), 'PRINCIPAL', 'sin principal: principal')
  assert.equal(U.rolSugerido(indice, '01', 'A2'), 'PRINCIPAL', 'ya es su principal')
  assert.equal(U.rolSugerido(indice, '01', 'Z7'), 'SECUNDARIA', 'tiene principal en otro lado: no se la quita sin querer')
  const ui = fuente('components/ubicaciones/AgregarProductosUbicacion.tsx')
  // Una sola operación: asignar (upsert por ubicación+producto, no duplica). Ya no crea ubicaciones: vienen de «Importar Sweet Home 3D».
  assert.deepEqual([...ui.matchAll(/accion: '([a-z-]+)'/g)].map((m) => m[1]), ['asignar-lugar', 'asignar'], 'Admin sólo crea; KIKEADMIN asigna')
  assert.doesNotMatch(ui, /\b(stock|precio|costo)\s*:|accion: 'acomodar'/)
  assert.match(fuente('components/mapa3d/MapaFastLook.tsx'), /esAdmin && indice && esSeleccionable\(seleccion\) && vinculadas\.some\(\(u\) => u\.activa\) && <AgregarProductosUbicacion/)
  const sql = fuente('fastlook_ubicaciones.sql')
  assert.match(sql, /on conflict \(ubicacion_id, producto_id\) do update set rol = excluded\.rol/, 'asignar no duplica')
  const asignar = sql.slice(sql.indexOf('function public.asignar_producto_ubicacion'), sql.indexOf('function public.quitar_producto_ubicacion'))
  assert.match(asignar, /v_actor := public\._kikeadmin_ubicaciones\(\)/, 'la base exige KIKEADMIN')
  assert.doesNotMatch(asignar, /update public\.productos|stock/)
})
