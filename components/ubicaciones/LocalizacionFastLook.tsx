'use client'

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, Box, Boxes, CheckCircle2, ChevronRight, ClipboardList, Eye, Flag, ListTodo, Map as MapaIcono, MapPin, PackageSearch, QrCode, RefreshCw, ScanLine, Search, Settings2, ShoppingCart, Truck } from 'lucide-react'
import ImagenProducto from '@/components/ImagenProducto'
import ScannerCodigoBarras from '@/components/codigos-barras/ScannerCodigoBarras'
import MapaFastLook from '@/components/mapa3d/MapaFastLook'
import AdministrarUbicaciones from '@/components/ubicaciones/AdministrarUbicaciones'
import AgregarProductosUbicacion from '@/components/ubicaciones/AgregarProductosUbicacion'
import EtiquetasQR from '@/components/ubicaciones/EtiquetasQR'
import LlegoMercancia from '@/components/ubicaciones/LlegoMercancia'
import TareasUbicaciones from '@/components/ubicaciones/TareasUbicaciones'
import { encabezadosUbicaciones, FotoUbicacion, RutaUbicacion, type OperarUbicaciones } from '@/components/ubicaciones/comun'
import type { Producto } from '@/types'
import type { AsignacionUbicacion, PanelUbicaciones, TipoReporteUbicacion } from '@/types/ubicaciones'
import { buscarProductos, buscarUbicaciones, destinosDesde, ETIQUETA_ROL, idUbicacionDeQr, indexarUbicaciones, textoConfirmacion, TIPOS_UBICACION } from '@/utils/ubicaciones'

type Seccion = 'mapa' | 'buscar' | 'explorar' | 'mercancia' | 'tareas' | 'solicitudes' | 'etiquetas' | 'administrar'
interface Props {
  productos: Producto[]
  onAgregar: (producto: Producto) => { ok: boolean; mensaje: string }
  onIrAVenta: () => void
  /** Ubicación pedida por una etiqueta QR (?ubicacion=<id>); `n` cambia en cada escaneo. */
  ubicacionInicial?: { id: string; n: number } | null
  /** La campana pidió abrir «Mis tareas». */
  abrirTareas?: boolean
  onTareasAbiertas?: () => void
}

const mensajeRespuesta = async (response: Response) => {
  const body = await response.json().catch(() => null) as { mensaje?: string; codigo?: string } | null
  if (!response.ok) throw Object.assign(new Error(body?.mensaje || `La operación falló (${response.status}).`), { codigo: body?.codigo })
  return body
}
const moneda = (valor: number) => Number(valor || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })
const etiquetaTipo = (tipo: string) => TIPOS_UBICACION.find((t) => t.valor === tipo)?.etiqueta || tipo
const TEXTO_REPORTE: Partial<Record<TipoReporteUbicacion, string>> = { UBICACION_INCORRECTA: 'Ubicación incorrecta', NO_LOCALIZADO: 'Producto no localizado', ESPACIO_LLENO: 'Ya no cabe', NECESITO_AYUDA: 'Necesito ayuda', OTRO: 'Otro problema' }
const PANEL_VACIO: PanelUbicaciones = { es_kikeadmin: false, ubicaciones: [], asignaciones: [], alias: [], reportes: [] }

export default function LocalizacionFastLook({ productos, onAgregar, onIrAVenta, ubicacionInicial, abrirTareas, onTareasAbiertas }: Props) {
  const [panel, setPanel] = useState<PanelUbicaciones | null>(null)
  const [sinInstalar, setSinInstalar] = useState(false)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [seccion, setSeccion] = useState<Seccion>('mapa')
  const [consulta, setConsulta] = useState('')
  const [nodo, setNodo] = useState<string | null>(null)
  const [enfocar, setEnfocar] = useState<{ ubicacionId: string; n: number } | null>(null)
  const [escanerQr, setEscanerQr] = useState(false)
  const [reporte, setReporte] = useState<{ productoId: string | null; ubicacionId: string | null; tipo: TipoReporteUbicacion; comentario: string } | null>(null)
  const [procesando, setProcesando] = useState<Set<string>>(new Set())
  const operaciones = useRef(new Set<string>())
  const consultaDiferida = useDeferredValue(consulta)

  const [recarga, setRecarga] = useState(0)
  useEffect(() => {
    let vigente = true
    encabezadosUbicaciones()
      .then((headers) => fetch('/api/ubicaciones', { headers, cache: 'no-store' }))
      .then(mensajeRespuesta)
      .then((body) => {
        const recibido = (body as { panel?: PanelUbicaciones } | null)?.panel
        if (!recibido) throw new Error('Respuesta incompleta del servidor.')
        if (vigente) { setPanel(recibido); setSinInstalar(false); setError('') }
      })
      .catch((e) => {
        if (!vigente) return
        // Sin la migración en el servidor el mapa y la búsqueda siguen funcionando, sólo sin ubicaciones.
        if ((e as { codigo?: string }).codigo === 'NO_INSTALADO') { setSinInstalar(true); setError('') }
        else setError(e instanceof Error ? e.message : 'No fue posible cargar las ubicaciones.')
      })
      .finally(() => { if (vigente) setCargando(false) })
    return () => { vigente = false }
  }, [recarga])
  const cargar = useCallback(async () => { setCargando(true); setRecarga((n) => n + 1) }, [])

  const operar: OperarUbicaciones = useCallback(async (clave, payload, exito) => {
    if (operaciones.current.has(clave)) return null
    operaciones.current.add(clave); setProcesando((a) => new Set(a).add(clave)); setError(''); setAviso('')
    try {
      const body = await mensajeRespuesta(await fetch('/api/ubicaciones', { method: 'POST', headers: await encabezadosUbicaciones(true), body: JSON.stringify(payload) })) as { resultado?: unknown } | null
      if (exito) setAviso(exito)
      await cargar()
      const r = body?.resultado
      return r && typeof r === 'object' ? r as Record<string, unknown> : {}
    } catch (e) { setError(e instanceof Error ? e.message : 'No fue posible guardar el cambio.'); return null }
    finally { operaciones.current.delete(clave); setProcesando((a) => { const s = new Set(a); s.delete(clave); return s }) }
  }, [cargar])

  const panelUsado = panel ?? (sinInstalar ? PANEL_VACIO : null)
  const indice = useMemo(() => panelUsado ? indexarUbicaciones(panelUsado) : null, [panelUsado])
  const productosPorId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos])
  const resultados = useMemo(() => indice ? buscarProductos(productos, indice, consultaDiferida) : [], [productos, indice, consultaDiferida])
  const ubicacionesEncontradas = useMemo(() => indice ? buscarUbicaciones(indice, consultaDiferida) : [], [indice, consultaDiferida])
  const reportesAbiertos = panel?.reportes.filter((r) => r.estado === 'ABIERTO').length || 0

  const verUbicacion = (id: string | null) => { setNodo(id); setSeccion('explorar'); window.scrollTo?.({ top: 0, behavior: 'smooth' }) }
  const verEnMapa = useCallback((id: string) => { setEnfocar({ ubicacionId: id, n: Date.now() }); setSeccion('mapa'); window.scrollTo?.({ top: 0, behavior: 'smooth' }) }, [])
  const agregar = (producto: Producto) => { const r = onAgregar(producto); if (r.ok) setAviso(r.mensaje || `${producto.nombre} agregado a la venta.`); else setError(r.mensaje) }

  // Lo que pide una etiqueta QR (abierta desde la cámara del teléfono o escaneada aquí): sólo se muestra si la ubicación existe.
  const abrirDesdeQr = useCallback((texto: string) => {
    const id = idUbicacionDeQr(texto)
    if (!id) { setError('Ese código no es una etiqueta de ubicación de FAST LOOK.'); return }
    if (!indice?.porId.has(id)) { setError(/^FASTLOOK:UBI:/i.test(texto.trim()) ? 'Etiqueta de prueba antigua: su ubicación no existe. Pide a KIKEADMIN reimprimirla.' : 'Esta etiqueta no corresponde a ninguna ubicación registrada.'); return }
    setError(''); verEnMapa(id)
  }, [indice, verEnMapa])
  useEffect(() => {
    if (abrirTareas) queueMicrotask(() => { setSeccion('tareas'); onTareasAbiertas?.() })
  }, [abrirTareas, onTareasAbiertas])
  const qrAtendido = useRef(0)
  useEffect(() => {
    if (!ubicacionInicial || !indice || qrAtendido.current === ubicacionInicial.n) return
    qrAtendido.current = ubicacionInicial.n
    queueMicrotask(() => abrirDesdeQr(`https://x/?ubicacion=${ubicacionInicial.id}`))
  }, [ubicacionInicial, indice, abrirDesdeQr])

  const enviarReporte = async () => {
    if (!reporte) return
    const ok = await operar(`reporte-${reporte.productoId}-${reporte.ubicacionId}`, { accion: 'reportar', productoId: reporte.productoId, ubicacionId: reporte.ubicacionId, tipo: reporte.tipo, comentario: reporte.comentario.trim() || null }, 'Reporte enviado. KIKEADMIN lo revisará.')
    if (ok) setReporte(null)
  }

  const bloqueAsignacion = (a: AsignacionUbicacion, producto: Producto, destacada: boolean) => {
    const u = indice?.porId.get(a.ubicacion_id)
    if (!u || !indice) return null
    const clave = `confirmar-${a.producto_id}-${a.ubicacion_id}`
    return <div key={a.id} className={`fl-ubi-asignacion${destacada ? ' principal' : ''}`}>
      {destacada && <FotoUbicacion ubicacion={u} />}
      <div>
        <span className={`fl-ubi-rol ${a.rol.toLowerCase()}`}>{ETIQUETA_ROL[a.rol]}</span>
        <RutaUbicacion indice={indice} id={u.id} onIr={verUbicacion} />
        <strong>{u.nombre}</strong>
        {destacada && u.instrucciones && <p className="fl-ubi-instrucciones">{u.instrucciones}</p>}
        {a.notas && <small>{a.notas}</small>}
        <small className={a.confirmado_at ? 'fl-ubi-confirmado' : 'fl-ubi-sin-confirmar'}>{a.confirmado_at ? <CheckCircle2 aria-hidden /> : <AlertTriangle aria-hidden />}{textoConfirmacion(a)}</small>
        <div className="fl-ubi-acciones">
          <button type="button" onClick={() => verEnMapa(u.id)}><MapaIcono /> Ver en mapa</button>
          <button type="button" onClick={() => verUbicacion(u.id)}><Eye /> Ver ubicación</button>
          <button type="button" disabled={procesando.has(clave)} onClick={() => void operar(clave, { accion: 'confirmar', productoId: producto.id, ubicacionId: u.id }, `Confirmaste que ${producto.nombre} está en ${u.codigo}. El stock no cambia.`)}><CheckCircle2 /> Lo vi aquí</button>
          <button type="button" onClick={() => setReporte({ productoId: producto.id, ubicacionId: u.id, tipo: 'UBICACION_INCORRECTA', comentario: '' })}><Flag /> Ubicación incorrecta</button>
        </div>
      </div>
    </div>
  }

  const tarjetaProducto = (producto: Producto, asignaciones: AsignacionUbicacion[]) => {
    const [principal, ...otras] = asignaciones
    const variantes = [producto.tipo, producto.talla && `Talla ${producto.talla}`, producto.certificacion].filter(Boolean).join(' · ')
    const alias = indice?.alias.get(producto.id)
    return <article key={producto.id} className="fl-ubi-producto">
      <header>
        <ImagenProducto src={producto.imagen_url} miniatura={producto.imagen_thumbnail_url} usarPrincipal={producto.usar_imagen_principal} alt={producto.nombre} className="fl-ubi-producto-img" />
        <div>
          <h3>{producto.nombre}</h3>
          <p className="fl-ubi-meta"><code>{producto.codigo}</code>{variantes && <span>{variantes}</span>}</p>
          {alias && <p className="fl-ubi-alias">También le dicen: {alias}</p>}
          <p className="fl-ubi-precio">{moneda(producto.precio)} <small>Registrado en sistema: <b>{Number(producto.stock) || 0}</b> pza(s)</small></p>
          <div className="fl-ubi-acciones"><button type="button" className="primario" onClick={() => agregar(producto)} disabled={Number(producto.stock) <= 0}><ShoppingCart /> Agregar a venta</button>
            {!sinInstalar && <button type="button" onClick={() => setReporte({ productoId: producto.id, ubicacionId: principal?.ubicacion_id ?? null, tipo: 'NO_LOCALIZADO', comentario: '' })}><PackageSearch /> No lo encuentro</button>}</div>
        </div>
      </header>
      {/* La ubicación anterior de inventario (productos.ubicacion) no se muestra: nunca se verificó. */}
      {principal ? <div className="fl-ubi-ubicaciones">{bloqueAsignacion(principal, producto, true)}{otras.length > 0 && <details><summary>Otras ubicaciones ({otras.length})</summary>{otras.map((a) => bloqueAsignacion(a, producto, false))}</details>}</div>
        : <div className="fl-ubi-pendiente"><MapPin /><div><strong>Ubicación pendiente de registrar</strong></div></div>}
    </article>
  }

  const vistaBuscar = () => <section className="fl-ubi-seccion">
    <label className="fl-ubi-buscador"><Search aria-hidden /><input autoFocus type="search" inputMode="search" enterKeyHint="search" value={consulta} onChange={(e) => setConsulta(e.target.value)} placeholder="Nombre, código, medida, como le dice el cliente o código de ubicación (V1-A2)" aria-label="Buscar producto o ubicación" /></label>
    <p className="fl-ubi-nota">Sólo productos físicos del inventario de FAST LOOK. El catálogo de proveedores no se incluye: búscalo en su sección.</p>
    {ubicacionesEncontradas.length > 0 && <div className="fl-ubi-chips">{ubicacionesEncontradas.map((u) => <button key={u.id} type="button" onClick={() => verUbicacion(u.id)}><MapPin /> {u.codigo} · {u.nombre}</button>)}</div>}
    {consultaDiferida.trim() && !resultados.length && <p className="fl-ubi-vacio">Sin coincidencias en el inventario para «{consultaDiferida.trim()}».</p>}
    {!consultaDiferida.trim() && <p className="fl-ubi-vacio">Escribe al menos una palabra. Puedes usar varias en cualquier orden: «chicote clutch ft150».</p>}
    <div className="fl-ubi-resultados">{resultados.map((r) => tarjetaProducto(r.producto, r.asignaciones))}</div>
  </section>

  const vistaExplorar = () => {
    if (!indice) return null
    const actual = nodo ? indice.porId.get(nodo) : undefined
    const hijos = (indice.hijos.get(actual?.id ?? null) || []).filter((u) => u.activa)
    const asignaciones = actual ? indice.porUbicacion.get(actual.id) || [] : []
    return <section className="fl-ubi-seccion">
      {actual ? <>
        <div className="fl-ubi-explorar-top"><button type="button" onClick={() => setNodo(actual.padre_id)}><ArrowLeft /> Subir</button><button type="button" onClick={() => setNodo(null)}>Inicio</button><RutaUbicacion indice={indice} id={actual.id} onIr={setNodo} /></div>
        <article className="fl-ubi-nodo">
          <FotoUbicacion ubicacion={actual} grande />
          <div><span className="fl-ubi-tipo">{etiquetaTipo(actual.tipo)}</span><h2>{actual.codigo} · {actual.nombre}</h2>
            {actual.instrucciones ? <p className="fl-ubi-instrucciones">{actual.instrucciones}</p> : <p className="fl-ubi-nota">Sin instrucciones registradas.</p>}
            {actual.observaciones && <p className="fl-ubi-nota">{actual.observaciones}</p>}
            {!actual.activa && <p className="fl-ubi-alerta">Ubicación inactiva</p>}
            <div className="fl-ubi-acciones"><button type="button" onClick={() => verEnMapa(actual.id)}><MapaIcono /> Ver en mapa</button><button type="button" onClick={() => setReporte({ productoId: null, ubicacionId: actual.id, tipo: 'OTRO', comentario: '' })}><Flag /> Reportar un problema aquí</button></div>
          </div>
        </article>
      </> : <p className="fl-ubi-nota">Elige una zona o mueble. Las fotos y las instrucciones te dicen cómo llegar.</p>}
      {hijos.length > 0 && <div className="fl-ubi-tarjetas">{hijos.map((u) => {
        const n = indice.porUbicacion.get(u.id)?.length || 0, sub = (indice.hijos.get(u.id) || []).filter((h) => h.activa).length
        return <button key={u.id} type="button" className="fl-ubi-tarjeta" onClick={() => setNodo(u.id)}><FotoUbicacion ubicacion={u} /><span><b>{u.codigo}</b>{u.nombre}<small>{etiquetaTipo(u.tipo)}{sub ? ` · ${sub} dentro` : ''}{n ? ` · ${n} producto(s)` : ''}</small></span><ChevronRight aria-hidden /></button>
      })}</div>}
      {!actual && !hijos.length && <p className="fl-ubi-vacio">Todavía no hay ubicaciones registradas.</p>}
      {actual && esAdmin && actual.activa && <AgregarProductosUbicacion key={actual.id} productos={productos} indice={indice} destinos={destinosDesde(indice, [actual.id])} destinoInicial={actual.id} operar={operar} />}
      {actual && <div className="fl-ubi-lista">
        <h3>Productos registrados aquí ({asignaciones.length})</h3>
        {!asignaciones.length && <p className="fl-ubi-vacio">Ningún producto registrado directamente en esta ubicación.</p>}
        {asignaciones.map((a) => { const p = productosPorId.get(a.producto_id); if (!p) return null
          const otras = (indice.porProducto.get(p.id) || []).filter((x) => x.ubicacion_id !== actual.id)
          return <div key={a.id} className="fl-ubi-fila">
            <ImagenProducto src={p.imagen_url} miniatura={p.imagen_thumbnail_url} usarPrincipal={p.usar_imagen_principal} alt={p.nombre} className="fl-ubi-fila-img" />
            <div><strong>{p.nombre}</strong><small><code>{p.codigo}</code> · {ETIQUETA_ROL[a.rol]} · Registrado en sistema: {Number(p.stock) || 0} · {textoConfirmacion(a)}</small>
              {otras.length > 0 && <small>También en: {otras.map((o) => indice.porId.get(o.ubicacion_id)?.codigo).filter(Boolean).join(', ')}</small>}</div>
            <div className="fl-ubi-acciones"><button type="button" aria-label={`Confirmar ${p.nombre} en ${actual.codigo}`} disabled={procesando.has(`confirmar-${p.id}-${actual.id}`)} onClick={() => void operar(`confirmar-${p.id}-${actual.id}`, { accion: 'confirmar', productoId: p.id, ubicacionId: actual.id }, `Confirmado en ${actual.codigo}. El stock no cambia.`)}><CheckCircle2 /> Lo vi</button>
              <button type="button" onClick={() => agregar(p)} disabled={Number(p.stock) <= 0}><ShoppingCart /> Vender</button></div>
          </div> })}
      </div>}
    </section>
  }

  const pestana = (id: Seccion, Icono: typeof Search, texto: string, extra?: React.ReactNode) =>
    <button type="button" className={seccion === id ? 'activo' : ''} onClick={() => setSeccion(id)}><Icono /> {texto}{extra}</button>
  const esAdmin = !!panel?.es_kikeadmin
  return <div className="fl-ubi">
    <header className="fl-ubi-header"><div><span>FAST LOOK 3D</span><h1>¿Dónde está?</h1></div>
      <div className="fl-ubi-acciones">
        <button type="button" onClick={() => setEscanerQr(true)} aria-label="Escanear etiqueta de ubicación"><ScanLine /> <QrCode /></button>
        <button type="button" onClick={() => void cargar()} disabled={cargando} aria-label="Recargar ubicaciones"><RefreshCw className={cargando ? 'is-spinning' : ''} /></button>
      </div></header>
    <nav className="fl-ubi-tabs" aria-label="Secciones de localización">
      {pestana('mapa', Box, 'Mapa 3D')}
      {pestana('buscar', Search, 'Buscar producto')}
      {pestana('explorar', Boxes, 'Explorar')}
      {pestana('mercancia', Truck, 'Llegó mercancía')}
      {pestana('tareas', ListTodo, 'Mis tareas')}
      {esAdmin && pestana('solicitudes', ClipboardList, 'Solicitudes')}
      {esAdmin && pestana('etiquetas', QrCode, 'Etiquetas QR')}
      {esAdmin && pestana('administrar', Settings2, 'Administrar', reportesAbiertos > 0 && <em>{reportesAbiertos}</em>)}
    </nav>
    {sinInstalar && <p className="fl-ubi-nota">Las ubicaciones todavía no están instaladas en el servidor. Puedes recorrer el mapa y buscar productos; todos aparecen como «Ubicación pendiente de registrar».</p>}
    {error && <p className="fl-ubi-error" role="alert">{error} <button type="button" onClick={() => void cargar()}>Reintentar</button></p>}
    {aviso && <p className="fl-ubi-aviso" role="status">{aviso}{/agregad/i.test(aviso) && <button type="button" onClick={onIrAVenta}>Ir a la venta</button>}</p>}
    {panel && panel.fotos_disponibles === false && <p className="fl-ubi-nota">Las fotos de ubicaciones no están disponibles en este momento; el resto funciona.</p>}
    {reporte && <div className="fl-ubi-reporte" role="dialog" aria-label="Reportar">
      <strong>{TEXTO_REPORTE[reporte.tipo]}</strong>
      <p>{reporte.productoId ? productosPorId.get(reporte.productoId)?.nombre : ''}{reporte.ubicacionId && indice?.porId.get(reporte.ubicacionId) ? ` · ${indice.porId.get(reporte.ubicacionId)!.codigo}` : ''}</p>
      <select value={reporte.tipo} onChange={(e) => setReporte({ ...reporte, tipo: e.target.value as TipoReporteUbicacion })}>{Object.entries(TEXTO_REPORTE).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      <textarea maxLength={1000} rows={3} placeholder="¿Qué encontraste? (opcional)" value={reporte.comentario} onChange={(e) => setReporte({ ...reporte, comentario: e.target.value })} />
      <div className="fl-ubi-acciones"><button type="button" className="primario" onClick={() => void enviarReporte()}>Enviar reporte</button><button type="button" onClick={() => setReporte(null)}>Cancelar</button></div>
    </div>}
    {seccion === 'mapa' && <MapaFastLook panel={panel} indice={indice} productos={productos} productosPorId={productosPorId} operar={operar} enfocar={enfocar} onVerUbicacion={verUbicacion} onAgregar={agregar} />}
    {cargando && !indice && seccion !== 'mapa' && <p className="fl-ubi-vacio">Cargando ubicaciones…</p>}
    {indice && seccion === 'buscar' && vistaBuscar()}
    {indice && seccion === 'explorar' && vistaExplorar()}
    {indice && seccion === 'mercancia' && <LlegoMercancia productos={productos} indice={indice} instalado={!!panel} operar={operar} procesando={procesando} onLocalizar={verEnMapa} />}
    {indice && seccion === 'tareas' && <TareasUbicaciones productos={productos} productosPorId={productosPorId} indice={indice} esAdmin={esAdmin} modo="mias" onLocalizar={verEnMapa} onCambio={() => void cargar()} />}
    {indice && seccion === 'solicitudes' && esAdmin && <TareasUbicaciones productos={productos} productosPorId={productosPorId} indice={indice} esAdmin modo="admin" onLocalizar={verEnMapa} onCambio={() => void cargar()} />}
    {indice && seccion === 'etiquetas' && esAdmin && <EtiquetasQR indice={indice} />}
    {panel && indice && seccion === 'administrar' && esAdmin && <AdministrarUbicaciones panel={panel} indice={indice} productos={productos} productosPorId={productosPorId} operar={operar} procesando={procesando} onRecargar={cargar} onVer={verUbicacion} onError={setError} />}
    <ScannerCodigoBarras abierto={escanerQr} onDetect={(codigo) => { setEscanerQr(false); abrirDesdeQr(codigo) }} onCerrar={() => setEscanerQr(false)} />
  </div>
}
