import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ResultadoBusquedaProducto } from '@/types/asistente'
import type { RolUsuario } from '@/types'

// FAST LOOK Vision V5.2 · capa de consulta del índice semántico de TEXTO.
// Espeja indiceVisual.ts. Si la migración fastlook_vision_indice_texto.sql no está aplicada,
// las RPCs devuelven PGRST202 y se señaliza claro para que el buscador caiga a determinista.

const RPC_FALTANTE = 'PGRST202'

export interface EstadoIndiceTexto {
  total_productos: number
  indexados: number
  pendientes: number
  ultima_actualizacion: string | null
}

export type ResultadoEstadoTexto =
  | { ok: true; estado: EstadoIndiceTexto }
  | { ok: false; motivo: 'no_instalado' | 'error'; mensaje: string }

export async function leerEstadoIndiceTexto(cliente: SupabaseClient): Promise<ResultadoEstadoTexto> {
  const { data, error } = await cliente.rpc('estado_indice_texto')
  if (error) {
    if (error.code === RPC_FALTANTE) return { ok: false, motivo: 'no_instalado', mensaje: 'Índice semántico de texto no instalado: aplica fastlook_vision_indice_texto.sql.' }
    return { ok: false, motivo: 'error', mensaje: `No fue posible leer el estado del índice de texto: ${error.message}` }
  }
  const d = data as Partial<EstadoIndiceTexto> | null
  return {
    ok: true,
    estado: {
      total_productos: Number(d?.total_productos ?? 0),
      indexados: Number(d?.indexados ?? 0),
      pendientes: Number(d?.pendientes ?? 0),
      ultima_actualizacion: d?.ultima_actualizacion ?? null,
    },
  }
}

interface FilaVecinoTexto {
  producto_id: string; nombre: string | null; codigo: string | null; codigo_barras: string | null
  precio: number | null; costo: number | null; stock: number | null
  ubicacion: string | null; proveedor: string | null; tipo: string | null
  imagen_url: string | null; imagen_thumbnail_url: string | null
  distancia: number
}

export type ResultadoBuscarTexto =
  | { ok: true; candidatos: ResultadoBusquedaProducto[] }
  | { ok: false; motivo: 'no_instalado' | 'sin_resultados' | 'error'; mensaje: string }

// Buscar vecinos semánticos por embedding del término normalizado.
// Umbral conservador: dist > 0.6 queda fuera (texto normalizado tras normalización ES).
// El refinador determinista aplicará después sus reglas de identidad para evitar falsos positivos.
export async function buscarPorEmbeddingTexto(
  cliente: SupabaseClient,
  embedding: number[],
  limite: number,
  rol: RolUsuario,
): Promise<ResultadoBuscarTexto> {
  const { data, error } = await cliente.rpc('buscar_vecinos_texto', { p_embedding: embedding, p_limite: Math.min(Math.max(limite, 1), 50) })
  if (error) {
    if (error.code === RPC_FALTANTE) return { ok: false, motivo: 'no_instalado', mensaje: 'Índice semántico de texto no instalado.' }
    return { ok: false, motivo: 'error', mensaje: `Búsqueda semántica falló: ${error.message}` }
  }
  const filas = (data as FilaVecinoTexto[] | null) || []
  if (filas.length === 0) return { ok: false, motivo: 'sin_resultados', mensaje: 'Sin coincidencias semánticas.' }

  const vivos = filas.filter((f) => f.distancia <= 0.6)
  if (vivos.length === 0) return { ok: false, motivo: 'sin_resultados', mensaje: 'Candidatos semánticos descartados por baja similitud.' }

  const candidatos: ResultadoBusquedaProducto[] = vivos.map((f) => ({
    producto: {
      id: f.producto_id,
      nombre: f.nombre || '',
      codigo: f.codigo || '',
      existencia: Number(f.stock || 0),
      precio: Number(f.precio || 0),
      ...(rol === 'Admin' ? { costo: Number(f.costo || 0) } : {}),
      ubicacion: f.ubicacion || '',
      proveedor: f.proveedor || '',
      categoria: f.tipo || '',
    },
    puntaje: Math.max(0, 1 - f.distancia / 2),
    motivoCoincidencia: `Coincidencia semántica (dist ${f.distancia.toFixed(3)})`,
  }))

  return { ok: true, candidatos }
}
