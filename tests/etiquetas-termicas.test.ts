import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { construirEtiquetas, elegirCodigoEtiqueta, esEAN13Valido } from '../utils/etiquetasTermicas.ts'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { esEAN13Valido as esEAN13ValidoBridge } from '../fastlook-pos-bridge/src/etiquetas.ts'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { crearMapaClaves } from '../utils/codigoBarras.ts'

const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')

test('elección del código: guardado primero (EAN-13 válido o exacto en Code 128); si no, la clave; nunca uno inventado', () => {
  assert.deepEqual(elegirCodigoEtiqueta({ codigo: 'FL-0001', codigo_barras: '7501234567893' }), { ok: true, codigo: { simbologia: 'EAN13', valor: '7501234567893' }, origen: 'codigo_barras' })
  assert.deepEqual(elegirCodigoEtiqueta({ codigo: 'FL-0001', codigo_barras: '7501234567890' }), { ok: true, codigo: { simbologia: 'CODE128', valor: '7501234567890' }, origen: 'codigo_barras' }, 'EAN con control inválido no se corrige')
  assert.deepEqual(elegirCodigoEtiqueta({ codigo: 'REM2214', codigo_barras: null }), { ok: true, codigo: { simbologia: 'CODE128', valor: 'REM2214' }, origen: 'clave' })
  assert.deepEqual(elegirCodigoEtiqueta({ codigo: ' K10 ', codigo_barras: '   ' }).ok && elegirCodigoEtiqueta({ codigo: ' K10 ', codigo_barras: '   ' }), { ok: true, codigo: { simbologia: 'CODE128', valor: 'K10' }, origen: 'clave' })
  const conÑ = elegirCodigoEtiqueta({ codigo: 'FL-0002', codigo_barras: 'PIÑÓN-14' })
  assert.ok(conÑ.ok && conÑ.origen === 'clave' && /no caben en Code 128/.test(conÑ.aviso ?? ''), 'barras con Ñ: se usa la clave y se avisa')
  assert.deepEqual(elegirCodigoEtiqueta({ codigo: 'CAMPAÑA', codigo_barras: null }), { ok: false, motivo: 'Sin código de barras ni clave imprimible (Code 128 no admite acentos ni Ñ).' })
  assert.match((elegirCodigoEtiqueta({ codigo: 'FCAZ-12W-AMBL-001-EXTRA', codigo_barras: null }) as { aviso?: string }).aviso ?? '', /Código largo/)
})

test('EAN-13: la app y el Bridge usan exactamente la misma validación', () => {
  for (const v of ['7501234567893', '7501234567890', '2000000000015', '0000000000000', '123', 'ABCDEFGHIJKLM', '75012345678933']) assert.equal(esEAN13Valido(v), esEAN13ValidoBridge(v), v)
})

test('construir etiquetas: copias 1–50, precio opcional redondeado, omitidos con motivo', () => {
  const r = construirEtiquetas([
    { producto: { codigo: 'REM2214', codigo_barras: null, nombre: 'BALATA', precio: 60 }, copias: 3 },
    { producto: { codigo: 'FL-0001', codigo_barras: '7501234567893', nombre: 'ACEITE', precio: 110.005 }, copias: 99 },
    { producto: { codigo: 'CAMPAÑA', codigo_barras: null, nombre: 'GORRA', precio: 150 }, copias: 1 },
  ], true)
  assert.deepEqual(r.etiquetas.map((e: { copias: number; precio: number | null }) => [e.copias, e.precio]), [[3, 60], [50, 110.01]])
  assert.deepEqual(r.omitidos, [{ nombre: 'GORRA', motivo: 'Sin código de barras ni clave imprimible (Code 128 no admite acentos ni Ñ).' }])
  assert.equal(r.totalCopias, 53)
  assert.deepEqual(construirEtiquetas([{ producto: { codigo: 'K10', nombre: 'X', precio: 5 }, copias: 1 }], false).etiquetas[0].precio, null)
})

test('escáner: la etiqueta con la clave encuentra el producto (barras primero, luego clave exacta)', () => {
  const mapa = crearMapaClaves([{ id: 'a', codigo: ' rem2214 ' }, { id: 'b', codigo: 'FL-0001' }, { id: 'c', codigo: '' }])
  assert.equal(mapa.get('REM2214')?.id, 'a'); assert.equal(mapa.get('FL-0001')?.id, 'b'); assert.equal(mapa.size, 2)
  assert.match(leer('app/page.tsx'), /productosPorCodigoBarras\.get\(normalizado\) \?\? productosPorClave\.get\(normalizarCodigoProducto\(normalizado\)\)/)
})

test('imprimir sólo desde la computadora con impresora; nunca cajón, ventas ni movimientos', () => {
  const pagina = leer('app/page.tsx'), dialogo = leer('components/codigos-barras/DialogoEtiquetasTermicas.tsx'), servicio = leer('lib/pos/servicioPOS.ts')
  assert.match(pagina, /\{esDesktopPOS && etiquetasProductos && <DialogoEtiquetasTermicas/, 'en teléfonos no se monta')
  assert.match(pagina, /onImprimirEtiqueta=\{esDesktopPOS \? /); assert.match(pagina, /onImprimirTermica=\{esDesktopPOS \? setEtiquetasProductos : undefined\}/)
  assert.match(pagina, /\{esDesktopPOS && <button type="button" className="fl-label-print-button"/)
  assert.doesNotMatch(dialogo, /abrirCajon\(|supabase\.|from '@\/lib\/supabase'|procesar_venta|movimientos_inventario|\.rpc\(/, 'sólo habla con el Bridge local')
  assert.match(servicio, /imprimirEtiquetas: \(etiquetas, modo\) => solicitar<[^>]+>\('\/labels'/)
  assert.match(dialogo, /servicioPOSLocal\.obtenerEstado\(\)/, 'comprueba la impresora antes de enviar')
})
