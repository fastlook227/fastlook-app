'use client'

import { ClipboardList, Plus } from 'lucide-react'
import type { RolUsuario } from '@/types'

export default function ProductoDesconocido({
  codigo,
  rol,
  errorCatalogo,
  onRegistrarManual,
  onEnviarPendiente,
}: {
  codigo: string
  rol: RolUsuario
  errorCatalogo?: string
  onRegistrarManual: () => void
  onEnviarPendiente: () => void
}) {
  const esAdmin = rol === 'Admin'
  return (
    <section className="fl-captura-rama fl-captura-rama-desconocido" aria-labelledby="captura-rama-titulo">
      <header>
        <h2 id="captura-rama-titulo">Código «{codigo}» no está en inventario ni en catálogos</h2>
        {errorCatalogo && <p className="fl-captura-aviso-error">Catálogo de proveedores no disponible: {errorCatalogo}. El resultado puede estar incompleto.</p>}
        <p>Elige qué hacer:</p>
      </header>
      <footer className="fl-captura-rama-acciones">
        <button type="button" className="is-primary" onClick={onRegistrarManual} disabled={!esAdmin} title={esAdmin ? undefined : 'Sólo Admin registra productos manualmente'}>
          <Plus size={18} aria-hidden="true" />Registrar manualmente
        </button>
        <button type="button" onClick={onEnviarPendiente}>
          <ClipboardList size={18} aria-hidden="true" />Enviar a pendientes
        </button>
      </footer>
      {!esAdmin && <p className="fl-captura-hint">Como Vendedor envía el pendiente; un Admin lo registrará después.</p>}
    </section>
  )
}
