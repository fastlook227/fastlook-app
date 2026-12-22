'use client'

import { useMemo, useState } from 'react'
import { Box, Printer, Search } from 'lucide-react'
import type { Producto } from '@/types'
import SelectorPDFProductos from '@/components/codigos-barras/SelectorPDFProductos'
import { productosPorZona, textoRuta, type IndiceUbicaciones } from '@/utils/ubicaciones'

/**
 * Elegir mueble/zona y abrir el selector PDF ya precargado con sus productos (deduplicados, no archivados).
 * Reutiliza el generador y el modal que ya existen; sólo añade el paso previo de picking por ubicación.
 */
export default function EtiquetasProductosPorZona({ indice, productosPorId }: { indice: IndiceUbicaciones; productosPorId: ReadonlyMap<string, Producto> }) {
  const [filtro, setFiltro] = useState('')
  const [zonaId, setZonaId] = useState<string | null>(null)

  // Ubicaciones elegibles: cualquier activa que no sea compartimento (los compartimentos son hojas; aquí se agrupa).
  const zonas = useMemo(() => [...indice.porId.values()]
    .filter((u) => u.activa && u.tipo !== 'COMPARTIMENTO')
    .map((u) => ({ u, ruta: textoRuta(indice, u.id), resumen: productosPorZona(indice, productosPorId, u.id) }))
    .filter(({ u, ruta }) => !filtro.trim() || `${ruta} ${u.nombre} ${u.codigo}`.toLowerCase().includes(filtro.trim().toLowerCase()))
    .sort((a, b) => a.ruta.localeCompare(b.ruta, 'es')), [indice, productosPorId, filtro])

  const datosZona = useMemo(() => {
    if (!zonaId) return null
    const u = indice.porId.get(zonaId)
    if (!u) return null
    const r = productosPorZona(indice, productosPorId, zonaId)
    return { ubicacion: u, ruta: textoRuta(indice, zonaId), ...r }
  }, [zonaId, indice, productosPorId])

  return <section className="fl-ubi-seccion">
    <p className="fl-ubi-nota">Imprime etiquetas individuales de productos (código FAST LOOK y código de barras) de todos los compartimentos de un mueble o zona. Reutiliza el generador PDF existente; no cambia inventario, existencias ni precios.</p>
    <div className="fl-ubi-acciones">
      <label className="fl-ubi-buscador"><Search aria-hidden /><input type="search" value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Filtrar muebles o zonas" aria-label="Filtrar muebles o zonas" /></label>
    </div>
    <ul className="fl-ubi-zonas-lista">
      {zonas.map(({ u, ruta, resumen }) => <li key={u.id}>
        <button type="button" className="fl-ubi-zona-fila" onClick={() => setZonaId(u.id)} disabled={!resumen.productos.length}>
          <Box aria-hidden />
          <div>
            <strong>{u.codigo} · {u.nombre}</strong>
            <small>{ruta}</small>
            <small>{resumen.compartimientos} compartimento(s) · {resumen.productos.length} producto(s) diferente(s)</small>
          </div>
          <span className="fl-ubi-zona-accion"><Printer aria-hidden /> Imprimir</span>
        </button>
      </li>)}
      {!zonas.length && <li><p className="fl-ubi-vacio">Sin muebles ni zonas que coincidan con el filtro.</p></li>}
    </ul>
    {datosZona && <SelectorPDFProductos
      productos={datosZona.productos}
      onCerrar={() => setZonaId(null)}
      onAsignarFaltantes={() => setZonaId(null)}
      seleccionInicial={new Set(datosZona.productos.map((p) => p.id))}
      ubicacionesPorProducto={datosZona.porProductoUbicaciones}
      subtitulo={`Zona ${datosZona.ubicacion.codigo} · ${datosZona.ubicacion.nombre} · ${datosZona.compartimientos} compartimento(s)`}
    />}
  </section>
}
