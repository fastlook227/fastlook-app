'use client'

import { useDeferredValue, useMemo, useState } from 'react'
import { CheckCircle2, Hand, Map as MapaIcono, MapPin, PackagePlus, ScanLine, Search, XCircle } from 'lucide-react'
import ImagenProducto from '@/components/ImagenProducto'
import ScannerCodigoBarras from '@/components/codigos-barras/ScannerCodigoBarras'
import { FotoUbicacion, RutaUbicacion, type OperarUbicaciones } from '@/components/ubicaciones/comun'
import type { Producto } from '@/types'
import type { TipoReporteUbicacion } from '@/types/ubicaciones'
import { buscarProductos, ETIQUETA_ROL, type IndiceUbicaciones } from '@/utils/ubicaciones'

interface Props {
  productos: Producto[]
  indice: IndiceUbicaciones
  instalado: boolean
  operar: OperarUbicaciones
  procesando: Set<string>
  onLocalizar: (ubicacionId: string) => void
}

const REPORTES: { tipo: TipoReporteUbicacion; texto: string; icono: typeof Hand }[] = [
  { tipo: 'ESPACIO_LLENO', texto: 'Ya no cabe aquí', icono: XCircle },
  { tipo: 'UBICACION_INCORRECTA', texto: 'La ubicación está mal', icono: MapPin },
  { tipo: 'NECESITO_AYUDA', texto: 'Necesito ayuda', icono: Hand },
]

/** Acomodo de mercancía recibida. Registrar el acomodo NO toca existencias: la entrada al inventario se hace como siempre. */
export default function LlegoMercancia({ productos, indice, instalado, operar, procesando, onLocalizar }: Props) {
  const [consulta, setConsulta] = useState('')
  const [escaner, setEscaner] = useState(false)
  const [elegido, setElegido] = useState<string | null>(null)
  const [cantidad, setCantidad] = useState('')
  const [reporte, setReporte] = useState<{ tipo: TipoReporteUbicacion; comentario: string; ubicacionId: string | null } | null>(null)
  const diferida = useDeferredValue(consulta)
  const resultados = useMemo(() => buscarProductos(productos, indice, diferida, 12), [productos, indice, diferida])
  const producto = elegido ? productos.find((p) => p.id === elegido) ?? null : null
  const asignaciones = producto ? indice.porProducto.get(producto.id) || [] : []

  const alEscanear = (codigo: string) => {
    setEscaner(false)
    const limpio = codigo.trim()
    const exacto = productos.find((p) => p.codigo_barras === limpio || p.codigo === limpio)
    if (exacto) { setElegido(exacto.id); setConsulta('') } else setConsulta(limpio)
  }
  const acomodar = async (ubicacionId: string, codigo: string) => {
    if (!producto) return
    const n = Number.parseInt(cantidad, 10)
    const ok = await operar(`acomodar-${producto.id}-${ubicacionId}`, { accion: 'acomodar', productoId: producto.id, ubicacionId, cantidad: n > 0 ? n : null }, `Acomodo registrado en ${codigo}. Las existencias no cambiaron.`)
    if (ok) { setCantidad(''); setElegido(null) }
  }
  const enviarReporte = async () => {
    if (!reporte) return
    const ok = await operar(`reporte-acomodo-${producto?.id ?? 'nuevo'}`, { accion: 'reportar', productoId: producto?.id ?? null, ubicacionId: reporte.ubicacionId, tipo: reporte.tipo, comentario: reporte.comentario.trim() || null }, 'Aviso enviado a KIKEADMIN.')
    if (ok) setReporte(null)
  }

  if (!instalado) return <p className="fl-ubi-nota">«Llegó mercancía» estará disponible cuando las ubicaciones se instalen en el servidor.</p>
  return <section className="fl-ubi-seccion">
    <p className="fl-ubi-nota">Busca o escanea lo que llegó para ver dónde se acomoda. Registrar el acomodo <b>no suma existencias</b>; la entrada al inventario se captura como siempre.</p>
    {!producto && <>
      <div className="fl-ubi-fila-buscar">
        <label className="fl-ubi-buscador"><Search aria-hidden /><input type="search" value={consulta} onChange={(e) => setConsulta(e.target.value)} placeholder="Nombre, código o código de barras" aria-label="Buscar producto recibido" /></label>
        <button type="button" onClick={() => setEscaner(true)}><ScanLine /> Escanear</button>
      </div>
      <div className="fl-ubi-tarjetas">{resultados.map((r) => <button key={r.producto.id} type="button" className="fl-ubi-tarjeta" onClick={() => { setElegido(r.producto.id); setReporte(null) }}>
        <ImagenProducto src={r.producto.imagen_url} miniatura={r.producto.imagen_thumbnail_url} usarPrincipal={r.producto.usar_imagen_principal} alt={r.producto.nombre} className="fl-ubi-fila-img" />
        <span><b>{r.producto.nombre}</b><code>{r.producto.codigo}</code><small>{r.asignaciones.length ? `Va en ${indice.porId.get(r.asignaciones[0].ubicacion_id)?.codigo}` : 'Ubicación pendiente de registrar'}</small></span></button>)}</div>
      {diferida.trim() && !resultados.length && <p className="fl-ubi-vacio">No está en el inventario. Si es un producto nuevo, avisa a KIKEADMIN.</p>}
      <div className="fl-ubi-acciones"><button type="button" onClick={() => setReporte({ tipo: 'PRODUCTO_NUEVO', comentario: consulta.trim() ? `Llegó: ${consulta.trim()}` : '', ubicacionId: null })}><PackagePlus /> Llegó un producto nuevo</button></div>
    </>}
    {producto && <article className="fl-ubi-producto">
      <header>
        <ImagenProducto src={producto.imagen_url} miniatura={producto.imagen_thumbnail_url} usarPrincipal={producto.usar_imagen_principal} alt={producto.nombre} className="fl-ubi-producto-img" />
        <div><h3>{producto.nombre}</h3><p className="fl-ubi-meta"><code>{producto.codigo}</code></p>
          <label className="fl-ubi-cantidad">Piezas acomodadas (opcional)<input type="number" min={1} max={100000} inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value)} /></label>
          <div className="fl-ubi-acciones"><button type="button" onClick={() => { setElegido(null); setReporte(null) }}>Elegir otro</button></div></div>
      </header>
      {!asignaciones.length && <div className="fl-ubi-pendiente"><MapPin /><div><strong>Ubicación pendiente de registrar</strong><small>Déjalo a la vista y avisa a KIKEADMIN para que le asigne lugar.</small></div></div>}
      <div className="fl-ubi-ubicaciones">{asignaciones.map((a, i) => { const u = indice.porId.get(a.ubicacion_id); if (!u) return null
        return <div key={a.id} className={`fl-ubi-asignacion${i === 0 ? ' principal' : ''}`}>
          {i === 0 && <FotoUbicacion ubicacion={u} />}
          <div><span className={`fl-ubi-rol ${a.rol.toLowerCase()}`}>{ETIQUETA_ROL[a.rol]}</span><RutaUbicacion indice={indice} id={u.id} /><strong>{u.nombre}</strong>
            {u.instrucciones && <p className="fl-ubi-instrucciones">{u.instrucciones}</p>}
            <div className="fl-ubi-acciones">
              <button type="button" onClick={() => onLocalizar(u.id)}><MapaIcono /> Localizar en mapa</button>
              <button type="button" className="primario" disabled={procesando.has(`acomodar-${producto.id}-${u.id}`)} onClick={() => void acomodar(u.id, u.codigo)}><CheckCircle2 /> Terminé de acomodar</button>
            </div></div></div> })}</div>
      <div className="fl-ubi-acciones">{REPORTES.map(({ tipo, texto, icono: Icono }) => <button key={tipo} type="button" onClick={() => setReporte({ tipo, comentario: '', ubicacionId: asignaciones[0]?.ubicacion_id ?? null })}><Icono /> {texto}</button>)}</div>
    </article>}
    {reporte && <div className="fl-ubi-reporte" role="dialog" aria-label="Avisar a KIKEADMIN">
      <strong>{reporte.tipo === 'PRODUCTO_NUEVO' ? 'Producto nuevo' : REPORTES.find((r) => r.tipo === reporte.tipo)?.texto}</strong>
      <textarea maxLength={1000} rows={3} placeholder={reporte.tipo === 'PRODUCTO_NUEVO' ? 'Nombre, marca, cantidad, proveedor…' : '¿Qué pasa? (opcional)'} value={reporte.comentario} onChange={(e) => setReporte({ ...reporte, comentario: e.target.value })} />
      <div className="fl-ubi-acciones"><button type="button" className="primario" disabled={reporte.tipo === 'PRODUCTO_NUEVO' && !reporte.comentario.trim()} onClick={() => void enviarReporte()}>Enviar aviso</button><button type="button" onClick={() => setReporte(null)}>Cancelar</button></div>
    </div>}
    <ScannerCodigoBarras abierto={escaner} onDetect={alEscanear} onCerrar={() => setEscaner(false)} />
  </section>
}
