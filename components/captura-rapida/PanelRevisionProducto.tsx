'use client'

import { CheckCircle, ClipboardList, PackageCheck } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { RolUsuario } from '@/types'
import type { BorradorRevisionCaptura, MotivoRevisionCaptura } from '@/types/capturaRapida'
import { MOTIVOS_REVISION_CAPTURA } from '@/types/capturaRapida'
import CamposRevisionProducto from './CamposRevisionProducto'

export default function PanelRevisionProducto({ borrador, rol, guardando, error, onChange, onConfirmar, onPendiente, onCancelar }: {
  borrador: BorradorRevisionCaptura
  rol: RolUsuario
  guardando: boolean
  error: string
  onChange: (borrador: BorradorRevisionCaptura) => void
  onConfirmar: () => void
  onPendiente: () => void
  onCancelar: () => void
}) {
  const [altaConfirmada, setAltaConfirmada] = useState(false)
  const esNuevo = borrador.origen !== 'INVENTARIO'
  const cambio = useMemo(() => JSON.stringify(borrador.original) !== JSON.stringify(borrador.propuesta), [borrador.original, borrador.propuesta])
  const catalogoNoEditable = borrador.original.referencia !== borrador.propuesta.referencia || JSON.stringify(borrador.original.compatibilidades) !== JSON.stringify(borrador.propuesta.compatibilidades)
  const alternarMotivo = (motivo: MotivoRevisionCaptura) => onChange({ ...borrador, motivos: borrador.motivos.includes(motivo) ? borrador.motivos.filter((item) => item !== motivo) : [...borrador.motivos, motivo] })
  const puedeConfirmar = !guardando && (!esNuevo || altaConfirmada) && borrador.propuesta.nombre.trim() !== '' && borrador.propuesta.precio != null

  return <section className="fl-captura-revision" aria-labelledby="captura-revision-titulo">
    <header>
      <span className={`fl-captura-badge ${borrador.origen === 'INVENTARIO' ? 'is-inv' : 'is-cat'}`}>{borrador.origen === 'INVENTARIO' ? 'Inventario' : borrador.origen === 'CATALOGO' ? 'Catálogo proveedor' : 'Producto nuevo'}</span>
      <h2 id="captura-revision-titulo">Revisar, corregir y confirmar</h2>
      <p>{borrador.codigoEscaneado}{borrador.producto ? ` · FL ${borrador.producto.codigo}` : ''}</p>
    </header>

    <CamposRevisionProducto datos={borrador.propuesta} rol={rol} onChange={(propuesta) => onChange({ ...borrador, propuesta })} />

    <fieldset className="fl-captura-motivos">
      <legend>Motivos de revisión (selección múltiple)</legend>
      {MOTIVOS_REVISION_CAPTURA.map(({ valor, etiqueta }) => <label key={valor}><input type="checkbox" checked={borrador.motivos.includes(valor)} onChange={() => alternarMotivo(valor)} />{etiqueta}</label>)}
    </fieldset>
    <label className="fl-captura-observaciones"><span>Observaciones / motivo del ajuste de existencias</span><textarea rows={3} maxLength={500} value={borrador.observaciones} onChange={(e) => onChange({ ...borrador, observaciones: e.target.value })} /></label>

    {catalogoNoEditable && <p className="fl-captura-aviso-error" role="status">La referencia o compatibilidad propuesta no puede escribirse con los RPC actuales. Se guardará el producto compatible y esta corrección permanecerá pendiente.</p>}
    {rol === 'Vendedor' && <p className="fl-captura-hint">Tu propuesta se guarda sólo en este navegador. No está sincronizada ni llama APIs administrativas.</p>}
    {esNuevo && rol === 'Admin' && <label className="fl-captura-confirmacion"><input type="checkbox" checked={altaConfirmada} onChange={(e) => setAltaConfirmada(e.target.checked)} />Confirmo que revisé los datos y autorizo crear este producto.</label>}
    {error && <p className="fl-captura-aviso-error" role="alert">{error}</p>}

    <footer className="fl-captura-rama-acciones">
      {rol === 'Admin' ? <button type="button" className="is-primary" disabled={!puedeConfirmar} onClick={onConfirmar}>
        {guardando ? 'Guardando…' : esNuevo ? <><PackageCheck size={18} />Crear y guardar</> : cambio ? <><CheckCircle size={18} />Guardar cambios</> : <><CheckCircle size={18} />Marcar revisado</>}
      </button> : <button type="button" className="is-primary" disabled={guardando} onClick={onPendiente}><ClipboardList size={18} />Guardar propuesta local</button>}
      <button type="button" onClick={onPendiente} disabled={guardando}><ClipboardList size={18} />Enviar a pendientes</button>
      <button type="button" onClick={onCancelar} disabled={guardando}>Cancelar</button>
    </footer>
  </section>
}
