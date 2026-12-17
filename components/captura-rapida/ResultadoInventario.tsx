'use client'

import { Edit3, ListChecks, Printer, SkipForward, Tag } from 'lucide-react'
import type { Producto, RolUsuario } from '@/types'
import ImagenProducto from '@/components/ImagenProducto'

export default function ResultadoInventario({
  producto,
  rol,
  yaRevisado,
  enEtiquetas,
  onSiguiente,
  onEditar,
  onAlternarEtiqueta,
  onEnviarPendiente,
}: {
  producto: Producto
  rol: RolUsuario
  yaRevisado: boolean
  enEtiquetas: boolean
  onSiguiente: () => void
  onEditar?: () => void
  onAlternarEtiqueta: () => void
  onEnviarPendiente: () => void
}) {
  const puedeEditar = rol === 'Admin' && typeof onEditar === 'function'
  return (
    <section className="fl-captura-rama fl-captura-rama-inv" aria-labelledby="captura-rama-titulo">
      <header>
        <span className="fl-captura-badge is-inv"><ListChecks size={14} aria-hidden="true" />Inventario</span>
        <h2 id="captura-rama-titulo">{producto.nombre}</h2>
        <p>
          FL: <strong>{producto.codigo}</strong>
          {producto.codigo_barras ? <> · Código barras: <strong>{producto.codigo_barras}</strong></> : null}
        </p>
      </header>
      <div className="fl-captura-rama-cuerpo">
        <div className="fl-captura-rama-imagen">
          {producto.imagen_url
            ? <ImagenProducto src={producto.imagen_url} miniatura={producto.imagen_thumbnail_url} usarPrincipal={producto.usar_imagen_principal} alt={producto.nombre} />
            : <div className="fl-captura-sin-imagen" aria-hidden="true"><Tag size={28} /></div>}
        </div>
        <dl className="fl-captura-rama-datos">
          <div><dt>Tipo</dt><dd>{producto.tipo || '—'}</dd></div>
          <div><dt>Proveedor</dt><dd>{producto.proveedor || '—'}</dd></div>
          <div><dt>Ubicación</dt><dd>{producto.ubicacion || '—'}</dd></div>
          <div><dt>Precio</dt><dd>${Number(producto.precio ?? 0).toFixed(2)}</dd></div>
          <div><dt>Stock</dt><dd>{producto.stock ?? 0}</dd></div>
          {rol === 'Admin' && <div><dt>Costo</dt><dd>${Number(producto.costo ?? 0).toFixed(2)}</dd></div>}
          {yaRevisado && <div><dt>Estado</dt><dd className="is-ya-revisado">Ya revisado en esta sesión</dd></div>}
        </dl>
      </div>
      <footer className="fl-captura-rama-acciones">
        <button type="button" className="is-primary" onClick={onSiguiente} aria-label="Siguiente producto (Enter)">
          <SkipForward size={18} aria-hidden="true" />Siguiente
        </button>
        {puedeEditar && (
          <button type="button" onClick={onEditar} aria-label="Editar producto (Ctrl + E)">
            <Edit3 size={18} aria-hidden="true" />Editar
          </button>
        )}
        <button type="button" className={enEtiquetas ? 'is-active' : undefined} onClick={onAlternarEtiqueta} aria-label="Alternar selección para etiquetas (Ctrl + L)">
          <Printer size={18} aria-hidden="true" />{enEtiquetas ? 'Quitar de etiquetas' : 'Añadir a etiquetas'}
        </button>
        <button type="button" onClick={onEnviarPendiente} aria-label="Marcar discrepancia como pendiente (Ctrl + P)">
          Marcar discrepancia
        </button>
      </footer>
    </section>
  )
}
