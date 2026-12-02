'use client'

import { AlertTriangle, Link2, PackageSearch, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import ImagenProducto from '@/components/ImagenProducto'
import { buscarCatalogoVenta, precioArticuloCatalogo, quitarDuplicadosInventario, type ArticuloCatalogoVenta } from '@/utils/catalogoVenta'

// Resultados del catálogo de proveedores dentro de Generar venta. Consulta paginada en el servidor (12 por página) tras
// 300 ms sin escribir; nunca descarga el catálogo completo. Agregar no toca el inventario (venta flexible: artículo externo).
export default function ResultadosProveedoresVenta({ busqueda, idsInventario, deshabilitado, onAgregar }: {
  busqueda: string
  idsInventario: ReadonlySet<string>
  deshabilitado: boolean
  onAgregar: (articulo: ArticuloCatalogoVenta) => void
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

function TarjetaProveedorVenta({ articulo: a, deshabilitado, onAgregar }: { articulo: ArticuloCatalogoVenta; deshabilitado: boolean; onAgregar: (a: ArticuloCatalogoVenta) => void }) {
  const precio = precioArticuloCatalogo(a)
  const motivo = a.ambiguo ? 'La referencia debe revisarse antes de venderse' : precio == null ? 'Sin precio vigente' : null
  return <article className="fl-supplier-sale-card">
    <span className="fl-supplier-sale-badge">PROVEEDOR · {a.proveedor_nombre}</span>
    {/* Imagen completa (object-fit: contain); sin foto verificada, marcador neutral. */}
    <div className="fl-supplier-sale-media">{a.imagen_url ? <ImagenProducto src={a.imagen_url} miniatura={a.imagen_thumbnail_url} alt={a.nombre} /> : <><PackageSearch aria-hidden="true" /><small>Sin fotografía del proveedor</small></>}</div>
    <div className="fl-supplier-sale-copy">
      <strong title={a.nombre}>{a.nombre}</strong>
      <code title="Clave original del proveedor">{a.codigo_original}</code>
      {a.coincidencia === 'EXACTA' && <small className="is-exact">Clave exacta</small>}
      {a.compatibilidades.length > 0 && <small title={a.compatibilidades.join(', ')}>Compatible: {a.compatibilidades.slice(0, 2).join(', ')}</small>}
      {a.inventario_producto_id && <small className="is-linked"><Link2 size={13} />Vinculado: se vende del inventario FAST LOOK</small>}
    </div>
    <footer>
      <div><span>Precio vigente</span><b>{precio == null ? 'Por revisar' : `$${Number(precio).toFixed(2)}`}</b></div>
      <button type="button" className="fl-supplier-sale-add" disabled={deshabilitado || motivo !== null} title={motivo ?? (a.inventario_producto_id ? 'Se añade como producto FAST LOOK vinculado' : 'Se añade como artículo externo, sin crear inventario')} onClick={() => onAgregar(a)}><Plus size={17} aria-hidden="true" />AGREGAR</button>
    </footer>
  </article>
}
