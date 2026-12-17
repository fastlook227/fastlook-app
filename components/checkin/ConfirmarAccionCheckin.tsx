'use client'

import { X } from 'lucide-react'
import type { ReactNode } from 'react'

interface Props {
  titulo: string
  detalle: ReactNode
  confirmar: string
  onConfirmar: () => void
  onCancelar: () => void
  cargando?: boolean
  destructivo?: boolean
  children?: ReactNode
}

export default function ConfirmarAccionCheckin({ titulo, detalle, confirmar, onConfirmar, onCancelar, cargando, destructivo, children }: Props) {
  return <div className="fl-checkin-backdrop">
    <section className="fl-checkin-dialog" role="dialog" aria-modal="true" aria-label={titulo}>
      <header><h2>{titulo}</h2><button type="button" onClick={onCancelar} aria-label="Cerrar"><X /></button></header>
      <div className="fl-checkin-dialog-body">{detalle}{children}</div>
      <footer>
        <button type="button" onClick={onCancelar} disabled={cargando}>Cancelar</button>
        <button type="button" className={destructivo ? 'is-danger' : 'is-primary'} onClick={onConfirmar} disabled={cargando}>{cargando ? 'Guardando…' : confirmar}</button>
      </footer>
    </section>
  </div>
}
