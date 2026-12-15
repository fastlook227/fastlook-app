'use client'

import { useEffect, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import type { OperarUbicaciones } from '@/components/ubicaciones/comun'
import type { Ubicacion } from '@/types/ubicaciones'
import { descendientes, textoRuta, type IndiceUbicaciones } from '@/utils/ubicaciones'

/**
 * Edición rápida de una ubicación desde el mapa (sólo KIKEADMIN; el servidor y la base lo vuelven a exigir).
 * Nombre, código, descripción (instrucciones), notas (observaciones) y mueble que la contiene. La posición física la manda Sweet Home 3D.
 */
/** Lleva el formulario a la vista: si está dentro de un panel con desplazamiento propio, sólo se mueve ese panel (no toda la página). */
export function mostrarFormulario(el: HTMLElement) {
  let panel = el.parentElement
  while (panel && !(/(auto|scroll)/.test(getComputedStyle(panel).overflowY) && panel.scrollHeight > panel.clientHeight)) panel = panel.parentElement
  if (panel && panel !== document.scrollingElement && panel !== document.body) {
    const arriba = el.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop - 8
    panel.scrollTo({ top: arriba, behavior: 'smooth' })
  } else {
    const r = el.getBoundingClientRect()
    // Si ya se ve completo no se mueve la página; si no, scroll-margin (CSS) deja libre el encabezado y la barra inferior.
    if (r.top < 100 || r.bottom > window.innerHeight - 90) el.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  el.querySelector<HTMLElement>('input, textarea, select')?.focus({ preventScroll: true })
}

export default function EditarUbicacion({ ubicacion: u, indice, operar, onAbierto }: { ubicacion: Ubicacion; indice: IndiceUbicaciones; operar: OperarUbicaciones; onAbierto?: (abierto: boolean) => void }) {
  const [form, setForm] = useState<{ codigo: string; nombre: string; instrucciones: string; observaciones: string; padre: string } | null>(null)
  const contenedor = useRef<HTMLFormElement>(null)
  const abierto = !!form
  useEffect(() => {
    onAbierto?.(abierto)
    // Tras pintar: el mapa del teléfono pudo encogerse (clase «editando») y cambiar dónde queda el formulario.
    if (abierto) { const id = requestAnimationFrame(() => requestAnimationFrame(() => { if (contenedor.current) mostrarFormulario(contenedor.current) })); return () => cancelAnimationFrame(id) }
  }, [abierto, onAbierto])
  useEffect(() => () => onAbierto?.(false), [onAbierto])
  if (!form) return <button type="button" onClick={() => setForm({ codigo: u.codigo, nombre: u.nombre, instrucciones: u.instrucciones || '', observaciones: u.observaciones || '', padre: u.padre_id || '' })}><Pencil /> Editar datos</button>
  // No puede quedar dentro de sí misma ni de algo que contiene (la base también lo rechaza: CICLO).
  const propias = descendientes(indice, u.id)
  const padres = [...indice.porId.values()].filter((x) => x.activa && !propias.has(x.id)).sort((a, b) => textoRuta(indice, a.id).localeCompare(textoRuta(indice, b.id)))
  const guardar = async () => {
    const ok = await operar(`guardar-${u.id}`, { accion: 'guardar', id: u.id, version: u.version, datos: {
      codigo: form.codigo, nombre: form.nombre, tipo: u.tipo, padre_id: form.padre || null, instrucciones: form.instrucciones.trim() || null,
      observaciones: form.observaciones.trim() || null, orden: u.orden } }, `${form.codigo.trim().toUpperCase()} actualizada.`)
    if (ok) setForm(null)
  }
  return <form ref={contenedor} className="fl-ubi-form fl-ubi-editar" aria-label={`Editar ${u.codigo}`} onSubmit={(e) => { e.preventDefault(); if (form.codigo.trim() && form.nombre.trim()) void guardar() }}>
    <label>Nombre<input value={form.nombre} maxLength={120} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></label>
    <label>Código<input value={form.codigo} maxLength={30} autoCapitalize="characters" onChange={(e) => setForm({ ...form, codigo: e.target.value.toUpperCase() })} /></label>
    <label className="ancho">Descripción<textarea rows={2} maxLength={2000} value={form.instrucciones} onChange={(e) => setForm({ ...form, instrucciones: e.target.value })} /></label>
    <label className="ancho">Notas<textarea rows={2} maxLength={2000} value={form.observaciones} onChange={(e) => setForm({ ...form, observaciones: e.target.value })} /></label>
    <label className="ancho">Dentro de<select value={form.padre} onChange={(e) => setForm({ ...form, padre: e.target.value })}><option value="">— Nivel superior (ubicación independiente) —</option>
      {padres.map((x) => <option key={x.id} value={x.id}>{textoRuta(indice, x.id)} · {x.nombre}</option>)}</select></label>
    <div className="fl-ubi-acciones ancho"><button type="submit" className="primario" disabled={!form.codigo.trim() || !form.nombre.trim()}>Guardar</button>
      <button type="button" onClick={() => setForm(null)}>Cancelar</button></div>
  </form>
}
