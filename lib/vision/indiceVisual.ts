import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import type { CandidatoVision, ConfianzaMatch } from '@/lib/vision/matching'
import type { RolUsuario } from '@/types'

// Capa de consulta del índice visual. No conoce al proveedor de embeddings: recibe un vector y pregunta a Supabase.
// Si la migración fastlook_vision_indice.sql no está aplicada, las RPCs devuelven PGRST202 y aquí se señaliza claro.

const RPC_FALTANTE = 'PGRST202'

export interface EstadoIndiceVisual {
  total_productos: number
  con_imagen: number
  indexados: number
  pendientes: number
  ultima_actualizacion: string | null
}

export type ResultadoEstado =
  | { ok: true; estado: EstadoIndiceVisual }
  | { ok: false; motivo: 'no_instalado' | 'error'; mensaje: string }

export async function leerEstadoIndice(cliente: SupabaseClient): Promise<ResultadoEstado> {
  const { data, error } = await cliente.rpc('estado_indice_visual')
  if (error) {
    if (error.code === RPC_FALTANTE) return { ok: false, motivo: 'no_instalado', mensaje: 'Índice visual no instalado: aplica fastlook_vision_indice.sql.' }
    return { ok: false, motivo: 'error', mensaje: `No fue posible leer el estado del índice: ${error.message}` }
  }
  const d = data as Partial<EstadoIndiceVisual> | null
  return {
    ok: true,
    estado: {
      total_productos: Number(d?.total_productos ?? 0),
      con_imagen: Number(d?.con_imagen ?? 0),
      indexados: Number(d?.indexados ?? 0),
      pendientes: Number(d?.pendientes ?? 0),
      ultima_actualizacion: d?.ultima_actualizacion ?? null,
    },
  }
}

interface FilaVecino {
  producto_id: string; nombre: string | null; codigo: string | null; codigo_barras: string | null
  precio: number | null; costo: number | null; stock: number | null
  ubicacion: string | null; proveedor: string | null; tipo: string | null
  imagen_url: string | null; imagen_thumbnail_url: string | null
  distancia: number
}

// Distancia coseno (0=idéntico, 2=opuesto) → confianza_match categórica. No invento porcentajes exactos.
function confianzaPorDistancia(d: number): ConfianzaMatch {
  if (d <= 0.15) return 'alta'
  if (d <= 0.35) return 'media'
  return 'baja'
}

export type ResultadoBuscar =
  | { ok: true; candidatos: CandidatoVision[] }
  | { ok: false; motivo: 'no_instalado' | 'sin_resultados' | 'error'; mensaje: string }

export async function buscarPorEmbedding(cliente: SupabaseClient, embedding: number[], limite: number, rol: RolUsuario): Promise<ResultadoBuscar> {
  const { data, error } = await cliente.rpc('buscar_vecinos_visuales', { p_embedding: embedding, p_limite: Math.min(Math.max(limite, 1), 50) })
  if (error) {
    if (error.code === RPC_FALTANTE) return { ok: false, motivo: 'no_instalado', mensaje: 'Índice visual no instalado.' }
    return { ok: false, motivo: 'error', mensaje: `Búsqueda visual falló: ${error.message}` }
  }
  const filas = (data as FilaVecino[] | null) || []
  if (filas.length === 0) return { ok: false, motivo: 'sin_resultados', mensaje: 'Sin coincidencias visuales en el índice.' }

  // Filtro conservador: distancia > 0.6 no es realmente parecido; fuera del resultado.
  // (La distancia coseno entre vectores normalizados queda en [0,2]; experiencia empírica con CLIP: <0.4 es parecido.)
  const vivos = filas.filter((f) => f.distancia <= 0.6)
  if (vivos.length === 0) return { ok: false, motivo: 'sin_resultados', mensaje: 'Candidatos del índice descartados por baja similitud.' }

  const candidatos: CandidatoVision[] = vivos.map((f) => ({
    producto: {
      id: f.producto_id, nombre: f.nombre || '', codigo: f.codigo || '',
      existencia: Number(f.stock || 0), precio: Number(f.precio || 0),
      ...(rol === 'Admin' ? { costo: Number(f.costo || 0) } : {}),
      ubicacion: f.ubicacion || '', proveedor: f.proveedor || '', categoria: f.tipo || '',
    },
    puntaje: Math.max(0, 1 - f.distancia / 2),
    motivoCoincidencia: `Similitud visual con foto del inventario (dist ${f.distancia.toFixed(3)})`,
    tipo: 'visual' as const,
    codigo_detonante: null,
    ambiguedad: false,
    imagen_url: f.imagen_thumbnail_url || f.imagen_url || null,
    confianza_match: confianzaPorDistancia(f.distancia),
  }))

  return { ok: true, candidatos }
}
