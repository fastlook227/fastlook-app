import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'

// FAST LOOK AI V5.2 · presupuesto persistente separado del pool visual.
// Usa patrón reserve → confirm/release contra public.ai_v52_consumo:
//   reservar  → antes de hacer la llamada facturable (devuelve reserva_id si hay cupo)
//   confirmar → después del éxito, con el costo real
//   liberar   → si la llamada falló, devuelve el cupo
//
// Tope por default: $5 USD/mes. Configurable con PRESUPUESTO_V52_USD_MENSUAL.
// Si la migración fastlook_ai_v52_consumo.sql no está aplicada → motivo 'no_instalado'.

export const TOPE_MENSUAL_USD = Number.parseFloat(process.env.PRESUPUESTO_V52_USD_MENSUAL || '5') || 5

const CODIGO_FUNCION_FALTANTE = 'PGRST202'

export type PoolV52 = 'embeddings_texto' | 'chat' | 'cse' | 'otro'

export interface EstadoV52 {
  tope_mensual_usd: number
  gasto_confirmado_usd: number
  reservado_pendiente_usd: number
  disponible_usd: number
  por_pool: Record<string, number>
  mes_inicio: string
}

export type ResultadoReserva =
  | { ok: true; reserva_id: string; gasto_mes_usd: number }
  | { ok: false; motivo: 'tope' | 'no_instalado' | 'error'; mensaje: string; gasto_mes_usd?: number }

export async function reservar(
  cliente: SupabaseClient,
  pool: PoolV52,
  usdEstimado: number,
  modelo: string,
): Promise<ResultadoReserva> {
  const { data, error } = await cliente.rpc('reservar_ai_v52', {
    p_pool: pool, p_usd: usdEstimado, p_modelo: modelo, p_tope_mensual_usd: TOPE_MENSUAL_USD,
  })
  if (error) {
    if (error.code === CODIGO_FUNCION_FALTANTE) return { ok: false, motivo: 'no_instalado', mensaje: 'Presupuesto V5.2 no instalado: aplica fastlook_ai_v52_consumo.sql.' }
    return { ok: false, motivo: 'error', mensaje: `No fue posible reservar presupuesto: ${error.message}` }
  }
  const r = data as { ok?: boolean; motivo?: string; reserva_id?: string; gasto_mes_usd?: number }
  if (!r?.ok) {
    if (r?.motivo === 'tope') return { ok: false, motivo: 'tope', mensaje: 'Presupuesto V5.2 agotado para este mes.', gasto_mes_usd: Number(r?.gasto_mes_usd ?? 0) }
    return { ok: false, motivo: 'error', mensaje: 'Reserva rechazada por la base de datos.' }
  }
  return { ok: true, reserva_id: String(r.reserva_id), gasto_mes_usd: Number(r.gasto_mes_usd ?? 0) }
}

export async function confirmar(cliente: SupabaseClient, reservaId: string, usdReal: number): Promise<void> {
  const { error } = await cliente.rpc('confirmar_ai_v52', { p_reserva_id: reservaId, p_usd_real: usdReal })
  if (error) {
    // No propagar: la confirmación ocurre después del éxito; si falla, se dejará la fila como "reservado".
    // Esto cuenta contra el tope sin corresponder a gasto real, pero es un error visible en el panel.
    console.warn('V5.2 confirmar reserva falló:', error.message)
  }
}

export async function liberar(cliente: SupabaseClient, reservaId: string): Promise<void> {
  const { error } = await cliente.rpc('liberar_ai_v52', { p_reserva_id: reservaId })
  if (error) console.warn('V5.2 liberar reserva falló:', error.message)
}

export type ResultadoEstado =
  | { ok: true; estado: EstadoV52 }
  | { ok: false; motivo: 'no_instalado' | 'error'; mensaje: string }

export async function leerEstado(cliente: SupabaseClient): Promise<ResultadoEstado> {
  const { data, error } = await cliente.rpc('estado_ai_v52', { p_tope_mensual_usd: TOPE_MENSUAL_USD })
  if (error) {
    if (error.code === CODIGO_FUNCION_FALTANTE) return { ok: false, motivo: 'no_instalado', mensaje: 'Presupuesto V5.2 no instalado.' }
    return { ok: false, motivo: 'error', mensaje: `No fue posible leer el estado: ${error.message}` }
  }
  const d = data as Partial<EstadoV52> | null
  return {
    ok: true,
    estado: {
      tope_mensual_usd: Number(d?.tope_mensual_usd ?? TOPE_MENSUAL_USD),
      gasto_confirmado_usd: Number(d?.gasto_confirmado_usd ?? 0),
      reservado_pendiente_usd: Number(d?.reservado_pendiente_usd ?? 0),
      disponible_usd: Number(d?.disponible_usd ?? TOPE_MENSUAL_USD),
      por_pool: (d?.por_pool as Record<string, number>) || {},
      mes_inicio: String(d?.mes_inicio ?? ''),
    },
  }
}

// Tarifas verificadas por operación. Para re-indexado completo puede llamarse con lote=100.
// text-embedding-3-small: $0.02 / 1M tokens. ~400 tokens por producto en el texto representativo.
export function estimarCostoIndexadoTexto(cantidadProductos: number): number {
  const tokensEstimados = cantidadProductos * 400
  return (tokensEstimados / 1_000_000) * 0.02
}

// Para consultas conversacionales (una query ~20 tokens entrada).
export function estimarCostoEmbeddingConsulta(): number {
  return (20 / 1_000_000) * 0.02
}
