'use client'

import { AlertTriangle, ChevronDown, ChevronUp, PauseCircle, PlayCircle, RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ConfirmarAccionCheckin from '@/components/checkin/ConfirmarAccionCheckin'
import TrabajosMecanicos from '@/components/checkin/TrabajosMecanicos'
import { supabase } from '@/lib/supabase'
import type { EmpleadoCheckIn, JornadaCheckIn, PanelNominaCheckIn, PausaCheckIn } from '@/types/checkin'
import { accionDisponible, finSeguroJornadaAbierta, mensajeErrorCheckIn, operacionConfirmada, resumirNominaEmpleado, resumirPausas, type AccionCheckIn } from '@/utils/checkin'
import { formatearFechaHoraFastLook } from '@/utils/fechas'

type AccionAmpliada = AccionCheckIn | 'pausa' | 'reanudar' | 'reanudar-salida'
type Confirmacion = { empleado: EmpleadoCheckIn; accion: AccionAmpliada }

const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date())
const dinero = (valor: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(valor)
const horas = (minutos: number) => `${Math.floor(minutos / 60)}h ${Math.floor(minutos % 60)}min`
const horaMx = (fecha: Date) => new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit' }).format(fecha)

function jornadaValida(jornada: unknown): jornada is JornadaCheckIn {
  if (!jornada || typeof jornada !== 'object') return false
  const j = jornada as Record<string, unknown>
  return typeof j.id === 'string' && typeof j.fecha === 'string' && typeof j.entrada === 'string' && Number.isFinite(Date.parse(j.entrada)) && (j.salida === null || typeof j.salida === 'string') && Number(j.tarifa_normal) >= 0 && Number(j.tarifa_extra) >= 0 && Number(j.limite_horas_normales) > 0
}

function validarPanel(valor: unknown): PanelNominaCheckIn {
  if (!valor || typeof valor !== 'object') throw new Error('El servidor devolvió una nómina inválida.')
  const panel = valor as PanelNominaCheckIn
  if (!['administrador', 'empleado'].includes(panel.modo) || !Array.isArray(panel.empleados)) throw new Error('El servidor devolvió una nómina incompleta.')
  panel.empleados.forEach((e) => {
    if (!e || typeof e.id !== 'string' || typeof e.nombre !== 'string' || !Array.isArray(e.jornadas) || !Array.isArray(e.trabajos) || (e.jornada !== null && !jornadaValida(e.jornada)) || !e.jornadas.every(jornadaValida)) throw new Error('El servidor devolvió datos inválidos de un trabajador.')
  })
  return panel
}

const pausaActivaDe = (jornada: JornadaCheckIn | null | undefined): PausaCheckIn | null => jornada?.pausas?.find((p) => p.fin === null) ?? null

export default function CheckInNomina() {
  const [panel, setPanel] = useState<PanelNominaCheckIn | null>(null)
  const [desde, setDesde] = useState(hoy); const [hasta, setHasta] = useState(hoy)
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set())
  const [error, setError] = useState(''); const [cargando, setCargando] = useState(true); const [guardando, setGuardando] = useState(false)
  const [ahora, setAhora] = useState(new Date()); const [incierta, setIncierta] = useState<{ empleadoId: string; accion: AccionCheckIn } | null>(null)
  const [corrigiendo, setCorrigiendo] = useState<EmpleadoCheckIn | null>(null); const [salida, setSalida] = useState(''); const [motivo, setMotivo] = useState('')
  const [confirmacion, setConfirmacion] = useState<Confirmacion | null>(null); const [motivoPausa, setMotivoPausa] = useState('')
  const bloqueo = useRef(false)

  const cargar = useCallback(async (silencioso = false) => {
    if (!silencioso) setCargando(true)
    try {
      const { data, error: errorRpc } = await supabase.rpc('obtener_nomina_checkin', { p_desde: desde, p_hasta: hasta })
      if (errorRpc) throw errorRpc
      const siguiente = validarPanel(data)
      setPanel(siguiente); setIncierta(null); setAhora(new Date()); if (!silencioso) setError('')
      return siguiente
    } catch (e) { setError(mensajeErrorCheckIn(e)); return null } finally { setCargando(false) }
  }, [desde, hasta])

  useEffect(() => { void cargar() }, [cargar])
  useEffect(() => { const id = window.setInterval(() => setAhora(new Date()), 30_000); return () => window.clearInterval(id) }, [])

  const totales = useMemo(() => (panel?.empleados || []).map((empleado) => ({ empleado, resumen: resumirNominaEmpleado(empleado.jornadas || [], empleado.trabajos || [], ahora) })), [panel, ahora])
  const general = useMemo(() => totales.reduce((r, x) => ({ salario: r.salario + x.resumen.salarioCentavos / 100, pausas: r.pausas + x.resumen.minutosPausados, comisiones: r.comisiones + x.resumen.comisionesPendientes, total: r.total + x.resumen.totalEstimado }), { salario: 0, pausas: 0, comisiones: 0, total: 0 }), [totales])
  const esAdmin = panel?.modo === 'administrador'

  const registrar = async (empleado: EmpleadoCheckIn, accion: AccionCheckIn) => {
    if (bloqueo.current) return
    bloqueo.current = true; setGuardando(true); setError('')
    try {
      const funcion = accion === 'entrada' ? 'registrar_entrada_empleado' : 'registrar_salida_empleado'
      const { error: errorRpc } = await supabase.rpc(funcion, { p_usuario_id: empleado.id })
      if (errorRpc) throw errorRpc
      if (!await cargar(true)) { setIncierta({ empleadoId: empleado.id, accion }); setError('La operación pudo completarse. Comprueba el estado antes de reintentar.') }
    } catch (e) {
      const siguiente = await cargar(true); const actual = siguiente?.empleados.find((x) => x.id === empleado.id)
      if (!siguiente) { setIncierta({ empleadoId: empleado.id, accion }); setError(`${mensajeErrorCheckIn(e)} Comprueba el estado antes de reintentar.`) }
      else if (operacionConfirmada(accion, actual)) setError(`La ${accion} sí quedó registrada; no se enviará un duplicado.`)
      else setError(mensajeErrorCheckIn(e))
    } finally { bloqueo.current = false; setGuardando(false) }
  }

  const confirmar = async () => {
    if (!confirmacion || bloqueo.current) return
    const { empleado, accion } = confirmacion; const motivoLimpio = motivoPausa.trim()
    bloqueo.current = true; setGuardando(true); setError('')
    try {
      if (accion === 'entrada' || accion === 'salida') {
        setConfirmacion(null); setMotivoPausa(''); bloqueo.current = false; setGuardando(false)
        return void registrar(empleado, accion)
      }
      if (accion === 'pausa') {
        const { error: e } = await supabase.rpc('iniciar_pausa_empleado', { p_usuario_id: empleado.id, p_motivo: motivoLimpio || null })
        if (e) throw e
      } else if (accion === 'reanudar') {
        const { error: e } = await supabase.rpc('terminar_pausa_empleado', { p_usuario_id: empleado.id })
        if (e) throw e
      } else if (accion === 'reanudar-salida') {
        const { error: e1 } = await supabase.rpc('terminar_pausa_empleado', { p_usuario_id: empleado.id })
        if (e1) throw e1
        const { error: e2 } = await supabase.rpc('registrar_salida_empleado', { p_usuario_id: empleado.id })
        if (e2) throw e2
      }
      setConfirmacion(null); setMotivoPausa(''); await cargar(true)
    } catch (e) { setError(mensajeErrorCheckIn(e)); await cargar(true) } finally { bloqueo.current = false; setGuardando(false) }
  }

  const cerrarAnterior = async () => {
    if (!corrigiendo?.jornada || bloqueo.current) return
    const fechaSalida = new Date(salida)
    if (!Number.isFinite(fechaSalida.getTime()) || !motivo.trim()) return setError('Indica la salida real y el motivo de la corrección.')
    bloqueo.current = true; setGuardando(true)
    try {
      const { error: e } = await supabase.rpc('cerrar_jornada_abierta_admin', { p_asistencia_id: corrigiendo.jornada.id, p_salida: fechaSalida.toISOString(), p_motivo: motivo.trim() })
      if (e) throw e
      setCorrigiendo(null); setSalida(''); setMotivo(''); await cargar(true)
    } catch (e) { setError(mensajeErrorCheckIn(e)) } finally { bloqueo.current = false; setGuardando(false) }
  }

  const detalleConfirmacion = (c: Confirmacion) => {
    const j = c.empleado.jornada; const pausa = pausaActivaDe(j); const inicioPausa = pausa ? new Date(pausa.inicio) : null
    if (c.accion === 'entrada') return `${c.empleado.nombre} · ${horaMx(ahora)}. Registraré la entrada a esta hora.`
    if (c.accion === 'salida') return `${c.empleado.nombre} · entrada ${j ? formatearFechaHoraFastLook(j.entrada) : ''} · salida ${horaMx(ahora)}.`
    if (c.accion === 'pausa') return `${c.empleado.nombre} · pausando a las ${horaMx(ahora)} (no remunerada).`
    if (c.accion === 'reanudar') return `${c.empleado.nombre} · reanudando a las ${horaMx(ahora)}${inicioPausa ? ` tras ${horas((ahora.getTime() - inicioPausa.getTime()) / 60000)} en pausa` : ''}.`
    return `${c.empleado.nombre} · reanudaré la pausa y registraré la salida a las ${horaMx(ahora)}. Esta acción cerrará tu jornada.`
  }

  const confirmarTexto = (accion: AccionAmpliada) => accion === 'entrada' ? 'Confirmar entrada' : accion === 'salida' ? 'Confirmar salida' : accion === 'pausa' ? 'Pausar jornada' : accion === 'reanudar' ? 'Reanudar jornada' : 'Reanudar y registrar salida'
  const tituloConfirmacion = (accion: AccionAmpliada) => accion === 'entrada' ? 'Confirmar entrada' : accion === 'salida' ? 'Confirmar salida' : accion === 'pausa' ? 'Pausar jornada' : accion === 'reanudar' ? 'Reanudar jornada' : 'Reanudar y registrar salida'

  return <section className="fl-checkin-page">
    <header className="fl-checkin-hero"><div><span>{panel?.modo === 'administrador' ? 'NÓMINA GENERAL · KIKEADMIN' : 'MI ASISTENCIA'}</span><h1>CHECK IN</h1><p>{panel?.modo === 'administrador' ? 'Personal, jornadas y comisiones por trabajador.' : 'Tu jornada y total estimado del periodo.'}</p></div><button type="button" onClick={() => void cargar()} disabled={cargando}><RefreshCw className={cargando ? 'is-spinning' : ''} />Actualizar</button></header>
    <div className="fl-mechanics-filters"><label>Desde<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label><label>Hasta<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label></div>
    {error && <div className="fl-checkin-error" role="alert">{error}<button type="button" onClick={() => setError('')}><X /></button></div>}
    {panel?.modo === 'administrador' && <div className="fl-checkin-summary"><article><strong>{panel.empleados.length}</strong><span>Trabajadores</span></article><article><strong>{dinero(general.salario)}</strong><span>Salario por horas</span></article><article><strong>{horas(general.pausas)}</strong><span>Total pausas del periodo</span></article><article><strong>{dinero(general.comisiones)}</strong><span>Comisiones pendientes</span></article><article className="is-money"><strong>{dinero(general.total)}</strong><span>Total estimado pendiente</span></article></div>}
    {cargando ? <p className="fl-checkin-empty">Cargando nómina…</p> : <div className="fl-payroll-employees">{totales.map(({ empleado, resumen }) => {
      const abierto = panel?.modo === 'empleado' || abiertos.has(empleado.id); const accion = accionDisponible(empleado.jornada); const jornada = empleado.jornada; const trabajando = Boolean(jornada && !jornada.salida && !jornada.es_anterior)
      const pausaActiva = trabajando ? pausaActivaDe(jornada) : null
      const resumenPausaHoy = resumirPausas(jornada?.pausas, ahora); const minutosEfectivosHoy = Math.max(0, resumen.minutosNormales + resumen.minutosExtra)
      return <article className="fl-payroll-card" key={empleado.id}><button className="fl-payroll-card-head" type="button" onClick={() => setAbiertos((actual) => { const n = new Set(actual); n.has(empleado.id) ? n.delete(empleado.id) : n.add(empleado.id); return n })}><span><strong>{empleado.nombre}</strong><small>{pausaActiva ? 'EN PAUSA' : trabajando ? 'TRABAJANDO' : jornada?.es_anterior ? 'JORNADA ANTERIOR ABIERTA' : 'FUERA DE JORNADA'}</small></span><span><b>{horas(resumen.minutosNormales)}</b><small>normales</small></span><span><b>{horas(resumen.minutosExtra)}</b><small>extra</small></span><span><b>{horas(resumen.minutosPausados)}</b><small>pausas</small></span><span><b>{dinero(resumen.totalEstimado)}</b><small>estimado pendiente</small></span>{abierto ? <ChevronUp /> : <ChevronDown />}</button>
        {abierto && <div className="fl-payroll-card-body"><div className="fl-checkin-summary"><article><strong>{dinero(resumen.pagoNormalCentavos / 100)}</strong><span>Sueldo normal</span></article><article><strong>{dinero(resumen.pagoExtraCentavos / 100)}</strong><span>Sueldo extra</span></article><article><strong>{horas(resumen.minutosPausados)}</strong><span>Pausas</span></article><article className="fl-checkin-resumen-efectivas"><strong>{horas(minutosEfectivosHoy)}</strong><span>Horas efectivas pagadas</span></article><article><strong>{dinero(resumen.comisionesPendientes)}</strong><span>Comisiones pendientes</span></article><article><strong>{dinero(resumen.comisionesPagadas)}</strong><span>Comisiones pagadas</span></article></div>
          <div className="fl-payroll-actions">{jornada?.es_anterior && !jornada.salida ? esAdmin ? <button type="button" className="is-warning" onClick={() => setCorrigiendo(empleado)}>Revisar y cerrar jornada anterior</button> : <p><AlertTriangle />Solicita a KIKEADMIN cerrar la jornada anterior.</p> : <>
            {accion === 'entrada' && <button type="button" className="is-primary" disabled={guardando || Boolean(incierta)} onClick={() => { setMotivoPausa(''); setConfirmacion({ empleado, accion: 'entrada' }) }}>Registrar entrada</button>}
            {accion === 'salida' && !pausaActiva && <button type="button" className="is-primary" disabled={guardando || Boolean(incierta)} onClick={() => { setMotivoPausa(''); setConfirmacion({ empleado, accion: 'salida' }) }}>Registrar salida</button>}
            {trabajando && !pausaActiva && <button type="button" className="fl-checkin-pausa-btn" disabled={guardando || Boolean(incierta)} onClick={() => { setMotivoPausa(''); setConfirmacion({ empleado, accion: 'pausa' }) }}><PauseCircle />Pausar jornada</button>}
            {pausaActiva && <>
              <button type="button" className="is-primary" disabled={guardando || Boolean(incierta)} onClick={() => { setMotivoPausa(''); setConfirmacion({ empleado, accion: 'reanudar' }) }}><PlayCircle />Reanudar jornada</button>
              <button type="button" className="is-danger" disabled={guardando || Boolean(incierta)} onClick={() => { setMotivoPausa(''); setConfirmacion({ empleado, accion: 'reanudar-salida' }) }}>Reanudar y registrar salida</button>
            </>}
          </>}</div>
          {pausaActiva && <p className="fl-checkin-pausa-activa" role="status">En pausa desde {formatearFechaHoraFastLook(pausaActiva.inicio)} · {horas(resumenPausaHoy.minutosPausados)} acumulados{pausaActiva.motivo ? ` · ${pausaActiva.motivo}` : ''}</p>}
          {jornada?.pausas && jornada.pausas.length > 0 && <section className="fl-checkin-pausa-lista"><h3>Pausas de hoy ({jornada.pausas.length}, {horas(resumenPausaHoy.minutosPausados)} acumulados)</h3><ul>{jornada.pausas.map((p) => { const fin = p.fin ? new Date(p.fin) : finSeguroJornadaAbierta(p.inicio, ahora); const minutos = (fin.getTime() - new Date(p.inicio).getTime()) / 60000; return <li key={p.id} className={`fl-checkin-pausa${p.fin ? '' : ' fl-checkin-pausa-activa'}`}><span>{formatearFechaHoraFastLook(p.inicio)} → {p.fin ? formatearFechaHoraFastLook(p.fin) : 'en curso'}</span><span>{horas(minutos)}</span>{p.cerrada_por_salida && <span className="fl-checkin-pausa-badge">Cerrada al salir</span>}{p.motivo && <span className="fl-checkin-pausa-motivo">{p.motivo}</span>}</li> })}</ul></section>}
          <section><h3>Jornadas del periodo</h3>{(empleado.jornadas || []).length ? <div className="fl-payroll-history">{(empleado.jornadas || []).map((j) => { const fin = new Date(j.salida || finSeguroJornadaAbierta(j.entrada, ahora)); const pausasJ = j.pausas_minutos ?? resumirPausas(j.pausas, ahora).minutosPausados; return <div key={j.id}><span>{j.fecha}</span><span>{formatearFechaHoraFastLook(j.entrada)}</span><span>{j.salida ? formatearFechaHoraFastLook(j.salida) : `En curso · ${horas((fin.getTime() - new Date(j.entrada).getTime()) / 60000)}`}</span>{pausasJ > 0 && <span className="fl-checkin-pausa-badge">{horas(pausasJ)} en pausa</span>}</div> })}</div> : <p>Sin jornadas en el periodo.</p>}</section>
          <section><h3>Trabajos mecánicos</h3>{(empleado.trabajos || []).length ? <div className="fl-mechanics-list">{(empleado.trabajos || []).map((t) => <article key={t.id}><div><strong>{t.descripcion || 'Trabajo con fotografía temporal'}</strong><span>{t.fecha} · Mano de obra {dinero(Number(t.importe_mano_obra))}</span></div><div><b>{dinero(Number(t.comision))}</b><span>{t.estado}</span></div></article>)}</div> : <p>Sin trabajos en el periodo.</p>}</section>
          {esAdmin && <details><summary>Registrar o administrar trabajo mecánico</summary><TrabajosMecanicos empleados={panel?.empleados || []} empleadoFijo={empleado} salarioHorasCentavos={resumen.salarioCentavos} periodo={{ desde, hasta }} /></details>}
        </div>}
      </article>
    })}</div>}
    {corrigiendo?.jornada && <div className="fl-checkin-backdrop"><section className="fl-checkin-dialog" role="dialog" aria-modal="true"><header><h2>Cerrar jornada anterior</h2><button onClick={() => setCorrigiendo(null)}><X /></button></header><p>{corrigiendo.nombre} · entrada {formatearFechaHoraFastLook(corrigiendo.jornada.entrada)}</p><label>Salida real<input type="datetime-local" value={salida} onChange={(e) => setSalida(e.target.value)} /></label><label>Motivo<textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} /></label><footer><button onClick={() => setCorrigiendo(null)}>Cancelar</button><button className="is-primary" onClick={() => void cerrarAnterior()} disabled={guardando}>Confirmar cierre</button></footer></section></div>}
    {confirmacion && <ConfirmarAccionCheckin
      titulo={tituloConfirmacion(confirmacion.accion)}
      detalle={detalleConfirmacion(confirmacion)}
      confirmar={confirmarTexto(confirmacion.accion)}
      destructivo={confirmacion.accion === 'salida' || confirmacion.accion === 'reanudar-salida'}
      cargando={guardando}
      onConfirmar={() => void confirmar()}
      onCancelar={() => { setConfirmacion(null); setMotivoPausa('') }}
    >
      {confirmacion.accion === 'pausa' && <label className="fl-checkin-pausa-motivo-input">Motivo (opcional, máx. 200 caracteres)<input type="text" value={motivoPausa} onChange={(e) => setMotivoPausa(e.target.value.slice(0, 200))} placeholder="comida, baño, trámite…" /></label>}
    </ConfirmarAccionCheckin>}
  </section>
}
