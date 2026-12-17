'use client'

import { AlertTriangle, Package, X } from 'lucide-react'
import type { Producto } from '@/types'
import type { ArticuloCatalogoVenta } from '@/utils/catalogoVenta'

export default function ConfirmarCrearDesdeCatalogo({
  candidato,
  codigoFastLookSugerido,
  duplicado,
  creando,
  onConfirmar,
  onCancelar,
  onVerDuplicado,
}: {
  candidato: ArticuloCatalogoVenta
  codigoFastLookSugerido: string
  duplicado: Producto | null
  creando: boolean
  onConfirmar: () => void
  onCancelar: () => void
  onVerDuplicado: (producto: Producto) => void
}) {
  const imagen = candidato.imagen_thumbnail_url ?? candidato.imagen_url ?? null
  return (
    <div className="fl-captura-modal-backdrop" role="presentation" onClick={creando ? undefined : onCancelar}>
      <div
        className="fl-captura-modal is-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirmar-crear-titulo"
        onClick={(evento) => evento.stopPropagation()}
      >
        <header>
          <h3 id="confirmar-crear-titulo"><Package size={20} aria-hidden="true" />Confirmar creación de producto</h3>
          <button type="button" className="fl-captura-modal-cerrar" onClick={onCancelar} disabled={creando} aria-label="Cancelar"><X size={20} /></button>
        </header>
        <div className="fl-captura-modal-cuerpo">
          {duplicado ? (
            <div className="fl-captura-modal-duplicado" role="alert">
              <p><AlertTriangle size={18} aria-hidden="true" /><strong>Ya existe un producto con este código de barras.</strong></p>
              <p>{duplicado.nombre} · FL {duplicado.codigo}</p>
              <button type="button" className="is-primary" onClick={() => onVerDuplicado(duplicado)}>Abrir el producto existente</button>
              <p className="fl-captura-hint">Si el producto físico es distinto, cancela y revisa el código escaneado antes de dar de alta.</p>
            </div>
          ) : (
            <>
              <div className="fl-captura-modal-preview">
                {imagen ? <img src={imagen} alt={candidato.nombre} /> : <Package size={40} aria-hidden="true" />}
              </div>
              <dl className="fl-captura-rama-datos">
                <div><dt>Código Fast Look sugerido</dt><dd><strong>{codigoFastLookSugerido || '(se asignará al crear)'}</strong></dd></div>
                <div><dt>Nombre</dt><dd>{candidato.nombre || '—'}</dd></div>
                <div><dt>Código de barras</dt><dd>{candidato.codigo_barras || '—'}</dd></div>
                <div><dt>Referencia proveedor</dt><dd>{candidato.codigo_original}</dd></div>
                <div><dt>Proveedor</dt><dd>{candidato.proveedor_nombre}</dd></div>
                <div><dt>Precio sugerido</dt><dd>{candidato.precio_venta != null ? `$${Number(candidato.precio_venta).toFixed(2)}` : '—'}</dd></div>
                {candidato.marca && <div><dt>Marca</dt><dd>{candidato.marca}</dd></div>}
                {candidato.categoria && <div><dt>Categoría</dt><dd>{candidato.categoria}</dd></div>}
              </dl>
              <p className="fl-captura-hint">El producto se creará con stock 0 y costo 0. Ajusta esos datos después en Inventario.</p>
            </>
          )}
        </div>
        <footer className="fl-captura-modal-footer">
          <button type="button" className="is-cancel" onClick={onCancelar} disabled={creando}>Cancelar</button>
          {!duplicado && (
            <button type="button" className="is-primary" onClick={onConfirmar} disabled={creando}>
              {creando ? 'Creando…' : 'Crear producto'}
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}
