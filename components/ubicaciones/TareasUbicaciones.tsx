'use client'

import { useEffect, useMemo, useState } from 'react'
import { Camera, CheckCircle2, ClipboardList, Hand, Map as MapaIcono, Plus, RefreshCw, Undo2, XCircle } from 'lucide-react'
import ImagenProducto from '@/components/ImagenProducto'
import { encabezadosUbicaciones } from '@/components/ubicaciones/comun'
import type { Producto } from '@/types'
import type { RespuestaSolicitud, SolicitudBusqueda, TareasUbicaciones as Tareas } from '@/types/ubicaciones'
import { crearVariantesImagenProducto } from '@/utils/imagenes'
import { buscarProductos, textoRuta, type IndiceUbicaciones } from '@/utils/ubicaciones'

interface Props {
  productos: Producto[]
  productosPorId: Map<string, Producto>
  indice: IndiceUbicaciones
  esAdmin: boolean
  modo: 'mias' | 'admin'
  onLocalizar: (ubicacionId: string) => void
  onCambio: () => void
}

export const TEXTO_RESPUESTA: Record<RespuestaSolicitud, string> = {
  ENCONTRADO: 'Encontrado', PARCIAL: 'Encontrado parcial', SIN_EXISTENCIA: 'Sin existencia', NO_LOCALIZADO: 'No localizado',
  UBICACION_INCORRECTA: 'Ubicación incorrecta', NECESITO_AYUDA: 'Necesito ayuda',
}
const TEXTO_ESTADO = { ABIERTA: 'Sin tomar', ACEPTADA: 'En búsqueda', RESPONDIDA: 'Por revisar', FINALIZADA: 'Finalizada', CANCELADA: 'Cancelada' }
const fecha = (v: string | null) => v ? new Date(v).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' }) : ''
const formularioVacio = { productoId: '', descripcion: '', cantidad: '', variante: '', prioridad: 'NORMAL' as 'NORMAL' | 'ALTA' | 'URGENTE', observaciones: '', requiereEvidencia: false, paraTodos: true, destinatarios: [] as string[] }

export default function TareasUbicaciones({ productos, productosPorId, indice, esAdmin, modo, onLocalizar, onCambio }: Props) {
  const [tareas, setTareas] = useState<Tareas | null>(null)
  const [estado, setEstado] = useState<'cargando' | 'listo' | 'sin-instalar'>('cargando')
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [recarga, setRecarga] = useState(0)
  const [ocupado, setOcupado] = useState('')
  const [respuesta, setRespuesta] = useState<Record<string, { respuesta: RespuestaSolicitud; comentario: string; cantidad: string; ubicacionId: string }>>({})
  const [form, setForm] = useState<typeof formularioVacio | null>(null)
  const [buscarProducto, setBuscarProducto] = useState('')
  const [notaFinal, setNotaFinal] = useState<Record<string, string>>({})

  useEffect(() => {
    let vigente = true
    encabezadosUbicaciones().then((headers) => fetch('/api/ubicaciones?vista=tareas', { headers, cache: 'no-store' }))
      .then(async (r) => {
        const body = await r.json().catch(() => null) as { tareas?: Tareas; mensaje?: string; codigo?: string } | null
        if (!vigente) return
        if (body?.codigo === 'NO_INSTALADO') { setEstado('sin-instalar'); return }
        if (!r.ok || !body?.tareas) throw new Error(body?.mensaje || 'No fue posible cargar las tareas.')
        setTareas(body.tareas); setEstado('listo'); setError('')
      })
      .catch((e) => { if (vigente) { setError(e instanceof Error ? e.message : 'No fue posible cargar las tareas.'); setEstado('listo') } })
    return () => { vigente = false }
  }, [recarga])

  const accion = async (clave: string, payload: object, exito: string) => {
    if (ocupado) return false
    setOcupado(clave); setError(''); setAviso('')
    try {
      const r = await fetch('/api/ubicaciones', { method: 'POST', headers: await encabezadosUbicaciones(true), body: JSON.stringify(payload) })
      const body = await r.json().catch(() => null) as { mensaje?: string } | null
      if (!r.ok) throw new Error(body?.mensaje || 'La operación falló.')
      setAviso(exito); setRecarga((n) => n + 1); onCambio(); return true
    } catch (e) { setError(e instanceof Error ? e.message : 'La operación falló.'); setRecarga((n) => n + 1); return false }
    finally { setOcupado('') }
  }
  const subirEvidencia = async (s: SolicitudBusqueda, archivo: File | undefined) => {
    if (!archivo || ocupado) return
    setOcupado(`evidencia-${s.id}`); setError('')
    try {
      const { principal, miniatura } = await crearVariantesImagenProducto(archivo)
      const datos = new FormData(); datos.set('destino', 'evidencia'); datos.set('foto', principal); datos.set('miniatura', miniatura); datos.set('solicitudId', s.id); datos.set('idempotencyKey', crypto.randomUUID())
      const r = await fetch('/api/ubicaciones/fotos', { method: 'POST', headers: await encabezadosUbicaciones(), body: datos })
      const body = await r.json().catch(() => null) as { mensaje?: string } | null
      if (!r.ok) throw new Error(body?.mensaje || 'No fue posible subir la evidencia.')
      setAviso('Evidencia guardada.'); setRecarga((n) => n + 1)
    } catch (e) { setError(e instanceof Error ? e.message : 'No fue posible subir la evidencia.') }
    finally { setOcupado('') }
  }
  const crear = async () => {
    if (!form) return
    const n = Number.parseInt(form.cantidad, 10)
    const ok = await accion('crear', { accion: 'crear-solicitud', datos: {
      producto_id: form.productoId || null, descripcion: form.descripcion.trim() || null, cantidad: n > 0 ? n : null, variante: form.variante.trim() || null,
      prioridad: form.prioridad, observaciones: form.observaciones.trim() || null, requiere_evidencia: form.requiereEvidencia, para_todos: form.paraTodos, destinatarios: form.paraTodos ? [] : form.destinatarios,
    } }, 'Solicitud enviada.')
    if (ok) { setForm(null); setBuscarProducto('') }
  }
  const candidatos = useMemo(() => buscarProducto.trim() ? buscarProductos(productos, indice, buscarProducto, 8) : [], [productos, indice, buscarProducto])

  const tarjeta = (s: SolicitudBusqueda, admin: boolean) => {
    const p = s.producto_id ? productosPorId.get(s.producto_id) : undefined
    const principal = p ? indice.porProducto.get(p.id)?.[0] : undefined
    const r = respuesta[s.id]
    return <article key={s.id} className={`fl-ubi-tarea prioridad-${s.prioridad.toLowerCase()}`}>
      <header>
        {p && <ImagenProducto src={p.imagen_url} miniatura={p.imagen_thumbnail_url} usarPrincipal={p.usar_imagen_principal} alt={p.nombre} className="fl-ubi-fila-img" />}
        <div><span className="fl-ubi-tipo">{s.prioridad !== 'NORMAL' ? `${s.prioridad} · ` : ''}{TEXTO_ESTADO[s.estado]}</span>
          <h3>{p?.nombre || s.descripcion || 'Búsqueda'}</h3>
          <small>{[s.cantidad && `${s.cantidad} pza(s)`, s.variante, p && `Código ${p.codigo}`, `Pidió ${s.creada_por_nombre ?? 'KIKEADMIN'} · ${fecha(s.created_at)}`].filter(Boolean).join(' · ')}</small>
          {p && s.descripcion && <p>{s.descripcion}</p>}
          {s.observaciones && <p className="fl-ubi-instrucciones">{s.observaciones}</p>}
          {admin && <small>Para: {s.para_todos ? 'todos' : s.destinatarios.map((d) => d.nombre).join(', ')}{s.aceptada_por_nombre ? ` · La tomó ${s.aceptada_por_nombre}` : ''}</small>}
          {s.requiere_evidencia && <small><Camera aria-hidden /> Requiere foto de evidencia</small>}
        </div>
      </header>
      {principal && <div className="fl-ubi-acciones"><button type="button" onClick={() => onLocalizar(principal.ubicacion_id)}><MapaIcono /> Ir a {textoRuta(indice, principal.ubicacion_id)}</button></div>}
      {s.respuesta && <p className="fl-ubi-aviso">Respuesta: <b>{TEXTO_RESPUESTA[s.respuesta]}</b>{s.respuesta_cantidad != null ? ` · ${s.respuesta_cantidad} pza(s)` : ''}{s.respuesta_ubicacion_id ? ` · en ${textoRuta(indice, s.respuesta_ubicacion_id)}` : ''}{s.respuesta_comentario ? ` · «${s.respuesta_comentario}»` : ''} · {fecha(s.respondida_at)}</p>}
      {s.evidencia_miniatura_url && <a href={s.evidencia_url || s.evidencia_miniatura_url} target="_blank" rel="noreferrer"><img className="fl-ubi-evidencia" src={s.evidencia_miniatura_url} alt="Evidencia de la búsqueda" /></a>}
      {s.nota_final && <small>Nota de KIKEADMIN: {s.nota_final}</small>}

      {!admin && s.estado === 'ABIERTA' && <div className="fl-ubi-acciones"><button type="button" className="primario" disabled={!!ocupado} onClick={() => void accion(`aceptar-${s.id}`, { accion: 'aceptar', id: s.id }, 'Tarea tomada. Nadie más puede tomarla.')}><Hand /> Yo la busco</button></div>}
      {!admin && s.estado === 'ACEPTADA' && <div className="fl-ubi-form">
        <label>Resultado<select value={r?.respuesta ?? ''} onChange={(e) => setRespuesta({ ...respuesta, [s.id]: { ...(r ?? { comentario: '', cantidad: '', ubicacionId: '' }), respuesta: e.target.value as RespuestaSolicitud } })}>
          <option value="" disabled>Elige…</option>{Object.entries(TEXTO_RESPUESTA).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label>Piezas encontradas<input type="number" min={0} inputMode="numeric" value={r?.cantidad ?? ''} onChange={(e) => r && setRespuesta({ ...respuesta, [s.id]: { ...r, cantidad: e.target.value } })} disabled={!r} /></label>
        <label className="ancho">¿Dónde estaba?<select value={r?.ubicacionId ?? ''} disabled={!r} onChange={(e) => r && setRespuesta({ ...respuesta, [s.id]: { ...r, ubicacionId: e.target.value } })}><option value="">— No aplica —</option>
          {[...indice.porId.values()].filter((u) => u.activa).map((u) => <option key={u.id} value={u.id}>{textoRuta(indice, u.id)} · {u.nombre}</option>)}</select></label>
        <label className="ancho">Comentario<textarea rows={2} maxLength={1000} value={r?.comentario ?? ''} disabled={!r} onChange={(e) => r && setRespuesta({ ...respuesta, [s.id]: { ...r, comentario: e.target.value } })} /></label>
        <div className="fl-ubi-acciones ancho">
          <label className="fl-ubi-subir"><Camera /> {s.evidencia_ruta ? 'Cambiar foto' : 'Tomar foto'}<input type="file" accept="image/*" capture="environment" disabled={!!ocupado} onChange={(e) => { void subirEvidencia(s, e.target.files?.[0]); e.target.value = '' }} /></label>
          <button type="button" className="primario" disabled={!r || !!ocupado || (s.requiere_evidencia && !s.evidencia_ruta)} onClick={() => r && void accion(`responder-${s.id}`, { accion: 'responder', id: s.id, respuesta: r.respuesta, comentario: r.comentario.trim() || null, cantidad: r.cantidad === '' ? null : Number.parseInt(r.cantidad, 10) || 0, ubicacionId: r.ubicacionId || null }, 'Respuesta enviada a KIKEADMIN. Las existencias no cambian.')}><CheckCircle2 /> Enviar respuesta</button>
          <button type="button" disabled={!!ocupado} onClick={() => void accion(`liberar-${s.id}`, { accion: 'liberar', id: s.id }, 'Tarea liberada para otro compañero.')}><Undo2 /> Soltar tarea</button>
        </div>
        {s.requiere_evidencia && !s.evidencia_ruta && <small className="fl-ubi-sin-confirmar">Sube la foto antes de responder.</small>}
      </div>}
      {!admin && s.estado === 'RESPONDIDA' && <small>Esperando revisión de KIKEADMIN.</small>}

      {admin && ['ABIERTA', 'ACEPTADA', 'RESPONDIDA'].includes(s.estado) && <div className="fl-ubi-acciones">
        <input aria-label="Nota final" placeholder="Nota (opcional)" maxLength={1000} value={notaFinal[s.id] ?? ''} onChange={(e) => setNotaFinal({ ...notaFinal, [s.id]: e.target.value })} />
        {s.estado === 'RESPONDIDA' && <button type="button" className="primario" disabled={!!ocupado} onClick={() => void accion(`fin-${s.id}`, { accion: 'finalizar', id: s.id, cancelar: false, nota: notaFinal[s.id]?.trim() || null }, 'Solicitud finalizada.')}><CheckCircle2 /> Finalizar</button>}
        <button type="button" disabled={!!ocupado} onClick={() => confirm('¿Cancelar esta solicitud?') && void accion(`cancelar-${s.id}`, { accion: 'finalizar', id: s.id, cancelar: true, nota: notaFinal[s.id]?.trim() || null }, 'Solicitud cancelada.')}><XCircle /> Cancelar</button>
      </div>}
    </article>
  }

  if (estado === 'sin-instalar') return <p className="fl-ubi-nota">Las tareas y solicitudes estarán disponibles cuando se instale la Fase B en el servidor.</p>
  const lista = modo === 'admin' ? tareas?.todas ?? [] : tareas?.mias ?? []
  return <section className="fl-ubi-seccion">
    <div className="fl-ubi-acciones">
      <button type="button" onClick={() => setRecarga((n) => n + 1)}><RefreshCw /> Actualizar</button>
      {modo === 'admin' && esAdmin && !form && <button type="button" className="primario" onClick={() => setForm({ ...formularioVacio })}><Plus /> Nueva solicitud de búsqueda</button>}
    </div>
    {error && <p className="fl-ubi-error" role="alert">{error}</p>}
    {aviso && <p className="fl-ubi-aviso" role="status">{aviso}</p>}
    {form && <div className="fl-ubi-form">
      <label className="ancho">Producto del inventario<input type="search" value={buscarProducto} onChange={(e) => { setBuscarProducto(e.target.value); setForm({ ...form, productoId: '' }) }} placeholder="Busca por nombre o código (opcional)" /></label>
      {form.productoId ? <p className="ancho">Elegido: <b>{productosPorId.get(form.productoId)?.nombre}</b></p>
        : candidatos.length > 0 && <div className="fl-ubi-chips ancho">{candidatos.map((c) => <button key={c.producto.id} type="button" onClick={() => { setForm({ ...form, productoId: c.producto.id }); setBuscarProducto(c.producto.nombre) }}>{c.producto.codigo} · {c.producto.nombre}</button>)}</div>}
      <label className="ancho">Qué buscar (si no está en el inventario o para dar detalles)<input maxLength={500} value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} /></label>
      <label>Cantidad<input type="number" min={1} inputMode="numeric" value={form.cantidad} onChange={(e) => setForm({ ...form, cantidad: e.target.value })} /></label>
      <label>Variante (color, talla…)<input maxLength={120} value={form.variante} onChange={(e) => setForm({ ...form, variante: e.target.value })} /></label>
      <label>Prioridad<select value={form.prioridad} onChange={(e) => setForm({ ...form, prioridad: e.target.value as typeof form.prioridad })}><option value="NORMAL">Normal</option><option value="ALTA">Alta</option><option value="URGENTE">Urgente</option></select></label>
      <label><span><input type="checkbox" checked={form.requiereEvidencia} onChange={(e) => setForm({ ...form, requiereEvidencia: e.target.checked })} /> Pedir foto de evidencia</span></label>
      <label className="ancho">Observaciones<textarea rows={2} maxLength={1000} value={form.observaciones} onChange={(e) => setForm({ ...form, observaciones: e.target.value })} /></label>
      <fieldset className="ancho"><legend>¿Quién la busca?</legend>
        <label><input type="radio" checked={form.paraTodos} onChange={() => setForm({ ...form, paraTodos: true })} /> Todos</label>
        <label><input type="radio" checked={!form.paraTodos} onChange={() => setForm({ ...form, paraTodos: false })} /> Elegir trabajadores</label>
        {!form.paraTodos && (tareas?.trabajadores ?? []).map((t) => <label key={t.id}><input type="checkbox" checked={form.destinatarios.includes(t.id)} onChange={(e) => setForm({ ...form, destinatarios: e.target.checked ? [...form.destinatarios, t.id] : form.destinatarios.filter((d) => d !== t.id) })} /> {t.nombre} <small>({t.rol})</small></label>)}
      </fieldset>
      <p className="fl-ubi-nota ancho">La primera persona que la tome se queda con ella; los demás ya no la ven disponible.</p>
      <div className="fl-ubi-acciones ancho"><button type="button" className="primario" disabled={!!ocupado || (!form.productoId && !form.descripcion.trim()) || (!form.paraTodos && !form.destinatarios.length)} onClick={() => void crear()}>Enviar solicitud</button><button type="button" onClick={() => setForm(null)}>Cancelar</button></div>
    </div>}
    {estado === 'cargando' && <p className="fl-ubi-vacio">Cargando…</p>}
    {estado === 'listo' && !lista.length && <p className="fl-ubi-vacio"><ClipboardList aria-hidden /> {modo === 'admin' ? 'Sin solicitudes en los últimos 30 días.' : 'No tienes tareas pendientes.'}</p>}
    <div className="fl-ubi-resultados">{lista.map((s) => tarjeta(s, modo === 'admin'))}</div>
  </section>
}
