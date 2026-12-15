'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ChevronLeft, ChevronRight, Maximize2, ZoomIn } from 'lucide-react'
import PlanoMapa2D from '@/components/mapa3d/PlanoMapa2D'
import type { SolicitudMapa } from '@/components/mapa3d/VisorMapa3D'
import AgregarProductosUbicacion from '@/components/ubicaciones/AgregarProductosUbicacion'
import { encabezadosUbicaciones, type OperarUbicaciones } from '@/components/ubicaciones/comun'
import type { Producto } from '@/types'
import type { PanelUbicaciones } from '@/types/ubicaciones'
import { encuadreObjeto, RUTA_MAPA_3D, type DistribucionMapa, type MuebleSh3d } from '@/utils/mapa3d'
import { nombreFila, recorridoCompartimentos } from '@/utils/nombresUbicaciones'
import { ETIQUETA_ROL, marcadoresMapa, normalizarBusqueda, referenciaMapaDe, type IndiceUbicaciones } from '@/utils/ubicaciones'

const VisorMapa3D = dynamic(() => import('@/components/mapa3d/VisorMapa3D'), {
  ssr: false,
  loading: () => <div className="fl-mapa-carga" role="status"><strong>Preparando el visor 3D…</strong></div>,
})
const soportaWebGL = () => {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')) } catch { return false }
}

interface Props {
  panel: PanelUbicaciones
  indice: IndiceUbicaciones
  productos: Producto[]
  productosPorId: Map<string, Producto>
  operar: OperarUbicaciones
  /** Llega preseleccionado desde «Pendientes» o «Reportes → Corregir». */
  productoInicial: Producto | null
  onProducto: (producto: Producto | null) => void
  /** Admin desde ventas: sólo la primera ubicación del producto (asignar_lugar_producto). */
  soloCrear?: boolean
}

/**
 * «Asignar productos» por compartimento (sólo KIKEADMIN): recorrido físico con flechas, selector y minimapa sincronizados con el 3D.
 * Navegar sólo cambia el destino del formulario: nada se guarda hasta pulsar «Asignar <producto> a <código>».
 */
export default function AsignarPorCompartimento({ panel, indice, productos, productosPorId, operar, productoInicial, onProducto, soloCrear }: Props) {
  const [distribucion, setDistribucion] = useState<DistribucionMapa | null>(null)
  const [encabezados, setEncabezados] = useState<HeadersInit>({})
  const [errorCarga, setErrorCarga] = useState('')
  const [con3d, setCon3d] = useState(() => typeof window !== 'undefined' && soportaWebGL())
  const [modo, setModo] = useState<'tienda' | 'mueble'>('tienda')
  const [actualId, setActualId] = useState<string | null>(null)
  const [filtro, setFiltro] = useState('')
  const [aviso, setAviso] = useState('')
  // «Ver tienda completa» vale sólo para el compartimento en que se pidió: al cambiar de compartimento vuelve el acercamiento automático.
  const [completaEn, setCompletaEn] = useState<string | null>(null)

  useEffect(() => {
    let vigente = true
    encabezadosUbicaciones().then(async (headers) => {
      const r = await fetch(`${RUTA_MAPA_3D}/distribucion.json`, { headers, cache: 'no-cache' })
      if (!r.ok) throw new Error(`No se pudo leer el mapa publicado (${r.status}).`)
      const d = await r.json() as DistribucionMapa
      if (vigente) { setEncabezados(headers); setDistribucion(d) }
    }).catch((e) => { if (vigente) setErrorCarga(e instanceof Error ? e.message : 'No se pudo leer el mapa publicado.') })
    return () => { vigente = false }
  }, [])

  const { pasos, sinVinculo } = useMemo(() => distribucion
    ? recorridoCompartimentos(panel.ubicaciones, distribucion.muebles.filter((m) => m.tipo === 'MUEBLE' || m.tipo === 'VOLUMEN'))
    : { pasos: [], sinVinculo: [] }, [panel, distribucion])
  const actual = pasos.find((p) => p.ubicacion.id === actualId) ?? pasos[0]
  const lista = useMemo(() => modo === 'tienda' || !actual ? pasos : pasos.filter((p) => p.muebleId === actual.muebleId), [modo, pasos, actual])
  const posicion = actual ? lista.indexOf(actual) : -1
  const ir = (i: number) => { const p = lista[i]; if (p) { setActualId(p.ubicacion.id); setAviso('') } }

  // Cada cambio de compartimento enfoca y resalta su caja en el 3D (sin guardar nada); «Ver tienda completa» aleja la cámara sin quitar el resaltado.
  const objetoActual = actual?.objetoId ?? null
  const completa = !!actual && completaEn === actual.ubicacion.id
  const solicitud = useMemo<SolicitudMapa | null>(() => {
    if (!objetoActual) return null
    const n = pasos.findIndex((p) => p.objetoId === objetoActual) * 2
    return completa ? { tipo: 'general', n: n + 1 } : { tipo: 'enfocar', objetoId: objetoActual, n }
  }, [objetoActual, pasos, completa])
  // Minimapa: acercado al mueble del compartimento (o al propio compartimento si es independiente).
  const encuadre = useMemo(() => {
    if (!actual || completa || !distribucion) return null
    const marco = (actual.muebleId && referenciaMapaDe(indice, actual.muebleId)?.objeto_id) || actual.objetoId
    const objeto = distribucion.muebles.find((m) => m.id === marco) ?? distribucion.muebles.find((m) => m.id === actual.objetoId)
    return objeto ? encuadreObjeto(objeto) : null
  }, [actual, completa, distribucion, indice])
  // Acercado sólo se rotula el compartimento activo: en planta las filas de un mueble se enciman y los códigos no se leerían.
  const codigos = useMemo(() => new Map(completa ? pasos.map((p) => [p.objetoId, p.ubicacion.codigo]) : actual ? [[actual.objetoId, actual.ubicacion.codigo]] : []), [pasos, actual, completa])
  const centroActual = useMemo(() => { const m = distribucion?.muebles.find((x) => x.id === objetoActual); return m ? [{ id: m.id, punto: [m.x, 0, m.y] as [number, number, number], destacado: true }] : [] }, [distribucion, objetoActual])
  const marcadores = useMemo(() => marcadoresMapa(indice), [indice])
  // Tocar el 3D o el minimapa: un compartimento lo elige; un mueble elige su primer compartimento.
  const alTocar = useCallback((m: MuebleSh3d | null) => {
    if (!m) return
    const delMueble = (id: string) => pasos.find((p) => p.muebleId && referenciaMapaDe(indice, p.muebleId)?.objeto_id === id)
    const paso = pasos.find((p) => p.objetoId === m.id) ?? delMueble(m.id) ?? (m.grupo ? delMueble(m.grupo) : undefined)
    if (paso) { setActualId(paso.ubicacion.id); setAviso('') }
    else setAviso(`«${m.nombre}» no tiene compartimentos vinculados. Si debería tenerlos, revísalo en Mapa 3D → «Corrección avanzada».`)
  }, [pasos, indice])

  const opciones = useMemo(() => {
    const q = normalizarBusqueda(filtro)
    const r = q ? lista.filter((p) => normalizarBusqueda(`${p.ubicacion.codigo} ${p.ubicacion.nombre}`).includes(q)) : lista
    return actual && !r.includes(actual) ? [actual, ...r] : r
  }, [filtro, lista, actual])

  if (errorCarga) return <p className="fl-ubi-error" role="alert">{errorCarga}</p>
  if (!distribucion) return <p className="fl-ubi-vacio" role="status">Leyendo el mapa publicado…</p>

  const u = actual?.ubicacion
  const mueble = u?.padre_id ? indice.porId.get(u.padre_id) : undefined
  const nivel = actual && actual.filas > 1 ? nombreFila(actual.fila, actual.filas) : ''
  const asignados = u ? indice.porUbicacion.get(u.id) || [] : []

  return <section className="fl-asig" aria-label="Asignar productos por compartimento">
    {sinVinculo.length > 0 && <p className="fl-ubi-error" role="alert"><AlertTriangle aria-hidden /> {sinVinculo.length} compartimento(s) sin vínculo válido con el modelo 3D: {sinVinculo.map((x) => x.codigo).join(', ')}. No se recorren aquí; vincúlalos en Mapa 3D → «Corrección avanzada».</p>}
    {!actual ? <p className="fl-ubi-vacio">No hay compartimentos vinculados al modelo 3D. Impórtalos desde «Importar Sweet Home 3D».</p> : <>
      <div className="fl-asig-modos" role="group" aria-label="Recorrer">
        <button type="button" className={modo === 'tienda' ? 'activo' : ''} aria-pressed={modo === 'tienda'} onClick={() => setModo('tienda')}>Toda la tienda</button>
        <button type="button" className={modo === 'mueble' ? 'activo' : ''} aria-pressed={modo === 'mueble'} onClick={() => setModo('mueble')}>Por mueble{mueble ? ` (${mueble.codigo})` : actual.muebleId ? '' : ' (independientes)'}</button>
      </div>
      <div className="fl-asig-nav">
          <button type="button" className="fl-asig-flecha" aria-label="Compartimento anterior" disabled={posicion <= 0} onClick={() => ir(posicion - 1)}><ChevronLeft /></button>
          <div className="fl-asig-selector">
            <strong aria-live="polite">Compartimento {posicion + 1} de {lista.length}</strong>
            <input type="search" value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar código (V1-A2)" aria-label="Buscar compartimento" />
            <select value={actual.ubicacion.id} aria-label="Compartimento" onChange={(e) => { setActualId(e.target.value); setAviso('') }}>
              {opciones.map((p) => <option key={p.ubicacion.id} value={p.ubicacion.id}>{p.ubicacion.codigo} · {p.ubicacion.nombre}</option>)}
            </select>
          </div>
          <button type="button" className="fl-asig-flecha" aria-label="Compartimento siguiente" disabled={posicion >= lista.length - 1} onClick={() => ir(posicion + 1)}><ChevronRight /></button>
      </div>
      {aviso && <p className="fl-ubi-aviso" role="status">{aviso}</p>}
      <div className="fl-asig-cuerpo">
        <div className="fl-asig-mapas">
          {con3d && <div className="fl-mapa-escena fl-asig-escena">
            <VisorMapa3D distribucion={distribucion} encabezados={encabezados} solicitud={solicitud} marcadores={marcadores} onSeleccion={alTocar} onAviso={setAviso}
              onFallo={(mensaje) => { setCon3d(false); setAviso(`No se pudo mostrar el 3D (${mensaje}). Usa el minimapa.`) }} />
          </div>}
          <div className={`fl-asig-minimapa${con3d ? '' : ' solo'}`}>
            <PlanoMapa2D distribucion={distribucion} seleccionId={actual.objetoId} codigos={codigos} marcadores={centroActual} onSeleccion={alTocar} encuadre={encuadre} />
            <button type="button" className="fl-asig-vista" onClick={() => setCompletaEn(completa ? null : actual.ubicacion.id)}>
              {completa ? <><ZoomIn aria-hidden /> Acercar al mueble</> : <><Maximize2 aria-hidden /> Ver tienda completa</>}</button>
          </div>
        </div>
        <aside className="fl-asig-panel" aria-label="Compartimento seleccionado">
          <header><span className="fl-ubi-tipo">Compartimento</span><h3>{u!.codigo} · {u!.nombre}</h3></header>
          <dl className="fl-asig-datos">
            <div><dt>Mueble</dt><dd>{mueble ? `${mueble.codigo} · ${mueble.nombre}` : 'Ubicación independiente (sin mueble)'}</dd></div>
            {mueble && <div><dt>Nivel</dt><dd>{nivel || 'Único'} · posición {actual.columna} desde la izquierda</dd></div>}
            {u!.instrucciones && <div><dt>Cómo llegar</dt><dd>{u!.instrucciones}</dd></div>}
            {u!.observaciones && <div><dt>Observaciones</dt><dd>{u!.observaciones}</dd></div>}
          </dl>
          <h4>Productos aquí ({asignados.length})</h4>
          {asignados.length ? <ul className="fl-mapa-productos">{asignados.map((a) => { const p = productosPorId.get(a.producto_id)
            return <li key={a.id}><span><b>{p?.nombre || 'Producto no cargado'}</b><small>{p?.codigo} · {ETIQUETA_ROL[a.rol]}</small></span></li> })}</ul>
            : <p className="fl-ubi-vacio">Vacío.</p>}
          <AgregarProductosUbicacion productos={productos} indice={indice} destinos={[u!]} destinoFijo={u!.id} productoInicial={productoInicial} abiertoInicial onProducto={onProducto} soloCrear={soloCrear} operar={operar} />
        </aside>
      </div>
    </>}
  </section>
}
