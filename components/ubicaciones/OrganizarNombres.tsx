'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, Wand2 } from 'lucide-react'
import { encabezadosUbicaciones } from '@/components/ubicaciones/comun'
import type { Ubicacion } from '@/types/ubicaciones'
import { lotesImportacion, type ResultadoImportacion } from '@/utils/importadorSh3d'
import { RUTA_MAPA_3D, type DistribucionMapa } from '@/utils/mapa3d'
import { operacionesNombres, proponerNombres, type ObjetoPlano } from '@/utils/nombresUbicaciones'

/**
 * «Organizar nombres automáticamente» (KIKEADMIN): propone códigos y nombres legibles para lo importado con código provisional,
 * a partir de la posición real de cada caja en el mapa publicado. Nada se guarda al abrir: vista previa, casillas y confirmación.
 */
export default function OrganizarNombres({ ubicaciones, onRecargar }: { ubicaciones: Ubicacion[]; onRecargar: () => Promise<void> }) {
  const [objetos, setObjetos] = useState<ObjetoPlano[] | null>(null)
  const [error, setError] = useState('')
  const [quitadas, setQuitadas] = useState<Set<string>>(new Set())
  const [estado, setEstado] = useState<'libre' | 'confirmar' | 'aplicando'>('libre')
  const [resultado, setResultado] = useState<{ hechos: number; error: string | null } | null>(null)

  useEffect(() => {
    let vigente = true
    encabezadosUbicaciones().then(async (headers) => {
      const r = await fetch(`${RUTA_MAPA_3D}/distribucion.json`, { headers, cache: 'no-cache' })
      if (!r.ok) throw new Error(`No se pudo leer el mapa publicado (${r.status}).`)
      const d = await r.json() as DistribucionMapa
      if (vigente) setObjetos(d.muebles.filter((m) => m.tipo === 'MUEBLE' || m.tipo === 'VOLUMEN'))
    }).catch((e) => { if (vigente) setError(e instanceof Error ? e.message : 'No se pudo leer el mapa publicado.') })
    return () => { vigente = false }
  }, [])

  const propuestas = useMemo(() => objetos ? proponerNombres(ubicaciones, objetos) : [], [ubicaciones, objetos])
  const elegidas = propuestas.filter((p) => !quitadas.has(p.id))
  const grupos = useMemo(() => {
    const g = new Map<string, typeof propuestas>()
    for (const p of propuestas) g.set(p.grupo, [...(g.get(p.grupo) ?? []), p])
    return [...g]
  }, [propuestas])
  const alternar = (ids: string[], incluir: boolean) => setQuitadas((q) => { const s = new Set(q); for (const id of ids) { if (incluir) s.delete(id); else s.add(id) } return s })

  const aplicar = async () => {
    setEstado('aplicando'); setError('')
    let hechos = 0, fallo: string | null = null
    try {
      for (const lote of lotesImportacion(operacionesNombres(elegidas))) {
        const r = await fetch('/api/ubicaciones', { method: 'POST', headers: await encabezadosUbicaciones(true), body: JSON.stringify({ accion: 'importar', operaciones: lote }) })
        const body = await r.json().catch(() => null) as { mensaje?: string; resultado?: ResultadoImportacion } | null
        if (!r.ok || !body?.resultado) throw new Error(body?.mensaje || `El servidor respondió ${r.status}.`)
        hechos += body.resultado.hechos
        if (body.resultado.error) { fallo = body.resultado.error; break }
      }
    } catch (e) { fallo = e instanceof Error ? e.message : 'No se pudieron guardar los nombres.' }
    setResultado({ hechos, error: fallo }); setQuitadas(new Set()); setEstado('libre')
    await onRecargar()
  }

  if (error) return <p className="fl-ubi-error" role="alert">{error}</p>
  if (!objetos) return <p className="fl-ubi-vacio" role="status">Leyendo el mapa publicado…</p>
  return <section className="fl-imp" aria-label="Organizar nombres automáticamente">
    <p className="fl-ubi-nota">Propone códigos y nombres a partir del mueble y la posición real de cada caja: <b>V1-A1 · Compartimento superior 1</b>, <b>IND-001 · Ubicación independiente 1</b>.
      Sólo cambia lo provisional (C-…, M-…, «Compartimento sin nombre»); lo que ya editaste se respeta. Los productos, el vínculo con el mapa, las existencias y los precios no cambian.</p>
    {resultado && <p className={resultado.error ? 'fl-ubi-error' : 'fl-ubi-aviso'} role="status">{resultado.error ? <AlertTriangle aria-hidden /> : <CheckCircle2 aria-hidden />}
      {resultado.hechos} ubicación(es) renombradas.{resultado.error ? ` ${resultado.error} Vuelve a abrir esta vista: sólo mostrará lo pendiente.` : ''}</p>}
    {!propuestas.length ? <p className="fl-ubi-vacio">Nada que organizar: no hay ubicaciones con nombre provisional.</p> : <>
      <div className="fl-imp-resumen"><span><b>{propuestas.length}</b> propuestas</span><span><b>{elegidas.length}</b> marcadas</span></div>
      {grupos.map(([grupo, lista]) => {
        const todas = lista.every((p) => !quitadas.has(p.id))
        return <fieldset key={grupo} className="fl-imp-grupo"><legend>{grupo} ({lista.length})
          <button type="button" disabled={estado !== 'libre'} onClick={() => alternar(lista.map((p) => p.id), !todas)}>{todas ? 'Desmarcar' : 'Marcar'} todas</button></legend>
          {lista.map((p) => <label key={p.id}><input type="checkbox" checked={!quitadas.has(p.id)} disabled={estado !== 'libre'} onChange={(e) => alternar([p.id], e.target.checked)} />
            <span><s>{p.actual.codigo}</s> → <b>{p.propuesto.codigo}</b> · {p.propuesto.nombre}{p.propuesto.nombre !== p.actual.nombre && <small> (antes: {p.actual.nombre})</small>}</span></label>)}
        </fieldset>
      })}
      <div className="fl-ubi-acciones fl-imp-aplicar">
        {estado === 'confirmar'
          ? <><button type="button" className="primario" onClick={() => void aplicar()}>Sí, guardar {elegidas.length} nombres</button><button type="button" onClick={() => setEstado('libre')}>Cancelar</button>
            <small>Se guardan por lotes. Si algo se interrumpe, lo guardado queda y esta vista sólo mostrará lo que falte.</small></>
          : <button type="button" className="primario" disabled={!elegidas.length || estado !== 'libre'} onClick={() => setEstado('confirmar')}>
            {estado === 'aplicando' ? <><Loader2 className="is-spinning" aria-hidden /> Guardando…</> : <><Wand2 aria-hidden /> Revisar y guardar {elegidas.length} nombres</>}</button>}
      </div>
    </>}
  </section>
}
