'use client'

import { Inbox, RefreshCw, Send, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { formatearFechaHoraFastLook } from '@/utils/fechas'
import { bandejaCarritosCaja, cerrarCarritoCaja, type CarritoCajaPendiente, type EnvioPropio } from '@/utils/carritosCaja'

const INTERVALO_MS = 20000
const ESTADOS: Record<EnvioPropio['estado'], string> = { PENDIENTE: 'Esperando en caja', ACEPTADO: 'Aceptado', RECHAZADO: 'Rechazado', CANCELADO: 'Cancelado', CADUCADO: 'Caducado' }

/** Carritos enviados desde teléfonos. Consulta ligera cada 20 s sólo con la pestaña visible (y al volver a ella); avisa
 *  de los nuevos sin abrir nada ni tocar la venta en curso. Aceptar lo decide quien está en caja (onAceptar). */
export default function BandejaCarritosCaja({ usuarioId, bloqueado, onAceptar, onAviso }: {
  usuarioId: string
  bloqueado: boolean
  onAceptar: (carrito: CarritoCajaPendiente) => Promise<void>
  onAviso: (aviso: { tipo: 'ok' | 'error'; mensaje: string }) => void
}) {
  const [pendientes, setPendientes] = useState<CarritoCajaPendiente[]>([])
  const [envios, setEnvios] = useState<EnvioPropio[]>([])
  const [abierto, setAbierto] = useState(false)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [disponible, setDisponible] = useState(true)
  const [sinRed, setSinRed] = useState(false)
  const vistos = useRef<Set<string> | null>(null)
  const avisoRef = useRef(onAviso)
  useEffect(() => { avisoRef.current = onAviso }, [onAviso])

  const cargar = useCallback(async () => {
    try {
      const b = await bandejaCarritosCaja(supabase)
      setSinRed(false)
      const ajenos = b.pendientes.filter((c) => c.enviado_por !== usuarioId)
      if (vistos.current) {
        const nuevos = ajenos.filter((c) => !vistos.current!.has(c.id))
        if (nuevos.length) avisoRef.current({ tipo: 'ok', mensaje: nuevos.length === 1 ? `Carrito recibido de ${nuevos[0].enviado_por_nombre} (${nuevos[0].lineas.length} línea(s)). Ábrelo en «Carritos recibidos».` : `${nuevos.length} carritos recibidos. Ábrelos en «Carritos recibidos».` })
      }
      vistos.current = new Set(ajenos.map((c) => c.id))
      setPendientes(ajenos); setEnvios(b.mis_envios)
    } catch (e) {
      if ((e as { noInstalado?: boolean }).noInstalado) setDisponible(false)
      else setSinRed(true)  // sin red: se conserva lo último y se reintenta en el siguiente ciclo
    }
  }, [usuarioId])

  useEffect(() => {
    const ciclo = () => { if (document.visibilityState === 'visible') void cargar() }
    const t0 = window.setTimeout(ciclo, 0), intervalo = window.setInterval(ciclo, INTERVALO_MS)
    document.addEventListener('visibilitychange', ciclo); window.addEventListener('online', ciclo)
    return () => { window.clearTimeout(t0); window.clearInterval(intervalo); document.removeEventListener('visibilitychange', ciclo); window.removeEventListener('online', ciclo) }
  }, [cargar])

  const aceptar = async (c: CarritoCajaPendiente) => {
    if (ocupado || bloqueado) return
    setOcupado(c.id)
    try { await onAceptar(c); setAbierto(false) } catch (e) { onAviso({ tipo: 'error', mensaje: e instanceof Error ? e.message : 'No se pudo aceptar el carrito.' }) }
    finally { setOcupado(null); await cargar() }
  }
  const cerrar = async (id: string, accion: 'RECHAZAR' | 'CANCELAR') => {
    if (ocupado) return
    const motivo = accion === 'RECHAZAR' ? prompt('Motivo del rechazo (lo verá quien lo envió):')?.trim() : ''
    if (accion === 'RECHAZAR' && !motivo) return
    setOcupado(id)
    try { await cerrarCarritoCaja(supabase, id, accion, motivo || undefined); onAviso({ tipo: 'ok', mensaje: accion === 'RECHAZAR' ? 'Carrito rechazado.' : 'Envío cancelado.' }) }
    catch (e) { onAviso({ tipo: 'error', mensaje: e instanceof Error ? e.message : 'No se pudo actualizar el carrito.' }) }
    finally { setOcupado(null); await cargar() }
  }

  if (!disponible) return null
  const enCurso = envios.filter((e) => e.estado === 'PENDIENTE').length
  return <>
    <button type="button" className={`fl-cashbox-button${pendientes.length ? ' has-items' : ''}`} onClick={() => { setAbierto(true); void cargar() }} aria-label={`Carritos recibidos: ${pendientes.length}`}>
      <Inbox size={18} aria-hidden="true" /><span>Carritos recibidos</span>{pendientes.length > 0 && <b>{pendientes.length}</b>}{enCurso > 0 && <small>{enCurso} enviado(s)</small>}
    </button>
    {abierto && <div className="fl-cashbox-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setAbierto(false) }} onKeyDown={(e) => { if (e.key === 'Escape') setAbierto(false) }}>
      <section className="fl-cashbox" role="dialog" aria-modal="true" aria-labelledby="titulo-bandeja" tabIndex={-1} ref={(n) => n?.focus()}>
        <header><div><span>CAJA PRINCIPAL</span><h2 id="titulo-bandeja">Carritos recibidos</h2></div><button type="button" onClick={() => void cargar()} aria-label="Actualizar"><RefreshCw size={18} /></button><button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar"><X /></button></header>
        {sinRed && <p className="fl-cashbox-warning" role="status">Sin conexión: se muestran los últimos datos; se reintentará solo.</p>}
        <p className="fl-cashbox-help">Aceptar abre el carrito en una venta nueva: la venta que ya tienes abierta no cambia. Precio y existencias se revalidan y nada se cobra hasta que pulses Cobrar.</p>
        {pendientes.length === 0 ? <p className="fl-cashbox-empty">No hay carritos pendientes.</p> : <ul>{pendientes.map((c) => <li key={c.id}>
          <div><strong>{c.nombre}</strong><small>De {c.enviado_por_nombre} · {formatearFechaHoraFastLook(c.created_at)} · {c.lineas.reduce((s, l) => s + l.cantidad, 0)} pza(s) · ${Number(c.total_propuesto).toFixed(2)}</small>
            <ul className="fl-cashbox-lines">{c.lineas.map((l, i) => <li key={i}>{l.cantidad} × {l.nombre}{l.tipo === 'catalogo' ? ' (proveedor)' : ''} · ${Number(l.precio_unitario).toFixed(2)}</li>)}</ul></div>
          <div className="fl-cashbox-actions"><button type="button" className="is-primary" disabled={Boolean(ocupado) || bloqueado} onClick={() => void aceptar(c)}>{ocupado === c.id ? 'Abriendo…' : 'Aceptar'}</button><button type="button" disabled={Boolean(ocupado)} onClick={() => void cerrar(c.id, 'RECHAZAR')}>Rechazar</button></div>
        </li>)}</ul>}
        {envios.length > 0 && <><h3><Send size={15} /> Mis envíos (24 h)</h3><ul>{envios.map((e) => <li key={e.id} className={`is-${e.estado.toLowerCase()}`}>
          <div><strong>{e.nombre} · {ESTADOS[e.estado]}</strong><small>{formatearFechaHoraFastLook(e.created_at)} · {e.articulos} línea(s) · ${Number(e.total_propuesto).toFixed(2)}{e.atendido_por_nombre ? ` · por ${e.atendido_por_nombre}` : ''}{e.motivo ? ` · «${e.motivo}»` : ''}</small></div>
          {e.estado === 'PENDIENTE' && <div className="fl-cashbox-actions"><button type="button" disabled={Boolean(ocupado)} onClick={() => void cerrar(e.id, 'CANCELAR')}>Cancelar envío</button></div>}
        </li>)}</ul></>}
      </section>
    </div>}
  </>
}
