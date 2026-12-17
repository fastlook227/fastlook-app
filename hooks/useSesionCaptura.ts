'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { BorradorRevisionCaptura, EstadoPendienteCaptura, PendienteCapturaV2 } from '@/types/capturaRapida'
import { migrarPendientesCaptura, type MetricasSesionCaptura } from '@/utils/capturaRapida'

const CLAVE_SESION = 'fl-captura-sesion-v1'
const CLAVE_PENDIENTES_V1 = 'fl-captura-pendientes-v1'
const CLAVE_PENDIENTES_V2 = 'fl-captura-pendientes-v2'

interface EstadoSesion extends MetricasSesionCaptura { pendientes: PendienteCapturaV2[] }
const vacio = (): EstadoSesion => ({ inicioEnMs: Date.now(), revisadosIds: [], nuevosIds: [], pendientesIds: [], etiquetasIds: [], pendientes: [] })

const leer = (clave: string): unknown => {
  if (typeof window === 'undefined') return null
  try { const valor = window.localStorage.getItem(clave); return valor ? JSON.parse(valor) : null } catch { return null }
}
const escribir = (clave: string, valor: unknown) => {
  if (typeof window === 'undefined') return
  try { window.localStorage.setItem(clave, JSON.stringify(valor)) } catch { /* localStorage puede no estar disponible */ }
}
const uuid = () => typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `pnd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

export interface UseSesionCapturaResult extends Omit<EstadoSesion, 'pendientes'> {
  pendientes: readonly PendienteCapturaV2[]
  marcarRevisado: (id: string) => void
  marcarNuevo: (id: string) => void
  alternarEtiqueta: (id: string) => void
  limpiarEtiquetas: () => void
  guardarPendiente: (borrador: BorradorRevisionCaptura, estado?: EstadoPendienteCaptura, errores?: string[]) => PendienteCapturaV2
  resolverPendiente: (id: string) => void
  reabrirPendiente: (id: string) => void
  quitarPendiente: (id: string) => void
  reiniciarSesion: () => void
  purgarPendientes: () => void
}

export default function useSesionCaptura(): UseSesionCapturaResult {
  const [estado, setEstado] = useState<EstadoSesion>(vacio)
  const [hidratado, setHidratado] = useState(false)
  const estadoRef = useRef(estado)
  useEffect(() => { estadoRef.current = estado }, [estado])

  useEffect(() => {
    const sesion = leer(CLAVE_SESION) as Partial<MetricasSesionCaptura> | null
    const v2 = leer(CLAVE_PENDIENTES_V2)
    const pendientes = migrarPendientesCaptura(v2 ?? leer(CLAVE_PENDIENTES_V1))
    // La hidratación ocurre una sola vez tras montar para no leer localStorage durante SSR.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEstado({
      inicioEnMs: typeof sesion?.inicioEnMs === 'number' ? sesion.inicioEnMs : Date.now(),
      revisadosIds: Array.isArray(sesion?.revisadosIds) ? sesion.revisadosIds : [],
      nuevosIds: Array.isArray(sesion?.nuevosIds) ? sesion.nuevosIds : [],
      pendientesIds: Array.isArray(sesion?.pendientesIds) ? sesion.pendientesIds : [],
      etiquetasIds: Array.isArray(sesion?.etiquetasIds) ? sesion.etiquetasIds : [],
      pendientes,
    })
    setHidratado(true)
  }, [])

  useEffect(() => {
    if (!hidratado) return
    const { pendientes, ...metricas } = estado
    escribir(CLAVE_SESION, metricas)
    escribir(CLAVE_PENDIENTES_V2, pendientes)
  }, [estado, hidratado])

  const marcar = useCallback((campo: 'revisadosIds' | 'nuevosIds', id: string) => setEstado((actual) => actual[campo].includes(id) ? actual : { ...actual, [campo]: [...actual[campo], id] }), [])
  const marcarRevisado = useCallback((id: string) => marcar('revisadosIds', id), [marcar])
  const marcarNuevo = useCallback((id: string) => marcar('nuevosIds', id), [marcar])
  const alternarEtiqueta = useCallback((id: string) => setEstado((actual) => ({ ...actual, etiquetasIds: actual.etiquetasIds.includes(id) ? actual.etiquetasIds.filter((valor) => valor !== id) : [...actual.etiquetasIds, id] })), [])
  const limpiarEtiquetas = useCallback(() => setEstado((actual) => ({ ...actual, etiquetasIds: [] })), [])

  const guardarPendiente = useCallback((borrador: BorradorRevisionCaptura, estadoPendiente: EstadoPendienteCaptura = 'PENDIENTE', errores: string[] = []) => {
    const ahora = new Date().toISOString()
    const existente = borrador.pendienteId ? estadoRef.current.pendientes.find((item) => item.id === borrador.pendienteId) : null
    const pendiente: PendienteCapturaV2 = {
      version: 2, id: existente?.id || uuid(), codigoEscaneado: borrador.codigoEscaneado, origen: borrador.origen,
      productoId: borrador.producto?.id || borrador.operacion.productoCreadoId, catalogoProductoId: borrador.catalogo?.id || null,
      original: structuredClone(borrador.original), propuesta: structuredClone(borrador.propuesta), motivos: [...borrador.motivos],
      observaciones: borrador.observaciones, estado: estadoPendiente, errores: [...errores], operacion: structuredClone(borrador.operacion),
      createdAt: existente?.createdAt || ahora, updatedAt: ahora, resolvedAt: estadoPendiente === 'RESUELTO' ? ahora : null,
    }
    setEstado((actual) => ({
      ...actual,
      pendientes: actual.pendientes.some((item) => item.id === pendiente.id) ? actual.pendientes.map((item) => item.id === pendiente.id ? pendiente : item) : [pendiente, ...actual.pendientes],
      pendientesIds: actual.pendientesIds.includes(pendiente.id) ? actual.pendientesIds : [...actual.pendientesIds, pendiente.id],
    }))
    return pendiente
  }, [])

  const cambiarEstado = useCallback((id: string, nuevo: EstadoPendienteCaptura) => setEstado((actual) => ({ ...actual, pendientes: actual.pendientes.map((item) => item.id === id ? { ...item, estado: nuevo, updatedAt: new Date().toISOString(), resolvedAt: nuevo === 'RESUELTO' ? new Date().toISOString() : null } : item) })), [])
  const resolverPendiente = useCallback((id: string) => cambiarEstado(id, 'RESUELTO'), [cambiarEstado])
  const reabrirPendiente = useCallback((id: string) => cambiarEstado(id, 'PENDIENTE'), [cambiarEstado])
  const quitarPendiente = useCallback((id: string) => setEstado((actual) => ({ ...actual, pendientes: actual.pendientes.filter((item) => item.id !== id), pendientesIds: actual.pendientesIds.filter((valor) => valor !== id) })), [])
  const reiniciarSesion = useCallback(() => setEstado((actual) => ({ ...actual, inicioEnMs: Date.now(), revisadosIds: [], nuevosIds: [], pendientesIds: [], etiquetasIds: [] })), [])
  const purgarPendientes = useCallback(() => setEstado((actual) => ({ ...actual, pendientes: [], pendientesIds: [] })), [])

  return { ...estado, marcarRevisado, marcarNuevo, alternarEtiqueta, limpiarEtiquetas, guardarPendiente, resolverPendiente, reabrirPendiente, quitarPendiente, reiniciarSesion, purgarPendientes }
}
