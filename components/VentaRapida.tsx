'use client'

import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { ScanLine } from 'lucide-react'
import type { Producto, Venta } from '@/types'
import type { FiltrosProductos as EstadoFiltrosProductos } from '@/utils/filtrosProductos'
import { contarFiltrosActivos } from '@/utils/filtrosProductos'
import { obtenerProductosFrecuentes, obtenerUltimosProductosVendidos } from '@/utils/ventaRapida'
import { motivoProductoNoVendible } from '@/utils/ventasPendientes'
import FiltrosProductos from '@/components/FiltrosProductos'
import TarjetaProducto from '@/components/TarjetaProducto'
import AccionesUbicacionProducto from '@/components/ubicaciones/AccionesUbicacionProducto'
import TarjetaProductoPersonalizado from '@/components/TarjetaProductoPersonalizado'
import CargarMasProductos from '@/components/CargarMasProductos'
import useListaProgresiva from '@/hooks/useListaProgresiva'

interface Props {
  productos: readonly Producto[]
  resultados: readonly Producto[]
  ventas: readonly Venta[]
  busqueda: string
  filtros: EstadoFiltrosProductos
  procesando: boolean
  scannerContinuo: boolean
  esAdmin: boolean
  feedback: { tipo: 'ok' | 'error'; mensaje: string; nombre?: string; cantidad?: number } | null
  onBusqueda: (valor: string) => void
  onFiltros: (filtros: EstadoFiltrosProductos) => void
  onAgregar: (producto: Producto) => void
  limitarStock: boolean
  onEscanear: (elemento: HTMLElement) => void
  onScannerContinuo: (activo: boolean) => void
  onEnter: () => void
  onAbrirPersonalizado: () => void
  accionesBusqueda: ReactNode
  escanerFoto?: ReactNode
  // Resultados del catálogo de proveedores (buscador universal); sólo se muestran al buscar.
  resultadosProveedores?: ReactNode
}

export default function VentaRapida(props: Props) {
  const buscadorRef = useRef<HTMLInputElement>(null)
  const frecuentes = useMemo(() => obtenerProductosFrecuentes(props.productos, props.ventas, 10), [props.productos, props.ventas])
  const ultimos = useMemo(() => obtenerUltimosProductosVendidos(props.productos, props.ventas, 8), [props.productos, props.ventas])
  const hayExploracion = Boolean(props.busqueda.trim() || contarFiltrosActivos(props.filtros))
  const resultados = useMemo(() => Array.from(props.resultados), [props.resultados])
  const listaResultados = useListaProgresiva(resultados)

  const enfocarBuscador = () => {
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) requestAnimationFrame(() => buscadorRef.current?.focus())
  }
  useEffect(() => { enfocarBuscador() }, [])

  const agregar = (producto: Producto) => { props.onAgregar(producto); enfocarBuscador() }
  return <div className="fl-quick-sale">
    <div className="fl-quick-sale-main">
      <FiltrosProductos contexto="venta" productos={props.productos} busqueda={props.busqueda} filtros={props.filtros} totalResultados={props.resultados.length} esAdmin={props.esAdmin} inputRef={buscadorRef} onBusqueda={props.onBusqueda} onFiltros={props.onFiltros} onEnter={props.onEnter} accionesBusqueda={props.accionesBusqueda} escanerFoto={props.escanerFoto} accionesFiltros={<><button type="button" className="fl-filter-scanner" onClick={(evento) => props.onEscanear(evento.currentTarget)}><ScanLine size={17} />Cámara</button><label className="fl-filter-continuous"><input type="checkbox" checked={props.scannerContinuo} onChange={(e) => props.onScannerContinuo(e.target.checked)} />Continuo</label></>} />

      {props.feedback && <div className={`fl-quick-feedback is-${props.feedback.tipo}`} role="status"><strong>{props.feedback.mensaje}</strong>{props.feedback.nombre && <span>{props.feedback.nombre}</span>}{props.feedback.cantidad !== undefined && <small>Cantidad: {props.feedback.cantidad}</small>}</div>}

      {!hayExploracion && frecuentes.length > 0 && <CarruselProductos titulo="Frecuentes" productos={frecuentes} onAgregar={agregar} limitarStock={props.limitarStock} procesando={props.procesando} mostrarPersonalizado={props.esAdmin} onAbrirPersonalizado={props.onAbrirPersonalizado} />}
      {!hayExploracion && ultimos.length > 0 && <CarruselProductos titulo="Últimos vendidos" productos={ultimos} onAgregar={agregar} limitarStock={props.limitarStock} procesando={props.procesando} mostrarPersonalizado={props.esAdmin && frecuentes.length === 0} onAbrirPersonalizado={props.onAbrirPersonalizado} />}
      {!hayExploracion && frecuentes.length === 0 && ultimos.length === 0 && props.esAdmin && <section className="fl-quick-products"><h3>Productos</h3><div><TarjetaProductoPersonalizado onSeleccionar={props.onAbrirPersonalizado} /></div></section>}

      {hayExploracion && <section className="fl-quick-results"><header><h3>Resultados</h3><span>{props.resultados.length}</span></header><div className="fl-product-grid">{props.esAdmin && <TarjetaProductoPersonalizado onSeleccionar={props.onAbrirPersonalizado} />}{listaResultados.visibles.map((producto) => <TarjetaProducto key={producto.id} producto={producto} mostrarCodigo accion="Agregar" disabled={motivoProductoNoVendible(producto, props.limitarStock) !== null || props.procesando} onSeleccionar={agregar}><AccionesUbicacionProducto producto={producto} /></TarjetaProducto>)}</div>{props.resultados.length > 0 ? <CargarMasProductos visibles={listaResultados.visibles.length} total={listaResultados.total} onCargarMas={listaResultados.cargarMas} /> : <div className="fl-quick-empty"><strong>No encontramos productos {props.resultadosProveedores ? 'del inventario ' : ''}para: “{props.busqueda}”</strong><button type="button" onClick={() => props.onBusqueda('')}>Limpiar búsqueda</button></div>}</section>}
      {hayExploracion && props.resultadosProveedores}
    </div>
  </div>
}

function CarruselProductos({ titulo, productos, onAgregar, limitarStock, procesando, mostrarPersonalizado, onAbrirPersonalizado }: { titulo: string; productos: readonly Producto[]; onAgregar: (producto: Producto) => void; limitarStock: boolean; procesando: boolean; mostrarPersonalizado: boolean; onAbrirPersonalizado: () => void }) {
  return <section className="fl-quick-products"><h3>{titulo}</h3><div>{mostrarPersonalizado && <TarjetaProductoPersonalizado onSeleccionar={onAbrirPersonalizado} />}{productos.map((producto) => <TarjetaProducto key={producto.id} producto={producto} disabled={motivoProductoNoVendible(producto, limitarStock) !== null || procesando} onSeleccionar={onAgregar}><AccionesUbicacionProducto producto={producto} /></TarjetaProducto>)}</div></section>
}
