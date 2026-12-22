'use client'

import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Plus, ScanLine, Search, Users, X } from 'lucide-react'
import ImagenProducto from '@/components/ImagenProducto'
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
  /** «Asignar productos»: el destino lo decide el recorrido de compartimentos (sin selector). Cambiarlo no guarda nada y conserva el producto. */
  destinoFijo?: string
  productoInicial?: Producto | null
  abiertoInicial?: boolean
  onProducto?: (producto: Producto | null) => void
  /** Admin: sólo crea la PRIMERA ubicación de un producto (accion «asignar-lugar»); nunca cambia papeles ni reemplaza principales. */
  soloCrear?: boolean
  operar: OperarUbicaciones
}

/**
 * Registro rápido de KIKEADMIN: compartimento → buscar o escanear → producto existente → «Asignar <producto> a <código>» (siempre a mano).
 * Las ubicaciones no se crean aquí: vienen de «Importar Sweet Home 3D».
 * Sólo asocia productos que ya existen a una ubicación (RPC asignar, que no duplica): no crea productos ni toca stock, precios o costos.
 * Modo «selección múltiple»: asigna varios productos al mismo compartimento en una pasada (sólo cuando se pueden reasignar; en «sólo crear» no aplica).
 */
export default function AgregarProductosUbicacion({ productos, indice, destinos, destinoInicial, destinoFijo, productoInicial, abiertoInicial, onProducto, soloCrear, operar }: Props) {
  const [abierto, setAbierto] = useState(!!abiertoInicial)
  const [elegido, setDestino] = useState<string>(() => destinoInicial && destinos.some((d) => d.id === destinoInicial) ? destinoInicial : destinos[0]?.id ?? '')
  const destino = destinoFijo ?? elegido
  const [consulta, setConsulta] = useState('')
  const [producto, setProducto] = useState<Producto | null>(productoInicial ?? null)
  const [rol, setRol] = useState<RolUbicacion>(() => productoInicial && destino ? rolSugerido(indice, productoInicial.id, destino) : 'PRINCIPAL')
  // Al avanzar a otro compartimento el producto se queda y sólo se vuelve a sugerir su papel ahí.
  const [destinoPrevio, setDestinoPrevio] = useState(destino)
  if (destinoPrevio !== destino) { setDestinoPrevio(destino); if (producto) setRol(rolSugerido(indice, producto.id, destino)) }
  const [escaner, setEscaner] = useState(false)
  const [guardados, setGuardados] = useState<{ clave: string; texto: string; ok: boolean }[]>([])
  // Selección múltiple: lista de productos elegidos y bloqueo contra doble-clic durante el guardado por lote.
  const [modoLote, setModoLote] = useState(false)
  const [seleccionados, setSeleccionados] = useState<Set<string>>(new Set())
  const [loteOcupado, setLoteOcupado] = useState(false)
  const buscador = useRef<HTMLInputElement>(null)
  const diferida = useDeferredValue(consulta)
  // En lote cedemos un tope más alto para revisar varios de corrido; en modo individual mantenemos el existente.
  const resultados = useMemo(() => buscarProductos(productos, indice, diferida, modoLote ? 24 : 8), [productos, indice, diferida, modoLote])
  const codigoDe = (id: string) => indice.porId.get(id)?.codigo ?? ''
  const destinoValido = !!destino && destinos.some((d) => d.id === destino)
  const permiteLote = !soloCrear
  // Las dos acciones de asignación viven en un único lugar para no multiplicar literales y para que el flujo individual y el lote compartan payload.
  const asignarLugar = (producto: Producto, destino: string, exito?: string) => operar(`asignar-${producto.id}-${destino}`, { accion: 'asignar-lugar', productoId: producto.id, ubicacionId: destino }, exito)
  const asignar = (producto: Producto, destino: string, rolArg: RolUbicacion, exito?: string) => operar(`asignar-${producto.id}-${destino}`, { accion: 'asignar', productoId: producto.id, ubicacionId: destino, rol: rolArg, notas: null }, exito)

  const elegir = (p: Producto) => { setProducto(p); onProducto?.(p); setRol(rolSugerido(indice, p.id, destino)); setConsulta('') }
  const exacto = (codigo: string) => { const c = codigo.trim(); return c ? productos.find((p) => !p.archivado && (p.codigo_barras === c || p.codigo === c)) : undefined }
  const alEscanear = (codigo: string) => { setEscaner(false); const p = exacto(codigo); if (p) { if (modoLote) alternarSeleccion(p); else elegir(p) } else setConsulta(codigo.trim()) }
  const reiniciar = () => { setProducto(null); onProducto?.(null); setConsulta(''); requestAnimationFrame(() => buscador.current?.focus()) }
  const alternarSeleccion = (p: Producto) => setSeleccionados((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n })
  const limpiarLote = () => setSeleccionados(new Set())
  const salirDelLote = () => { setModoLote(false); limpiarLote() }

  const guardar = async () => {
    if (!producto || !destinoValido) return
    const codigo = codigoDe(destino)
    const r = soloCrear
      ? await asignarLugar(producto, destino, `${producto.nombre} guardado en ${codigo}. El inventario no cambia.`)
      : await asignar(producto, destino, rol, `${producto.nombre} guardado en ${codigo}. El inventario no cambia.`)
    if (!r) return
    const papel = soloCrear && (r.rol === 'PRINCIPAL' || r.rol === 'SECUNDARIA') ? r.rol : rol
    setGuardados((g) => [{ clave: `${producto.id}-${destino}-${Date.now()}`, texto: `${producto.nombre} → ${codigo} (${ETIQUETA_ROL[papel]})`, ok: true }, ...g].slice(0, 20))
    reiniciar()
  }

  // Lote: aplica a lo marcado en orden; dedupe por (producto, ubicación) para no llamar al servidor si ya está aquí; reporta éxitos y errores parciales.
  const guardarLote = async () => {
    if (!destinoValido || !seleccionados.size || loteOcupado) return
    setLoteOcupado(true)
    const codigo = codigoDe(destino)
    const yaAqui = new Set((indice.porUbicacion.get(destino) || []).map((a) => a.producto_id))
    const lista = [...seleccionados].map((id) => productos.find((p) => p.id === id)).filter((p): p is Producto => !!p && !p.archivado)
    const resumen: { clave: string; texto: string; ok: boolean }[] = []
    for (const p of lista) {
      if (yaAqui.has(p.id)) { resumen.push({ clave: `lote-${p.id}-${Date.now()}`, texto: `${p.nombre} ya estaba en ${codigo} (sin cambios)`, ok: true }); continue }
      const papel = rolSugerido(indice, p.id, destino)
      const r = await asignar(p, destino, papel)
      resumen.push({ clave: `lote-${p.id}-${Date.now()}-${Math.random()}`, texto: r ? `${p.nombre} → ${codigo} (${ETIQUETA_ROL[papel]})` : `${p.nombre} — no se pudo guardar`, ok: !!r })
    }
    setGuardados((g) => [...resumen, ...g].slice(0, 40))
    limpiarLote()
    setConsulta('')
    setLoteOcupado(false)
    requestAnimationFrame(() => buscador.current?.focus())
  }

  if (!abierto) return <button type="button" className="primario fl-ubi-agregar-abrir" onClick={() => { setAbierto(true); requestAnimationFrame(() => buscador.current?.focus()) }}><Plus /> Agregar producto</button>

  const yaAqui = producto ? (indice.porProducto.get(producto.id) || []).find((a) => a.ubicacion_id === destino) : undefined
  const principalOtra = producto ? (indice.porProducto.get(producto.id) || []).find((a) => a.rol === 'PRINCIPAL' && a.ubicacion_id !== destino) : undefined
  // «Sólo crear»: un producto que ya tiene alguna ubicación activa no se toca aquí (lo cambia KIKEADMIN). La base lo vuelve a exigir.
  const yaUbicado = soloCrear && producto ? (indice.porProducto.get(producto.id) || []).find((a) => indice.porId.get(a.ubicacion_id)?.activa) : undefined
  const productosLote = [...seleccionados].map((id) => productos.find((p) => p.id === id)).filter((p): p is Producto => !!p)
  const miniatura = (p: Producto) => <ImagenProducto src={p.imagen_url} miniatura={p.imagen_thumbnail_url} usarPrincipal={p.usar_imagen_principal} alt={p.nombre} className="fl-ubi-fila-img" />

  return <section className="fl-ubi-agregar" aria-label="Agregar productos a la ubicación">
    <header><strong>Agregar producto</strong><button type="button" aria-label="Cerrar" onClick={() => setAbierto(false)}><X /></button></header>

    {!destinos.length ? <p className="fl-ubi-nota">Este objeto todavía no tiene ubicación registrada. Se registra con «Importar Sweet Home 3D».</p> : <>
      {destinoFijo ? <p className="fl-ubi-agregar-destino">1. Guardar en {textoRuta(indice, destinoFijo)} · {indice.porId.get(destinoFijo)?.nombre}</p> : <label className="fl-ubi-agregar-destino">1. Guardar en
        <select value={destino} onChange={(e) => { setDestino(e.target.value); if (producto) setRol(rolSugerido(indice, producto.id, e.target.value)) }}>
          {destinos.map((u) => <option key={u.id} value={u.id}>{textoRuta(indice, u.id)} · {u.nombre}</option>)}
        </select></label>}

      {permiteLote && destinoValido && <div className="fl-ubi-agregar-modo">
        <button type="button" className={modoLote ? 'activo' : ''} aria-pressed={modoLote} onClick={() => modoLote ? salirDelLote() : (setModoLote(true), setProducto(null), onProducto?.(null), setConsulta(''))}>
          <Users aria-hidden /> {modoLote ? 'Salir de selección múltiple' : 'Selección múltiple'}
        </button>
        {modoLote && <small>Marca varios productos; «Asignar seleccionados» los guarda todos al mismo compartimento.</small>}
      </div>}

      {modoLote ? <>
        <div className="fl-ubi-fila-buscar">
          <label className="fl-ubi-buscador"><Search aria-hidden /><input ref={buscador} type="search" enterKeyHint="search" value={consulta} placeholder="Nombre o código del producto"
            aria-label="Buscar productos para agregar" onChange={(e) => setConsulta(e.target.value)} /></label>
          <button type="button" onClick={() => setEscaner(true)}><ScanLine /> Escanear</button>
        </div>
        {diferida.trim() && !resultados.length && <p className="fl-ubi-vacio">Sin productos con «{diferida.trim()}».</p>}
        <ul className="fl-ubi-agregar-resultados">{resultados.map(({ producto: p, asignaciones }) => {
          const aqui = asignaciones.some((a) => a.ubicacion_id === destino)
          const marcado = seleccionados.has(p.id)
          return <li key={p.id}><label className="fl-ubi-agregar-fila">
            <input type="checkbox" checked={marcado} onChange={() => alternarSeleccion(p)} aria-label={`Seleccionar ${p.nombre}`} />
            {miniatura(p)}
            <span><b>{p.nombre}</b><small><code>{p.codigo}</code>{asignaciones.length ? ` · En: ${asignaciones.map((a) => indice.porId.get(a.ubicacion_id)?.codigo).filter(Boolean).join(', ')}` : ' · Sin ubicación'}</small></span>
            {aqui && <em>Ya está aquí</em>}
          </label></li>
        })}</ul>
        {productosLote.length > 0 && <div className="fl-ubi-agregar-chips" role="list" aria-label="Productos seleccionados">
          {productosLote.map((p) => <span key={p.id} role="listitem" className="fl-ubi-agregar-chip">{miniatura(p)}<small><b>{p.nombre}</b> <code>{p.codigo}</code></small>
            <button type="button" aria-label={`Quitar ${p.nombre}`} onClick={() => alternarSeleccion(p)}><X aria-hidden /></button></span>)}
        </div>}
        <div className="fl-ubi-acciones">
          <button type="button" className="primario" disabled={!destinoValido || !seleccionados.size || loteOcupado} onClick={() => void guardarLote()}>
            <CheckCircle2 /> Asignar {seleccionados.size || 0} producto(s) a {codigoDe(destino)}
          </button>
          {seleccionados.size > 0 && <button type="button" onClick={limpiarLote} disabled={loteOcupado}>Limpiar selección</button>}
        </div>
      </> : !producto ? <>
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
            {miniatura(p)}
            <span><b>{p.nombre}</b><small><code>{p.codigo}</code> · Registrado: {Number(p.stock) || 0}{asignaciones.length ? ` · En: ${asignaciones.map((a) => indice.porId.get(a.ubicacion_id)?.codigo).filter(Boolean).join(', ')}` : ' · Sin ubicación'}</small></span>
            {aqui && <em>Ya está aquí</em>}</button></li>
        })}</ul>
      </> : <div className="fl-ubi-agregar-elegido">
        <div>{miniatura(producto)}<div><b>{producto.nombre}</b><small><code>{producto.codigo}</code></small></div></div>
        {soloCrear ? (yaUbicado
          ? <p className="fl-ubi-error" role="alert">Este producto ya tiene ubicación ({codigoDe(yaUbicado.ubicacion_id)}). Sólo KIKEADMIN puede cambiarla.</p>
          : <p className="fl-ubi-nota">Se guardará como su ubicación principal.</p>) : <>
        <fieldset><legend>Papel en {codigoDe(destino)}</legend>
          {(['PRINCIPAL', 'SECUNDARIA', 'ALMACEN'] as RolUbicacion[]).map((r) => <label key={r}><input type="radio" name="rol-agregar" checked={rol === r} onChange={() => setRol(r)} /> {ETIQUETA_ROL[r]}</label>)}
        </fieldset>
        {rol === 'PRINCIPAL' && principalOtra && <p className="fl-ubi-nota">Su principal actual es {codigoDe(principalOtra.ubicacion_id)}: pasará a secundaria.</p>}
        {yaAqui && <p className="fl-ubi-nota">Ya está registrado aquí como {ETIQUETA_ROL[yaAqui.rol].toLowerCase()}. Guardar sólo cambia su papel; no se duplica.</p>}</>}
        <div className="fl-ubi-acciones">
          <button type="button" className="primario" disabled={!destinoValido || (soloCrear ? !!yaUbicado : !!yaAqui && yaAqui.rol === rol)} onClick={() => void guardar()}><CheckCircle2 /> Asignar «{producto.nombre}» a {codigoDe(destino)}</button>
          <button type="button" onClick={reiniciar}>Elegir otro</button>
        </div>
      </div>}
    </>}

    {guardados.length > 0 && <ul className="fl-ubi-agregar-guardados" role="status" aria-live="polite">
      {guardados.map((g) => <li key={g.clave} className={g.ok ? '' : 'fallo'}>{g.ok ? <CheckCircle2 aria-hidden /> : <X aria-hidden />} {g.texto}</li>)}
    </ul>}
    <small className="fl-ubi-nota">Sólo asocia productos existentes a la ubicación. No cambia existencias, precios ni costos.</small>
    <ScannerCodigoBarras abierto={escaner} onDetect={alEscanear} onCerrar={() => setEscaner(false)} />
  </section>
}
