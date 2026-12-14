'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileUp, Info, Loader2 } from 'lucide-react'
import { encabezadosUbicaciones } from '@/components/ubicaciones/comun'
import type { Producto } from '@/types'
import type { PanelUbicaciones } from '@/types/ubicaciones'
import {
  leerComplemento, leerSh3d, lotesImportacion, operacionesCompartimentos, operacionesElegidas, planificarImportacion, resolverReferencias,
  type CambioPlan, type CompartimentoPlan, type DecisionCompartimento, type EntradaPlan, type FilaComplemento, type ObjetoSh3d, type ResultadoImportacion,
} from '@/utils/importadorSh3d'
import { RUTA_MAPA_3D } from '@/utils/mapa3d'

interface Props { panel: PanelUbicaciones; productos: Producto[]; onRecargar: () => Promise<void> }

const TITULOS: Record<CambioPlan['tipo'], string> = { crear: 'Ubicaciones nuevas', editar: 'Ubicaciones que cambian', vincular: 'Vínculos con el mapa', asignar: 'Productos por código exacto' }

/**
 * Importa la estructura física desde Sweet Home 3D. El .sh3d se lee en este navegador (no se sube); nada se guarda
 * hasta que KIKEADMIN revisa y confirma. Sólo crea/actualiza ubicaciones y asocia productos existentes: nunca borra ni toca stock o precios.
 */
export default function ImportarSh3d({ panel, productos, onRecargar }: Props) {
  const [archivo, setArchivo] = useState<{ nombre: string; objetos: ObjetoSh3d[] } | null>(null)
  const [publicado, setPublicado] = useState<EntradaPlan['publicado']>(null)
  const [complemento, setComplemento] = useState<{ nombre: string; filas: FilaComplemento[]; errores: string[] } | null>(null)
  const [elecciones, setElecciones] = useState<Record<string, boolean>>({})
  const [decisiones, setDecisiones] = useState<Record<string, Partial<DecisionCompartimento>>>({})
  const [estado, setEstado] = useState<'libre' | 'leyendo' | 'confirmar' | 'aplicando'>('libre')
  const [error, setError] = useState('')
  const [resultado, setResultado] = useState<ResultadoImportacion | null>(null)

  // Se recalcula solo cuando el panel se recarga: tras aplicar, lo ya hecho desaparece del plan (importar dos veces no duplica).
  const plan = useMemo(() => archivo ? planificarImportacion({ objetos: archivo.objetos, ubicaciones: panel.ubicaciones, asignaciones: panel.asignaciones, productos, publicado, complemento: complemento?.filas }) : null,
    [archivo, panel, productos, publicado, complemento])
  const elegidos = useMemo(() => new Set(plan?.cambios.filter((c) => elecciones[c.clave] ?? c.marcado).map((c) => c.clave) ?? []), [plan, elecciones])
  const generales = useMemo(() => plan ? operacionesElegidas(plan, elegidos) : { ops: [], omitidos: [] }, [plan, elegidos])
  const deCajas = useMemo(() => plan ? operacionesCompartimentos(plan, decisiones, generales.ops) : { ops: [], omitidos: [] }, [plan, decisiones, generales])
  const seleccion = useMemo(() => ({ ops: [...generales.ops, ...deCajas.ops], omitidos: [...generales.omitidos, ...deCajas.omitidos] }), [generales, deCajas])
  const decision = (c: CompartimentoPlan): DecisionCompartimento => ({ ...c.sugerido, ...decisiones[c.objetoId] })
  const decidir = (c: CompartimentoPlan, d: Partial<DecisionCompartimento>) => setDecisiones((x) => ({ ...x, [c.objetoId]: { ...x[c.objetoId], ...d } }))
  // Se muestran las cajas nuevas y las que cambian o esperan una decisión; las que ya coinciden sólo se cuentan.
  const cajasPorRevisar = useMemo(() => plan?.compartimentos.filter((c) => !c.existente || c.sugerido.incluir || c.sugerido.mueble === undefined) ?? [], [plan])

  const leer = async (f: File | undefined) => {
    if (!f) return
    setEstado('leyendo'); setError(''); setResultado(null); setElecciones({}); setDecisiones({})
    try {
      if (f.size > 200 * 1024 * 1024) throw new Error('El archivo es demasiado grande para un .sh3d (más de 200 MB).')
      const objetos = await leerSh3d(new Uint8Array(await f.arrayBuffer()))
      // El mapa publicado sólo sirve para separar los cambios visuales; si no se puede leer, el análisis sigue.
      const pub = await encabezadosUbicaciones().then((headers) => fetch(`${RUTA_MAPA_3D}/distribucion.json`, { headers, cache: 'no-cache' })).then((r) => r.ok ? r.json() : null).catch(() => null)
      setPublicado(pub); setArchivo({ nombre: f.name, objetos })
    } catch (e) { setArchivo(null); setError(e instanceof Error ? e.message : 'No se pudo leer el archivo.') }
    finally { setEstado('libre') }
  }
  const leerCsv = async (f: File | undefined) => { if (f) setComplemento({ nombre: f.name, ...leerComplemento(await f.text()) }) }

  const aplicar = async () => {
    setEstado('aplicando'); setError('')
    const total: ResultadoImportacion = { hechos: 0, total: seleccion.ops.length, creadas: 0, actualizadas: 0, vinculadas: 0, asignadas: 0, error: null, ids: {} }
    try {
      for (const lote of lotesImportacion(seleccion.ops)) {
        const r = await fetch('/api/ubicaciones', { method: 'POST', headers: await encabezadosUbicaciones(true), body: JSON.stringify({ accion: 'importar', operaciones: resolverReferencias(lote, total.ids) }) })
        const body = await r.json().catch(() => null) as { ok?: boolean; mensaje?: string; resultado?: ResultadoImportacion } | null
        if (!r.ok || !body?.resultado) throw new Error(body?.mensaje || `El servidor respondió ${r.status}.`)
        const p = body.resultado
        for (const k of ['hechos', 'creadas', 'actualizadas', 'vinculadas', 'asignadas'] as const) total[k] += p[k]
        Object.assign(total.ids, p.ids)
        if (p.error) { total.error = p.error; break }
      }
    } catch (e) { total.error = e instanceof Error ? e.message : 'No se pudo aplicar la importación.' }
    setResultado(total); setElecciones({}); setDecisiones({}); setEstado('libre')
    await onRecargar()
  }

  const lista = (titulo: string, items: string[], tono: 'aviso' | 'error' | 'nota' = 'nota', abierto = false) => items.length > 0 &&
    <details className={`fl-imp-bloque ${tono}`} open={abierto}><summary>{tono === 'error' ? <AlertTriangle aria-hidden /> : <Info aria-hidden />} {titulo} ({items.length})</summary>
      <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul></details>

  return <section className="fl-imp" aria-label="Importar desde Sweet Home 3D">
    <details className="fl-imp-ayuda"><summary>Cómo nombrar los objetos en Sweet Home 3D</summary>
      <ol>
        <li><b>Compartimentos:</b> dentro del mueble pon una <b>Caja</b> del catálogo del tamaño del hueco y llámala <code>FL_COMPARTIMENTO</code> (todas igual, sin numerar). FAST LOOK la reconoce por su id interno y la asocia al mueble que la contiene.</li>
        <li>Muévela arrastrándola o con «Modificar»: conserva su identidad. <b>Copiar, cortar/pegar o Duplicar crean otra caja</b>; si una desaparece, aquí se propone recuperar sus datos y tú confirmas.</li>
        <li>En el mapa la caja no se dibuja: sólo sirve para tocar, resaltar y enfocar.</li>
        <li>Opcional para muebles: <b>Nombre</b> <code>CODIGO | DESCRIPCION</code>, p. ej. <code>V1 | Vitrina 1</code>.</li>
        <li>Opcional: en <b>Descripción</b>, una línea <code>productos: FL-001, FL-002</code> con códigos exactos del inventario, o un CSV <code>ubicacion,producto,papel</code>.</li>
        <li>Lo que no lleva «|» se queda sólo como dibujo. La descripción es la clasificación del lugar: no asocia productos por sí sola.</li>
      </ol></details>

    <div className="fl-imp-archivos">
      <label className="fl-imp-archivo"><FileUp aria-hidden /><span>{archivo ? archivo.nombre : 'Elegir modelo .sh3d'}</span>
        <input type="file" accept=".sh3d" onChange={(e) => { void leer(e.target.files?.[0]); e.target.value = '' }} disabled={estado !== 'libre'} /></label>
      <label className="fl-imp-archivo secundario"><FileUp aria-hidden /><span>{complemento ? complemento.nombre : 'CSV de productos (opcional)'}</span>
        <input type="file" accept=".csv,.txt" onChange={(e) => { void leerCsv(e.target.files?.[0]); e.target.value = '' }} disabled={estado !== 'libre'} /></label>
      {complemento && <button type="button" onClick={() => setComplemento(null)}>Quitar CSV</button>}
    </div>
    <p className="fl-ubi-nota">El archivo se analiza en este dispositivo y no se sube. Nada se guarda hasta que confirmes.</p>
    {estado === 'leyendo' && <p role="status"><Loader2 className="is-spinning" aria-hidden /> Leyendo el modelo…</p>}
    {error && <p className="fl-ubi-error" role="alert">{error}</p>}
    {resultado && <div className={resultado.error ? 'fl-ubi-error' : 'fl-ubi-aviso'} role="status">
      {resultado.error ? <AlertTriangle aria-hidden /> : <CheckCircle2 aria-hidden />} Se aplicaron {resultado.hechos} de {resultado.total}: {resultado.creadas} creadas, {resultado.actualizadas} actualizadas, {resultado.vinculadas} vinculadas, {resultado.asignadas} productos.
      {resultado.error && <> {resultado.error} Lo aplicado se conserva; vuelve a revisar y aplica lo restante.</>}</div>}
    {complemento?.errores.length ? lista('Líneas del CSV con error', complemento.errores, 'error', true) : null}

    {plan && <>
      <div className="fl-imp-resumen">
        <span><b>{plan.ubicaciones.length}</b> ubicaciones en el modelo</span>
        <span><b>{plan.cambios.filter((c) => c.tipo === 'crear').length}</b> nuevas</span>
        <span><b>{plan.sinCambios.length}</b> sin cambios</span>
        <span><b>{plan.cambios.filter((c) => c.tipo !== 'crear').length}</b> otros cambios</span>
        <span><b>{plan.visuales.length}</b> cambios visuales</span>
        <span><b>{plan.compartimentos.length}</b> cajas de compartimento ({plan.compartimentos.filter((c) => !c.existente).length} nuevas)</span>
        <span><b>{plan.sinIdentificar.length}</b> objetos sólo de dibujo</span>
      </div>
      {lista('Códigos duplicados en el modelo (no se importan)', plan.duplicados.map((d) => `${d.codigo}: ${d.objetos.join(' · ')}`), 'error', true)}
      {lista('Conflictos (no se importan)', plan.conflictos, 'error', true)}
      {lista('Nombres con «|» mal escritos', plan.malEscritos.map((m) => `${m.nombre}: ${m.motivo}`), 'error', true)}
      {lista('Avisos', plan.avisos, 'aviso', true)}

      <h3>Cambios operativos (se guardan en FAST LOOK)</h3>
      {!plan.cambios.length && <p className="fl-ubi-vacio">Nada que aplicar: FAST LOOK ya coincide con el modelo.</p>}
      {(['crear', 'editar', 'vincular', 'asignar'] as const).map((tipo) => {
        const cambios = plan.cambios.filter((c) => c.tipo === tipo)
        if (!cambios.length) return null
        const todos = cambios.every((c) => elegidos.has(c.clave))
        return <fieldset key={tipo} className="fl-imp-grupo"><legend>{TITULOS[tipo]} ({cambios.length})
          <button type="button" onClick={() => setElecciones((e) => ({ ...e, ...Object.fromEntries(cambios.map((c) => [c.clave, !todos])) }))}>{todos ? 'Desmarcar' : 'Marcar'} todos</button></legend>
          {cambios.map((c) => <label key={c.clave}><input type="checkbox" checked={elegidos.has(c.clave)} disabled={estado !== 'libre'}
            onChange={(e) => setElecciones((x) => ({ ...x, [c.clave]: e.target.checked }))} /> {c.texto}</label>)}
        </fieldset>
      })}
      {cajasPorRevisar.length > 0 && <fieldset className="fl-imp-grupo fl-imp-cajas"><legend>Compartimentos (cajas FL_COMPARTIMENTO) ({cajasPorRevisar.length})
        <button type="button" onClick={() => { const todas = cajasPorRevisar.every((c) => decision(c).incluir); for (const c of cajasPorRevisar) decidir(c, { incluir: !todas }) }}>{cajasPorRevisar.every((c) => decision(c).incluir) ? 'Desmarcar' : 'Marcar'} todas</button></legend>
        <p className="fl-ubi-nota">Las nuevas se registran con un código provisional (sale del id de la caja) y el nombre «Compartimento sin nombre»; el nombre y el código comercial se asignan después desde el mapa. Una caja fuera de todo mueble queda como ubicación independiente (colgada, apoyada o en el suelo) salvo que elijas un mueble.</p>
        {cajasPorRevisar.map((c) => { const d = decision(c)
          const pendiente = d.mueble === undefined || (!c.existente && d.identidad === undefined)
          return <div key={c.objetoId} className={`fl-imp-caja${pendiente && d.incluir ? ' pendiente' : ''}`}>
            <label><input type="checkbox" checked={d.incluir} disabled={estado !== 'libre'} onChange={(e) => decidir(c, { incluir: e.target.checked })} />
              {c.existente ? <> <b>{c.existente.codigo}</b> · {c.existente.nombre} — cambia de mueble</> : <> Caja nueva <b>{c.codigo}</b></>} <small>{c.medidas}</small></label>
            <label>Mueble<select value={d.mueble === undefined ? '' : d.mueble ?? '-'} disabled={estado !== 'libre'} onChange={(e) => decidir(c, { mueble: e.target.value === '-' ? null : e.target.value || undefined })}>
              <option value="">{c.candidatos.filter((x) => x.contiene).length > 1 ? 'Varios muebles la contienen: elige…' : 'Elige el mueble…'}</option>
              {c.candidatos.map((m) => <option key={m.objetoId} value={m.objetoId}>{plan.muebles[m.objetoId]?.nombre ?? m.nombre}{m.contiene ? '' : ' (cercano, no la contiene)'}{m.objetoId === c.muebleGuardado ? ' — actual' : ''}</option>)}
              {c.muebleGuardado && !c.candidatos.some((m) => m.objetoId === c.muebleGuardado) && <option value={c.muebleGuardado}>Mantener el mueble actual</option>}
              <option value="-">Ubicación independiente / Sin mueble</option></select></label>
            {c.recuperables.length > 0 && <label>¿Es otra caja?<select value={d.identidad === undefined ? '' : d.identidad ?? '-'} disabled={estado !== 'libre'} onChange={(e) => decidir(c, { identidad: e.target.value === '-' ? null : e.target.value || undefined })}>
              <option value="">Desapareció una parecida: decide…</option>
              <option value="-">Es una caja nueva</option>
              {c.recuperables.map((r) => <option key={r.ubicacion.id} value={r.ubicacion.id}>Es la misma que {r.ubicacion.codigo} · {r.ubicacion.nombre} ({r.productos} productos; {r.motivo})</option>)}</select></label>}
          </div> })}
      </fieldset>}
      {lista('Productos con varias coincidencias (elige a mano)', plan.productos.ambiguos.map((a) => `${a.ubicacion} · ${a.codigo}: ${a.candidatos.join(' / ')}`), 'aviso')}
      {lista('Códigos de producto no encontrados', plan.productos.noEncontrados.map((n) => `${n.ubicacion} · ${n.codigo}${n.sugerencias.length ? ` — ¿quisiste decir ${n.sugerencias.join(' / ')}?` : ''}`), 'aviso')}
      {lista('Productos ya asociados', plan.productos.yaAsociados.map((y) => `${y.codigo} en ${y.ubicacion}`))}
      {lista('Ubicaciones que ya no están en el modelo (se conservan)', plan.desaparecidas.map((d) => `${d.codigo} · ${d.nombre}: ${d.motivo}`), 'aviso')}

      <h3>Cambios visuales (sólo el dibujo del mapa)</h3>
      <p className="fl-ubi-nota">No se guardan aquí: se ven en el mapa al regenerar el modelo (<code>scripts/preparar_mapa_3d.py</code>) y publicarlo. Las ubicaciones nuevas ya quedan vinculadas a su objeto.</p>
      {lista('Objetos movidos, nuevos o quitados', plan.visuales.map((v) => `${v.nombre}: ${v.texto}`))}
      {lista('Objetos sin código (sólo dibujo)', plan.sinIdentificar.map((s) => s.nombre))}

      {seleccion.omitidos.length > 0 && lista('Cambios marcados que no se aplicarán', seleccion.omitidos, 'aviso', true)}
      <div className="fl-ubi-acciones fl-imp-aplicar">
        {estado === 'confirmar'
          ? <><button type="button" className="primario" onClick={() => void aplicar()}>Sí, aplicar {seleccion.ops.length} cambios</button><button type="button" onClick={() => setEstado('libre')}>Cancelar</button>
            <small>Se crean o actualizan ubicaciones y se asocian productos existentes. No se borra nada ni cambian existencias o precios.</small></>
          : <button type="button" className="primario" disabled={!seleccion.ops.length || estado !== 'libre'} onClick={() => setEstado('confirmar')}>
            {estado === 'aplicando' ? <><Loader2 className="is-spinning" aria-hidden /> Aplicando…</> : `Revisar y aplicar ${seleccion.ops.length} cambios`}</button>}
      </div>
    </>}
  </section>
}
