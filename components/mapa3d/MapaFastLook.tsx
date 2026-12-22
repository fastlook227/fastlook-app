'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Box, Crosshair, Eye, EyeOff, Footprints, Link2, Link2Off, Map as MapaIcono, MapPin, RefreshCw, ShoppingCart, X } from 'lucide-react'
import PlanoMapa2D from '@/components/mapa3d/PlanoMapa2D'
import type { SolicitudMapa } from '@/components/mapa3d/VisorMapa3D'
import AgregarProductosUbicacion from '@/components/ubicaciones/AgregarProductosUbicacion'
import EditarUbicacion from '@/components/ubicaciones/EditarUbicacion'
import { encabezadosUbicaciones, FotoUbicacion, type OperarUbicaciones } from '@/components/ubicaciones/comun'
import type { Producto } from '@/types'
import type { PanelUbicaciones, RolUbicacion, Ubicacion } from '@/types/ubicaciones'
import { esCodigoProvisional } from '@/utils/importadorSh3d'
import { esSeleccionable, nombreMueble, RUTA_MAPA_3D, type DistribucionMapa, type MuebleSh3d } from '@/utils/mapa3d'
import {
  compartimentosInvisibles, descendientes, destinosDesde, ETIQUETA_ROL, marcadoresMapa, referenciaMapaDe, textoConfirmacion, textoRuta, ubicacionesDeObjeto, type IndiceUbicaciones,
} from '@/utils/ubicaciones'

const VisorMapa3D = dynamic(() => import('@/components/mapa3d/VisorMapa3D'), {
  ssr: false,
  loading: () => <div className="fl-mapa-carga" role="status"><strong>Preparando el visor 3D…</strong></div>,
})

interface Props {
  panel: PanelUbicaciones | null
  indice: IndiceUbicaciones | null
  productos: Producto[]
  productosPorId: Map<string, Producto>
  operar: OperarUbicaciones
  enfocar: { ubicacionId: string; n: number } | null
  onAgregar: (producto: Producto) => void
}

const soportaWebGL = () => {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')) } catch { return false }
}
const memoriaBaja = () => typeof navigator !== 'undefined' && 'deviceMemory' in navigator && Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory) <= 2

export default function MapaFastLook({ panel, indice, productos, productosPorId, operar, enfocar, onAgregar }: Props) {
  const [distribucion, setDistribucion] = useState<DistribucionMapa | null>(null)
  const [encabezados, setEncabezados] = useState<HeadersInit>({})
  const [errorCarga, setErrorCarga] = useState('')
  const [recarga, setRecarga] = useState(0)
  const [vista, setVista] = useState<'3d' | '2d'>(() => (typeof window === 'undefined' || !soportaWebGL() || memoriaBaja()) ? '2d' : '3d')
  const [avisoVista, setAvisoVista] = useState(() => typeof window !== 'undefined' && (!soportaWebGL() ? 'Este dispositivo no admite 3D; se muestra el plano.' : memoriaBaja() ? 'Teléfono con poca memoria: se muestra el plano. Puedes abrir el 3D.' : ''))
  const [seleccion, setSeleccion] = useState<MuebleSh3d | null>(null)
  const [solicitud, setSolicitud] = useState<SolicitudMapa | null>(null)
  const [aviso, setAviso] = useState('')
  const [vincularA, setVincularA] = useState('')
  // Mientras KIKEADMIN edita, en el teléfono el mapa queda fijo arriba (más chico) para no perder de vista lo seleccionado.
  const [editando, setEditando] = useState(false)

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
  const [marcarInvisibles, setMarcarInvisibles] = useState(false)
  const marcadores = useMemo(() => indice ? marcadoresMapa(indice).map((m) => ({ ...m, destacado: m.id === focoUbicacion })) : [], [indice, focoUbicacion])
  const invisibles = useMemo(() => indice && distribucion ? compartimentosInvisibles(indice, distribucion) : { conContorno: [], sinPosicion: [] }, [indice, distribucion])
  // Un contorno por mueble (no por compartimento): si dos compartimentos heredan la misma caja, van juntos y la UI pide elegir.
  const contornos = useMemo(() => {
    if (!marcarInvisibles) return []
    const porMueble = new Map<string, { caja: MuebleSh3d; ubicaciones: { id: string; codigo: string }[] }>()
    for (const { ubicacion, mueble } of invisibles.conContorno) {
      const grupo = porMueble.get(mueble.id) ?? { caja: mueble, ubicaciones: [] }
      grupo.ubicaciones.push({ id: ubicacion.id, codigo: ubicacion.codigo })
      porMueble.set(mueble.id, grupo)
    }
    return [...porMueble.values()].map((g) => ({ caja: g.caja, ubicaciones: g.ubicaciones, destacado: g.ubicaciones.some((u) => u.id === focoUbicacion) }))
  }, [marcarInvisibles, invisibles, focoUbicacion])
  const [elegirInvisible, setElegirInvisible] = useState<{ id: string; codigo: string }[] | null>(null)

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

  const alSeleccionar = useCallback((mueble: MuebleSh3d | null) => setSeleccion(mueble), [])
  const alAviso = useCallback((mensaje: string) => setAviso(mensaje), [])
  const abrirInvisible = useCallback((ubicacionId: string) => {
    if (!indice || !distribucion) return
    const ref = referenciaMapaDe(indice, ubicacionId)
    const mueble = ref?.objeto_id ? distribucion.muebles.find((m) => m.id === ref.objeto_id) ?? null : null
    setFocoUbicacion(ubicacionId)
    setSeleccion(mueble)
    setElegirInvisible(null)
    setAviso('')
  }, [indice, distribucion])
  const alContorno = useCallback((ubis: { id: string; codigo: string }[]) => {
    if (ubis.length === 1) abrirInvisible(ubis[0].id)
    else if (ubis.length > 1) setElegirInvisible(ubis)
  }, [abrirInvisible])

  // Un objeto sin ubicación propia dentro de un grupo de Sweet Home 3D muestra la del grupo (p. ej. la vitrina dentro del grupo «V1 | Vitrina 1»).
  const vinculadas = useMemo(() => {
    if (!seleccion || !indice) return []
    const propias = ubicacionesDeObjeto(indice, seleccion.id)
    return (propias.length || !seleccion.grupo ? propias : ubicacionesDeObjeto(indice, seleccion.grupo)).filter((u) => u.activa || esAdmin)
  }, [seleccion, indice, esAdmin])
  // Sólo para «Corrección avanzada»: ubicaciones existentes que no están vinculadas a ningún objeto del mapa.
  const libres = useMemo(() => indice ? [...indice.porId.values()].filter((u) => u.activa && !u.referencia_3d).sort((a, b) => textoRuta(indice, a.id).localeCompare(textoRuta(indice, b.id))) : [], [indice])
  const [verTodos, setVerTodos] = useState<Set<string>>(new Set())

  const bloqueUbicacion = (u: Ubicacion) => {
    if (!indice) return null
    const ids = descendientes(indice, u.id)
    const asignaciones = [...ids].flatMap((id) => indice.porUbicacion.get(id) || [])
    const hijos = (indice.hijos.get(u.id) || []).filter((h) => h.activa)
    return <div key={u.id} className="fl-mapa-ubicacion">
      <FotoUbicacion ubicacion={u} />
      <div>
        <strong>{u.codigo} · {u.nombre}{!u.activa && ' (inactiva)'}</strong>
        {esCodigoProvisional(u.codigo) && <small className="fl-ubi-provisional">Código provisional{esAdmin ? ': asígnale nombre y código comercial con «Editar datos».' : ''}</small>}
        {u.padre_id ? <small>Dentro de {indice.porId.get(u.padre_id)?.codigo} · {indice.porId.get(u.padre_id)?.nombre}</small> : u.tipo === 'COMPARTIMENTO' && <small>Ubicación independiente (sin mueble)</small>}
        {u.instrucciones && <p className="fl-ubi-instrucciones">{u.instrucciones}</p>}
        {u.observaciones && <p className="fl-ubi-nota">{u.observaciones}</p>}
        {hijos.length > 0 && <div className="fl-ubi-chips">{hijos.map((h) => {
          const r = referenciaMapaDe(indice, h.id)
          return <button key={h.id} type="button" onClick={() => { setFocoUbicacion(h.id); if (r?.punto) setSolicitud({ tipo: 'enfocar', objetoId: r.objeto_id ?? null, punto: r.punto, n: Date.now() }) }}><MapPin /> {h.codigo}</button>
        })}</div>}
        <small>{asignaciones.length ? `${asignaciones.length} producto(s) registrados` : 'Sin productos registrados'}</small>
        <ul className="fl-mapa-productos">{(verTodos.has(u.id) ? asignaciones : asignaciones.slice(0, 30)).map((a) => { const p = productosPorId.get(a.producto_id); if (!p) return null
          return <li key={a.id}><span><b>{p.nombre}</b><small>{indice.porId.get(a.ubicacion_id)?.codigo} · {ETIQUETA_ROL[a.rol]} · Registrado: {Number(p.stock) || 0} · {textoConfirmacion(a)}</small></span>
            {esAdmin && <select aria-label={`Papel de ${p.nombre} en ${indice.porId.get(a.ubicacion_id)?.codigo}`} value={a.rol}
              onChange={(e) => void operar(`asignar-${a.producto_id}-${a.ubicacion_id}`, { accion: 'asignar', productoId: a.producto_id, ubicacionId: a.ubicacion_id, rol: e.target.value as RolUbicacion, notas: a.notas ?? null }, `${p.nombre}: ${ETIQUETA_ROL[e.target.value as RolUbicacion].toLowerCase()}.`)}>
              {(Object.keys(ETIQUETA_ROL) as RolUbicacion[]).map((r) => <option key={r} value={r}>{ETIQUETA_ROL[r]}</option>)}</select>}
            {esAdmin && <button type="button" aria-label={`Quitar ${p.nombre} de ${indice.porId.get(a.ubicacion_id)?.codigo}`} onClick={() => { if (window.confirm(`¿Quitar ${p.nombre} de ${indice.porId.get(a.ubicacion_id)?.codigo}? El producto y su stock no cambian.`)) void operar(`quitar-${a.producto_id}-${a.ubicacion_id}`, { accion: 'quitar', productoId: a.producto_id, ubicacionId: a.ubicacion_id }, `${p.nombre} quitado de esta ubicación.`) }}><X /></button>}
            <button type="button" aria-label={`Agregar ${p.nombre} a la venta`} disabled={Number(p.stock) <= 0} onClick={() => onAgregar(p)}><ShoppingCart /></button></li> })}</ul>
        {asignaciones.length > 30 && !verTodos.has(u.id) && <button type="button" onClick={() => setVerTodos((v) => new Set(v).add(u.id))}>Ver los {asignaciones.length} productos</button>}
        {esAdmin && <div className="fl-ubi-acciones">
          <EditarUbicacion key={`${u.id}-${u.version}`} ubicacion={u} indice={indice} operar={operar} onAbierto={setEditando} />
        </div>}
      </div>
    </div>
  }

  if (errorCarga) return <div className="fl-ubi-error" role="alert">{errorCarga} <button type="button" onClick={() => setRecarga((n) => n + 1)}><RefreshCw /> Reintentar</button></div>
  if (!distribucion) return <div className="fl-mapa-carga" role="status"><strong>Cargando el plano…</strong></div>

  return <section className={`fl-mapa${editando ? ' editando' : ''}`}>
    <div className="fl-mapa-barra-superior">
      <div className="fl-ubi-acciones">
        <button type="button" className={vista === '3d' ? 'primario' : ''} onClick={() => { setVista('3d'); setAvisoVista('') }} disabled={!soportaWebGL()}><Box /> 3D</button>
        <button type="button" className={vista === '2d' ? 'primario' : ''} onClick={() => setVista('2d')}><MapaIcono /> Plano</button>
        {indice && (invisibles.conContorno.length > 0 || invisibles.sinPosicion.length > 0) && <button type="button" aria-pressed={marcarInvisibles}
          className={marcarInvisibles ? 'primario' : ''} onClick={() => setMarcarInvisibles((v) => !v)}
          title="Marca con contorno punteado los compartimientos registrados sin un volumen propio en el modelo 3D">
          {marcarInvisibles ? <EyeOff /> : <Eye />} Marcar compartimentos invisibles{invisibles.conContorno.length ? ` (${invisibles.conContorno.length})` : ''}</button>}
      </div>
      <small>Modelo real: {distribucion.fuente} · {distribucion.muebles.filter((m) => m.tipo === 'MUEBLE').length} muebles · medidas en cm
        · Marco de puerta y cilindro: Emmanuel Puybaret / Sweet Home 3D, <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC-BY 3.0</a></small>
    </div>
    {avisoVista && <p className="fl-ubi-nota">{avisoVista}</p>}
    {aviso && <p className="fl-ubi-aviso" role="status">{aviso}<button type="button" onClick={() => setAviso('')} aria-label="Cerrar aviso"><X /></button></p>}
    {!panel && <p className="fl-ubi-nota">El mapa funciona con el modelo; las ubicaciones y productos aparecerán cuando estén instaladas en el servidor.</p>}
    <div className="fl-mapa-cuerpo">
      <div className="fl-mapa-escena">
        {vista === '3d'
          ? <VisorMapa3D distribucion={distribucion} encabezados={encabezados} solicitud={solicitud} marcadores={marcadores} contornos={contornos}
              onSeleccion={alSeleccionar} onContorno={alContorno} onAviso={alAviso}
              onFallo={(mensaje) => { setVista('2d'); setAvisoVista(`No se pudo mostrar el 3D (${mensaje}). Se muestra el plano.`) }} />
          : <PlanoMapa2D distribucion={distribucion} seleccionId={seleccion?.id ?? null} codigos={codigos} marcadores={marcadores} onSeleccion={(m) => setSeleccion(m)} />}
        {elegirInvisible && <div className="fl-mapa-elegir" role="dialog" aria-label="Elegir compartimento">
          <strong>Varios compartimentos ocupan este espacio:</strong>
          <ul>{elegirInvisible.map((u) => <li key={u.id}>
            <button type="button" onClick={() => abrirInvisible(u.id)}><MapPin /> {u.codigo}</button></li>)}</ul>
          <button type="button" className="fl-mapa-elegir-cerrar" onClick={() => setElegirInvisible(null)} aria-label="Cancelar"><X /> Cancelar</button>
        </div>}
        {marcarInvisibles && invisibles.sinPosicion.length > 0 && <details className="fl-mapa-sin-pos" open>
          <summary>Sin posición 3D ({invisibles.sinPosicion.length})</summary>
          <p className="fl-ubi-nota">Compartimientos registrados sin referencia a un mueble del modelo. No se pueden dibujar hasta que se vinculen desde «Importar Sweet Home 3D».</p>
          <ul className="fl-mapa-sin-pos-lista">{invisibles.sinPosicion.map((u) => <li key={u.id}>
            <button type="button" onClick={() => { setFocoUbicacion(u.id); setAviso(`${u.codigo}: aún no está vinculada a un objeto del mapa.`) }}>
              <MapPin /> {u.codigo} · {u.nombre}
            </button></li>)}</ul>
        </details>}
      </div>
      {seleccion && <aside className="fl-mapa-panel" aria-label="Mueble seleccionado">
        <header><div><span className="fl-ubi-tipo">{seleccion.tipo === 'PUERTA' ? 'Puerta' : seleccion.tipo === 'VOLUMEN' ? 'Compartimento' : 'Mueble'}</span><h3>{nombreMueble(seleccion.nombre)}</h3>
          <small>{Math.round(seleccion.ancho)} × {Math.round(seleccion.profundo)} × {Math.round(seleccion.alto)} cm{seleccion.elevacion ? ` · a ${Math.round(seleccion.elevacion)} cm del piso` : ''}</small></div>
          <button type="button" aria-label="Cerrar" onClick={() => { setSeleccion(null); setEditando(false) }}><X /></button></header>
        {vista === '3d' && esSeleccionable(seleccion) && <div className="fl-ubi-acciones">
          <button type="button" onClick={() => setSolicitud({ tipo: 'enfocar', objetoId: seleccion.id, n: Date.now() })}><Crosshair /> Enfocar</button>
          <button type="button" onClick={() => setSolicitud({ tipo: 'caminar', objetoId: seleccion.id, n: Date.now() })}><Footprints /> Caminar aquí</button></div>}
        {vinculadas.map(bloqueUbicacion)}
        {panel && !vinculadas.length && esSeleccionable(seleccion) && <p className="fl-ubi-pendiente"><MapPin /> {seleccion.tipo === 'VOLUMEN' ? 'Este compartimento' : 'Este mueble'} todavía no tiene una ubicación registrada.{esAdmin ? ' Se registra con «Importar Sweet Home 3D» (Administrar).' : ''}</p>}
        {esAdmin && indice && esSeleccionable(seleccion) && vinculadas.some((u) => u.activa) && <AgregarProductosUbicacion key={seleccion.id} productos={productos} indice={indice}
          destinos={destinosDesde(indice, vinculadas.filter((u) => u.activa).map((u) => u.id))} destinoInicial={focoUbicacion} operar={operar} />}
        {/* Fuera del flujo normal: corregir a mano un vínculo con el mapa. Las ubicaciones se crean con «Importar Sweet Home 3D». */}
        {esAdmin && esSeleccionable(seleccion) && <details className="fl-mapa-avanzado">
          <summary>Corrección avanzada del vínculo</summary>
          {vinculadas.map((u) => <div key={u.id} className="fl-ubi-acciones"><button type="button" onClick={() => { if (window.confirm(`¿Desvincular ${u.codigo} de este objeto del mapa? La ubicación y sus productos no se borran.`)) void operar(`desvincular-${u.id}`, { accion: 'vincular-3d', id: u.id, referencia: null }, `${u.codigo} desvinculada del mapa.`) }}><Link2Off /> Desvincular {u.codigo}</button></div>)}
          <div className="fl-ubi-acciones">
            <select aria-label="Ubicación existente sin vínculo" value={vincularA} onChange={(e) => setVincularA(e.target.value)}><option value="">Vincular una ubicación existente…</option>{libres.map((u) => <option key={u.id} value={u.id}>{indice ? textoRuta(indice, u.id) : u.codigo} · {u.nombre}</option>)}</select>
            <button type="button" disabled={!vincularA} onClick={() => void operar(`vincular-${vincularA}`, { accion: 'vincular-3d', id: vincularA, referencia: { version: 1, objeto_id: seleccion.id, objeto_nombre: seleccion.nombre } }, 'Ubicación vinculada a este objeto.').then((ok) => ok && setVincularA(''))}><Link2 /> Vincular</button>
          </div>
        </details>}
      </aside>}
    </div>
  </section>
}
