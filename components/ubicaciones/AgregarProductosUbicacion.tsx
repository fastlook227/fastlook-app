'use client'

import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Plus, ScanLine, Search, X } from 'lucide-react'
import ScannerCodigoBarras from '@/components/codigos-barras/ScannerCodigoBarras'
import type { OperarUbicaciones } from '@/components/ubicaciones/comun'
import type { Producto } from '@/types'
import type { RolUbicacion, Ubicacion } from '@/types/ubicaciones'
import { buscarProductos, ETIQUETA_ROL, rolSugerido, textoRuta, type IndiceUbicaciones } from '@/utils/ubicaciones'

interface Props {
  productos: Producto[]
  indice: IndiceUbicaciones
  /** Ubicaciones donde se puede guardar (el mueble y lo que contiene). */
  destinos: Ubicacion[]
  destinoInicial?: string | null
  operar: OperarUbicaciones
  /** Si el mueble aún no tiene ubicación: la crea (y la vincula al mapa) y devuelve su id. */
  crearRaiz?: (codigo: string) => Promise<string | null>
}

/**
 * Registro rápido de KIKEADMIN: compartimento → buscar o escanear → producto existente → «Guardar ubicación».
 * Sólo asocia productos que ya existen a una ubicación (RPC asignar, que no duplica): no crea productos ni toca stock, precios o costos.
 */
export default function AgregarProductosUbicacion({ productos, indice, destinos, destinoInicial, operar, crearRaiz }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [destino, setDestino] = useState<string>(() => destinoInicial && destinos.some((d) => d.id === destinoInicial) ? destinoInicial : destinos[0]?.id ?? '')
  const [consulta, setConsulta] = useState('')
  const [producto, setProducto] = useState<Producto | null>(null)
  const [rol, setRol] = useState<RolUbicacion>('PRINCIPAL')
  const [escaner, setEscaner] = useState(false)
  const [nueva, setNueva] = useState<{ codigo: string; nombre: string } | null>(null)
  const [codigoRaiz, setCodigoRaiz] = useState('')
  const [guardados, setGuardados] = useState<{ clave: string; texto: string }[]>([])
  const [ocupado, setOcupado] = useState(false)
  // Ubicaciones recién creadas: el panel se recarga en segundo plano y tardan un momento en aparecer en el índice.
  const [pendientes, setPendientes] = useState<Record<string, string>>({})
  const buscador = useRef<HTMLInputElement>(null)
  const diferida = useDeferredValue(consulta)
  const resultados = useMemo(() => buscarProductos(productos, indice, diferida, 8), [productos, indice, diferida])
  const codigoDe = (id: string) => indice.porId.get(id)?.codigo ?? pendientes[id] ?? ''
  const destinoValido = !!destino && (destinos.some((d) => d.id === destino) || !!pendientes[destino])

  const elegir = (p: Producto) => { setProducto(p); setRol(rolSugerido(indice, p.id, destino)); setConsulta('') }
  const exacto = (codigo: string) => { const c = codigo.trim(); return c ? productos.find((p) => !p.archivado && (p.codigo_barras === c || p.codigo === c)) : undefined }
  const alEscanear = (codigo: string) => { setEscaner(false); const p = exacto(codigo); if (p) elegir(p); else setConsulta(codigo.trim()) }
  const reiniciar = () => { setProducto(null); setConsulta(''); requestAnimationFrame(() => buscador.current?.focus()) }

  const guardar = async () => {
    if (!producto || !destinoValido) return
    const codigo = codigoDe(destino)
    const r = await operar(`asignar-${producto.id}-${destino}`, { accion: 'asignar', productoId: producto.id, ubicacionId: destino, rol, notas: null },
      `${producto.nombre} guardado en ${codigo}. El inventario no cambia.`)
    if (!r) return
    setGuardados((g) => [{ clave: `${producto.id}-${destino}-${Date.now()}`, texto: `${producto.nombre} → ${codigo} (${ETIQUETA_ROL[rol]})` }, ...g].slice(0, 20))
    reiniciar()
  }
  const crearCompartimento = async () => {
    if (!nueva?.codigo.trim()) return
    setOcupado(true)
    const codigo = nueva.codigo.trim()
    const r = await operar(`crear-compartimento-${destino}-${codigo}`, { accion: 'guardar', id: null, version: null,
      datos: { codigo, nombre: nueva.nombre.trim() || codigo, tipo: 'COMPARTIMENTO', padre_id: destino || null, instrucciones: null, observaciones: null, orden: 0 } }, `${codigo} creado.`)
    setOcupado(false)
    const id = r && typeof r.id === 'string' ? r.id : null
    if (id) { setPendientes((p) => ({ ...p, [id]: codigo })); setDestino(id); setNueva(null) }
  }
  const crearPrimera = async () => {
    if (!crearRaiz || !codigoRaiz.trim()) return
    setOcupado(true)
    const id = await crearRaiz(codigoRaiz.trim())
    setOcupado(false)
    if (id) { setPendientes((p) => ({ ...p, [id]: codigoRaiz.trim() })); setDestino(id); setCodigoRaiz('') }
  }

  if (!abierto) return <button type="button" className="primario fl-ubi-agregar-abrir" onClick={() => { setAbierto(true); requestAnimationFrame(() => buscador.current?.focus()) }}><Plus /> Agregar producto</button>

  const yaAqui = producto ? (indice.porProducto.get(producto.id) || []).find((a) => a.ubicacion_id === destino) : undefined
  const principalOtra = producto ? (indice.porProducto.get(producto.id) || []).find((a) => a.rol === 'PRINCIPAL' && a.ubicacion_id !== destino) : undefined
  const opciones = [...destinos, ...Object.entries(pendientes).filter(([id]) => !destinos.some((d) => d.id === id)).map(([id, codigo]) => ({ id, codigo } as Ubicacion))]

  return <section className="fl-ubi-agregar" aria-label="Agregar productos a la ubicación">
    <header><strong>Agregar producto</strong><button type="button" aria-label="Cerrar" onClick={() => setAbierto(false)}><X /></button></header>

    {!opciones.length ? <div className="fl-ubi-form">
      <p className="fl-ubi-nota ancho">Este mueble todavía no tiene ubicación. Dale un código y sigue agregando productos.</p>
      <label className="ancho">Código de la ubicación<input value={codigoRaiz} maxLength={30} autoCapitalize="characters" placeholder="V1" onChange={(e) => setCodigoRaiz(e.target.value.toUpperCase())} /></label>
      <div className="fl-ubi-acciones ancho"><button type="button" className="primario" disabled={!codigoRaiz.trim() || ocupado || !crearRaiz} onClick={() => void crearPrimera()}>Crear y continuar</button></div>
    </div> : <>
      <label className="fl-ubi-agregar-destino">1. Guardar en
        <select value={destino} onChange={(e) => { setDestino(e.target.value); if (producto) setRol(rolSugerido(indice, producto.id, e.target.value)) }}>
          {opciones.map((u) => <option key={u.id} value={u.id}>{indice.porId.has(u.id) ? `${textoRuta(indice, u.id)} · ${u.nombre}` : `${u.codigo} (nueva)`}</option>)}
        </select></label>
      {nueva ? <div className="fl-ubi-form">
        <label>Código<input value={nueva.codigo} maxLength={30} autoCapitalize="characters" placeholder="V1-A2" onChange={(e) => setNueva({ ...nueva, codigo: e.target.value.toUpperCase() })} /></label>
        <label>Nombre (opcional)<input value={nueva.nombre} maxLength={120} placeholder="Repisa superior" onChange={(e) => setNueva({ ...nueva, nombre: e.target.value })} /></label>
        <div className="fl-ubi-acciones ancho"><button type="button" className="primario" disabled={!nueva.codigo.trim() || ocupado} onClick={() => void crearCompartimento()}>Crear dentro de {codigoDe(destino)}</button><button type="button" onClick={() => setNueva(null)}>Cancelar</button></div>
      </div> : <button type="button" className="fl-ubi-agregar-nuevo" onClick={() => setNueva({ codigo: '', nombre: '' })}><Plus /> Nuevo compartimento dentro de {codigoDe(destino)}</button>}

      {!producto ? <>
        <div className="fl-ubi-fila-buscar">
          <label className="fl-ubi-buscador"><Search aria-hidden /><input ref={buscador} type="search" enterKeyHint="search" value={consulta} placeholder="2. Nombre o código del producto"
            aria-label="Buscar producto existente" onChange={(e) => setConsulta(e.target.value)}
            onKeyDown={(e) => { if (e.key !== 'Enter') return; const p = exacto(consulta) ?? (resultados.length === 1 ? resultados[0].producto : undefined); if (p) { e.preventDefault(); elegir(p) } }} /></label>
          <button type="button" onClick={() => setEscaner(true)}><ScanLine /> Escanear</button>
        </div>
        {diferida.trim() && !resultados.length && <p className="fl-ubi-vacio">Sin productos con «{diferida.trim()}». Sólo se pueden guardar productos que ya existen en el inventario.</p>}
        <ul className="fl-ubi-agregar-resultados">{resultados.map(({ producto: p, asignaciones }) => {
          const aqui = asignaciones.some((a) => a.ubicacion_id === destino)
          return <li key={p.id}><button type="button" onClick={() => elegir(p)}>
            <span><b>{p.nombre}</b><small><code>{p.codigo}</code> · Registrado: {Number(p.stock) || 0}{asignaciones.length ? ` · En: ${asignaciones.map((a) => indice.porId.get(a.ubicacion_id)?.codigo).filter(Boolean).join(', ')}` : ' · Sin ubicación'}</small></span>
            {aqui && <em>Ya está aquí</em>}</button></li>
        })}</ul>
      </> : <div className="fl-ubi-agregar-elegido">
        <div><b>{producto.nombre}</b><small><code>{producto.codigo}</code></small></div>
        <fieldset><legend>Papel en {codigoDe(destino)}</legend>
          {(['PRINCIPAL', 'SECUNDARIA', 'ALMACEN'] as RolUbicacion[]).map((r) => <label key={r}><input type="radio" name="rol-agregar" checked={rol === r} onChange={() => setRol(r)} /> {ETIQUETA_ROL[r]}</label>)}
        </fieldset>
        {rol === 'PRINCIPAL' && principalOtra && <p className="fl-ubi-nota">Su principal actual es {codigoDe(principalOtra.ubicacion_id)}: pasará a secundaria.</p>}
        {yaAqui && <p className="fl-ubi-nota">Ya está registrado aquí como {ETIQUETA_ROL[yaAqui.rol].toLowerCase()}. Guardar sólo cambia su papel; no se duplica.</p>}
        <div className="fl-ubi-acciones">
          <button type="button" className="primario" disabled={!destinoValido || (!!yaAqui && yaAqui.rol === rol)} onClick={() => void guardar()}><CheckCircle2 /> Guardar ubicación</button>
          <button type="button" onClick={reiniciar}>Elegir otro</button>
        </div>
      </div>}
    </>}

    {guardados.length > 0 && <ul className="fl-ubi-agregar-guardados" role="status" aria-live="polite">
      {guardados.map((g) => <li key={g.clave}><CheckCircle2 aria-hidden /> {g.texto}</li>)}
    </ul>}
    <small className="fl-ubi-nota">Sólo asocia productos existentes a la ubicación. No cambia existencias, precios ni costos.</small>
    <ScannerCodigoBarras abierto={escaner} onDetect={alEscanear} onCerrar={() => setEscaner(false)} />
  </section>
}
