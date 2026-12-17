'use client'

import { useEffect, useRef, useState } from 'react'

export default function EnviarPendienteDialog({
  codigo,
  abierto,
  onConfirmar,
  onCancelar,
}: {
  codigo: string
  abierto: boolean
  onConfirmar: (observaciones: string) => void
  onCancelar: () => void
}) {
  const [observaciones, setObservaciones] = useState('')
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    if (abierto) {
      // Pequeño retraso para evitar que el Enter que abrió el modal dispare el submit.
      const id = window.requestAnimationFrame(() => {
        setObservaciones('')
        inputRef.current?.focus()
      })
      return () => window.cancelAnimationFrame(id)
    }
  }, [abierto])
  if (!abierto) return null
  return (
    <div className="fl-captura-modal-backdrop" role="presentation" onClick={onCancelar}>
      <div
        className="fl-captura-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pendiente-dialog-titulo"
        onClick={(evento) => evento.stopPropagation()}
      >
        <header>
          <h3 id="pendiente-dialog-titulo">Enviar a pendientes</h3>
          <p>Código escaneado: <strong>{codigo}</strong></p>
        </header>
        <label className="fl-captura-modal-campo">
          <span>Observaciones (opcional)</span>
          <textarea
            ref={inputRef}
            value={observaciones}
            maxLength={1000}
            rows={3}
            placeholder="¿Marca, color, ubicación, foto que le tomaste…?"
            onChange={(evento) => setObservaciones(evento.target.value)}
          />
        </label>
        <footer>
          <button type="button" className="is-cancel" onClick={onCancelar}>Cancelar</button>
          <button type="button" className="is-primary" onClick={() => onConfirmar(observaciones.trim())}>Guardar pendiente</button>
        </footer>
      </div>
    </div>
  )
}
