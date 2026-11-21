import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from 'zod'

const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')
// Evalúa el esquema Registro EXACTO de la API (route.ts no puede exportarlo: Next sólo admite exportar los métodos HTTP).
const ruta = leer('app/api/catalogo-proveedores/route.ts')
const fuente = ruta.slice(ruta.indexOf('const UrlImagen'), ruta.indexOf('const Operacion'))
const { Registro } = new Function('z', `${fuente}; return { Registro }`)(z) as { Registro: z.ZodType }

const registro = (compatibilidades: string[]) => ({ codigoOriginal: 'ABR3-022', nombre: 'ABRAZADERA DE ACELERADOR', compatibilidades,
  escalas: [{ nivel: 'MAYOREO', descuentoPorcentaje: 0, costoEfectivo: 12.22 }] })

test('compatibilidad por elemento: hasta 4,000 caracteres se acepta íntegra; 4,001 se rechaza', () => {
  for (const largo of [160, 161, 546, 2302, 4000]) {
    const texto = '1 DSG125 2017 - 2018 '.repeat(300).slice(0, largo)
    const r = Registro.safeParse(registro([texto]))
    assert.ok(r.success, `${largo} caracteres`)
    assert.equal((r.data as { compatibilidades: string[] }).compatibilidades[0], texto, `${largo}: sin truncar ni reescribir`)
  }
  const r = Registro.safeParse(registro(['x'.repeat(4001)]))
  assert.ok(!r.success); assert.deepEqual(r.error.issues[0].path, ['compatibilidades', 0])
})

test('se conservan los demás límites: 200 elementos, nombre 300, marca 160', () => {
  assert.ok(Registro.safeParse(registro(Array(200).fill('X125'))).success)
  assert.ok(!Registro.safeParse(registro(Array(201).fill('X125'))).success)
  assert.ok(!Registro.safeParse({ ...registro([]), nombre: 'n'.repeat(301) }).success)
  assert.ok(!Registro.safeParse({ ...registro([]), marca: 'm'.repeat(161) }).success)
  assert.match(ruta, /registros: z\.array\(Registro\)\.min\(1\)\.max\(500\)/, 'lote máximo de 500 registros sin cambios')
})

test('tarjeta resume visualmente y el detalle muestra el texto completo', () => {
  const componente = leer('components/catalogo-proveedores/CatalogoProveedores.tsx'), css = leer('app/globals.css')
  assert.match(componente, /className="fl-supplier-compat">Compatible: \{producto\.compatibilidades\.slice\(0, 3\)\.join\(', '\)\}/)
  assert.match(componente, /fl-product-details-block"><dt>Compatibilidad<\/dt><dd>\{producto\.compatibilidades\.join\(', '\)\}<\/dd>/, 'detalle sin recorte')
  assert.match(componente, /Ver compatibilidad completa/)
  assert.match(css, /\.fl-supplier-copy > \.fl-supplier-compat \{[^}]*-webkit-line-clamp: 2/)
  assert.doesNotMatch(componente, /compatibilidades[^\n]*\.(slice|substring|substr)\(0, *\d{2,}/, 'nunca se recorta el texto en JavaScript')
})
