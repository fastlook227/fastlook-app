'use client'

import { CheckSquare, FileDown, ImageOff, Minus, Plus, Printer, Search, Square, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Producto } from '@/types'
import ImagenProducto from '@/components/ImagenProducto'
import { filtrarProductosPorBusqueda } from '@/utils/busqueda'
import { generarPdfCodigosBarrasProductos } from '@/utils/pdfCodigosBarrasProductos'
import {
  alternarIdSeleccionado,
  agregarIdsSeleccionados,
  calcularPaginasPDF,
  CANTIDAD_ETIQUETAS_MAX,
  CANTIDAD_ETIQUETAS_MIN,
  expandirProductosPorCantidad,
  normalizarCantidadEtiqueta,
  quitarIdsSeleccionados,
  reconciliarIdsSeleccionados,
  separarProductosPorCodigoBarras,
  type ModoPDFCodigosBarras,
} from '@/utils/seleccionCodigosBarras'

export default function SelectorPDFProductos({ productos, onCerrar, onAsignarFaltantes, onImprimirTermica, seleccionInicial, ubicacionesPorProducto, subtitulo }: {
  productos: Producto[]
  onCerrar: () => void
  onAsignarFaltantes: () => void
  // Sólo en la computadora con impresora térmica. Sin código de barras se usa la clave (Code 128): no exige asignar.
  onImprimirTermica?: (productos: Producto[]) => void
  // Ids preseleccionados al abrir (p.ej. todos los productos de una zona). Si no se pasa, inicia vacío.
  seleccionInicial?: ReadonlySet<string>
  // Códigos de ubicación en los que aparece cada producto, para mostrar bajo cada fila. Lectura.
  ubicacionesPorProducto?: ReadonlyMap<string, readonly string[]>
  // Encabezado secundario, p.ej. el nombre del mueble o zona desde donde se abrió.
  subtitulo?: string
}) {
  const [busqueda, setBusqueda] = useState('')
  const [seleccionados, setSeleccionados] = useState<Set<string>>(() => new Set(seleccionInicial ?? []))
  const [cantidades, setCantidades] = useState<Record<string, number>>({})
  const [modo, setModo] = useState<ModoPDFCodigosBarras>('clasico')
  const [generando, setGenerando] = useState(false)
  const [progreso, setProgreso] = useState({ procesados: 0, total: 0 })
  const [error, setError] = useState('')
  const generandoRef = useRef(false)
  const visibles = useMemo(() => filtrarProductosPorBusqueda(productos, busqueda), [productos, busqueda])
  const productosSeleccionados = useMemo(
    () => productos.filter((producto) => seleccionados.has(producto.id)),
    [productos, seleccionados]
  )
  const { sinCodigo: seleccionadosSinBarcode } = separarProductosPorCodigoBarras(productosSeleccionados)
  const obtenerCantidad = (id: string) => normalizarCantidadEtiqueta(cantidades[id])
  const totalEtiquetas = productosSeleccionados.reduce((acc, producto) => acc + obtenerCantidad(producto.id), 0)
  const paginas = calcularPaginasPDF(totalEtiquetas, modo)
  const ajustarCantidad = (id: string, siguiente: number) => setCantidades((actuales) => ({ ...actuales, [id]: normalizarCantidadEtiqueta(siguiente) }))

  useEffect(() => {
    setSeleccionados((actuales) => reconciliarIdsSeleccionados(actuales, productos))
  }, [productos])

  const generar = async () => {
    if (generandoRef.current || !productosSeleccionados.length || seleccionadosSinBarcode.length) return
    const expandidos = expandirProductosPorCantidad(productosSeleccionados, cantidades)
    if (!expandidos.length) return
    generandoRef.current = true
    setGenerando(true)
    setError('')
    setProgreso({ procesados: 0, total: expandidos.length })
    try {
      await generarPdfCodigosBarrasProductos(expandidos, modo, (procesados, total) => setProgreso({ procesados, total }))
    } catch (causa) {
      setError(causa instanceof Error ? causa.message : 'No fue posible generar el PDF.')
    } finally {
      generandoRef.current = false
      setGenerando(false)
    }
  }

  return <div className="fl-product-barcode-pdf-backdrop" role="presentation" onMouseDown={(evento) => { if (evento.target === evento.currentTarget && !generando) onCerrar() }}>
    <section className="fl-product-barcode-pdf-dialog" role="dialog" aria-modal="true" aria-labelledby="titulo-pdf-productos">
      <header><div><span>FAST LOOK · INVENTARIO</span><h2 id="titulo-pdf-productos">Códigos de barras de productos PDF</h2>{subtitulo && <p className="fl-product-barcode-pdf-subtitle">{subtitulo}</p>}<p>Visibles: <b>{visibles.length}</b> · Seleccionados totales: <b>{productosSeleccionados.length}</b> · Etiquetas a imprimir: <b>{totalEtiquetas}</b> · Páginas: <b>{paginas}</b></p></div><button type="button" aria-label="Cerrar" onClick={onCerrar} disabled={generando}><X size={21} /></button></header>
      <div className="fl-product-barcode-pdf-search"><Search size={18} /><input value={busqueda} onChange={(evento) => setBusqueda(evento.target.value)} placeholder="Buscar por nombre, código Fast Look o código de barras" /></div>
      <div className="fl-product-barcode-pdf-actions">
        <button type="button" onClick={() => setSeleccionados((actuales) => agregarIdsSeleccionados(actuales, visibles))}><CheckSquare size={17} />Seleccionar visibles</button>
        <button type="button" onClick={() => setSeleccionados((actuales) => quitarIdsSeleccionados(actuales, visibles))}><Square size={17} />Deseleccionar visibles</button>
        <button type="button" onClick={() => setSeleccionados(new Set())}><X size={17} />Limpiar selección</button>
      </div>
      <fieldset className="fl-product-barcode-pdf-format"><legend>Formato de impresión</legend><label className={modo === 'clasico' ? 'is-active' : ''}><input type="radio" name="formato-pdf-barcode" value="clasico" checked={modo === 'clasico'} onChange={() => setModo('clasico')} /><span><strong>Clásico</strong><small>8 por hoja · imagen y barcode</small></span></label><label className={modo === 'etiquetas' ? 'is-active' : ''}><input type="radio" name="formato-pdf-barcode" value="etiquetas" checked={modo === 'etiquetas'} onChange={() => setModo('etiquetas')} /><span><strong>Etiquetas</strong><small>24 por hoja · formato compacto</small></span></label></fieldset>
      <div className="fl-product-barcode-pdf-list">
        {visibles.map((producto) => <label key={producto.id} className={seleccionados.has(producto.id) ? 'is-selected' : ''}>
          <input type="checkbox" checked={seleccionados.has(producto.id)} onChange={() => setSeleccionados((actuales) => alternarIdSeleccionado(actuales, producto.id))} />
          <span className="fl-product-barcode-pdf-thumb">{producto.imagen_url ? <ImagenProducto src={producto.imagen_url} miniatura={producto.imagen_thumbnail_url} usarPrincipal={producto.usar_imagen_principal} alt="" /> : <ImageOff size={22} aria-label="Sin imagen" />}</span>
          <span className="fl-product-barcode-pdf-data"><strong>{producto.nombre}</strong><small>Código Fast Look: {producto.codigo}</small><small>Código de barras: {producto.codigo_barras ?? 'Sin código'}</small>{ubicacionesPorProducto?.get(producto.id)?.length ? <small className="fl-product-barcode-pdf-ubis">En: {ubicacionesPorProducto.get(producto.id)!.join(', ')}</small> : null}</span>
          {seleccionados.has(producto.id) && <span className="fl-product-barcode-pdf-qty" onClick={(evento) => evento.preventDefault()}>
            <button type="button" aria-label="Disminuir copias" onClick={(evento) => { evento.preventDefault(); evento.stopPropagation(); ajustarCantidad(producto.id, obtenerCantidad(producto.id) - 1) }} disabled={obtenerCantidad(producto.id) <= CANTIDAD_ETIQUETAS_MIN}><Minus size={14} /></button>
            <input type="number" inputMode="numeric" min={CANTIDAD_ETIQUETAS_MIN} max={CANTIDAD_ETIQUETAS_MAX} value={obtenerCantidad(producto.id)} aria-label={`Copias de ${producto.nombre}`} onClick={(evento) => evento.stopPropagation()} onChange={(evento) => ajustarCantidad(producto.id, Number.parseInt(evento.target.value, 10))} />
            <button type="button" aria-label="Aumentar copias" onClick={(evento) => { evento.preventDefault(); evento.stopPropagation(); ajustarCantidad(producto.id, obtenerCantidad(producto.id) + 1) }} disabled={obtenerCantidad(producto.id) >= CANTIDAD_ETIQUETAS_MAX}><Plus size={14} /></button>
          </span>}
          <span className={!producto.codigo_barras ? 'is-missing' : 'is-ready'}>{!producto.codigo_barras ? 'Pendiente' : 'Listo'}</span>
        </label>)}
        {!visibles.length && <p className="fl-product-barcode-pdf-empty">No hay productos que coincidan con la búsqueda.</p>}
      </div>
      <footer className="fl-product-barcode-pdf-footer">
        <div className="fl-product-barcode-pdf-footer-info">{seleccionadosSinBarcode.length > 0 && <section className="fl-product-barcode-pdf-warning" role="alert"><p>{seleccionadosSinBarcode.length} productos seleccionados todavía no tienen código de barras.</p><button type="button" onClick={onAsignarFaltantes} disabled={generando}>Asignar códigos faltantes</button></section>}{error && <p className="fl-product-barcode-pdf-error" role="alert">{error}</p>}{generando && <p role="status">Generando PDF… {progreso.procesados}/{progreso.total}</p>}</div>
        <div className="fl-product-barcode-pdf-footer-acciones">
          <button type="button" className="is-cancel" onClick={onCerrar} disabled={generando}>Cancelar</button>
          {onImprimirTermica && <button type="button" className="is-thermal" onClick={() => onImprimirTermica(productosSeleccionados)} disabled={generando || !productosSeleccionados.length}><Printer size={18} />Imprimir en térmica ({productosSeleccionados.length})</button>}
          <button type="button" className="is-generate" onClick={() => void generar()} disabled={generando || !productosSeleccionados.length || seleccionadosSinBarcode.length > 0}><FileDown size={18} />{generando ? 'Generando PDF…' : 'Generar PDF'}</button>
        </div>
      </footer>
    </section>
  </div>
}
