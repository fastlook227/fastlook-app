'use client'

import { useEffect, useState } from 'react'
import { calcularPromedioPorHora, formatearDuracionSesion } from '@/utils/capturaRapida'

export default function ContadorSesion({
  inicioEnMs,
  revisados,
  nuevos,
  pendientes,
}: {
  inicioEnMs: number
  revisados: number
  nuevos: number
  pendientes: number
}) {
  const [ahora, setAhora] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setAhora(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const total = revisados + nuevos + pendientes
  return (
    <section className="fl-captura-contador" aria-live="polite">
      <dl>
        <div><dt>Revisados</dt><dd>{revisados}</dd></div>
        <div><dt>Nuevos</dt><dd>{nuevos}</dd></div>
        <div><dt>Pendientes</dt><dd>{pendientes}</dd></div>
        <div><dt>Total</dt><dd>{total}</dd></div>
        <div><dt>Sesión</dt><dd>{formatearDuracionSesion(inicioEnMs, ahora)}</dd></div>
        <div><dt>Promedio/h</dt><dd>{calcularPromedioPorHora(total, inicioEnMs, ahora)}</dd></div>
      </dl>
    </section>
  )
}
