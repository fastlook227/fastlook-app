// Buscador unificado de Cascos: un solo buscador sobre disponibles y agotados, filtros de existencia y permisos por rol.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import type { Producto } from '../types/index.ts'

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
const { cascoAgotado, cascosVisibles, coincideBusquedaCasco, filtrarCascos } = await import('../utils/cascos.ts')

const casco = (id: string, nombre: string, stock: number | null, extra: Record<string, unknown> = {}) =>
  ({ id, codigo: `CAS-${id}`, nombre, tipo: 'CASCOS', precio: 800, costo: 400, stock, stock_minimo: 1, ubicacion: '', proveedor: '', imagen_url: '', talla: 'M', certificacion: 'DOT', archivado: false, ...extra }) as unknown as Producto
const PRODUCTOS: Producto[] = [
  casco('01', 'Casco Kov Stealth Negro Mate', 3, { talla: 'L', precio: 1200 }),
  casco('02', 'Casco Shaft Rojo Brillante', 0, { talla: 'M', precio: 900 }),
  casco('03', 'Casco Ich Blanco Perlado', 1, { talla: 'S', certificacion: 'ECE', precio: 900 }),
  casco('04', 'Casco Shaft Azul Mate', -1, { talla: 'XL' }),
  casco('05', 'Casco Viejo Archivado Rojo', 0, { archivado: true }),
  casco('06', 'Casco Archivado Con Piezas', 4, { archivado: true }),
  { ...casco('07', 'Visor para casco Rojo', 5), tipo: 'ACCESORIOS' },
]
const FILTRO = { busqueda: '', talla: '', certificacion: '', existencia: 'todos' as const }
const ids = (lista: { id: string }[]) => lista.map((c) => c.id)
const admin = cascosVisibles(PRODUCTOS, true), vendedor = cascosVisibles(PRODUCTOS, false)

test('Admin busca entre disponibles y agotados; nunca archivados ni otros productos', () => {
  assert.deepEqual(ids(admin).sort(), ['01', '02', '03', '04'])
  assert.deepEqual(ids(filtrarCascos(admin, { ...FILTRO, busqueda: 'shaft rojo' })), ['02'], 'un agotado aparece desde «Todos»')
  assert.deepEqual(ids(filtrarCascos(admin, { ...FILTRO, busqueda: 'stealth' })), ['01'], 'un disponible aparece desde «Todos»')
  assert.deepEqual(ids(filtrarCascos(admin, { ...FILTRO, busqueda: 'rojo' })), ['02'], 'ni el archivado ni el visor rojo')
})

test('Vendedor sólo ve disponibles aunque pida agotados', () => {
  assert.deepEqual(ids(vendedor).sort(), ['01', '03'])
  assert.deepEqual(ids(filtrarCascos(vendedor, { ...FILTRO, existencia: 'agotados' })), [])
})

test('filtros de existencia: todos, disponibles (>0) y agotados (0 o negativo)', () => {
  assert.deepEqual(ids(filtrarCascos(admin, { ...FILTRO, existencia: 'disponibles' })).sort(), ['01', '03'])
  assert.deepEqual(ids(filtrarCascos(admin, { ...FILTRO, existencia: 'agotados' })).sort(), ['02', '04'])
  assert.equal(filtrarCascos(admin, FILTRO).length, 4)
  assert.equal(cascoAgotado({ stock: null as unknown as number }), true)
})

test('búsqueda: mayúsculas, acentos, orden de palabras, código, talla y modelo', () => {
  const c = casco('09', 'Casco Ícaro Azúl Mate', 2, { codigo: 'FL-CAS-0009', talla: 'XL' })
  for (const termino of ['icaro azul', 'AZUL ícaro', 'mate azul icaro', 'fl-cas-0009', 'cas0009', 'xl', 'icaro xl', '  ICARO   '])
    assert.equal(coincideBusquedaCasco(c, termino), true, termino)
  for (const termino of ['icaro rojo', 'cas0008', 'xxl']) assert.equal(coincideBusquedaCasco(c, termino), false, termino)
  assert.deepEqual(ids(filtrarCascos(admin, { ...FILTRO, busqueda: 'CAS-02' })), ['02'], 'por código')
  assert.deepEqual(ids(filtrarCascos(admin, { ...FILTRO, talla: 'XL' })), ['04'], 'por talla')
  assert.deepEqual(ids(filtrarCascos(admin, { ...FILTRO, busqueda: 'shaft' })).sort(), ['02', '04'], 'por modelo')
})

test('al reponer, el casco cambia de grupo con sólo actualizar el producto', () => {
  const repuesto = PRODUCTOS.map((p) => p.id === '02' ? { ...p, stock: 5 } : p)
  assert.deepEqual(ids(filtrarCascos(cascosVisibles(repuesto, true), { ...FILTRO, existencia: 'agotados' })), ['04'])
  assert.ok(ids(filtrarCascos(cascosVisibles(repuesto, true), { ...FILTRO, existencia: 'disponibles' })).includes('02'))
})

test('orden: por precio y, a igual precio, disponibles primero', () => {
  assert.deepEqual(ids(filtrarCascos(admin, FILTRO)), ['04', '03', '02', '01'])
})

const catalogo = readFileSync(new URL('components/cascos/CatalogoCascos.tsx', RAIZ), 'utf8')
const filtros = readFileSync(new URL('components/cascos/FiltrosCascos.tsx', RAIZ), 'utf8')
const tarjeta = readFileSync(new URL('components/cascos/TarjetaCasco.tsx', RAIZ), 'utf8')
test('componente: un solo buscador y una sola lista; permisos y acciones intactos', () => {
  assert.equal((catalogo.match(/<FiltrosCascos/g) || []).length, 1)
  assert.equal(existsSync(new URL('components/cascos/CascosAgotados.tsx', RAIZ)), false, 'sin lista duplicada de agotados')
  assert.match(catalogo, /const verAgotados = rol === 'Admin'/)
  assert.match(catalogo, /existencia=\{verAgotados \? \{/, 'los filtros de existencia sólo para Admin')
  assert.match(catalogo, /existencia: verAgotados \? existencia : 'disponibles'/)
  assert.match(catalogo, /agotado=\{cascoAgotado\(casco\)\}/)
  assert.match(catalogo, /useListaProgresiva\(filtrados\)/, 'carga progresiva conservada')
  assert.match(catalogo, /cascosEncontrados|casco encontrado/)
  assert.match(catalogo, /operacion: 'REPONER'[\s\S]*onProductoActualizado\(resultado\.producto\)/, 'reponer actualiza el producto en el acto')
  assert.match(tarjeta, /\{!agotado && <button[^>]*>.*Vender/, 'un agotado no se vende')
  assert.match(tarjeta, /rol === 'Admin' && <div className="fl-helmet-more">[\s\S]*Reponer stock/, 'Reponer sólo Admin')
  assert.match(filtros, /aria-pressed/)
})
