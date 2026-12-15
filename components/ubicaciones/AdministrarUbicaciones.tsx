'use client'

import { useMemo, useState } from 'react'
import { ArrowRightLeft, Camera, Eye, History, Pencil, Power, Star, Trash2 } from 'lucide-react'
import { encabezadosUbicaciones, FotoUbicacion, type OperarUbicaciones } from '@/components/ubicaciones/comun'
import ImportarSh3d from '@/components/ubicaciones/ImportarSh3d'
import OrganizarNombres from '@/components/ubicaciones/OrganizarNombres'
import type { Producto } from '@/types'
import type { CambioUbicacion, PanelUbicaciones, RolUbicacion, TipoUbicacion, Ubicacion } from '@/types/ubicaciones'
import { crearVariantesImagenProducto } from '@/utils/imagenes'
import { cuentaProvisionales } from '@/utils/nombresUbicaciones'
import { buscarProductos, descendientes, ETIQUETA_ROL, productosSinUbicacion, textoRuta, TIPOS_UBICACION, ubicacionesVacias, type IndiceUbicaciones } from '@/utils/ubicaciones'

type Vista = 'ubicaciones' | 'importar' | 'nombres' | 'asignar' | 'pendientes' | 'reportes' | 'historial'
interface Props {
  panel: PanelUbicaciones
  indice: IndiceUbicaciones
  productos: Producto[]
  productosPorId: Map<string, Producto>
  operar: OperarUbicaciones
  procesando: Set<string>
  onRecargar: () => Promise<void>
  onVer: (id: string) => void
  onError: (mensaje: string) => void
}
interface Formulario { id: string | null; version: number | null; codigo: string; nombre: string; tipo: TipoUbicacion; padre_id: string; instrucciones: string; observaciones: string; orden: string }
const fecha = (valor: string) => new Date(valor).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })

export default function AdministrarUbicaciones({ panel, indice, productos, productosPorId, operar, procesando, onRecargar, onVer, onError }: Props) {
  const [vista, setVista] = useState<Vista>('ubicaciones')
  const [form, setForm] = useState<Formulario | null>(null)
  const [seleccion, setSeleccion] = useState<string>('')
  const [busqueda, setBusqueda] = useState('')
  const [producto, setProducto] = useState<Producto | null>(null)
  const [destino, setDestino] = useState({ ubicacionId: '', rol: 'PRINCIPAL' as RolUbicacion, notas: '' })
  const [alias, setAlias] = useState('')
  const [mover, setMover] = useState<Record<string, string>>({})
  const [notaResolucion, setNotaResolucion] = useState<Record<string, string>>({})
  const [historial, setHistorial] = useState<CambioUbicacion[] | null>(null)
  const [subiendo, setSubiendo] = useState(false)

  const activas = useMemo(() => panel.ubicaciones.filter((u) => u.activa).sort((a, b) => textoRuta(indice, a.id).localeCompare(textoRuta(indice, b.id))), [panel, indice])
  const arbol = useMemo(() => {
    const filas: { u: Ubicacion; nivel: number }[] = []
    const recorrer = (padre: string | null, nivel: number) => { for (const u of indice.hijos.get(padre) || []) { filas.push({ u, nivel }); if (nivel < 20) recorrer(u.id, nivel + 1) } }
    recorrer(null, 0)
    return filas
  }, [indice])
  const sinUbicacion = useMemo(() => productosSinUbicacion(productos, indice), [productos, indice])
  const vacias = useMemo(() => ubicacionesVacias(indice), [indice])
  const candidatos = useMemo(() => busqueda.trim() ? buscarProductos(productos, indice, busqueda, 15) : [], [productos, indice, busqueda])
  const seleccionada = seleccion ? indice.porId.get(seleccion) : undefined
  const opcionUbicacion = (u: Ubicacion) => <option key={u.id} value={u.id}>{textoRuta(indice, u.id)} · {u.nombre}</option>

  const editar = (u: Ubicacion) => setForm({ id: u.id, version: u.version, codigo: u.codigo, nombre: u.nombre, tipo: u.tipo, padre_id: u.padre_id || '', instrucciones: u.instrucciones || '', observaciones: u.observaciones || '', orden: String(u.orden) })
  const guardar = async () => {
    if (!form) return
    const ok = await operar(`guardar-${form.id ?? 'nueva'}`, { accion: 'guardar', id: form.id, version: form.version, datos: {
      codigo: form.codigo, nombre: form.nombre, tipo: form.tipo, padre_id: form.padre_id || null, instrucciones: form.instrucciones || null,
      observaciones: form.observaciones || null, orden: Math.max(0, Math.min(100000, Number.parseInt(form.orden, 10) || 0)) } }, form.id ? 'Ubicación actualizada.' : 'Ubicación creada.')
    if (ok) setForm(null)
  }
  const subirFoto = async (u: Ubicacion, archivo: File | undefined) => {
    if (!archivo || subiendo) return
    setSubiendo(true)
    try {
      const { principal, miniatura } = await crearVariantesImagenProducto(archivo)
      const datos = new FormData(); datos.set('foto', principal); datos.set('miniatura', miniatura); datos.set('ubicacionId', u.id); datos.set('idempotencyKey', crypto.randomUUID())
      const response = await fetch('/api/ubicaciones/fotos', { method: 'POST', headers: await encabezadosUbicaciones(), body: datos })
      const body = await response.json().catch(() => null) as { mensaje?: string } | null
      if (!response.ok) throw new Error(body?.mensaje || 'No fue posible subir la fotografía.')
      await onRecargar()
    } catch (e) { onError(e instanceof Error ? e.message : 'No fue posible subir la fotografía.') }
    finally { setSubiendo(false) }
  }
  const elegirProducto = (p: Producto) => { setProducto(p); setAlias(indice.alias.get(p.id) || ''); setVista('asignar') }
  const cargarHistorial = async () => {
    try {
      const response = await fetch('/api/ubicaciones?vista=historial', { headers: await encabezadosUbicaciones(), cache: 'no-store' })
      const body = await response.json().catch(() => null) as { historial?: CambioUbicacion[]; mensaje?: string } | null
      if (!response.ok || !body?.historial) throw new Error(body?.mensaje || 'No fue posible cargar el historial.')
      setHistorial(body.historial)
    } catch (e) { onError(e instanceof Error ? e.message : 'No fue posible cargar el historial.') }
  }

  const formulario = form && <div className="fl-ubi-form">
    <h3>Editar {form.codigo}</h3>
    <label>Código visible<input value={form.codigo} maxLength={30} onChange={(e) => setForm({ ...form, codigo: e.target.value.toUpperCase() })} placeholder="V1-A2" autoCapitalize="characters" /></label>
    <label>Nombre<input value={form.nombre} maxLength={120} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Vitrina 1 · Fila A · 2" /></label>
    <label>Tipo<select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as TipoUbicacion })}>{TIPOS_UBICACION.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}</select></label>
    <label>Dentro de<select value={form.padre_id} onChange={(e) => setForm({ ...form, padre_id: e.target.value })}><option value="">— Nivel superior —</option>
      {activas.filter((u) => !form.id || !descendientes(indice, form.id).has(u.id)).map(opcionUbicacion)}</select></label>
    <label>Orden<input type="number" inputMode="numeric" min={0} value={form.orden} onChange={(e) => setForm({ ...form, orden: e.target.value })} /></label>
    <label className="ancho">Instrucciones para llegar<textarea rows={3} maxLength={2000} value={form.instrucciones} onChange={(e) => setForm({ ...form, instrucciones: e.target.value })} placeholder="Entrando, a la derecha; segunda fila desde arriba." /></label>
    <label className="ancho">Observaciones<textarea rows={2} maxLength={2000} value={form.observaciones} onChange={(e) => setForm({ ...form, observaciones: e.target.value })} /></label>
    <div className="fl-ubi-acciones ancho"><button type="button" className="primario" disabled={!form.codigo.trim() || !form.nombre.trim() || procesando.has(`guardar-${form.id ?? 'nueva'}`)} onClick={() => void guardar()}>Guardar</button><button type="button" onClick={() => setForm(null)}>Cancelar</button></div>
  </div>

  const vistaUbicaciones = () => <>
    <p className="fl-ubi-nota">Las ubicaciones se crean con «Importar Sweet Home 3D» (cada caja FL_COMPARTIMENTO del modelo). Aquí se corrigen las existentes.</p>
    {formulario}
    {!arbol.length && <p className="fl-ubi-vacio">Aún no hay ubicaciones. Impórtalas desde «Importar Sweet Home 3D».</p>}
    <div className="fl-ubi-arbol">{arbol.map(({ u, nivel }) => {
      const n = indice.porUbicacion.get(u.id)?.length || 0
      return <div key={u.id} className={`fl-ubi-nodo-admin${u.activa ? '' : ' inactiva'}${seleccion === u.id ? ' elegido' : ''}`} style={{ paddingLeft: `${0.5 + Math.min(nivel, 6) * 1}rem` }}>
        <button type="button" className="fl-ubi-nodo-nombre" onClick={() => setSeleccion(seleccion === u.id ? '' : u.id)}><FotoUbicacion ubicacion={u} /><span><b>{u.codigo}</b> {u.nombre}<small>{TIPOS_UBICACION.find((t) => t.valor === u.tipo)?.etiqueta}{n ? ` · ${n} producto(s)` : ''}{u.activa ? '' : ' · INACTIVA'}</small></span></button>
        <div className="fl-ubi-acciones">
          <button type="button" aria-label={`Editar ${u.codigo}`} onClick={() => editar(u)}><Pencil /></button>
          {u.activa && <label className="fl-ubi-subir" aria-label={`Foto de ${u.codigo}`}><Camera /><input type="file" accept="image/*" capture="environment" disabled={subiendo} onChange={(e) => { void subirFoto(u, e.target.files?.[0]); e.target.value = '' }} /></label>}
          <button type="button" aria-label={`Ver ${u.codigo} en el mapa`} onClick={() => onVer(u.id)}><Eye /></button>
          <button type="button" aria-label={u.activa ? `Desactivar ${u.codigo}` : `Reactivar ${u.codigo}`} disabled={procesando.has(`estado-${u.id}`)} onClick={() => (u.activa ? confirm(`¿Desactivar ${u.codigo}? No se borra nada.`) : true) && void operar(`estado-${u.id}`, { accion: 'estado', id: u.id, activa: !u.activa }, u.activa ? 'Ubicación desactivada.' : 'Ubicación reactivada.')}><Power /></button>
        </div>
      </div>
    })}</div>
    {subiendo && <p className="fl-ubi-nota">Subiendo fotografía…</p>}
    {seleccionada && <div className="fl-ubi-lista">
      <h3>Productos en {seleccionada.codigo}</h3>
      {!(indice.porUbicacion.get(seleccionada.id) || []).length && <p className="fl-ubi-vacio">Vacía. Asigna productos desde «Asignar productos».</p>}
      {(indice.porUbicacion.get(seleccionada.id) || []).map((a) => { const p = productosPorId.get(a.producto_id); const clave = `${a.producto_id}-${a.ubicacion_id}`
        return <div key={a.id} className="fl-ubi-fila"><div><strong>{p?.nombre || 'Producto no cargado'}</strong><small>{p?.codigo} · {ETIQUETA_ROL[a.rol]}{a.notas ? ` · ${a.notas}` : ''}</small></div>
          <div className="fl-ubi-acciones">
            {a.rol !== 'PRINCIPAL' && <button type="button" disabled={procesando.has(`principal-${clave}`)} onClick={() => void operar(`principal-${clave}`, { accion: 'asignar', productoId: a.producto_id, ubicacionId: a.ubicacion_id, rol: 'PRINCIPAL', notas: a.notas }, 'Ahora es la ubicación principal.')}><Star /> Principal</button>}
            <select aria-label="Mover a" value={mover[clave] || ''} onChange={(e) => setMover({ ...mover, [clave]: e.target.value })}><option value="">Mover a…</option>{activas.filter((u) => u.id !== a.ubicacion_id).map(opcionUbicacion)}</select>
            <button type="button" disabled={!mover[clave] || procesando.has(`mover-${clave}`)} onClick={() => void operar(`mover-${clave}`, { accion: 'mover', productoId: a.producto_id, desde: a.ubicacion_id, hacia: mover[clave] }, 'Producto movido.')}><ArrowRightLeft /> Mover</button>
            <button type="button" aria-label="Quitar de esta ubicación" disabled={procesando.has(`quitar-${clave}`)} onClick={() => confirm('¿Quitar el producto de esta ubicación? El inventario no cambia.') && void operar(`quitar-${clave}`, { accion: 'quitar', productoId: a.producto_id, ubicacionId: a.ubicacion_id }, 'Producto quitado de la ubicación.')}><Trash2 /></button>
          </div></div> })}
    </div>}
  </>

  const vistaAsignar = () => <>
    <label className="fl-ubi-buscador"><input type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Busca el producto por nombre, código o medida" /></label>
    <div className="fl-ubi-chips">{candidatos.map(({ producto: p, asignaciones }) => <button key={p.id} type="button" className={producto?.id === p.id ? 'activo' : ''} onClick={() => elegirProducto(p)}>{p.codigo} · {p.nombre}{asignaciones.length ? ` (${asignaciones.length} ubic.)` : ''}</button>)}</div>
    {producto && <div className="fl-ubi-form">
      <h3>{producto.nombre} <small>{producto.codigo}</small></h3>
      <p className="ancho fl-ubi-nota">Ubicaciones actuales: {(indice.porProducto.get(producto.id) || []).map((a) => `${textoRuta(indice, a.ubicacion_id)} (${ETIQUETA_ROL[a.rol]})`).join(', ') || 'ninguna'}</p>
      <label>Ubicación<select value={destino.ubicacionId} onChange={(e) => setDestino({ ...destino, ubicacionId: e.target.value })}><option value="">Elige…</option>{activas.map(opcionUbicacion)}</select></label>
      <label>Papel<select value={destino.rol} onChange={(e) => setDestino({ ...destino, rol: e.target.value as RolUbicacion })}>{(Object.keys(ETIQUETA_ROL) as RolUbicacion[]).map((r) => <option key={r} value={r}>{ETIQUETA_ROL[r]}</option>)}</select></label>
      <label className="ancho">Notas (opcional)<input maxLength={500} value={destino.notas} onChange={(e) => setDestino({ ...destino, notas: e.target.value })} placeholder="Caja 2, al fondo" /></label>
      <div className="fl-ubi-acciones ancho"><button type="button" className="primario" disabled={!destino.ubicacionId || procesando.has(`asignar-${producto.id}`)} onClick={() => void operar(`asignar-${producto.id}`, { accion: 'asignar', productoId: producto.id, ubicacionId: destino.ubicacionId, rol: destino.rol, notas: destino.notas.trim() || null }, 'Producto asignado. El inventario no cambia.')}>Asignar</button></div>
      <label className="ancho">Palabras alternativas / como le dicen los clientes<textarea rows={2} maxLength={500} value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="cable de clutch, chicotito" /></label>
      <div className="fl-ubi-acciones ancho"><button type="button" disabled={procesando.has(`alias-${producto.id}`)} onClick={() => void operar(`alias-${producto.id}`, { accion: 'alias', productoId: producto.id, palabras: alias }, 'Palabras guardadas.')}>Guardar palabras</button></div>
    </div>}
  </>

  const vistaPendientes = () => <div className="fl-ubi-dos">
    <div className="fl-ubi-lista"><h3>Productos sin ubicación ({sinUbicacion.length})</h3>
      {sinUbicacion.slice(0, 80).map((p) => <button key={p.id} type="button" className="fl-ubi-fila" onClick={() => elegirProducto(p)}><div><strong>{p.nombre}</strong><small>{p.codigo} · Registrado: {Number(p.stock) || 0}{p.ubicacion?.trim() ? ` · Nota anterior: ${p.ubicacion}` : ''}</small></div></button>)}
      {sinUbicacion.length > 80 && <p className="fl-ubi-nota">Mostrando 80; usa «Asignar productos» para buscar el resto.</p>}</div>
    <div className="fl-ubi-lista"><h3>Ubicaciones vacías ({vacias.length})</h3>
      {vacias.map((u) => <button key={u.id} type="button" className="fl-ubi-fila" onClick={() => { setSeleccion(u.id); setVista('ubicaciones') }}><div><strong>{textoRuta(indice, u.id)}</strong><small>{u.nombre}</small></div></button>)}</div>
  </div>

  const vistaReportes = () => <div className="fl-ubi-lista">
    {!panel.reportes.length && <p className="fl-ubi-vacio">Sin reportes.</p>}
    {panel.reportes.map((r) => <div key={r.id} className={`fl-ubi-fila${r.estado === 'RESUELTO' ? ' resuelto' : ''}`}>
      <div><strong>{r.tipo === 'NO_LOCALIZADO' ? 'No localizado' : r.tipo === 'UBICACION_INCORRECTA' ? 'Ubicación incorrecta' : 'Otro'} · {r.producto_id ? productosPorId.get(r.producto_id)?.nombre || 'Producto' : 'Sin producto'}{r.ubicacion_id ? ` · ${textoRuta(indice, r.ubicacion_id) || 'ubicación inactiva'}` : ''}</strong>
        <small>{r.creado_por_nombre} · {fecha(r.created_at)}{r.comentario ? ` · «${r.comentario}»` : ''}</small>
        {r.estado === 'RESUELTO' && <small>Resuelto por {r.resuelto_por_nombre} · {r.resuelto_at && fecha(r.resuelto_at)}{r.nota_resolucion ? ` · ${r.nota_resolucion}` : ''}</small>}</div>
      {r.estado === 'ABIERTO' && <div className="fl-ubi-acciones">
        {r.producto_id && productosPorId.get(r.producto_id) && <button type="button" onClick={() => elegirProducto(productosPorId.get(r.producto_id!)!)}>Corregir</button>}
        <input aria-label="Nota de resolución" maxLength={1000} placeholder="Nota (opcional)" value={notaResolucion[r.id] || ''} onChange={(e) => setNotaResolucion({ ...notaResolucion, [r.id]: e.target.value })} />
        <button type="button" disabled={procesando.has(`resolver-${r.id}`)} onClick={() => void operar(`resolver-${r.id}`, { accion: 'resolver', id: r.id, nota: notaResolucion[r.id]?.trim() || null }, 'Reporte resuelto.')}>Resolver</button></div>}
    </div>)}
  </div>

  const vistaHistorial = () => <div className="fl-ubi-lista">
    <div className="fl-ubi-acciones"><button type="button" onClick={() => void cargarHistorial()}><History /> {historial ? 'Actualizar' : 'Cargar'} historial (últimos 300)</button></div>
    {historial?.map((h, i) => <div key={i} className="fl-ubi-fila"><div><strong>{h.operacion.replaceAll('_', ' ')} · {h.ubicacion_id ? textoRuta(indice, h.ubicacion_id) || String(h.despues?.codigo ?? h.antes?.codigo ?? '') : ''}{h.producto_id ? ` · ${productosPorId.get(h.producto_id)?.nombre || 'producto'}` : ''}</strong><small>{h.actor_nombre} · {fecha(h.created_at)}</small></div></div>)}
  </div>

  const provisionales = cuentaProvisionales(panel.ubicaciones)
  const vistas: [Vista, string][] = [['ubicaciones', 'Ubicaciones'], ['importar', 'Importar Sweet Home 3D'], ['nombres', `Organizar nombres${provisionales ? ` (${provisionales})` : ''}`], ['asignar', 'Asignar productos'], ['pendientes', `Pendientes (${sinUbicacion.length})`], ['reportes', `Reportes (${panel.reportes.filter((r) => r.estado === 'ABIERTO').length})`], ['historial', 'Historial']]
  return <section className="fl-ubi-seccion fl-ubi-admin">
    <p className="fl-ubi-nota">Sólo KIKEADMIN. Organizar ubicaciones nunca cambia precios ni existencias.</p>
    <nav className="fl-ubi-subtabs">{vistas.map(([v, t]) => <button key={v} type="button" className={vista === v ? 'activo' : ''} onClick={() => setVista(v)}>{t}</button>)}</nav>
    {provisionales > 0 && vista !== 'nombres' && <p className="fl-ubi-aviso" role="status">{provisionales} ubicación(es) con código provisional (C-…/M-…). <button type="button" onClick={() => setVista('nombres')}>Organizar nombres automáticamente</button></p>}
    {vista === 'ubicaciones' && vistaUbicaciones()}
    {vista === 'importar' && <ImportarSh3d panel={panel} productos={productos} onRecargar={onRecargar} />}
    {vista === 'nombres' && <OrganizarNombres ubicaciones={panel.ubicaciones} onRecargar={onRecargar} />}
    {vista === 'asignar' && vistaAsignar()}
    {vista === 'pendientes' && vistaPendientes()}
    {vista === 'reportes' && vistaReportes()}
    {vista === 'historial' && vistaHistorial()}
  </section>
}
