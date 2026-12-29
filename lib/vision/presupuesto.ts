import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'

// FAST LOOK Vision · presupuesto y rate-limit. SIEMPRE en Supabase vía RPC `registrar_vision_consumo`:
// atómico bajo lock, un único contador global entre instancias. Sin fallback silencioso a memoria:
// si la migración `fastlook_vision_consumo.sql` no está aplicada, la ruta debe rechazar la llamada.

export const USD_POR_LLAMADA = Number.parseFloat(process.env.OPENAI_VISION_USD_POR_LLAMADA || '0.003') || 0.003
export const TOPE_USD = Number.parseFloat(process.env.OPENAI_VISION_PRESUPUESTO_USD || '2') || 2
export const LIMITE_POR_HORA = Number.parseInt(process.env.OPENAI_VISION_LIMITE_HORA || '20', 10) || 20

export interface EstadoPresupuesto { gasto_usd: number; tope_usd: number; limite_hora: number; llamadas_hora: number; usd_por_llamada: number }

export type ResultadoRegistro =
  | { ok: true; estado: EstadoPresupuesto }
  | { ok: false; motivo: 'tope' | 'rate_limit' | 'no_instalado' | 'error'; mensaje: string; estado?: EstadoPresupuesto }

const CODIGO_FUNCION_FALTANTE = 'PGRST202'

function construirEstado(data: { gasto_usd?: number; tope_usd?: number; limite_hora?: number; llamadas_hora?: number } | null): EstadoPresupuesto {
  return {
    gasto_usd: Number(data?.gasto_usd ?? 0),
    tope_usd: Number(data?.tope_usd ?? TOPE_USD),
    limite_hora: Number(data?.limite_hora ?? LIMITE_POR_HORA),
    llamadas_hora: Number(data?.llamadas_hora ?? 0),
    usd_por_llamada: USD_POR_LLAMADA,
  }
}

export async function registrarConsumo(cliente: SupabaseClient, usuarioId: string, modelo: string): Promise<ResultadoRegistro> {
  const { data, error } = await cliente.rpc('registrar_vision_consumo', {
    p_usuario_id: usuarioId, p_usd: USD_POR_LLAMADA, p_modelo: modelo,
    p_tope_usd: TOPE_USD, p_limite_hora: LIMITE_POR_HORA,
  })
  if (error) {
    if (error.code === CODIGO_FUNCION_FALTANTE) return { ok: false, motivo: 'no_instalado', mensaje: 'La infraestructura de presupuesto IA no está instalada en la base de datos. Aplica la migración fastlook_vision_consumo.sql antes de habilitar las llamadas facturables.' }
    return { ok: false, motivo: 'error', mensaje: `No fue posible registrar el consumo: ${error.message}` }
  }
  const respuesta = data as { ok?: boolean; motivo?: 'tope' | 'rate_limit' } & Record<string, unknown>
  const estado = construirEstado(respuesta as never)
  if (!respuesta?.ok) {
    if (respuesta?.motivo === 'tope') return { ok: false, motivo: 'tope', mensaje: 'Presupuesto de pruebas IA agotado. Pide al administrador renovarlo.', estado }
    if (respuesta?.motivo === 'rate_limit') return { ok: false, motivo: 'rate_limit', mensaje: 'Alcanzaste el límite por hora de identificaciones con IA. Intenta más tarde.', estado }
    return { ok: false, motivo: 'error', mensaje: 'Registro de consumo rechazado por la base de datos.', estado }
  }
  return { ok: true, estado }
}

export async function leerEstado(cliente: SupabaseClient): Promise<EstadoPresupuesto | null> {
  const { data, error } = await cliente.rpc('estado_vision_consumo', { p_tope_usd: TOPE_USD, p_limite_hora: LIMITE_POR_HORA })
  if (error) return null
  return construirEstado(data as never)
}
