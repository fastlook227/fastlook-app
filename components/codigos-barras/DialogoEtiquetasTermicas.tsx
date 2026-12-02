'use client'

import { AlertTriangle, Barcode, Minus, Plus, Printer, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Producto } from '@/types'
import { servicioPOSLocal } from '@/lib/pos/servicioPOS'
import { construirEtiquetas, elegirCodigoEtiqueta, MENSAJES_ETIQUETAS } from '@/utils/etiquetasTermicas'

/** Etiquetas en la impresora térmica de ESTA computadora (POS Bridge en 127.0.0.1). Un solo trabajo con todas las copias.
 *  Sólo imprime: no registra ventas ni movimientos y nunca abre el cajón. No se ofrece en teléfonos. */
export default function DialogoEtiquetasTermicas({ productos, onCerrar }: { productos: readonly Producto[]; onCerrar: () => void }) {
  const [copias, setCopias] = useState<Record<string, number>>({})
  const [incluirPrecio, setIncluirPrecio] = useState(true)
  const [imprimiendo, setImprimiendo] = useState(false)
  const [resultado, setResultado] = useState<{ tipo: 'ok' | 'error'; mensaje: string } | null>(null)
  const ocupadoRef = useRef(false)
  const items = useMemo(() => productos.map((producto) => ({ producto, copias: copias[producto.id] ?? 1 })), [productos, copias])
  const preparado = useMemo(() => construirEtiquetas(items, incluirPrecio), [items, incluirPrecio])

  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape' && !ocupadoRef.current) onCerrar() }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [onCerrar])

  const cambiar = (id: string, delta: number) => setCopias((c) => ({ ...c, [id]: Math.min(50, Math.max(1, (c[id] ?? 1) + delta)) }))
  const imprimir = async () => {
    if (ocupadoRef.current || !preparado.etiquetas.length) return
    if (preparado.totalCopias > 100) { setResultado({ tipo: 'error', mensaje: MENSAJES_ETIQUETAS.ETIQUETAS_DEMASIADAS }); return }
    ocupadoRef.current = true; setImprimiendo(true); setResultado(null)
    try {
      const estado = await servicioPOSLocal.obtenerEstado()
      if (!estado.impresoraDisponible) throw new Error('IMPRESORA_NO_DISPONIBLE')
      const r = await servicioPOSLocal.imprimirEtiquetas(preparado.etiquetas)
      setResultado({ tipo: 'ok', mensaje: `${r.etiquetas} etiqueta(s) enviadas a ${estado.impresoraNombre ?? 'la impresora'}.` })
    } catch (e) {
      const codigo = e instanceof Error ? e.message : ''
      setResultado({ tipo: 'error', mensaje: MENSAJES_ETIQUETAS[codigo] ?? (codigo === 'IMPRESORA_NO_DISPONIBLE' ? 'La impresora no está disponible: revisa que esté encendida y con papel.' : /fetch|Failed|abort|timeout/i.test(codigo) ? 'No se encontró el POS Bridge en esta computadora. Ábrelo o imprime desde la computadora conectada a la impresora.' : `No se pudo imprimir (${codigo || 'error desconocido'}).`) })
    } finally { ocupadoRef.current = false; setImprimiendo(false) }
  }

  return <div className="fl-labels-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !imprimiendo) onCerrar() }}>
    <section className="fl-labels-dialog" role="dialog" aria-modal="true" aria-labelledby="titulo-etiquetas" tabIndex={-1} ref={(n) => n?.focus()}>
      <header><div><span>IMPRESORA TÉRMICA</span><h2 id="titulo-etiquetas">Imprimir etiqueta{productos.length > 1 ? 's' : ''}</h2></div><button type="button" onClick={onCerrar} disabled={imprimiendo} aria-label="Cerrar"><X /></button></header>
      <ul className="fl-labels-list">{productos.map((p) => { const e = elegirCodigoEtiqueta(p); return <li key={p.id} className={e.ok ? '' : 'is-omitted'}>
        <div><strong>{p.nombre}</strong>
          <small>{e.ok ? <><Barcode size={13} aria-hidden="true" /> {e.codigo.simbologia === 'EAN13' ? 'EAN-13' : 'Code 128'} · {e.codigo.valor} · {e.origen === 'codigo_barras' ? 'código de barras guardado' : 'clave del producto'}</> : <><AlertTriangle size={13} aria-hidden="true" /> {e.motivo}</>}</small>
          {e.ok && e.aviso && <small className="is-warning">{e.aviso}</small>}</div>
        {e.ok && <div className="fl-labels-copies" role="group" aria-label={`Copias de ${p.nombre}`}><button type="button" onClick={() => cambiar(p.id, -1)} disabled={(copias[p.id] ?? 1) <= 1} aria-label="Una copia menos"><Minus size={16} /></button><b>{copias[p.id] ?? 1}</b><button type="button" onClick={() => cambiar(p.id, 1)} aria-label="Una copia más"><Plus size={16} /></button></div>}
      </li> })}</ul>
      <label className="fl-labels-option"><input type="checkbox" checked={incluirPrecio} onChange={(e) => setIncluirPrecio(e.target.checked)} />Incluir precio de venta</label>
      {resultado && <p className={`fl-labels-result is-${resultado.tipo}`} role={resultado.tipo === 'error' ? 'alert' : 'status'}>{resultado.mensaje}</p>}
      <footer>
        <small>{preparado.totalCopias} etiqueta(s) en un solo trabajo{preparado.omitidos.length ? ` · ${preparado.omitidos.length} omitido(s)` : ''}. No abre el cajón ni registra nada.</small>
        <button type="button" onClick={onCerrar} disabled={imprimiendo}>Cerrar</button>
        <button type="button" className="is-primary" onClick={() => void imprimir()} disabled={imprimiendo || !preparado.etiquetas.length}><Printer size={17} />{imprimiendo ? 'Imprimiendo…' : 'Imprimir'}</button>
      </footer>
    </section>
  </div>
}
