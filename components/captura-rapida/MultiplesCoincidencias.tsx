'use client'

import { ListChecks, Package } from 'lucide-react'
import type { Producto } from '@/types'
import type { ArticuloCatalogoVenta } from '@/utils/catalogoVenta'

export default function MultiplesCoincidencias({
  codigo,
  inventario,
  catalogo,
  errorCatalogo,
  onElegirInventario,
  onElegirCatalogo,
}: {
  codigo: string
  inventario: Producto[]
  catalogo: ArticuloCatalogoVenta[]
  errorCatalogo?: string
  onElegirInventario: (producto: Producto) => void
  onElegirCatalogo: (candidato: ArticuloCatalogoVenta) => void
}) {
  return (
    <section className="fl-captura-rama fl-captura-rama-multi" aria-labelledby="captura-rama-titulo">
      <header>
        <h2 id="captura-rama-titulo">Varias coincidencias para «{codigo}»</h2>
        <p>Selecciona la opción correcta. No autoseleccionamos para evitar confusiones.</p>
        {errorCatalogo && <p className="fl-captura-aviso-error">Catálogo de proveedores no disponible: {errorCatalogo}</p>}
      </header>
      {inventario.length > 0 && (
        <div className="fl-captura-multi-grupo">
          <h3><span className="fl-captura-badge is-inv"><ListChecks size={14} aria-hidden="true" />Inventario</span></h3>
          <ul>
            {inventario.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => onElegirInventario(p)}>
                  <strong>{p.nombre}</strong>
                  <small>FL: {p.codigo}{p.codigo_barras ? ` · ${p.codigo_barras}` : ''}</small>
                  <small>Stock {p.stock ?? 0} · ${Number(p.precio ?? 0).toFixed(2)}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {catalogo.length > 0 && (
        <div className="fl-captura-multi-grupo">
          <h3><span className="fl-captura-badge is-cat"><Package size={14} aria-hidden="true" />Catálogo proveedores</span></h3>
          <ul>
            {catalogo.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => onElegirCatalogo(c)}>
                  <strong>{c.nombre || 'Sin nombre'}</strong>
                  <small>Ref {c.codigo_original}{c.codigo_barras ? ` · ${c.codigo_barras}` : ''}</small>
                  <small>{c.proveedor_nombre}{c.coincidencia === 'EXACTA' ? ' · coincidencia exacta' : ' · coincidencia aproximada'}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
