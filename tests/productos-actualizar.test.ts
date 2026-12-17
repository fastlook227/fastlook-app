import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const raiz = dirname(dirname(fileURLToPath(import.meta.url)))
const leer = (ruta: string) => readFileSync(resolve(raiz, ruta), 'utf8')

const paginaInventario = leer('app/page.tsx')
const hookLista = leer('hooks/useListaProgresiva.ts')
const modalPdf = leer('components/codigos-barras/SelectorPDFProductos.tsx')
const estilos = leer('app/globals.css')

test('useListaProgresiva expone expandirHasta que nunca baja el límite', () => {
  assert.match(hookLista, /expandirHasta: \(n: number\) => setLimite\(\(actual\) => Math\.max\(actual, n\)\)/)
})

test('app/page.tsx define el estado y el ref del botón Actualizar productos', () => {
  assert.match(paginaInventario, /const \[actualizandoProductos, setActualizandoProductos\] = useState\(false\)/)
  assert.match(paginaInventario, /const actualizandoProductosRef = useRef\(false\)/)
})

test('app/page.tsx define el handler actualizarProductosInventario que reutiliza fetchProductos(true)', () => {
  assert.match(paginaInventario, /const actualizarProductosInventario = async \(\) => \{/)
  assert.match(paginaInventario, /if \(actualizandoProductosRef\.current\) return/)
  assert.match(paginaInventario, /await fetchProductos\(true\)/)
  assert.match(paginaInventario, /listaInventario\.expandirHasta\(visiblesAntes\)/)
  assert.match(paginaInventario, /setNotificacionOperacion\(\{ tipo: 'ok', mensaje: 'Productos actualizados\.' \}\)/)
})

test('app/page.tsx renderiza el botón Actualizar productos para Admin y Vendedor, con icono giratorio y estados', () => {
  assert.match(paginaInventario, /<button type="button" className="fl-inventario-refresh" onClick=\{\(\) => void actualizarProductosInventario\(\)\} disabled=\{actualizandoProductos\}/)
  assert.match(paginaInventario, /className=\{actualizandoProductos \? 'fl-inventario-refresh-spinning' : undefined\}/)
  assert.match(paginaInventario, /actualizandoProductos \? 'Actualizando…' : 'Actualizar productos'/)
  // No debe estar envuelto en un gate exclusivo de Admin: se extrae un fragmento de la toolbar y se asegura la ausencia del condicional.
  const toolbar = paginaInventario.match(/<div className="fl-scanner-actions">[\s\S]*?<\/div>/)
  assert.ok(toolbar, 'toolbar fl-scanner-actions no encontrada')
  assert.doesNotMatch(toolbar![0], /usuarioRol === 'Admin' && <button[^>]*fl-inventario-refresh/)
})

test('SelectorPDFProductos agrupa los botones en una fila dedicada dentro del footer', () => {
  assert.match(modalPdf, /<footer className="fl-product-barcode-pdf-footer">/)
  assert.match(modalPdf, /<div className="fl-product-barcode-pdf-footer-info">/)
  assert.match(modalPdf, /<div className="fl-product-barcode-pdf-footer-acciones">/)
  const acciones = modalPdf.match(/fl-product-barcode-pdf-footer-acciones">[\s\S]*?<\/div>/)
  assert.ok(acciones, 'bloque de acciones del footer no encontrado')
  assert.match(acciones![0], /className="is-cancel"/)
  assert.match(acciones![0], /className="is-thermal"/)
  assert.match(acciones![0], /className="is-generate"/)
})

test('SelectorPDFProductos conserva los estados disabled y el contador de seleccionados', () => {
  assert.match(modalPdf, /className="is-thermal"[\s\S]*?disabled=\{generando \|\| !productosSeleccionados\.length\}/)
  assert.match(modalPdf, /Imprimir en térmica \(\{productosSeleccionados\.length\}\)/)
  assert.match(modalPdf, /className="is-generate"[\s\S]*?disabled=\{generando \|\| !productosSeleccionados\.length \|\| seleccionadosSinBarcode\.length > 0\}/)
  assert.match(modalPdf, /\{generando \? 'Generando PDF…' : 'Generar PDF'\}/)
})

test('globals.css define las reglas del nuevo footer agrupado', () => {
  assert.match(estilos, /\.fl-product-barcode-pdf-dialog > footer\.fl-product-barcode-pdf-footer \{ grid-template-columns: 1fr;/)
  assert.match(estilos, /\.fl-product-barcode-pdf-footer-acciones \{ display: flex; flex-wrap: wrap; justify-content: flex-end;/)
})

test('globals.css ordena los botones del footer en móvil con el PDF primero', () => {
  assert.match(estilos, /\.fl-product-barcode-pdf-footer-acciones \.is-generate \{ order: 1; \}/)
  assert.match(estilos, /\.fl-product-barcode-pdf-footer-acciones \.is-thermal \{ order: 2; \}/)
  assert.match(estilos, /\.fl-product-barcode-pdf-footer-acciones \.is-cancel \{ order: 3; \}/)
})

test('globals.css define el keyframe y la clase del spinner del botón Actualizar productos', () => {
  assert.match(estilos, /@keyframes fl-inventario-refresh-spin\{to\{transform:rotate\(360deg\)\}\}/)
  assert.match(estilos, /\.fl-inventario-refresh-spinning\{animation:fl-inventario-refresh-spin \.9s linear infinite\}/)
})
