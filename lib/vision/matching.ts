import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { buscarProductos } from '@/lib/asistente/buscadorProductos'
import type { ProductoAsistente, ResultadoBusquedaProducto } from '@/types/asistente'
import type { RolUsuario } from '@/types'
import type { ObservacionVision } from '@/lib/vision/identificar'

// Jerarquía de coincidencias para FAST LOOK Vision:
//   1. Código de barras exacto      (puntaje 1.00, tipo 'codigo_barras_exacto')
//   2. Código interno FAST LOOK     (puntaje 0.95, tipo 'codigo_interno_exacto')
//   3. Ambigüedad: el mismo string coincide con codigo_barras de A y codigo de B (productos distintos) → ambos marcados 'ambiguo', puntaje 0.90, requiere confirmación visual.
//   4. Coincidencia textual del asistente (puntaje del asistente, tipo 'textual') — SÓLO por nombre, código o categoría;
//      se descartan coincidencias cuyo único punto de contacto sea la ubicación o el proveedor, porque dónde esté o
//      quién surta una pieza no identifica qué pieza es.
// No se incluyen 'parecido' como fallback: mejor devolver menos candidatos que llenar la lista con irrelevantes.
// No modifica ni crea productos; solo clasifica lo existente.

const CAMPOS_IGNORADOS_PARA_IDENTIDAD = /ubicaci[oó]n|proveedor/i

export type TipoCoincidenciaVision = 'codigo_barras_exacto' | 'codigo_interno_exacto' | 'ambiguo' | 'textual' | 'visual' | 'parecido'

export interface CandidatoVision extends ResultadoBusquedaProducto {
  tipo: TipoCoincidenciaVision
  codigo_detonante: string | null
  ambiguedad: boolean
  imagen_url?: string | null
  comentario_visual?: string | null
}

interface ProductoFila {
  id: string; nombre: string | null; codigo: string | null; codigo_barras: string | null
  precio: number | null; costo: number | null; stock: number | null
  ubicacion: string | null; proveedor: string | null; tipo: string | null
  imagen_url?: string | null
}

function presentar(fila: ProductoFila, rol: RolUsuario): ProductoAsistente {
  return {
    id: fila.id, nombre: fila.nombre || '', codigo: fila.codigo || '',
    existencia: Number(fila.stock || 0), precio: Number(fila.precio || 0),
    ...(rol === 'Admin' ? { costo: Number(fila.costo || 0) } : {}),
    ubicacion: fila.ubicacion || '', proveedor: fila.proveedor || '', categoria: fila.tipo || '',
  }
}

function anotarImagen(fila: ProductoFila): { imagen_url: string | null } { return { imagen_url: fila.imagen_url || null } }

// Acepta sólo códigos en un alfabeto seguro; cualquier otro carácter se descarta antes de armar el filtro PostgREST.
const CODIGO_SEGURO = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{1,63}$/

function codigosRelevantes(observacion: ObservacionVision, pistas: { codigos?: string[] }): string[] {
  const vistos = new Set<string>()
  const salida: string[] = []
  for (const bruto of [observacion.codigo_impreso, observacion.referencia, ...(pistas.codigos || [])]) {
    const normalizado = (bruto || '').trim()
    if (!normalizado || !CODIGO_SEGURO.test(normalizado)) continue
    const clave = normalizado.toUpperCase()
    if (vistos.has(clave)) continue
    vistos.add(clave); salida.push(normalizado)
  }
  return salida.slice(0, 6)
}

export async function candidatosPorObservacion(args: {
  cliente: SupabaseClient
  observacion: ObservacionVision
  pistas: { codigos?: string[]; texto?: string }
  rol: RolUsuario
}): Promise<{ candidatos: CandidatoVision[]; termino_textual_usado: string | null; ambiguo: boolean }> {
  const { cliente, observacion, pistas, rol } = args
  const codigos = codigosRelevantes(observacion, pistas)
  const codigosNormalizados = codigos.map((c) => c.toUpperCase())

  const candidatos: CandidatoVision[] = []
  let ambiguoGlobal = false

  if (codigos.length > 0) {
    const listaComillada = codigosNormalizados.map((c) => `"${c}"`).join(',')
    const { data, error } = await cliente
      .from('productos')
      .select('id,nombre,codigo,codigo_barras,precio,costo,stock,ubicacion,proveedor,tipo,imagen_url,archivado')
      .not('archivado', 'eq', true)
      .or(`codigo.in.(${listaComillada}),codigo_barras.in.(${listaComillada})`)
    if (error) throw new Error(`No fue posible consultar productos: ${error.message}`)
    const filas = (data as ProductoFila[] | null) || []

    for (const codigo of codigos) {
      const clave = codigo.toUpperCase()
      const porBarras = filas.find((p) => (p.codigo_barras || '').toUpperCase() === clave)
      const porCodigo = filas.find((p) => (p.codigo || '').toUpperCase() === clave)
      if (porBarras && porCodigo && porBarras.id !== porCodigo.id) {
        ambiguoGlobal = true
        for (const fila of [porBarras, porCodigo]) {
          if (candidatos.some((c) => c.producto.id === fila.id)) continue
          candidatos.push({ producto: presentar(fila, rol), puntaje: 0.9, motivoCoincidencia: `Ambigüedad: «${codigo}» es código de barras de uno y código interno de otro`, tipo: 'ambiguo', codigo_detonante: codigo, ambiguedad: true, ...anotarImagen(fila) })
        }
        continue
      }
      if (porBarras) {
        if (!candidatos.some((c) => c.producto.id === porBarras.id)) candidatos.push({ producto: presentar(porBarras, rol), puntaje: 1, motivoCoincidencia: `Código de barras exacto «${codigo}»`, tipo: 'codigo_barras_exacto', codigo_detonante: codigo, ambiguedad: false, ...anotarImagen(porBarras) })
      } else if (porCodigo) {
        if (!candidatos.some((c) => c.producto.id === porCodigo.id)) candidatos.push({ producto: presentar(porCodigo, rol), puntaje: 0.95, motivoCoincidencia: `Código interno FAST LOOK exacto «${codigo}»`, tipo: 'codigo_interno_exacto', codigo_detonante: codigo, ambiguedad: false, ...anotarImagen(porCodigo) })
      }
    }
  }

  let terminoTextual: string | null = null
  if (candidatos.length < 5) {
    const partesTexto = [observacion.marca, observacion.modelo, ...observacion.terminos_busqueda].filter((p): p is string => !!p && p.length > 0)
    terminoTextual = partesTexto.join(' ').trim() || null
    if (terminoTextual) {
      const { coincidencias } = await buscarProductos(terminoTextual, rol, cliente)
      for (const extra of coincidencias) {
        if (CAMPOS_IGNORADOS_PARA_IDENTIDAD.test(extra.motivoCoincidencia || '')) continue
        if (extra.puntaje < 0.62) continue
        if (candidatos.some((c) => c.producto.id === extra.producto.id)) continue
        candidatos.push({ ...extra, tipo: 'textual', codigo_detonante: null, ambiguedad: false, imagen_url: null })
        if (candidatos.length >= 5) break
      }
    }
  }

  // Hidrata imagen_url de los candidatos textuales con una única consulta adicional, para habilitar comparación visual.
  const faltaImagen = candidatos.filter((c) => c.imagen_url === null || c.imagen_url === undefined).map((c) => c.producto.id)
  if (faltaImagen.length > 0) {
    const { data } = await cliente.from('productos').select('id,imagen_url').in('id', faltaImagen)
    const mapa = new Map((data as Array<{ id: string; imagen_url: string | null }> | null)?.map((f) => [f.id, f.imagen_url]) || [])
    for (const c of candidatos) if (mapa.has(c.producto.id)) c.imagen_url = mapa.get(c.producto.id) || null
  }

  return { candidatos: candidatos.slice(0, 5), termino_textual_usado: terminoTextual, ambiguo: ambiguoGlobal }
}
