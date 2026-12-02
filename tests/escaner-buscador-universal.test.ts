import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { claveCanonica, claveComparable, coincidenciasLocales, extraerClaves, pareceClave, tipoCoincidencia } from '../utils/escaneoClaves.ts'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { precioArticuloCatalogo, quitarDuplicadosInventario } from '../utils/catalogoVenta.ts'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { esCodigoExacto, filtrarProductosPorBusqueda } from '../utils/busqueda.ts'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { aplicarFiltrosProductos, crearFiltrosProductosVacios } from '../utils/filtrosProductos.ts'
import type { Producto } from '../types/index.ts'

const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')
const valores = (claves: Array<{ valor: string }>) => claves.map((c) => c.valor)
const producto = (id: string, codigo: string, extra: Partial<Producto> = {}): Producto => ({ id, codigo, nombre: `Producto ${id}`, tipo: 'ACEITES', precio: 100, costo: 50, stock: 3, stock_minimo: 1, ubicacion: '', proveedor: '', imagen_url: '', ...extra })

test('normalización: mayúsculas, sin acentos, espacios ni separadores; el valor original se conserva', () => {
  assert.equal(claveComparable(' dfs - 108 '), 'DFS108'); assert.equal(claveComparable('Ñ-á.b/c_1'), 'NABC1')
  assert.equal(claveCanonica('B0L-1I0'), claveCanonica('BOL-110'))
  const [c] = extraerClaves('DFS-108')
  assert.deepEqual(c, { valor: 'DFS-108', clave: 'DFS108', origen: 'ocr' })
})

test('foto con sólo código de barras, sólo texto, o ambos; barras primero y sin duplicados', () => {
  assert.deepEqual(extraerClaves('', ['7501234567890']), [{ valor: '7501234567890', clave: '7501234567890', origen: 'barcode' }])
  assert.deepEqual(valores(extraerClaves('FILTRO DE ACEITE\nCLAVE: DFS-108')), ['DFS-108', 'FILTRO ACEITE'])
  assert.deepEqual(valores(extraerClaves('REF 7501234567890 DFS-108', ['7501234567890'])), ['7501234567890', 'DFS-108'], 'el número impreso del código no se repite')
})

test('varias claves en una misma fotografía, incluida una clave partida ("DFS 108")', () => {
  const claves = extraerClaves('BALATA K10 / KIT AJU1-448\nMODELO DFS 108\nYTX7A-BS 12V')
  assert.deepEqual(valores(claves.filter((c: { origen: string }) => c.origen !== 'texto')), ['K10', 'AJU1-448', 'DFS 108', 'YTX7A-BS', '12V'])
  assert.deepEqual(valores(claves.filter((c: { origen: string }) => c.origen === 'texto')), ['BALATA KIT', 'MODELO DFS'], 'hasta 2 renglones de texto para buscar por nombre')
  assert.equal(extraerClaves(Array.from({ length: 30 }, (_, i) => `ABC-${i}`).join(' ')).length, 12, 'máximo 12 claves')
})

test('fotos borrosas o sin datos legibles: ninguna clave (precios, basura y palabras sueltas no son claves)', () => {
  assert.deepEqual(extraerClaves(''), []); assert.deepEqual(extraerClaves('   \n  '), [])
  assert.deepEqual(extraerClaves('~ ., ;: |\n—'), [])
  assert.deepEqual(extraerClaves('$120.00 99,50'), [], 'precios')
  assert.deepEqual(extraerClaves('A1 x'), [], 'demasiado corta')
  assert.equal(pareceClave('ACEITE'), false, 'sin dígitos no es clave (se busca como texto)')
})

test('confusión O/0 e I/1: sólo SUGERENCIA, nunca coincidencia exacta', () => {
  assert.equal(tipoCoincidencia('DFS-108', { codigo: 'DFS-108' }), 'exacta')
  assert.equal(tipoCoincidencia('dfs 108', { codigo: 'DFS-108' }), 'exacta')
  assert.equal(tipoCoincidencia('DFS-1O8', { codigo: 'DFS-108' }), 'aproximada')
  assert.equal(tipoCoincidencia('B0L-1I0', { codigo: 'BOL-110' }), 'aproximada')
  assert.equal(tipoCoincidencia('7501234567890', { codigo: 'FL-0001', codigo_barras: '7501234567890' }), 'exacta')
  assert.equal(tipoCoincidencia('DFS-109', { codigo: 'DFS-108' }), null)
  assert.equal(tipoCoincidencia('K1', { codigo: 'K1' }), null, 'claves de menos de 3 caracteres no se afirman')
})

test('coincidencias locales: exactas primero, cada artículo una vez, texto libre no cruza códigos', () => {
  const inventario = [producto('a', 'DFS-108'), producto('b', 'BOL-110'), producto('c', 'FL-0001', { codigo_barras: '7501234567890' })]
  const r = coincidenciasLocales(inventario, extraerClaves('B0L-110 DFS-1O8 DFS-108', ['7501234567890']))
  assert.deepEqual(r.map((x: { articulo: { id: string }; tipo: string }) => [x.articulo.id, x.tipo]), [['c', 'exacta'], ['a', 'exacta'], ['b', 'aproximada']], 'barras, luego claves; aproximadas al final')
  assert.deepEqual(coincidenciasLocales(inventario, [{ valor: 'DFS 108', clave: 'DFS108', origen: 'texto' }]), [])
})

test('inventario: el código o barras exacto va primero, aunque el orden sea por nombre; la descripción se busca', () => {
  const lista = [producto('1', 'FL-0010', { nombre: 'A FILTRO FL-00100' }), producto('2', 'FL-00100', { nombre: 'Z FILTRO' }), producto('3', 'FL-0200', { nombre: 'M BALATA', descripcion: 'Compatible Italika FT150' })]
  assert.deepEqual(aplicarFiltrosProductos(lista, 'FL-00100', crearFiltrosProductosVacios()).map((p: Producto) => p.id), ['2', '1'], '«Z FILTRO» antes que «A FILTRO…» por ser su código')
  assert.deepEqual(aplicarFiltrosProductos(lista, 'filtro', crearFiltrosProductosVacios()).map((p: Producto) => p.id), ['1', '2'], 'sin código exacto, el orden elegido (nombre)')
  assert.equal(esCodigoExacto(lista[1], 'FL-00100'), true); assert.equal(esCodigoExacto(lista[0], ''), false)
  assert.deepEqual(filtrarProductosPorBusqueda(lista, 'ft150').map((p: Producto) => p.id), ['3'])
})

test('resultados combinados: un artículo de proveedor vinculado a un producto ya listado no se duplica', () => {
  const externos = [{ id: 'x', inventario_producto_id: 'inv-1' }, { id: 'y', inventario_producto_id: null }, { id: 'z', inventario_producto_id: 'inv-9' }]
  assert.deepEqual(quitarDuplicadosInventario(externos, new Set(['inv-1', 'inv-2'])).map((a: { id: string }) => a.id), ['y', 'z'])
  assert.equal(precioArticuloCatalogo({ inventario_precio: 110, precio_venta: 65 }), 110, 'vinculado: se cobra el precio del inventario')
  assert.equal(precioArticuloCatalogo({ inventario_precio: null, precio_venta: 65 }), 65)
  assert.equal(precioArticuloCatalogo({ inventario_precio: null, precio_venta: null }), null)
})

test('escáner: cámara sólo al pulsar, foto sólo en memoria, nunca agrega al carrito', () => {
  const boton = leer('components/escaner/BotonEscanerFoto.tsx'), lector = leer('utils/lectorFoto.ts')
  const pide = boton.indexOf('getUserMedia({')
  assert.equal(boton.split('getUserMedia({').length, 2, 'un único lugar pide la cámara')
  assert.ok(boton.indexOf('const tomarFoto') < pide && pide < boton.indexOf('const capturar'), '…y es el clic en «Tomar foto», no un efecto al montar')
  assert.match(boton, /onClick=\{\(\) => void tomarFoto\(\)\}/)
  assert.doesNotMatch(boton + lector, /storage\.|upload|\.from\(|fetch\(|localStorage|indexedDB\.open/, 'ni se sube ni se guarda la imagen')
  assert.doesNotMatch(boton, /agregarAlCarrito|onAgregar|crearLinea/, 'sólo entrega una clave al buscador')
  assert.match(boton, /accept="image\/\*"/); assert.match(boton, /capture="environment"/)
  assert.match(lector, /import\('tesseract\.js'\)/, 'OCR cargado bajo demanda, no en el paquete inicial')
  assert.match(lector, /BarcodeDetector/); assert.match(lector, /@zxing\/browser/)
})

test('botón de cámara en todos los buscadores de productos y catálogo de proveedores sólo con venta flexible', () => {
  const pagina = leer('app/page.tsx')
  assert.equal((pagina.match(/escanerFoto=\{botonFotoVenta\}/g) || []).length, 2, 'venta rápida y venta normal')
  assert.match(pagina, /contexto="inventario"[\s\S]{0,700}escanerFoto=\{<BotonEscanerFoto/)
  assert.match(pagina, /<ListaPrecios[\s\S]{0,500}escanerFoto=\{<BotonEscanerFoto/)
  assert.match(leer('components/catalogo-proveedores/CatalogoProveedores.tsx'), /<BotonEscanerFoto incluirProveedores/)
  assert.match(pagina, /const resultadosProveedoresVenta = VENTA_FLEXIBLE \? <ResultadosProveedoresVenta/)
  assert.match(pagina, /incluirProveedores=\{VENTA_FLEXIBLE\}/)
  assert.match(pagina, /onAgregar=\{agregarCatalogoAlCarrito\}/, 'reutiliza el flujo real de artículo externo / vinculado')
  assert.match(leer('components/FiltrosProductos.tsx'), /\{escanerFoto\}/); assert.match(leer('components/VentaRapida.tsx'), /props\.resultadosProveedores/)
})

test('tarjeta de proveedor: amarillo, proveedor, clave, precio vigente, sin costos, imagen completa', () => {
  const tarjeta = leer('components/catalogo-proveedores/ResultadosProveedoresVenta.tsx'), css = leer('app/globals.css')
  assert.match(tarjeta, /PROVEEDOR · \{a\.proveedor_nombre\}/); assert.match(tarjeta, /\{a\.codigo_original\}/); assert.match(tarjeta, /Precio vigente/); assert.match(tarjeta, />AGREGAR</)
  assert.doesNotMatch(tarjeta, /costo|ofertas/i)
  assert.match(css, /\.fl-supplier-sale-card \{[^}]*border: 3px solid #f1c40f/); assert.match(css, /\.fl-supplier-sale-add \{[^}]*background: #f1c40f/)
  assert.match(css, /\.fl-supplier-sale-media img \{[^}]*object-fit: contain/)
  assert.match(tarjeta, /POR_PAGINA|buscarCatalogoVenta\(supabase, \{ texto, offset/, 'paginado')
  assert.match(tarjeta, /texto\.length < 2/, 'no consulta con menos de 2 caracteres')
})
