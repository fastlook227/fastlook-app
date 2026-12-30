'use client'

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Box, CheckCircle2, ClipboardList, Flag, ListTodo, Map as MapaIcono, MapPin, MapPinPlus, PackageSearch, Printer, QrCode, RefreshCw, ScanLine, Search, Settings2, ShoppingCart, Truck } from 'lucide-react'
import BotonEscanerFoto from '@/components/escaner/BotonEscanerFoto'
import BotonVisionIA from '@/components/escaner/BotonVisionIA'
import ImagenProducto from '@/components/ImagenProducto'
import ScannerCodigoBarras from '@/components/codigos-barras/ScannerCodigoBarras'
import MapaFastLook from '@/components/mapa3d/MapaFastLook'
import { publicarPanelUbicaciones, type SolicitudUbicarProducto } from '@/components/ubicaciones/AccionesUbicacionProducto'
import AdministrarUbicaciones from '@/components/ubicaciones/AdministrarUbicaciones'
import AsignarPorCompartimento from '@/components/ubicaciones/AsignarPorCompartimento'
import EtiquetasProductosPorZona from '@/components/ubicaciones/EtiquetasProductosPorZona'
import EtiquetasQR from '@/components/ubicaciones/EtiquetasQR'
import LlegoMercancia from '@/components/ubicaciones/LlegoMercancia'
import TareasUbicaciones from '@/components/ubicaciones/TareasUbicaciones'
import { encabezadosUbicaciones, FotoUbicacion, RutaUbicacion, type OperarUbicaciones } from '@/components/ubicaciones/comun'
import type { Producto } from '@/types'
import type { AsignacionUbicacion, PanelUbicaciones, TipoReporteUbicacion } from '@/types/ubicaciones'
import { buscarProductos, buscarUbicaciones, ETIQUETA_ROL, idUbicacionDeQr, indexarUbicaciones, textoConfirmacion, ubicacionesActivasDe } from '@/utils/ubicaciones'

// El mapa 3D es la vista de las ubicaciones físicas (ya no hay «Explorar»): todo «ver ubicación» lleva al mapa.
type Seccion = 'mapa' | 'buscar' | 'mercancia' | 'tareas' | 'solicitudes' | 'etiquetas' | 'etiquetas-productos' | 'asignar' | 'administrar'
interface Props {
  productos: Producto[]
  onAgregar: (producto: Producto) => { ok: boolean; mensaje: string }
  onIrAVenta: () => void
  /** Ubicación pedida por una etiqueta QR (?ubicacion=<id>); `n` cambia en cada escaneo. */
  ubicacionInicial?: { id: string; n: number } | null
  /** La campana pidió abrir «Mis tareas». */
  abrirTareas?: boolean
  onTareasAbiertas?: () => void
  /** Botones de venta: «¿Dónde está?» (ver) o «Asignar lugar» (asignar) de un producto; `n` cambia en cada pulsación. */
  solicitudProducto?: (SolicitudUbicarProducto & { n: number }) | null
}

const mensajeRespuesta = async (response: Response) => {
  const body = await response.json().catch(() => null) as { mensaje?: string; codigo?: string } | null
  if (!response.ok) throw Object.assign(new Error(body?.mensaje || `La operación falló (${response.status}).`), { codigo: body?.codigo })
  return body
}
const moneda = (valor: number) => Number(valor || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })
const TEXTO_REPORTE: Partial<Record<TipoReporteUbicacion, string>> = { UBICACION_INCORRECTA: 'Ubicación incorrecta', NO_LOCALIZADO: 'Producto no localizado', ESPACIO_LLENO: 'Ya no cabe', NECESITO_AYUDA: 'Necesito ayuda', OTRO: 'Otro problema' }
const PANEL_VACIO: PanelUbicaciones = { es_kikeadmin: false, ubicaciones: [], asignaciones: [], alias: [], reportes: [] }

export default function LocalizacionFastLook({ productos, onAgregar, onIrAVenta, ubicacionInicial, abrirTareas, onTareasAbiertas, solicitudProducto }: Props) {
  const [panel, setPanel] = useState<PanelUbicaciones | null>(null)
  const [sinInstalar, setSinInstalar] = useState(false)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [seccion, setSeccion] = useState<Seccion>('mapa')
  const [consulta, setConsulta] = useState('')
  const [enfocar, setEnfocar] = useState<{ ubicacionId: string; n: number } | null>(null)
  const [escanerQr, setEscanerQr] = useState(false)
  // Al escanear un código en «Buscar producto» rellena el buscador: buscarProductos ya trata un código exacto como 100 puntos.
  const [escanerBuscar, setEscanerBuscar] = useState(false)
  // Producto pedido desde ventas: en el mapa se listan sus ubicaciones (principal y secundarias) para cambiar entre ellas.
  const [productoFoco, setProductoFoco] = useState<string | null>(null)
  const [productoAsignar, setProductoAsignar] = useState<Producto | null>(null)
  const [asignarN, setAsignarN] = useState(0)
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
        if (vigente) { setPanel(recibido); setSinInstalar(false); setError(''); publicarPanelUbicaciones(recibido) }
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

  const solicitudAtendida = useRef(0)
  useEffect(() => {
    if (!solicitudProducto || !panel || !indice || solicitudAtendida.current === solicitudProducto.n) return
    solicitudAtendida.current = solicitudProducto.n
    const producto = productosPorId.get(solicitudProducto.productoId)
    const ubicaciones = ubicacionesActivasDe(panel, solicitudProducto.productoId)
    queueMicrotask(() => {
      setError('')
      if (solicitudProducto.modo === 'ver' && ubicaciones.length) { setProductoFoco(solicitudProducto.productoId); verEnMapa(ubicaciones[0].ubicacion.id) }
      else if (solicitudProducto.modo === 'asignar' && panel.puede_asignar && producto) { setProductoAsignar(producto); setAsignarN(solicitudProducto.n); setSeccion('asignar') }
      else setError(solicitudProducto.modo === 'ver' ? 'Este producto todavía no tiene una ubicación activa.' : 'No tienes permiso para asignar lugar a productos.')
    })
  }, [solicitudProducto, panel, indice, productosPorId, verEnMapa])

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
        <RutaUbicacion indice={indice} id={u.id} onIr={(id) => { if (id) verEnMapa(id) }} />
        <strong>{u.nombre}</strong>
        {destacada && u.instrucciones && <p className="fl-ubi-instrucciones">{u.instrucciones}</p>}
        {a.notas && <small>{a.notas}</small>}
        <small className={a.confirmado_at ? 'fl-ubi-confirmado' : 'fl-ubi-sin-confirmar'}>{a.confirmado_at ? <CheckCircle2 aria-hidden /> : <AlertTriangle aria-hidden />}{textoConfirmacion(a)}</small>
        <div className="fl-ubi-acciones">
          <button type="button" onClick={() => verEnMapa(u.id)}><MapaIcono /> Ver en mapa</button>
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
    <div className="fl-ubi-identificar" role="group" aria-label="Identificar producto">
      <button type="button" onClick={() => setEscanerBuscar(true)} aria-label="Escanear código de barras"><ScanLine /> Escanear código</button>
      <BotonEscanerFoto productos={productos} incluirProveedores onElegir={setConsulta} etiqueta="Foto o etiqueta" />
      <BotonVisionIA onElegir={setConsulta} etiqueta="Identificar con IA" />
    </div>
    <p className="fl-ubi-nota">Sólo productos físicos del inventario de FAST LOOK. El catálogo de proveedores no se incluye: búscalo en su sección.</p>
    {ubicacionesEncontradas.length > 0 && <div className="fl-ubi-chips">{ubicacionesEncontradas.map((u) => <button key={u.id} type="button" onClick={() => verEnMapa(u.id)}><MapPin /> {u.codigo} · {u.nombre}</button>)}</div>}
    {consultaDiferida.trim() && !resultados.length && <p className="fl-ubi-vacio">Sin coincidencias en el inventario para «{consultaDiferida.trim()}».</p>}
    {!consultaDiferida.trim() && <p className="fl-ubi-vacio">Escribe al menos una palabra. Puedes usar varias en cualquier orden: «chicote clutch ft150».</p>}
    <div className="fl-ubi-resultados">{resultados.map((r) => tarjetaProducto(r.producto, r.asignaciones))}</div>
  </section>

  const pestana = (id: Seccion, Icono: typeof Search, texto: string, extra?: React.ReactNode) =>
    <button type="button" className={seccion === id ? 'activo' : ''} onClick={() => { setSeccion(id); setError(''); setProductoFoco(null) }}><Icono /> {texto}{extra}</button>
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
      {pestana('mercancia', Truck, 'Llegó mercancía')}
      {pestana('tareas', ListTodo, 'Mis tareas')}
      {esAdmin && pestana('solicitudes', ClipboardList, 'Solicitudes')}
      {/* Etiquetas QR y por zona: generan PDF leyendo del panel; Admin y Vendedor las consultan e imprimen sin permisos administrativos extra. */}
      {pestana('etiquetas', QrCode, 'Etiquetas QR')}
      {pestana('etiquetas-productos', Printer, 'Etiquetas por zona')}
      {panel?.puede_asignar && pestana('asignar', MapPinPlus, 'Asignar lugar')}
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
    {seccion === 'mapa' && panel && productoFoco && productosPorId.get(productoFoco) && (() => {
      const ubicaciones = ubicacionesActivasDe(panel, productoFoco)
      return ubicaciones.length > 0 && <div className="fl-ubi-foco-producto" role="group" aria-label="Ubicaciones del producto">
        <strong>{productosPorId.get(productoFoco)!.nombre}</strong>
        <div className="fl-ubi-chips">{ubicaciones.map(({ asignacion: a, ubicacion: u }) => { const mueble = u.padre_id ? indice?.porId.get(u.padre_id) : undefined
          return <button key={a.id} type="button" className={enfocar?.ubicacionId === u.id ? 'activo' : ''} onClick={() => verEnMapa(u.id)}>
            <MapPin aria-hidden /><span><b>{u.codigo}</b> · {u.nombre}{mueble ? ` · ${mueble.codigo}` : ''} <small>({ETIQUETA_ROL[a.rol]})</small></span></button> })}</div>
        <div className="fl-ubi-acciones"><button type="button" onClick={onIrAVenta}>Volver a la venta</button></div>
      </div>
    })()}
    {seccion === 'mapa' && <MapaFastLook panel={panel} indice={indice} productos={productos} productosPorId={productosPorId} operar={operar} enfocar={enfocar} onAgregar={agregar} />}
    {cargando && !indice && seccion !== 'mapa' && <p className="fl-ubi-vacio">Cargando ubicaciones…</p>}
    {indice && seccion === 'buscar' && vistaBuscar()}
    {indice && seccion === 'mercancia' && <LlegoMercancia productos={productos} indice={indice} instalado={!!panel} operar={operar} procesando={procesando} onLocalizar={verEnMapa} />}
    {indice && seccion === 'tareas' && <TareasUbicaciones productos={productos} productosPorId={productosPorId} indice={indice} esAdmin={esAdmin} modo="mias" onLocalizar={verEnMapa} onCambio={() => void cargar()} />}
    {indice && seccion === 'solicitudes' && esAdmin && <TareasUbicaciones productos={productos} productosPorId={productosPorId} indice={indice} esAdmin modo="admin" onLocalizar={verEnMapa} onCambio={() => void cargar()} />}
    {indice && seccion === 'etiquetas' && <EtiquetasQR indice={indice} productosPorId={productosPorId} />}
    {indice && seccion === 'etiquetas-productos' && <EtiquetasProductosPorZona indice={indice} productosPorId={productosPorId} />}
    {panel && indice && seccion === 'asignar' && panel.puede_asignar && <section className="fl-ubi-seccion">
      <p className="fl-ubi-nota">Asigna el primer lugar de un producto que todavía no tiene ubicación, en un compartimento existente. Cambiar o quitar una ubicación es sólo de KIKEADMIN. No cambia existencias, precios ni costos.</p>
      <AsignarPorCompartimento key={asignarN} panel={panel} indice={indice} productos={productos} productosPorId={productosPorId} operar={operar} productoInicial={productoAsignar} onProducto={setProductoAsignar} soloCrear />
      <div className="fl-ubi-acciones"><button type="button" onClick={onIrAVenta}>Volver a la venta</button></div>
    </section>}
    {panel && indice && seccion === 'administrar' && esAdmin && <AdministrarUbicaciones panel={panel} indice={indice} productos={productos} productosPorId={productosPorId} operar={operar} procesando={procesando} onRecargar={cargar} onVer={verEnMapa} onError={setError} />}
    <ScannerCodigoBarras abierto={escanerQr} onDetect={(codigo) => { setEscanerQr(false); abrirDesdeQr(codigo) }} onCerrar={() => setEscanerQr(false)} />
    <ScannerCodigoBarras abierto={escanerBuscar} onDetect={(codigo) => { setEscanerBuscar(false); setSeccion('buscar'); setConsulta(codigo) }} onCerrar={() => setEscanerBuscar(false)} />
  </div>
}
