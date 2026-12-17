'use client'

import type { DatosRevisionCaptura } from '@/types/capturaRapida'
import type { RolUsuario } from '@/types'

const numero = (valor: string): number | null => valor.trim() === '' ? null : Number(valor)

export default function CamposRevisionProducto({ datos, rol, onChange }: { datos: DatosRevisionCaptura; rol: RolUsuario; onChange: (datos: DatosRevisionCaptura) => void }) {
  const cambiar = <K extends keyof DatosRevisionCaptura>(campo: K, valor: DatosRevisionCaptura[K]) => onChange({ ...datos, [campo]: valor })
  return <div className="fl-captura-editor-grid">
    <label className="is-wide"><span>Nombre *</span><input value={datos.nombre} maxLength={200} onChange={(e) => cambiar('nombre', e.target.value)} /></label>
    <label><span>Referencia de proveedor</span><input value={datos.referencia} maxLength={160} onChange={(e) => cambiar('referencia', e.target.value)} /><small>La corrección queda pendiente: no existe una escritura segura al catálogo.</small></label>
    <label><span>Proveedor</span><input value={datos.proveedor} maxLength={200} onChange={(e) => cambiar('proveedor', e.target.value)} /></label>
    <label><span>Precio de venta *</span><input type="number" min="0" step="0.01" value={datos.precio ?? ''} onChange={(e) => cambiar('precio', numero(e.target.value))} /></label>
    {rol === 'Admin'
      ? <label><span>Costo</span><input type="number" min="0" step="0.01" value={datos.costo ?? ''} onChange={(e) => cambiar('costo', numero(e.target.value))} /></label>
      : <div className="fl-captura-campo-protegido"><span>Costo</span><strong>Protegido</strong><small>No se muestra ni se guarda en propuestas de Vendedor.</small></div>}
    <label><span>Existencias</span><input type="number" min="0" step="1" value={datos.stock ?? ''} onChange={(e) => cambiar('stock', numero(e.target.value))} /></label>
    <label><span>Código de barras</span><input value={datos.codigoBarras} maxLength={160} onChange={(e) => cambiar('codigoBarras', e.target.value)} /></label>
    <label><span>Tipo</span><input value={datos.tipo} maxLength={100} onChange={(e) => cambiar('tipo', e.target.value)} /></label>
    <label><span>Stock mínimo</span><input type="number" min="0" step="1" value={datos.stockMinimo} onChange={(e) => cambiar('stockMinimo', Number(e.target.value))} /></label>
    <label><span>Ubicación</span><input value={datos.ubicacion} maxLength={100} onChange={(e) => cambiar('ubicacion', e.target.value)} /></label>
    <label className="is-wide"><span>Compatibilidades</span><textarea rows={3} value={datos.compatibilidades.join('\n')} onChange={(e) => cambiar('compatibilidades', e.target.value.split(/\r?\n/).map((v) => v.trim()).filter(Boolean))} /><small>Una por línea. Los cambios se conservan como pendiente hasta contar con una operación segura de catálogo.</small></label>
    <label className="is-wide"><span>Imagen (URL)</span><input value={datos.imagenUrl} maxLength={2000} onChange={(e) => cambiar('imagenUrl', e.target.value)} /></label>
  </div>
}
