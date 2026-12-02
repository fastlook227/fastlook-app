'use client'

import { AlertTriangle, Link2, Minus, PackageSearch, Plus, RefreshCw, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '@/lib/supabase'
import ImagenProducto from '@/components/ImagenProducto'
import { buscarCatalogoVenta, precioArticuloCatalogo, quitarDuplicadosInventario, type ArticuloCatalogoVenta } from '@/utils/catalogoVenta'

// Resultados del catálogo de proveedores dentro de Generar venta. Consulta paginada en el servidor (12 por página) tras
// 300 ms sin escribir; nunca descarga el catálogo completo. Agregar no toca el inventario (venta flexible: artículo externo).
export default function ResultadosProveedoresVenta({ busqueda, idsInventario, deshabilitado, onAgregar }: {
  busqueda: string
  idsInventario: ReadonlySet<string>
  deshabilitado: boolean
  onAgregar: (articulo: ArticuloCatalogoVenta, cantidad?: number) => void
}) {
  const texto = busqueda.trim()
  const [articulos, setArticulos] = useState<ArticuloCatalogoVenta[]>([])
  const [hayMas, setHayMas] = useState(false)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')
  const consultaRef = useRef(0)

  useEffect(() => {
    const consulta = ++consultaRef.current
    const t = window.setTimeout(() => {
      if (texto.length < 2) { setArticulos([]); setHayMas(false); setError(''); setCargando(false); return }
      setCargando(true)
      buscarCatalogoVenta(supabase, { texto })
        .then((r) => { if (consulta === consultaRef.current) { setArticulos(r.productos); setHayMas(r.hay_mas); setError('') } })
        .catch((e: Error) => { if (consulta === consultaRef.current) { setArticulos([]); setHayMas(false); setError(e.message) } })
        .finally(() => { if (consulta === consultaRef.current) setCargando(false) })
    }, texto.length < 2 ? 0 : 300)
    return () => window.clearTimeout(t)
  }, [texto])

  const cargarMas = () => {
    const consulta = consultaRef.current
    setCargando(true)
    buscarCatalogoVenta(supabase, { texto, offset: articulos.length })
      .then((r) => { if (consulta !== consultaRef.current) return; setArticulos((a) => [...a, ...r.productos.filter((p) => !a.some((x) => x.id === p.id))]); setHayMas(r.hay_mas) })
      .catch((e: Error) => { if (consulta === consultaRef.current) setError(e.message) })
      .finally(() => { if (consulta === consultaRef.current) setCargando(false) })
  }

  if (texto.length < 2) return null
  const visibles = quitarDuplicadosInventario(articulos, idsInventario)
  return <section className="fl-supplier-sale" aria-label="Resultados del catálogo de proveedores" aria-busy={cargando}>
    <header><h3>Catálogo de proveedores</h3><span>{visibles.length}{hayMas ? '+' : ''}</span>{cargando && <RefreshCw className="is-spinning" size={16} aria-label="Buscando" />}</header>
    {error && <p className="fl-supplier-sale-error" role="alert"><AlertTriangle size={16} />{error}</p>}
    {!error && !cargando && visibles.length === 0 && <p className="fl-supplier-sale-empty">Sin artículos de proveedor para “{texto}”.</p>}
    {visibles.length > 0 && <div className="fl-product-grid">{visibles.map((a) => <TarjetaProveedorVenta key={a.id} articulo={a} deshabilitado={deshabilitado} onAgregar={onAgregar} />)}</div>}
    {hayMas && <button type="button" className="fl-supplier-sale-more" disabled={cargando} onClick={cargarMas}>Ver más del catálogo</button>}
  </section>
}

function TarjetaProveedorVenta({ articulo: a, deshabilitado, onAgregar }: { articulo: ArticuloCatalogoVenta; deshabilitado: boolean; onAgregar: (a: ArticuloCatalogoVenta, cantidad?: number) => void }) {
  const [detalle, setDetalle] = useState(false)
  const precio = precioArticuloCatalogo(a)
  const motivo = a.ambiguo ? 'La referencia debe revisarse antes de venderse' : precio == null ? 'Sin precio vigente' : null
  return <article className="fl-supplier-sale-card">
    <span className="fl-supplier-sale-badge">PROVEEDOR · {a.proveedor_nombre}</span>
    {/* Imagen y texto abren la previsualización; AGREGAR vive aparte en el pie: nunca se superponen. */}
    <button type="button" className="fl-supplier-sale-open" onClick={() => setDetalle(true)} aria-label={`Ver detalles de ${a.nombre}`}>
      {/* Imagen completa (object-fit: contain); sin foto verificada, marcador neutral. */}
      <span className="fl-supplier-sale-media">{a.imagen_url ? <ImagenProducto src={a.imagen_url} miniatura={a.imagen_thumbnail_url} alt={a.nombre} /> : <><PackageSearch aria-hidden="true" /><small>Sin fotografía del proveedor</small></>}</span>
      <span className="fl-supplier-sale-copy">
        <strong title={a.nombre}>{a.nombre}</strong>
        <code title="Clave original del proveedor">{a.codigo_original}</code>
        {a.coincidencia === 'EXACTA' && <small className="is-exact">Clave exacta</small>}
        {a.compatibilidades.length > 0 && <small title={a.compatibilidades.join(', ')}>Compatible: {a.compatibilidades.slice(0, 2).join(', ')}</small>}
        {a.inventario_producto_id && <small className="is-linked"><Link2 size={13} />Vinculado: se vende del inventario FAST LOOK</small>}
      </span>
    </button>
    <footer>
      <div><span>Precio vigente</span><b>{precio == null ? 'Por revisar' : `$${Number(precio).toFixed(2)}`}</b></div>
      <button type="button" className="fl-supplier-sale-add" disabled={deshabilitado || motivo !== null} title={motivo ?? (a.inventario_producto_id ? 'Se añade como producto FAST LOOK vinculado' : 'Se añade como artículo externo, sin crear inventario')} onClick={() => onAgregar(a)}><Plus size={17} aria-hidden="true" />AGREGAR</button>
    </footer>
    {detalle && <VistaPreviaProveedor articulo={a} precio={precio} motivo={motivo} deshabilitado={deshabilitado} onCerrar={() => setDetalle(false)} onAgregar={(cantidad) => { onAgregar(a, cantidad); setDetalle(false) }} />}
  </article>
}

// Previsualización completa (teléfono y computadora): imagen ampliable, todo el texto sin recortes, cantidad y agregar.
// Se desplaza verticalmente en pantallas pequeñas; Escape, X o tocar fuera la cierran y el foco vuelve a la tarjeta.
function VistaPreviaProveedor({ articulo: a, precio, motivo, deshabilitado, onCerrar, onAgregar }: { articulo: ArticuloCatalogoVenta; precio: number | null; motivo: string | null; deshabilitado: boolean; onCerrar: () => void; onAgregar: (cantidad: number) => void }) {
  const tituloId = useId()
  const [cantidad, setCantidad] = useState(1)
  const [ampliada, setAmpliada] = useState(false)
  const dialogoRef = useRef<HTMLElement>(null)
  const cerrarRef = useRef(onCerrar)
  useEffect(() => { cerrarRef.current = onCerrar }, [onCerrar])
  useEffect(() => {
    const previo = document.activeElement as HTMLElement | null, overflow = document.body.style.overflow
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrarRef.current() }
    document.body.style.overflow = 'hidden'; document.addEventListener('keydown', escape); dialogoRef.current?.focus()
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', escape); previo?.focus() }
  }, [])
  const seguro = (n: number) => Math.min(999, Math.max(1, Math.trunc(Number(n)) || 1))
  return createPortal(<div className="fl-product-details-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCerrar() }}>
    <aside ref={dialogoRef} className="fl-product-details-dialog fl-supplier-preview" role="dialog" aria-modal="true" aria-labelledby={tituloId} tabIndex={-1}>
      <button type="button" className="fl-product-details-close" onClick={onCerrar} aria-label="Cerrar detalles"><X /></button>
      <span className="fl-supplier-sale-badge">PROVEEDOR · {a.proveedor_nombre}</span>
      <div className={`fl-supplier-preview-media${ampliada ? ' is-zoomed' : ''}`}>
        {a.imagen_url ? <ImagenProducto src={a.imagen_url} miniatura={a.imagen_thumbnail_url} usarPrincipal alt={a.nombre} /> : <PackageSearch aria-hidden="true" />}
      </div>
      {a.imagen_url && <button type="button" className="fl-supplier-preview-zoom" onClick={() => setAmpliada((z) => !z)} aria-pressed={ampliada}>{ampliada ? <><ZoomOut size={17} />Ajustar imagen</> : <><ZoomIn size={17} />Ampliar imagen</>}</button>}
      <h3 id={tituloId}>{a.nombre}</h3>
      {a.descripcion && <p>{a.descripcion}</p>}
      <dl>
        <div><dt>Clave del proveedor</dt><dd><code>{a.codigo_original}</code></dd></div>
        <div><dt>Proveedor</dt><dd>{a.proveedor_nombre}</dd></div>
        {a.codigo_barras && <div><dt>Código de barras</dt><dd>{a.codigo_barras}</dd></div>}
        {a.marca && <div><dt>Marca</dt><dd>{a.marca}</dd></div>}
        {a.categoria && <div><dt>Categoría</dt><dd>{a.categoria}</dd></div>}
        {a.compatibilidades.length > 0 && <div className="fl-product-details-block"><dt>Compatibilidad</dt><dd>{a.compatibilidades.join(', ')}</dd></div>}
        <div><dt>Existencias</dt><dd>{a.inventario_producto_id ? 'Según inventario FAST LOOK (vinculado)' : 'Sin inventario físico: pedido al proveedor'}</dd></div>
      </dl>
      <footer className="fl-supplier-preview-actions">
        <div><span>Precio vigente</span><b>{precio == null ? 'Por revisar' : `$${Number(precio).toFixed(2)}`}</b></div>
        <div className="fl-supplier-preview-qty" role="group" aria-label="Cantidad">
          <button type="button" onClick={() => setCantidad((c) => seguro(c - 1))} disabled={cantidad <= 1} aria-label="Restar uno"><Minus size={18} /></button>
          <input type="number" inputMode="numeric" min={1} max={999} value={cantidad} onChange={(e) => setCantidad(seguro(Number(e.target.value)))} aria-label="Cantidad" />
          <button type="button" onClick={() => setCantidad((c) => seguro(c + 1))} aria-label="Sumar uno"><Plus size={18} /></button>
        </div>
        <button type="button" className="fl-supplier-sale-add" disabled={deshabilitado || motivo !== null} title={motivo ?? undefined} onClick={() => onAgregar(cantidad)}><Plus size={17} aria-hidden="true" />AGREGAR{precio == null ? '' : ` · $${(Number(precio) * cantidad).toFixed(2)}`}</button>
      </footer>
      {motivo && <p className="fl-supplier-sale-error" role="note"><AlertTriangle size={16} />{motivo}</p>}
    </aside>
  </div>, document.body)
}
