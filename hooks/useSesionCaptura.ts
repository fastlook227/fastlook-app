'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MetricasSesionCaptura, PendienteCaptura } from '@/utils/capturaRapida'

const CLAVE_SESION = 'fl-captura-sesion-v1'
const CLAVE_PENDIENTES = 'fl-captura-pendientes-v1'

interface EstadoSesion extends MetricasSesionCaptura {
  pendientes: PendienteCaptura[]
}

function crearSesionVacia(): EstadoSesion {
  return {
    inicioEnMs: Date.now(),
    revisadosIds: [],
    nuevosIds: [],
    pendientesIds: [],
    etiquetasIds: [],
    pendientes: [],
  }
}

function leerLocalStorage<T>(clave: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback
  try {
    const crudo = window.localStorage.getItem(clave)
    if (!crudo) return fallback
    const parseado = JSON.parse(crudo) as T
    return parseado ?? fallback
  } catch {
    return fallback
  }
}

function escribirLocalStorage(clave: string, valor: unknown): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(clave, JSON.stringify(valor))
  } catch {
    // Se tolera el error silenciosamente (localStorage lleno, modo privado, etc.).
  }
}

export interface UseSesionCapturaResult {
  inicioEnMs: number
  revisadosIds: readonly string[]
  nuevosIds: readonly string[]
  pendientesIds: readonly string[]
  etiquetasIds: readonly string[]
  pendientes: readonly PendienteCaptura[]
  marcarRevisado: (id: string) => void
  marcarNuevo: (id: string) => void
  alternarEtiqueta: (id: string) => void
  limpiarEtiquetas: () => void
  agregarPendiente: (codigo: string, observaciones?: string) => PendienteCaptura | null
  quitarPendiente: (id: string) => void
  reiniciarSesion: () => void
  purgarPendientes: () => void
}

export default function useSesionCaptura(): UseSesionCapturaResult {
  const [estado, setEstado] = useState<EstadoSesion>(crearSesionVacia)
  const hidratadoRef = useRef(false)
  const [hidratado, setHidratado] = useState(false)

  useEffect(() => {
    if (hidratadoRef.current) return
    hidratadoRef.current = true
    const sesionGuardada = leerLocalStorage<Partial<MetricasSesionCaptura> | null>(CLAVE_SESION, null)
    const pendientesGuardados = leerLocalStorage<PendienteCaptura[]>(CLAVE_PENDIENTES, [])
    setEstado(() => ({
      inicioEnMs: typeof sesionGuardada?.inicioEnMs === 'number' ? sesionGuardada.inicioEnMs : Date.now(),
      revisadosIds: Array.isArray(sesionGuardada?.revisadosIds) ? sesionGuardada!.revisadosIds! : [],
      nuevosIds: Array.isArray(sesionGuardada?.nuevosIds) ? sesionGuardada!.nuevosIds! : [],
      pendientesIds: Array.isArray(sesionGuardada?.pendientesIds) ? sesionGuardada!.pendientesIds! : [],
      etiquetasIds: Array.isArray(sesionGuardada?.etiquetasIds) ? sesionGuardada!.etiquetasIds! : [],
      pendientes: Array.isArray(pendientesGuardados) ? pendientesGuardados : [],
    }))
    setHidratado(true)
  }, [])

  useEffect(() => {
    if (!hidratado) return
    const { pendientes, ...metricas } = estado
    escribirLocalStorage(CLAVE_SESION, metricas)
    escribirLocalStorage(CLAVE_PENDIENTES, pendientes)
  }, [estado, hidratado])

  const marcarRevisado = useCallback((id: string) => {
    setEstado((actual) => (actual.revisadosIds.includes(id) ? actual : { ...actual, revisadosIds: [...actual.revisadosIds, id] }))
  }, [])

  const marcarNuevo = useCallback((id: string) => {
    setEstado((actual) => (actual.nuevosIds.includes(id) ? actual : { ...actual, nuevosIds: [...actual.nuevosIds, id] }))
  }, [])

  const alternarEtiqueta = useCallback((id: string) => {
    setEstado((actual) => {
      const etiquetas = actual.etiquetasIds.includes(id)
        ? actual.etiquetasIds.filter((etiqueta) => etiqueta !== id)
        : [...actual.etiquetasIds, id]
      return { ...actual, etiquetasIds: etiquetas }
    })
  }, [])

  const limpiarEtiquetas = useCallback(() => {
    setEstado((actual) => ({ ...actual, etiquetasIds: [] }))
  }, [])

  const agregarPendiente = useCallback((codigo: string, observaciones = ''): PendienteCaptura | null => {
    const codigoNormalizado = codigo.trim()
    if (!codigoNormalizado) return null
    let creado: PendienteCaptura | null = null
    setEstado((actual) => {
      const yaExiste = actual.pendientes.some((p) => p.codigoEscaneado === codigoNormalizado)
      if (yaExiste) {
        creado = actual.pendientes.find((p) => p.codigoEscaneado === codigoNormalizado) ?? null
        return actual
      }
      creado = {
        id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `pnd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        codigoEscaneado: codigoNormalizado,
        observaciones,
        createdAt: new Date().toISOString(),
      }
      return {
        ...actual,
        pendientes: [creado, ...actual.pendientes],
        pendientesIds: actual.pendientesIds.includes(creado.id) ? actual.pendientesIds : [...actual.pendientesIds, creado.id],
      }
    })
    return creado
  }, [])

  const quitarPendiente = useCallback((id: string) => {
    setEstado((actual) => ({
      ...actual,
      pendientes: actual.pendientes.filter((p) => p.id !== id),
      pendientesIds: actual.pendientesIds.filter((pid) => pid !== id),
    }))
  }, [])

  const reiniciarSesion = useCallback(() => {
    // Reiniciar sólo las métricas de la sesión y la selección de etiquetas; los pendientes NO se borran automáticamente.
    setEstado((actual) => ({
      inicioEnMs: Date.now(),
      revisadosIds: [],
      nuevosIds: [],
      pendientesIds: [],
      etiquetasIds: [],
      pendientes: actual.pendientes,
    }))
  }, [])

  const purgarPendientes = useCallback(() => {
    setEstado((actual) => ({ ...actual, pendientes: [], pendientesIds: [] }))
  }, [])

  return useMemo(
    () => ({
      inicioEnMs: estado.inicioEnMs,
      revisadosIds: estado.revisadosIds,
      nuevosIds: estado.nuevosIds,
      pendientesIds: estado.pendientesIds,
      etiquetasIds: estado.etiquetasIds,
      pendientes: estado.pendientes,
      marcarRevisado,
      marcarNuevo,
      alternarEtiqueta,
      limpiarEtiquetas,
      agregarPendiente,
      quitarPendiente,
      reiniciarSesion,
      purgarPendientes,
    }),
    [estado, marcarRevisado, marcarNuevo, alternarEtiqueta, limpiarEtiquetas, agregarPendiente, quitarPendiente, reiniciarSesion, purgarPendientes],
  )
}
