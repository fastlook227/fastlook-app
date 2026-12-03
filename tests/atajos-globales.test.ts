import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
import { accionDeTecla, accionDeUrl, atajoPermitido, destinoCobro } from '../utils/atajosGlobales.ts'

const pagina = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8')
const ahk = readFileSync(new URL('../atajos-windows/FastLookAtajos.ahk', import.meta.url), 'utf8')
const ini = readFileSync(new URL('../atajos-windows/FastLookAtajos.ini', import.meta.url), 'utf8')
const tecla = (key: string, code: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) =>
  ({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods })
const ctrlAlt = { ctrlKey: true, altKey: true }
const bloqueAtajo = pagina.slice(pagina.indexOf('const ejecutarAtajoRef'), pagina.indexOf('}, [sesionLista])'))

test('teclas internas del script F13–F16 llevan a cada pantalla, con o sin modificadores', () => {
  assert.deepEqual(['F13', 'F14', 'F15', 'F16'].map((k) => accionDeTecla(tecla(k, k))), ['venta', 'buscar', 'carrito', 'cobro'])
  assert.equal(accionDeTecla(tecla('F14', 'F14', ctrlAlt)), 'buscar')
})

test('Ctrl+Alt+V/B/C/Enter en el navegador, por tecla física (también AltGr en teclado latino)', () => {
  assert.equal(accionDeTecla(tecla('v', 'KeyV', ctrlAlt)), 'venta')
  assert.equal(accionDeTecla(tecla('b', 'KeyB', ctrlAlt)), 'buscar')
  assert.equal(accionDeTecla(tecla('c', 'KeyC', ctrlAlt)), 'carrito')
  assert.equal(accionDeTecla(tecla('Enter', 'Enter', ctrlAlt)), 'cobro')
  assert.equal(accionDeTecla(tecla('Enter', 'NumpadEnter', ctrlAlt)), 'cobro')
})

test('no secuestra teclas normales, Shift del dictado ni otras combinaciones', () => {
  for (const evento of [tecla('Enter', 'Enter'), tecla('v', 'KeyV'), tecla('c', 'KeyC', { ctrlKey: true }), tecla('Enter', 'Enter', { ctrlKey: true }),
    tecla('V', 'KeyV', { ...ctrlAlt, shiftKey: true }), tecla('Shift', 'ShiftLeft', { shiftKey: true }), tecla('n', 'KeyN', ctrlAlt), tecla('F12', 'F12')])
    assert.equal(accionDeTecla(evento), null, `${evento.code}`)
})

test('arranque en frío: sólo acciones conocidas en ?atajo=', () => {
  assert.equal(accionDeUrl('?atajo=buscar'), 'buscar')
  assert.equal(accionDeUrl('?x=1&atajo=cobro'), 'cobro')
  assert.equal(accionDeUrl('?atajo=finalizar'), null)
  assert.equal(accionDeUrl(''), null)
})

test('bloqueados durante cobro, captura de efectivo, ticket en pantalla o dictado', () => {
  const libre = { procesando: false, capturandoEfectivo: false, ticketEnPantalla: false, dictando: false }
  assert.equal(atajoPermitido(libre), true)
  for (const campo of Object.keys(libre)) assert.equal(atajoPermitido({ ...libre, [campo]: true }), false, campo)
})

test('cobro por atajo sólo abre la interfaz: captura de efectivo o carrito', () => {
  assert.equal(destinoCobro(false, true), 'captura-efectivo')
  assert.equal(destinoCobro(false, false), 'carrito')
  assert.equal(destinoCobro(true, true), 'carrito')
})

test('la página nunca cobra desde un atajo y consume la tecla antes que el carrito', () => {
  assert.ok(bloqueAtajo.length > 0)
  assert.doesNotMatch(bloqueAtajo, /finalizarVenta|solicitarFinalizarVenta|\.click\(|supabase|rpc\(/)
  assert.match(bloqueAtajo, /window\.addEventListener\('keydown', alPresionar, true\)/)
  assert.match(bloqueAtajo, /evento\.preventDefault\(\); evento\.stopImmediatePropagation\(\)\s+if \(!evento\.repeat\)/)
  assert.match(bloqueAtajo, /enterRetenido && evento\.key === 'Enter'/)
  assert.match(bloqueAtajo, /if \(!sesionLista\) return/)
  assert.match(bloqueAtajo, /\.fl-sale-pos \.fl-product-search input/)
  assert.match(bloqueAtajo, /searchParams\.delete\('atajo'\)/)
})

test('el atajo no toca carritos: sólo cambia de pantalla, abre el panel o la captura de efectivo', () => {
  assert.doesNotMatch(bloqueAtajo, /establecerEstadoVentas|agregarVentaPendiente|nuevaVentaPendiente|setMetodoPago|localStorage/)
})

test('el script sólo manda F13–F16, nunca letras ni Enter, y no usa credenciales ni red', () => {
  const envios = [...ahk.matchAll(/^\s*Send\s+(.+)$/gm)].map((m) => m[1].trim())
  assert.deepEqual(envios, ['teclaInterna'])
  assert.deepEqual([...ahk.matchAll(/"\{(F1[3-6])\}"/g)].map((m) => m[1]), ['F13', 'F14', 'F15', 'F16'])
  assert.doesNotMatch(ahk.replace(/^\s*;.*$/gm, ''), /token|password|contrase|supabase|Download|WinHttp/i)
  assert.match(ahk, /#SingleInstance Force/)
  assert.match(ahk, /WinRestore/)
  assert.match(ahk, /--app=/)
})

test('configuración por defecto: los cuatro atajos pedidos, desactivables y con excepciones', () => {
  for (const linea of ['Venta=^!v', 'Buscar=^!b', 'Carrito=^!c', 'Cobro=^!Enter', 'Activos=1', 'PasarEn=ahk_exe EXCEL.EXE, ahk_exe WINWORD.EXE'])
    assert.ok(ini.includes(linea), linea)
})
