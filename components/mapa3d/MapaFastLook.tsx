'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Box, Crosshair, Footprints, Link2, Link2Off, Map as MapaIcono, MapPin, Plus, RefreshCw, ShoppingCart, X } from 'lucide-react'
import PlanoMapa2D from '@/components/mapa3d/PlanoMapa2D'
import type { SolicitudMapa } from '@/components/mapa3d/VisorMapa3D'
import { encabezadosUbicaciones, FotoUbicacion, type OperarUbicaciones } from '@/components/ubicaciones/comun'
import type { Producto } from '@/types'
import type { PanelUbicaciones, TipoUbicacion, Ubicacion } from '@/types/ubicaciones'
import { nombreMueble, RUTA_MAPA_3D, type DistribucionMapa, type MuebleSh3d } from '@/utils/mapa3d'
import {
  descendientes, ETIQUETA_ROL, marcadoresMapa, referenciaMapaDe, textoConfirmacion, textoRuta, TIPOS_UBICACION, ubicacionesDeObjeto, type IndiceUbicaciones,
} from '@/utils/ubicaciones'

const VisorMapa3D = dynamic(() => import('@/components/mapa3d/VisorMapa3D'), {
  ssr: false,
  loading: () => <div className="fl-mapa-carga" role="status"><strong>Preparando el visor 3D…</strong></div>,
})

interface Props {
  panel: PanelUbicaciones | null
  indice: IndiceUbicaciones | null
  productosPorId: Map<string, Producto>
  operar: OperarUbicaciones
  enfocar: { ubicacionId: string; n: number } | null
  onVerUbicacion: (id: string) => void
  onAgregar: (producto: Producto) => void
}

const soportaWebGL = () => {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')) } catch { return false }
}
const memoriaBaja = () => typeof navigator !== 'undefined' && 'deviceMemory' in navigator && Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory) <= 2

export default function MapaFastLook({ panel, indice, productosPorId, operar, enfocar, onVerUbicacion, onAgregar }: Props) {
  const [distribucion, setDistribucion] = useState<DistribucionMapa | null>(null)
  const [encabezados, setEncabezados] = useState<HeadersInit>({})
  const [errorCarga, setErrorCarga] = useState('')
  const [recarga, setRecarga] = useState(0)
  const [vista, setVista] = useState<'3d' | '2d'>(() => (typeof window === 'undefined' || !soportaWebGL() || memoriaBaja()) ? '2d' : '3d')
  const [avisoVista, setAvisoVista] = useState(() => typeof window !== 'undefined' && (!soportaWebGL() ? 'Este dispositivo no admite 3D; se muestra el plano.' : memoriaBaja() ? 'Teléfono con poca memoria: se muestra el plano. Puedes abrir el 3D.' : ''))
  const [calidad] = useState<'alta' | 'baja'>(() => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 'baja' : 'alta')
  const [seleccion, setSeleccion] = useState<MuebleSh3d | null>(null)
  const [solicitud, setSolicitud] = useState<SolicitudMapa | null>(null)
  const [aviso, setAviso] = useState('')
  const [colocarMarcador, setColocarMarcador] = useState('')
  const [vincularA, setVincularA] = useState('')
  const [nueva, setNueva] = useState<{ codigo: string; tipo: TipoUbicacion; padre: string } | null>(null)

  useEffect(() => {
    let vigente = true
    // El modelo no es público: se pide con la sesión y esos mismos encabezados descargan cada mueble.
    encabezadosUbicaciones().then(async (headers) => {
      const r = await fetch(`${RUTA_MAPA_3D}/distribucion.json`, { headers, cache: 'no-cache' })
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'Tu sesión no permite ver el mapa. Inicia sesión nuevamente.' : `No se encontró el modelo del establecimiento (${r.status}).`)
      const d = await r.json() as DistribucionMapa
      if (vigente) { setEncabezados(headers); setDistribucion(d); setErrorCarga('') }
    })
      .catch((e) => { if (vigente) setErrorCarga(e instanceof Error ? e.message : 'No se pudo cargar el modelo.') })
    return () => { vigente = false }
  }, [recarga])

  const esAdmin = !!panel?.es_kikeadmin
  const codigos = useMemo(() => {
    const mapa = new Map<string, string>()
    if (indice) for (const u of indice.porId.values()) { const r = referenciaMapaDe(indice, u.id); if (r?.objeto_id && !r.heredada && u.activa) mapa.set(r.objeto_id, mapa.has(r.objeto_id) ? `${mapa.get(r.objeto_id)} ·` : u.codigo) }
    return mapa
  }, [indice])
  const [focoUbicacion, setFocoUbicacion] = useState<string | null>(null)
  const marcadores = useMemo(() => indice ? marcadoresMapa(indice).map((m) => ({ ...m, destacado: m.id === focoUbicacion })) : [], [indice, focoUbicacion])

  // Una búsqueda o un QR pide mostrar una ubicación: se enfoca su mueble (o el de la ubicación superior) y su marcador.
  useEffect(() => {
    if (!enfocar || !indice || !distribucion) return
    const ref = referenciaMapaDe(indice, enfocar.ubicacionId)
    const u = indice.porId.get(enfocar.ubicacionId)
    queueMicrotask(() => {
      setFocoUbicacion(enfocar.ubicacionId)
      if (!ref) { setAviso(`${u?.codigo ?? 'Esta ubicación'} todavía no está marcada en el mapa.`); return }
      setSeleccion(distribucion.muebles.find((m) => m.id === ref.objeto_id) ?? null)
      setSolicitud({ tipo: 'enfocar', objetoId: ref.objeto_id ?? null, punto: ref.punto ?? null, n: enfocar.n })
      setAviso(ref.heredada ? `${u?.codigo}: se muestra ${ref.desde.codigo}, que la contiene.` : '')
    })
  }, [enfocar, indice, distribucion])

  const alSeleccionar = useCallback(async (mueble: MuebleSh3d | null, punto: [number, number, number] | null) => {
    if (colocarMarcador && mueble && punto) {
      const u = indice?.porId.get(colocarMarcador)
      const ok = await operar(`marcador-${colocarMarcador}`, { accion: 'vincular-3d', id: colocarMarcador, referencia: { version: 1, objeto_id: mueble.id, objeto_nombre: mueble.nombre, punto } }, `Marcador de ${u?.codigo ?? 'la ubicación'} colocado en ${nombreMueble(mueble.nombre)}.`)
      if (ok) setColocarMarcador('')
    }
    setSeleccion(mueble)
  }, [colocarMarcador, indice, operar])

  const vinculadas = useMemo(() => seleccion && indice ? ubicacionesDeObjeto(indice, seleccion.id).filter((u) => u.activa || esAdmin) : [], [seleccion, indice, esAdmin])
  const libres = useMemo(() => indice ? [...indice.porId.values()].filter((u) => u.activa && !u.referencia_3d).sort((a, b) => textoRuta(indice, a.id).localeCompare(textoRuta(indice, b.id))) : [], [indice])
  const activas = useMemo(() => indice ? [...indice.porId.values()].filter((u) => u.activa).sort((a, b) => textoRuta(indice, a.id).localeCompare(textoRuta(indice, b.id))) : [], [indice])

  const crearParaMueble = async () => {
    if (!seleccion || !nueva) return
    const r = await operar(`crear-mueble-${seleccion.id}`, { accion: 'guardar', id: null, version: null, datos: { codigo: nueva.codigo, nombre: nombreMueble(seleccion.nombre), tipo: nueva.tipo, padre_id: nueva.padre || null, instrucciones: null, observaciones: null, orden: 0 } })
    const id = r && typeof r.id === 'string' ? r.id : null
    if (!id) return
    if (await operar(`vincular-${id}`, { accion: 'vincular-3d', id, referencia: { version: 1, objeto_id: seleccion.id, objeto_nombre: seleccion.nombre } }, `${nueva.codigo} creada y vinculada a ${nombreMueble(seleccion.nombre)}.`)) setNueva(null)
  }

  const bloqueUbicacion = (u: Ubicacion) => {
    if (!indice) return null
    const ids = descendientes(indice, u.id)
    const asignaciones = [...ids].flatMap((id) => indice.porUbicacion.get(id) || [])
    const hijos = (indice.hijos.get(u.id) || []).filter((h) => h.activa)
    return <div key={u.id} className="fl-mapa-ubicacion">
      <FotoUbicacion ubicacion={u} />
      <div>
        <strong>{u.codigo} · {u.nombre}{!u.activa && ' (inactiva)'}</strong>
        {u.instrucciones && <p className="fl-ubi-instrucciones">{u.instrucciones}</p>}
        {hijos.length > 0 && <div className="fl-ubi-chips">{hijos.map((h) => {
          const r = referenciaMapaDe(indice, h.id)
          return <button key={h.id} type="button" onClick={() => { setFocoUbicacion(h.id); if (r?.punto) setSolicitud({ tipo: 'enfocar', objetoId: r.objeto_id ?? null, punto: r.punto, n: Date.now() }) }}><MapPin /> {h.codigo}</button>
        })}</div>}
        <small>{asignaciones.length ? `${asignaciones.length} producto(s) registrados` : 'Sin productos registrados'}</small>
        <ul className="fl-mapa-productos">{asignaciones.slice(0, 30).map((a) => { const p = productosPorId.get(a.producto_id); if (!p) return null
          return <li key={a.id}><span><b>{p.nombre}</b><small>{indice.porId.get(a.ubicacion_id)?.codigo} · {ETIQUETA_ROL[a.rol]} · Registrado: {Number(p.stock) || 0} · {textoConfirmacion(a)}</small></span>
            <button type="button" aria-label={`Agregar ${p.nombre} a la venta`} disabled={Number(p.stock) <= 0} onClick={() => onAgregar(p)}><ShoppingCart /></button></li> })}</ul>
        <div className="fl-ubi-acciones">
          <button type="button" onClick={() => onVerUbicacion(u.id)}>Abrir ubicación</button>
          {esAdmin && <button type="button" onClick={() => void operar(`desvincular-${u.id}`, { accion: 'vincular-3d', id: u.id, referencia: null }, `${u.codigo} desvinculada del mapa.`)}><Link2Off /> Desvincular</button>}
        </div>
      </div>
    </div>
  }

  if (errorCarga) return <div className="fl-ubi-error" role="alert">{errorCarga} <button type="button" onClick={() => setRecarga((n) => n + 1)}><RefreshCw /> Reintentar</button></div>
  if (!distribucion) return <div className="fl-mapa-carga" role="status"><strong>Cargando el plano…</strong></div>

  return <section className="fl-mapa">
    <div className="fl-mapa-barra-superior">
      <div className="fl-ubi-acciones">
        <button type="button" className={vista === '3d' ? 'primario' : ''} onClick={() => { setVista('3d'); setAvisoVista('') }} disabled={!soportaWebGL()}><Box /> 3D</button>
        <button type="button" className={vista === '2d' ? 'primario' : ''} onClick={() => setVista('2d')}><MapaIcono /> Plano</button>
      </div>
      <small>Modelo real: {distribucion.fuente} · {distribucion.muebles.filter((m) => m.tipo === 'MUEBLE').length} muebles · medidas en cm
        · Marco de puerta y TV: Emmanuel Puybaret / Sweet Home 3D, <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC-BY 3.0</a></small>
    </div>
    {avisoVista && <p className="fl-ubi-nota">{avisoVista}</p>}
    {aviso && <p className="fl-ubi-aviso" role="status">{aviso}<button type="button" onClick={() => setAviso('')} aria-label="Cerrar aviso"><X /></button></p>}
    {colocarMarcador && <p className="fl-ubi-aviso" role="status"><Crosshair /> Toca el punto exacto del mueble donde está {indice?.porId.get(colocarMarcador)?.codigo}.<button type="button" onClick={() => setColocarMarcador('')}>Cancelar</button></p>}
    {!panel && <p className="fl-ubi-nota">El mapa funciona con el modelo; las ubicaciones y productos aparecerán cuando estén instaladas en el servidor.</p>}
    <div className="fl-mapa-cuerpo">
      <div className="fl-mapa-escena">
        {vista === '3d'
          ? <VisorMapa3D distribucion={distribucion} encabezados={encabezados} calidad={calidad} solicitud={solicitud} marcadores={marcadores} onSeleccion={(m, p) => void alSeleccionar(m, p)}
              onFallo={(mensaje) => { setVista('2d'); setAvisoVista(`No se pudo mostrar el 3D (${mensaje}). Se muestra el plano.`) }} />
          : <PlanoMapa2D distribucion={distribucion} seleccionId={seleccion?.id ?? null} codigos={codigos} marcadores={marcadores} onSeleccion={(m) => setSeleccion(m)} />}
      </div>
      {seleccion && <aside className="fl-mapa-panel" aria-label="Mueble seleccionado">
        <header><div><span className="fl-ubi-tipo">{seleccion.tipo === 'PUERTA' ? 'Puerta' : 'Mueble'}</span><h3>{nombreMueble(seleccion.nombre)}</h3>
          <small>{Math.round(seleccion.ancho)} × {Math.round(seleccion.profundo)} × {Math.round(seleccion.alto)} cm{seleccion.elevacion ? ` · a ${Math.round(seleccion.elevacion)} cm del piso` : ''}</small></div>
          <button type="button" aria-label="Cerrar" onClick={() => setSeleccion(null)}><X /></button></header>
        {vista === '3d' && seleccion.tipo === 'MUEBLE' && <div className="fl-ubi-acciones">
          <button type="button" onClick={() => setSolicitud({ tipo: 'enfocar', objetoId: seleccion.id, n: Date.now() })}><Crosshair /> Enfocar</button>
          <button type="button" onClick={() => setSolicitud({ tipo: 'caminar', objetoId: seleccion.id, n: Date.now() })}><Footprints /> Caminar aquí</button></div>}
        {vinculadas.map(bloqueUbicacion)}
        {panel && !vinculadas.length && seleccion.tipo === 'MUEBLE' && <p className="fl-ubi-pendiente"><MapPin /> Este mueble todavía no tiene una ubicación registrada.</p>}
        {esAdmin && seleccion.tipo === 'MUEBLE' && <div className="fl-mapa-admin">
          <strong>KIKEADMIN</strong>
          {nueva ? <div className="fl-ubi-form">
            <label>Código visible<input value={nueva.codigo} maxLength={30} autoCapitalize="characters" onChange={(e) => setNueva({ ...nueva, codigo: e.target.value.toUpperCase() })} placeholder="V1" /></label>
            <label>Tipo<select value={nueva.tipo} onChange={(e) => setNueva({ ...nueva, tipo: e.target.value as TipoUbicacion })}>{TIPOS_UBICACION.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}</select></label>
            <label className="ancho">Dentro de<select value={nueva.padre} onChange={(e) => setNueva({ ...nueva, padre: e.target.value })}><option value="">— Nivel superior —</option>{activas.map((u) => <option key={u.id} value={u.id}>{indice ? textoRuta(indice, u.id) : u.codigo}</option>)}</select></label>
            <div className="fl-ubi-acciones ancho"><button type="button" className="primario" disabled={!nueva.codigo.trim()} onClick={() => void crearParaMueble()}>Crear y vincular</button><button type="button" onClick={() => setNueva(null)}>Cancelar</button></div>
          </div> : <div className="fl-ubi-acciones"><button type="button" onClick={() => setNueva({ codigo: '', tipo: 'MUEBLE', padre: '' })}><Plus /> Crear ubicación para este mueble</button></div>}
          <div className="fl-ubi-acciones">
            <select aria-label="Ubicación existente" value={vincularA} onChange={(e) => setVincularA(e.target.value)}><option value="">Vincular una ubicación existente…</option>{libres.map((u) => <option key={u.id} value={u.id}>{indice ? textoRuta(indice, u.id) : u.codigo} · {u.nombre}</option>)}</select>
            <button type="button" disabled={!vincularA} onClick={() => void operar(`vincular-${vincularA}`, { accion: 'vincular-3d', id: vincularA, referencia: { version: 1, objeto_id: seleccion.id, objeto_nombre: seleccion.nombre } }, 'Ubicación vinculada al mueble.').then((ok) => ok && setVincularA(''))}><Link2 /> Vincular</button>
          </div>
          {vista === '3d' && <div className="fl-ubi-acciones">
            <select aria-label="Colocar marcador" value={colocarMarcador} onChange={(e) => setColocarMarcador(e.target.value)}><option value="">Marcar un compartimento con un punto…</option>{activas.map((u) => <option key={u.id} value={u.id}>{indice ? textoRuta(indice, u.id) : u.codigo}</option>)}</select>
          </div>}
          <small>Los compartimentos que no existen como objeto en el modelo se marcan con un punto sobre su mueble; el punto respeta la posición real que elijas.</small>
        </div>}
      </aside>}
    </div>
  </section>
}
