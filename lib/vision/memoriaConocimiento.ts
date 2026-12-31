import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'

// FAST LOOK AI V5.2 P3 · recuperación contextual del conocimiento aprobado.
// Lee de la RPC obtener_conocimiento_relacionado (SECURITY DEFINER en Supabase).
// Si la migración fastlook_ai_v52_memoria_contextual.sql no está aplicada → motivo 'no_instalado'.

const RPC_FALTANTE = 'PGRST202'

export type FuenteConocimiento = 'kikeadmin' | 'fabricante' | 'proveedor' | 'externa' | 'hipotesis_ia'

export interface EntradaConocimiento {
  id: string
  titulo: string
  descripcion_venta: string | null
  beneficios: string | null
  caracteristicas: string | null
  compatibilidades: string | null
  preguntas_frecuentes: string | null
  objeciones: string | null
  respuestas_recomendadas: string | null
  instrucciones_instalacion: string | null
  venta_cruzada: string | null
  advertencias: string | null
  fuente: FuenteConocimiento
  aprobado: boolean
  archivado: boolean
  categoria: string | null
  producto_id: string | null
  actualizado_at: string
}

export interface ConocimientoRelacionado {
  producto_id: string
  categoria: string | null
  directas: EntradaConocimiento[]
  por_categoria: EntradaConocimiento[]
  es_admin: boolean
}

export type ResultadoMemoria =
  | { ok: true; datos: ConocimientoRelacionado }
  | { ok: false; motivo: 'no_instalado' | 'error'; mensaje: string }

export async function obtenerConocimientoRelacionado(
  cliente: SupabaseClient,
  productoId: string,
): Promise<ResultadoMemoria> {
  const { data, error } = await cliente.rpc('obtener_conocimiento_relacionado', { p_producto_id: productoId })
  if (error) {
    if (error.code === RPC_FALTANTE) return { ok: false, motivo: 'no_instalado', mensaje: 'Memoria contextual no instalada: aplica fastlook_ai_v52_memoria_contextual.sql.' }
    return { ok: false, motivo: 'error', mensaje: `No fue posible leer el conocimiento: ${error.message}` }
  }
  const d = data as Partial<ConocimientoRelacionado> | null
  return {
    ok: true,
    datos: {
      producto_id: String(d?.producto_id ?? productoId),
      categoria: d?.categoria ?? null,
      directas: Array.isArray(d?.directas) ? (d.directas as EntradaConocimiento[]) : [],
      por_categoria: Array.isArray(d?.por_categoria) ? (d.por_categoria as EntradaConocimiento[]) : [],
      es_admin: Boolean(d?.es_admin ?? false),
    },
  }
}

// Serializa las entradas a un bloque de texto conciso para alimentar al modelo o mostrar al vendedor.
// Filtra campos vacíos y ordena por fuente (kikeadmin primero, hipótesis_ia al final).
const ORDEN_FUENTE: Record<FuenteConocimiento, number> = {
  kikeadmin: 0, fabricante: 1, proveedor: 2, externa: 3, hipotesis_ia: 4,
}

export function resumirConocimiento(datos: ConocimientoRelacionado, limiteCaracteres = 2000): string {
  const todas = [...datos.directas, ...datos.por_categoria]
    .filter((e) => e.aprobado && !e.archivado)
    .sort((a, b) => ORDEN_FUENTE[a.fuente] - ORDEN_FUENTE[b.fuente])
  if (todas.length === 0) return ''

  const bloques: string[] = []
  let total = 0
  for (const e of todas) {
    const campos: string[] = []
    if (e.descripcion_venta) campos.push(`Descripción: ${e.descripcion_venta}`)
    if (e.beneficios) campos.push(`Beneficios: ${e.beneficios}`)
    if (e.caracteristicas) campos.push(`Características: ${e.caracteristicas}`)
    if (e.compatibilidades) campos.push(`Compatibilidades: ${e.compatibilidades}`)
    if (e.preguntas_frecuentes) campos.push(`FAQ: ${e.preguntas_frecuentes}`)
    if (e.respuestas_recomendadas) campos.push(`Respuestas: ${e.respuestas_recomendadas}`)
    if (e.advertencias) campos.push(`Advertencias: ${e.advertencias}`)
    if (campos.length === 0) continue
    const bloque = `[${e.fuente}] ${e.titulo}\n${campos.join('\n')}`
    if (total + bloque.length > limiteCaracteres) break
    bloques.push(bloque)
    total += bloque.length
  }
  return bloques.join('\n---\n')
}
