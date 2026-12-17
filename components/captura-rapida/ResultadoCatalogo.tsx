'use client'

import { ClipboardList, Package, Plus } from 'lucide-react'
import type { RolUsuario } from '@/types'
import type { ArticuloCatalogoVenta } from '@/utils/catalogoVenta'

export default function ResultadoCatalogo({
  candidato,
  rol,
  onCrearProducto,
  onEnviarPendiente,
}: {
  candidato: ArticuloCatalogoVenta
  rol: RolUsuario
  onCrearProducto: () => void
  onEnviarPendiente: () => void
}) {
  const esAdmin = rol === 'Admin'
  const imagen = candidato.imagen_thumbnail_url ?? candidato.imagen_url ?? null
  return (
    <section className="fl-captura-rama fl-captura-rama-cat" aria-labelledby="captura-rama-titulo">
      <header>
        <span className="fl-captura-badge is-cat"><Package size={14} aria-hidden="true" />Sólo en catálogo · {candidato.proveedor_nombre}</span>
        <h2 id="captura-rama-titulo">{candidato.nombre || 'Producto sin nombre'}</h2>
        <p>
          Referencia: <strong>{candidato.codigo_original}</strong>
          {candidato.codigo_barras ? <> · Código barras: <strong>{candidato.codigo_barras}</strong></> : null}
        </p>
      </header>
      <div className="fl-captura-rama-cuerpo">
        <div className="fl-captura-rama-imagen">
          {imagen
            ? <img src={imagen} alt={candidato.nombre} loading="lazy" />
            : <div className="fl-captura-sin-imagen" aria-hidden="true"><Package size={28} /></div>}
        </div>
        <dl className="fl-captura-rama-datos">
          {candidato.categoria && <div><dt>Categoría</dt><dd>{candidato.categoria}</dd></div>}
          {candidato.marca && <div><dt>Marca</dt><dd>{candidato.marca}</dd></div>}
          <div><dt>Precio sugerido</dt><dd>{candidato.precio_venta != null ? `$${Number(candidato.precio_venta).toFixed(2)}` : '—'}</dd></div>
          {candidato.compatibilidades.length > 0 && (
            <div><dt>Compatibilidades</dt><dd>{candidato.compatibilidades.join(', ')}</dd></div>
          )}
          {candidato.ambiguo && <div><dt>Observación</dt><dd className="is-ambiguo">Familia o variantes pendientes de identificar</dd></div>}
        </dl>
      </div>
      <footer className="fl-captura-rama-acciones">
        <button type="button" className="is-primary" onClick={onCrearProducto} disabled={!esAdmin} title={esAdmin ? undefined : 'Sólo Admin crea productos'}>
          <Plus size={18} aria-hidden="true" />Crear producto a partir de este
        </button>
        <button type="button" onClick={onEnviarPendiente}>
          <ClipboardList size={18} aria-hidden="true" />Enviar a pendientes
        </button>
      </footer>
      {!esAdmin && <p className="fl-captura-hint">Como Vendedor puedes registrar el pendiente; sólo Admin confirma la creación del producto.</p>}
    </section>
  )
}
