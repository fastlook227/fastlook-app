// Contrato del boundary de Next (app/error.tsx): desde v16.3 la prop estable es `retry`; usar `unstable_retry` deja el botón «Recuperar panel» sin efecto.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const fuente = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')

test('«Recuperar panel»: app/error.tsx recibe la prop `retry` estable y la invoca al tocar el botón', () => {
  const error = fuente('app/error.tsx')
  // El prop debe llamarse `retry` (estable desde Next 16.3); el nombre anterior `unstable_retry` llega como undefined y hace que el botón no haga nada.
  assert.match(error, /\{ error, retry \}: \{ error: Error & \{ digest\?: string \}; retry: \(\) => void \}/)
  assert.match(error, /onClick=\{\(\) => retry\(\)\}/)
  assert.doesNotMatch(error, /unstable_retry/, 'el renombre completo evita que vuelva a aparecer la prop de v16.2')
})
