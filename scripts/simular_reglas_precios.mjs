// FAST LOOK · SIMULACIÓN de reglas de precio (chicotes y balatas de disco). No usa la red ni escribe en Supabase: sólo
// lee las vistas previas verificadas de los proveedores (costo del nivel comercial confirmado) y, opcionalmente, el JSON de
// consultas/exportar_candidatos_reglas_inventario.sql, y escribe un CSV + resumen para que el dueño apruebe antes de aplicar.
//   node scripts/simular_reglas_precios.mjs <carpeta-vistas-previas> <carpeta-salida> [--inventario candidatos.json] [--especiales codigos.txt]
// --especiales: un código por renglón (las balatas del producto especial de $45; nunca se infieren).
// Contiene costos: la salida debe quedar fuera del repositorio.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { clasificarRegla, margenSobreCosto, precioPorRegla } from '../utils/reglasPrecios.ts'
import { precioSugeridoProveedor } from '../utils/catalogoProveedores.ts'

const NIVEL = { REMO: 'LISTA', CEDIS: 'MAYOREO', AQUILA: '15%' }  // igual que el importador y armar_lotes_catalogo.py

/** Filas de simulación para una lista de artículos { origen, codigo, nombre, categoria, costo, precioActual, aprobado }. */
export function simular(articulos, especiales = new Set()) {
  const filas = []
  for (const a of articulos) {
    const c = clasificarRegla(a, especiales)
    if (!c) continue
    const regla = a.costo > 0 ? precioPorRegla(c.clase, a.costo) : null
    const margen = regla != null ? margenSobreCosto(regla, a.costo) : null
    const avisos = [c.revisar && 'REVISAR_CLASIFICACION', !(a.costo > 0) && 'SIN_COSTO', a.aprobado && 'PRECIO_APROBADO_NO_SE_TOCA',
      margen != null && margen < 30 && 'MARGEN_MENOR_30', regla != null && a.precioActual != null && regla < a.precioActual && 'BAJA_PRECIO'].filter(Boolean)
    filas.push({ origen: a.origen, codigo: a.codigo, nombre: a.nombre, categoria: a.categoria ?? '', clase: c.clase, evidencia: c.evidencia, costo: a.costo ?? null,
      precio_actual: a.precioActual ?? null, precio_regla: regla, diferencia: regla != null && a.precioActual != null ? Math.round((regla - a.precioActual) * 100) / 100 : null,
      margen_regla_pct: margen, aplicaria: regla != null && !a.aprobado && !c.revisar && regla !== a.precioActual, avisos: avisos.join(' ') })
  }
  return filas
}

const csv = (filas) => {
  const cols = ['origen', 'codigo', 'nombre', 'categoria', 'clase', 'evidencia', 'costo', 'precio_actual', 'precio_regla', 'diferencia', 'margen_regla_pct', 'aplicaria', 'avisos']
  const celda = (v) => v == null ? '' : /[",\n;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v)
  return '﻿' + [cols.join(','), ...filas.map((f) => cols.map((c) => celda(f[c])).join(','))].join('\r\n') + '\r\n'
}

function main() {
  const argv = process.argv.slice(2), [vistas, salida] = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'))
  const opcion = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null }
  if (!vistas || !salida) throw new Error('Uso: node scripts/simular_reglas_precios.mjs <carpeta-vistas-previas> <carpeta-salida> [--inventario candidatos.json] [--especiales codigos.txt]')
  const especiales = new Set((opcion('--especiales') ? readFileSync(opcion('--especiales'), 'utf8').split(/\r?\n/) : []).map((c) => c.trim().toUpperCase()).filter(Boolean))
  const articulos = []
  for (const [prov, nivel] of Object.entries(NIVEL)) {
    const ruta = join(vistas, `preview-${prov.toLowerCase()}.json`)
    if (!existsSync(ruta)) continue
    for (const r of JSON.parse(readFileSync(ruta, 'utf8')).registros) {
      if (r.ambiguo || r.revision?.length) continue  // nunca se publican: fuera de la simulación
      const costo = r.escalas?.find((e) => e.nivel === nivel)?.costoEfectivo ?? null
      articulos.push({ origen: prov, codigo: r.codigoOriginal, nombre: r.nombre, categoria: r.categoria, costo, precioActual: costo > 0 ? precioSugeridoProveedor(costo) : null, aprobado: false })
    }
  }
  if (opcion('--inventario')) {
    const candidatos = JSON.parse(readFileSync(opcion('--inventario'), 'utf8').replace(/^﻿/, ''))
    for (const p of Array.isArray(candidatos) ? candidatos : candidatos.candidatos ?? [])
      articulos.push({ origen: 'INVENTARIO', codigo: p.codigo, nombre: p.nombre, categoria: p.tipo, costo: p.costo == null ? null : Number(p.costo), precioActual: p.precio == null ? null : Number(p.precio), aprobado: Boolean(p.precio_aprobado) })
  }
  const filas = simular(articulos, especiales)
  mkdirSync(salida, { recursive: true })
  writeFileSync(join(salida, 'simulacion-reglas-precios.csv'), csv(filas))
  const resumen = {}
  for (const f of filas) {
    const k = `${f.origen} · ${f.clase} · ${f.evidencia}`
    resumen[k] ??= { articulos: 0, aplicaria: 0, revisar: 0, margenMenor30: 0, bajaPrecio: 0 }
    resumen[k].articulos++; if (f.aplicaria) resumen[k].aplicaria++; if (f.avisos.includes('REVISAR')) resumen[k].revisar++
    if (f.avisos.includes('MARGEN_MENOR_30')) resumen[k].margenMenor30++; if (f.avisos.includes('BAJA_PRECIO')) resumen[k].bajaPrecio++
  }
  writeFileSync(join(salida, 'simulacion-reglas-precios.resumen.json'), JSON.stringify({ fecha: new Date().toISOString(), especiales: [...especiales], resumen }, null, 2))
  console.table(resumen)
  console.log(`SIMULACIÓN: ${filas.length} artículo(s) clasificados; nada se aplicó. CSV: ${join(salida, 'simulacion-reglas-precios.csv')}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main()
