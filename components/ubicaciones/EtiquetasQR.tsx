'use client'

import { useMemo, useState } from 'react'
import { Printer } from 'lucide-react'
import type { Producto } from '@/types'
import { generarPdfEtiquetasUbicaciones } from '@/utils/pdfEtiquetasUbicaciones'
import { ORIGEN_OFICIAL_FASTLOOK, origenValidoParaEtiquetas, productosDeUbicacion, textoRuta, urlEtiquetaUbicacion, type IndiceUbicaciones } from '@/utils/ubicaciones'

/** Dirección que llevan las etiquetas: la oficial (NEXT_PUBLIC_FASTLOOK_URL sólo si algún día cambia el dominio). */
const origenEtiquetas = () => process.env.NEXT_PUBLIC_FASTLOOK_URL?.trim() || ORIGEN_OFICIAL_FASTLOOK

export default function EtiquetasQR({ indice, productosPorId }: { indice: IndiceUbicaciones; productosPorId: ReadonlyMap<string, Producto> }) {
  const [elegidas, setElegidas] = useState<Set<string>>(new Set())
  const [filtro, setFiltro] = useState('')
  const [estado, setEstado] = useState<{ ocupado: boolean; error: string }>({ ocupado: false, error: '' })
  const origen = origenEtiquetas()
  const valido = origenValidoParaEtiquetas(origen)
  const lista = useMemo(() => [...indice.porId.values()].filter((u) => u.activa).map((u) => ({ u, ruta: textoRuta(indice, u.id) }))
    .filter(({ u, ruta }) => !filtro.trim() || `${ruta} ${u.nombre}`.toLowerCase().includes(filtro.trim().toLowerCase()))
    .sort((a, b) => a.ruta.localeCompare(b.ruta)), [indice, filtro])

  const imprimir = async () => {
    setEstado({ ocupado: true, error: '' })
    try {
      await generarPdfEtiquetasUbicaciones(lista.filter(({ u }) => elegidas.has(u.id)).map(({ u, ruta }) => ({ id: u.id, codigo: u.codigo, nombre: u.nombre, ruta, productos: productosDeUbicacion(indice, productosPorId, u.id) })), origen)
      setEstado({ ocupado: false, error: '' })
    } catch (e) { setEstado({ ocupado: false, error: e instanceof Error ? e.message : 'No se pudo generar el PDF.' }) }
  }

  return <section className="fl-ubi-seccion">
    <p className="fl-ubi-nota">Cada etiqueta lleva la dirección permanente de su ubicación{valido ? <> (por ejemplo <code>{urlEtiquetaUbicacion(origen, '…')}</code>)</> : ''}. Si cambias el código o el nombre, el QR sigue sirviendo; sólo reimprime para actualizar el texto.</p>
    {!valido && <p className="fl-ubi-error" role="alert">No se pueden imprimir etiquetas desde «{origen || 'esta dirección'}»: el QR debe apuntar a la dirección pública https de FAST LOOK. Revisa NEXT_PUBLIC_FASTLOOK_URL.</p>}
    <p className="fl-ubi-nota">La etiqueta de prueba M2 no sirve: su QR no es una dirección y apunta a una ubicación que no existe. Reimprímela desde aquí.</p>
    <div className="fl-ubi-acciones">
      <input type="search" placeholder="Filtrar" value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtrar ubicaciones" />
      <button type="button" onClick={() => setElegidas(new Set(lista.map(({ u }) => u.id)))}>Elegir todas ({lista.length})</button>
      <button type="button" onClick={() => setElegidas(new Set())}>Ninguna</button>
      <button type="button" className="primario" disabled={!valido || !elegidas.size || estado.ocupado} onClick={() => void imprimir()}><Printer /> PDF de {elegidas.size} etiqueta(s)</button>
    </div>
    {estado.error && <p className="fl-ubi-error" role="alert">{estado.error}</p>}
    <div className="fl-ubi-lista">{lista.map(({ u, ruta }) => <label key={u.id} className="fl-ubi-fila"><input type="checkbox" checked={elegidas.has(u.id)} onChange={(e) => { const s = new Set(elegidas); if (e.target.checked) s.add(u.id); else s.delete(u.id); setElegidas(s) }} /><div><strong>{ruta}</strong><small>{u.nombre}</small></div></label>)}</div>
  </section>
}
