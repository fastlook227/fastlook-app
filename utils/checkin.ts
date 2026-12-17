import type { CalculoJornada, CalculoJornadaConPausas, EmpleadoCheckIn, JornadaCheckIn, PausaCheckIn, TrabajoMecanico } from '@/types/checkin'

export const TARIFA_NORMAL_CENTAVOS = 3500
export const TARIFA_EXTRA_CENTAVOS = 4500
export const LIMITE_NORMAL_MINUTOS = 8 * 60
export const PREFIJO_QR_CHECKIN = 'FASTLOOK-CHECKIN:'
export const PORCENTAJE_COMISION_INICIAL = 60

export function calcularComisionManoObra(importe: number, porcentaje = PORCENTAJE_COMISION_INICIAL) {
  if (!Number.isFinite(importe) || importe < 0) throw new Error('El importe de mano de obra no puede ser negativo.')
  if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) throw new Error('El porcentaje debe estar entre 0 y 100.')
  return Math.round(importe * porcentaje) / 100
}

export function totalPagoEstimado(salarioHoras: number, comisionesPendientes: number) {
  return Math.round((salarioHoras + comisionesPendientes) * 100) / 100
}

export function resumirNominaEmpleado(jornadas: JornadaCheckIn[], trabajos: TrabajoMecanico[], ahora = new Date()) {
  let minutosNormales = 0; let minutosExtra = 0; let minutosPausados = 0; let pagoNormalCentavos = 0; let pagoExtraCentavos = 0
  for (const jornada of jornadas) {
    const fin = jornada.salida || finSeguroJornadaAbierta(jornada.entrada, ahora)
    const tarifaN = Number(jornada.tarifa_normal) * 100
    const tarifaE = Number(jornada.tarifa_extra) * 100
    const limite = Number(jornada.limite_horas_normales) * 60
    const conPausas = jornada.pausas && jornada.pausas.length > 0
      ? calcularJornadaConPausas(jornada.entrada, fin, jornada.pausas, tarifaN, tarifaE, limite, ahora)
      : null
    const calculo: CalculoJornada = conPausas ?? calcularJornada(jornada.entrada, fin, tarifaN, tarifaE, limite)
    minutosNormales += calculo.minutosNormales; minutosExtra += calculo.minutosExtra
    if (conPausas) minutosPausados += conPausas.minutosPausados
    pagoNormalCentavos += calculo.pagoNormalCentavos; pagoExtraCentavos += calculo.pagoExtraCentavos
  }
  const comisionesPendientes = trabajos.filter((t) => t.estado === 'Pendiente').reduce((suma, t) => suma + Number(t.comision), 0)
  const comisionesPagadas = trabajos.filter((t) => t.estado === 'Pagada').reduce((suma, t) => suma + Number(t.comision), 0)
  const comisionesCanceladas = trabajos.filter((t) => t.estado === 'Cancelada').reduce((suma, t) => suma + Number(t.comision), 0)
  const salarioCentavos = pagoNormalCentavos + pagoExtraCentavos
  return { minutosNormales, minutosExtra, minutosPausados, pagoNormalCentavos, pagoExtraCentavos, salarioCentavos, comisionesPendientes, comisionesPagadas, comisionesCanceladas, totalEstimado: salarioCentavos / 100 + comisionesPendientes }
}

export function calcularJornada(
  entrada: string | Date,
  salida: string | Date,
  tarifaNormalCentavos = TARIFA_NORMAL_CENTAVOS,
  tarifaExtraCentavos = TARIFA_EXTRA_CENTAVOS,
  limiteNormalMinutos = LIMITE_NORMAL_MINUTOS,
): CalculoJornada {
  const inicio = entrada instanceof Date ? entrada.getTime() : new Date(entrada).getTime()
  const fin = salida instanceof Date ? salida.getTime() : new Date(salida).getTime()
  if (!Number.isFinite(inicio) || !Number.isFinite(fin) || fin < inicio) throw new Error('Rango de jornada inválido.')
  const totalSegundos = Math.floor((fin - inicio) / 1000)
  const minutosTrabajados = totalSegundos / 60
  const minutosNormales = Math.min(minutosTrabajados, limiteNormalMinutos)
  const minutosExtra = Math.max(minutosTrabajados - limiteNormalMinutos, 0)
  const pagoNormalCentavos = Math.round((minutosNormales * tarifaNormalCentavos) / 60)
  const pagoExtraCentavos = Math.round((minutosExtra * tarifaExtraCentavos) / 60)
  return { totalSegundos, minutosTrabajados, minutosNormales, minutosExtra, pagoNormalCentavos, pagoExtraCentavos, pagoTotalCentavos: pagoNormalCentavos + pagoExtraCentavos }
}

export const crearContenidoQrCheckIn = (usuarioId: string) => `${PREFIJO_QR_CHECKIN}${usuarioId.toLowerCase()}`

export function resolverQrCheckIn(valor: string) {
  const patron = /^FASTLOOK-CHECKIN:([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i
  return valor.trim().match(patron)?.[1]?.toLowerCase() ?? null
}

export type AccionCheckIn = 'entrada' | 'salida'

export function finSeguroJornadaAbierta(entrada: string, ahora: Date) {
  const inicio = new Date(entrada).getTime()
  return Number.isFinite(inicio) && ahora.getTime() < inicio ? new Date(inicio) : ahora
}

export function validarPanelCheckIn(valor: unknown): EmpleadoCheckIn[] {
  if (!Array.isArray(valor)) throw new Error('El servidor devolvió un panel de asistencia inválido.')
  return valor.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('El servidor devolvió un empleado inválido.')
    const empleado = item as Record<string, unknown>
    if (typeof empleado.id !== 'string' || typeof empleado.nombre !== 'string' || typeof empleado.rol !== 'string' || typeof empleado.activo !== 'boolean') throw new Error('El servidor devolvió datos incompletos de un empleado.')
    if (empleado.jornada === null) return empleado as unknown as EmpleadoCheckIn
    if (!empleado.jornada || typeof empleado.jornada !== 'object') throw new Error('El servidor devolvió una jornada inválida.')
    const jornada = empleado.jornada as Record<string, unknown>
    const entrada = typeof jornada.entrada === 'string' ? Date.parse(jornada.entrada) : Number.NaN
    const salida = jornada.salida === null ? null : typeof jornada.salida === 'string' ? Date.parse(jornada.salida) : Number.NaN
    const numeros = [jornada.tarifa_normal, jornada.tarifa_extra, jornada.limite_horas_normales].map(Number)
    if (typeof jornada.id !== 'string' || typeof jornada.fecha !== 'string' || !Number.isFinite(entrada) || (salida !== null && (!Number.isFinite(salida) || salida < entrada)) || numeros.some((numero) => !Number.isFinite(numero)) || numeros[0] < 0 || numeros[1] < 0 || numeros[2] <= 0) throw new Error('El servidor devolvió datos incompletos de una jornada.')
    return { ...empleado, jornada: { ...jornada, tarifa_normal: numeros[0], tarifa_extra: numeros[1], limite_horas_normales: numeros[2] } } as unknown as EmpleadoCheckIn
  })
}

export function operacionConfirmada(accion: AccionCheckIn, empleado: EmpleadoCheckIn | undefined) {
  if (!empleado?.jornada) return false
  return accion === 'entrada' ? !empleado.jornada.es_anterior : empleado.jornada.salida !== null
}

export function mensajeErrorCheckIn(error: unknown) {
  const detalle = error && typeof error === 'object' && 'message' in error ? String(error.message) : error instanceof Error ? error.message : ''
  if (/JORNADA_ABIERTA_EXISTENTE|asistencias_una_abierta_por_usuario_uidx/i.test(detalle)) return 'Ya existe una jornada abierta para este empleado. Revísala en el panel antes de continuar.'
  if (/23505|duplicate key|jornada registrada hoy|salida ya fue registrada/i.test(detalle)) return 'La asistencia ya estaba registrada. Se comprobó el estado actual para evitar duplicarla.'
  if (/42501|administrador activo|sesi[oó]n autenticada|JWT/i.test(detalle)) return 'Tu sesión no tiene permiso para operar Check In. Vuelve a iniciar sesión con una cuenta administradora activa.'
  if (/Failed to fetch|NetworkError|fetch/i.test(detalle)) return 'No se pudo confirmar la respuesta del servidor. Se comprobará el estado real antes de permitir otro intento.'
  return detalle || 'No fue posible completar la operación de asistencia.'
}

export function accionDisponible(jornada: JornadaCheckIn | null): AccionCheckIn | null {
  if (!jornada) return 'entrada'
  return jornada.salida ? null : 'salida'
}

export function resumirPausas(pausas: PausaCheckIn[] | undefined, ahora: Date) {
  if (!pausas || pausas.length === 0) return { minutosPausados: 0, pausaActiva: null as PausaCheckIn | null }
  let segundos = 0
  let pausaActiva: PausaCheckIn | null = null
  for (const pausa of pausas) {
    const inicio = new Date(pausa.inicio).getTime()
    if (!Number.isFinite(inicio)) continue
    if (pausa.fin) {
      const fin = new Date(pausa.fin).getTime()
      if (!Number.isFinite(fin) || fin < inicio) continue
      segundos += Math.floor((fin - inicio) / 1000)
    } else {
      pausaActiva = pausa
      const fin = finSeguroJornadaAbierta(pausa.inicio, ahora).getTime()
      segundos += Math.max(0, Math.floor((fin - inicio) / 1000))
    }
  }
  return { minutosPausados: segundos / 60, pausaActiva }
}

export function calcularJornadaConPausas(
  entrada: string | Date,
  salida: string | Date,
  pausas: PausaCheckIn[] | undefined,
  tarifaNormalCentavos = TARIFA_NORMAL_CENTAVOS,
  tarifaExtraCentavos = TARIFA_EXTRA_CENTAVOS,
  limiteNormalMinutos = LIMITE_NORMAL_MINUTOS,
  ahora: Date = salida instanceof Date ? salida : new Date(salida),
): CalculoJornadaConPausas {
  const bruto = calcularJornada(entrada, salida, tarifaNormalCentavos, tarifaExtraCentavos, limiteNormalMinutos)
  const { minutosPausados } = resumirPausas(pausas, ahora)
  const minutosEfectivos = Math.max(0, bruto.minutosTrabajados - minutosPausados)
  const minutosNormales = Math.min(minutosEfectivos, limiteNormalMinutos)
  const minutosExtra = Math.max(minutosEfectivos - limiteNormalMinutos, 0)
  const pagoNormalCentavos = Math.round((minutosNormales * tarifaNormalCentavos) / 60)
  const pagoExtraCentavos = Math.round((minutosExtra * tarifaExtraCentavos) / 60)
  return {
    totalSegundos: bruto.totalSegundos,
    minutosTrabajados: bruto.minutosTrabajados,
    minutosBrutos: bruto.minutosTrabajados,
    minutosPausados,
    minutosEfectivos,
    minutosNormales,
    minutosExtra,
    pagoNormalCentavos,
    pagoExtraCentavos,
    pagoTotalCentavos: pagoNormalCentavos + pagoExtraCentavos,
  }
}

export function resumirPanelCheckIn(empleados: EmpleadoCheckIn[], ahora = new Date()) {
  let normales = 0
  let extras = 0
  let pago = 0
  let trabajando = 0
  let cerradas = 0
  for (const empleado of empleados) {
    if (!empleado.jornada) continue
    if (empleado.jornada.es_anterior && !empleado.jornada.salida) continue
    if (empleado.jornada.salida) cerradas += 1
    else trabajando += 1
    const fin = empleado.jornada.salida || finSeguroJornadaAbierta(empleado.jornada.entrada, ahora)
    const calculo = calcularJornada(empleado.jornada.entrada, fin, empleado.jornada.tarifa_normal * 100, empleado.jornada.tarifa_extra * 100, empleado.jornada.limite_horas_normales * 60)
    normales += calculo.minutosNormales
    extras += calculo.minutosExtra
    pago += calculo.pagoTotalCentavos
  }
  return { registrados: trabajando + cerradas, trabajando, cerradas, minutosNormales: normales, minutosExtra: extras, pagoCentavos: pago }
}
