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
}

/**
 * Registro rápido de KIKEADMIN: compartimento → buscar o escanear → producto existente → «Guardar ubicación».
 * Las ubicaciones no se crean aquí: vienen de «Importar Sweet Home 3D».
 * Sólo asocia productos que ya existen a una ubicación (RPC asignar, que no duplica): no crea productos ni toca stock, precios o costos.
 */
export default function AgregarProductosUbicacion({ productos, indice, destinos, destinoInicial, operar }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [destino, setDestino] = useState<string>(() => destinoInicial && destinos.some((d) => d.id === destinoInicial) ? destinoInicial : destinos[0]?.id ?? '')
  const [consulta, setConsulta] = useState('')
  const [producto, setProducto] = useState<Producto | null>(null)
  const [rol, setRol] = useState<RolUbicacion>('PRINCIPAL')
  const [escaner, setEscaner] = useState(false)
  const [guardados, setGuardados] = useState<{ clave: string; texto: string }[]>([])
  const buscador = useRef<HTMLInputElement>(null)
  const diferida = useDeferredValue(consulta)
  const resultados = useMemo(() => buscarProductos(productos, indice, diferida, 8), [productos, indice, diferida])
  const codigoDe = (id: string) => indice.porId.get(id)?.codigo ?? ''
  const destinoValido = !!destino && destinos.some((d) => d.id === destino)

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

  if (!abierto) return <button type="button" className="primario fl-ubi-agregar-abrir" onClick={() => { setAbierto(true); requestAnimationFrame(() => buscador.current?.focus()) }}><Plus /> Agregar producto</button>

  const yaAqui = producto ? (indice.porProducto.get(producto.id) || []).find((a) => a.ubicacion_id === destino) : undefined
  const principalOtra = producto ? (indice.porProducto.get(producto.id) || []).find((a) => a.rol === 'PRINCIPAL' && a.ubicacion_id !== destino) : undefined

  return <section className="fl-ubi-agregar" aria-label="Agregar productos a la ubicación">
    <header><strong>Agregar producto</strong><button type="button" aria-label="Cerrar" onClick={() => setAbierto(false)}><X /></button></header>

    {!destinos.length ? <p className="fl-ubi-nota">Este objeto todavía no tiene ubicación registrada. Se registra con «Importar Sweet Home 3D».</p> : <>
      <label className="fl-ubi-agregar-destino">1. Guardar en
        <select value={destino} onChange={(e) => { setDestino(e.target.value); if (producto) setRol(rolSugerido(indice, producto.id, e.target.value)) }}>
          {destinos.map((u) => <option key={u.id} value={u.id}>{textoRuta(indice, u.id)} · {u.nombre}</option>)}
        </select></label>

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
