// FAST LOOK 3D · Fase B (fastlook_ubicaciones_fase_b.sql) sobre la Fase A, en PGlite. Ejecutar:
//   PGLITE_PATH=<…/pglite/dist/index.js> node --test tests/sql/integracion-ubicaciones-fase-b.mjs
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import '../resolver-ts.mjs'

let PGlite = null
try { ({ PGlite } = await import(process.env.PGLITE_PATH ? pathToFileURL(process.env.PGLITE_PATH).href : '@electric-sql/pglite')) } catch { /* se omite */ }
const omitir = PGlite ? false : 'PGlite no instalado'
const archivo = (ruta) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8')
const u = (n) => `00000000-0000-4000-8000-0000000000${n}`
const KIKE = u('0a'), VEND = u('0b'), VEND2 = u('0c'), ADMIN2 = u('0e'), INACTIVO = u('0f'), P1 = u('a1'), P2 = u('a2')
let db, ubi, sol
const q = async (sql, params = []) => (await db.query(sql, params)).rows, uno = async (sql, params) => (await q(sql, params))[0]
const como = async (usuario, fn) => { await q("select set_config('request.jwt.claim.sub',$1,false)", [usuario ?? '']); await q(usuario === null ? 'set role anon' : 'set role authenticated'); try { return await fn() } finally { await q('reset role') } }
const rpc = (usuario, sql, params) => como(usuario, () => uno(`select ${sql} as r`, params)).then((x) => x.r)
const verificacion = async (ruta) => (await db.exec(archivo(ruta))).at(-1).rows.filter((f) => !f.ok).map((f) => f.control)
const productos = () => q('select id, precio::text, costo::text, stock from public.productos order by id')
const tareas = (usuario) => rpc(usuario, 'public.obtener_tareas_ubicaciones()')

test('instala Fase A + Fase B (repetible); preflight y verificaciones en verde', { skip: omitir }, async () => {
  db = new PGlite(); await db.exec(archivo('tests/sql/esquema_base_prueba.sql'))
  await db.exec(`insert into auth.users values ('${KIKE}'),('${VEND}'),('${VEND2}'),('${ADMIN2}'),('${INACTIVO}');
    insert into public.usuarios (id,correo,nombre,rol,activo) values ('${KIKE}','k@x','Kike','Admin',true),('${VEND}','v@x','Ana','Vendedor',true),
      ('${VEND2}','b@x','Beto','Vendedor',true),('${ADMIN2}','a@x','Alma','Admin',true),('${INACTIVO}','i@x','Iván','Vendedor',false);
    create table public.configuracion_kikeadmin (id boolean primary key default true check (id = true), usuario_id uuid not null unique references public.usuarios(id), updated_at timestamptz not null default now());
    insert into public.configuracion_kikeadmin (usuario_id) values ('${KIKE}');
    create schema if not exists storage;
    create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    insert into public.productos (id,codigo,nombre,tipo,precio,costo,stock) values ('${P1}','FL-01','Seguro de cadena 428H','CADENAS',35,20,10),('${P2}','FL-02','Marranitas','LUJOS',60,30,0);`)
  await assert.rejects(db.exec(archivo('fastlook_ubicaciones_fase_b.sql')), /DEPENDENCIA/, 'sin Fase A se niega')
  await db.exec('rollback')
  await db.exec(archivo('fastlook_ubicaciones.sql'))
  assert.deepEqual((await db.exec(archivo('consultas/preflight_ubicaciones_fase_b.sql'))).at(-1).rows.filter((f) => !f.ok).map((f) => f.control), [])
  await db.exec(archivo('fastlook_ubicaciones_fase_b.sql'))
  await db.exec(archivo('fastlook_ubicaciones_fase_b.sql'))
  assert.deepEqual(await verificacion('consultas/verificacion_ubicaciones.sql'), [])
  assert.deepEqual(await verificacion('consultas/verificacion_ubicaciones_fase_b.sql'), [])
  ubi = (await rpc(KIKE, 'public.guardar_ubicacion(null,null,$1::jsonb)', [JSON.stringify({ codigo: 'E6', nombre: 'Estante 6', tipo: 'MUEBLE' })])).id
  await rpc(KIKE, "public.asignar_producto_ubicacion($1,$2,'PRINCIPAL',null)", [P1, ubi])
})

test('mapa: sólo KIKEADMIN vincula; la referencia se valida y queda en historial', { skip: omitir }, async () => {
  const ref = { version: 1, objeto_id: 'pieceOfFurniture-ec9d', objeto_nombre: 'FastLook_Vitrina_1', punto: [1152.4, 100, 510.8] }
  await assert.rejects(rpc(VEND, 'public.vincular_ubicacion_3d($1,$2::jsonb)', [ubi, JSON.stringify(ref)]), /SOLO_KIKEADMIN/)
  await assert.rejects(rpc(ADMIN2, 'public.vincular_ubicacion_3d($1,$2::jsonb)', [ubi, JSON.stringify(ref)]), /SOLO_KIKEADMIN/)
  for (const malo of [{ version: 2 }, { version: 1, punto: [1, 2] }, { version: 1, punto: [1, 'x', 3] }, { version: 1, extra: true }, { version: 1, objeto_id: '' }])
    await assert.rejects(rpc(KIKE, 'public.vincular_ubicacion_3d($1,$2::jsonb)', [ubi, JSON.stringify(malo)]), /REFERENCIA_INVALIDA/, JSON.stringify(malo))
  await rpc(KIKE, 'public.vincular_ubicacion_3d($1,$2::jsonb)', [ubi, JSON.stringify(ref)])
  assert.deepEqual((await rpc(VEND, 'public.obtener_panel_ubicaciones()')).ubicaciones.find((x) => x.id === ubi).referencia_3d, ref)
  await rpc(KIKE, 'public.vincular_ubicacion_3d($1,null)', [ubi])
  const ops = (await rpc(KIKE, 'public.obtener_historial_ubicaciones()')).map((h) => h.operacion)
  assert.ok(ops.includes('VINCULAR_MAPA') && ops.includes('DESVINCULAR_MAPA'))
})

test('llegó mercancía: acomodar confirma y deja historial SIN tocar stock; motivos nuevos de reporte', { skip: omitir }, async () => {
  const antes = await productos()
  const r = await rpc(VEND, 'public.registrar_acomodo($1,$2,$3)', [P1, ubi, 5])
  assert.ok(r.confirmado_at)
  await assert.rejects(rpc(VEND, 'public.registrar_acomodo($1,$2,null)', [P2, ubi]), /NO_ASIGNADO/)
  await assert.rejects(rpc(INACTIVO, 'public.registrar_acomodo($1,$2,null)', [P1, ubi]), /USUARIO_NO_AUTORIZADO/)
  for (const tipo of ['ESPACIO_LLENO', 'PRODUCTO_NUEVO', 'NECESITO_AYUDA']) await rpc(VEND, 'public.reportar_ubicacion($1,$2,$3,$4)', [P2, null, tipo, 'detalle'])
  await rpc(VEND, "public.reportar_ubicacion(null,null,'PRODUCTO_NUEVO','Llegó un casco sin registro')")
  await assert.rejects(rpc(VEND, "public.reportar_ubicacion(null,null,'NECESITO_AYUDA',null)"), /SIN_REFERENCIA/)
  assert.deepEqual(await productos(), antes, 'acomodar y reportar no cambian stock, precio ni costo')
  const h = await rpc(KIKE, 'public.obtener_historial_ubicaciones()')
  assert.equal(h.find((x) => x.operacion === 'ACOMODAR').despues.cantidad_informada, 5)
})

test('solicitudes: sólo KIKEADMIN crea; destinatarios; uno solo acepta; responde con evidencia; KIKEADMIN finaliza', { skip: omitir }, async () => {
  const datos = { producto_id: P2, cantidad: 2, variante: 'Rojas', prioridad: 'URGENTE', observaciones: 'Para un cliente', requiere_evidencia: true, destinatarios: [VEND, VEND2] }
  await assert.rejects(rpc(VEND, 'public.crear_solicitud_busqueda($1::jsonb)', [JSON.stringify(datos)]), /SOLO_KIKEADMIN/)
  await assert.rejects(rpc(KIKE, 'public.crear_solicitud_busqueda($1::jsonb)', [JSON.stringify({ ...datos, destinatarios: [] })]), /SIN_DESTINATARIOS/)
  await assert.rejects(rpc(KIKE, 'public.crear_solicitud_busqueda($1::jsonb)', [JSON.stringify({ ...datos, destinatarios: [INACTIVO] })]), /DESTINATARIO_INVALIDO/)
  sol = (await rpc(KIKE, 'public.crear_solicitud_busqueda($1::jsonb)', [JSON.stringify(datos)])).id
  assert.equal(await rpc(VEND, 'public.contar_tareas_ubicaciones()'), 1)
  assert.equal(await rpc(ADMIN2, 'public.contar_tareas_ubicaciones()'), 0, 'no es destinatario')
  assert.equal((await tareas(ADMIN2)).mias.length, 0)
  await assert.rejects(rpc(ADMIN2, 'public.aceptar_solicitud_busqueda($1)', [sol]), /NO_EXISTE/)
  // Dos aceptan «a la vez»: el segundo se encuentra con la tarea tomada.
  await rpc(VEND, 'public.aceptar_solicitud_busqueda($1)', [sol])
  await assert.rejects(rpc(VEND2, 'public.aceptar_solicitud_busqueda($1)', [sol]), /YA_TOMADA/)
  assert.equal((await tareas(VEND2)).mias.length, 0, 'ya no le aparece a Beto')
  await assert.rejects(rpc(VEND2, "public.responder_solicitud_busqueda($1,'ENCONTRADO',null,2,null)", [sol]), /NO_ES_TUYA/)
  await assert.rejects(rpc(VEND, "public.responder_solicitud_busqueda($1,'ENCONTRADO',null,2,null)", [sol]), /FALTA_EVIDENCIA/)
  const base = `solicitudes/${sol}/11111111-1111-4111-8111-111111111111`
  await assert.rejects(rpc(VEND, 'public.registrar_evidencia_solicitud($1,$2,$3)', [sol, `solicitudes/${u('99')}/x/foto.webp`, `${base}/thumb.webp`]), /RUTA_INVALIDA/)
  await rpc(VEND, 'public.registrar_evidencia_solicitud($1,$2,$3)', [sol, `${base}/foto.webp`, `${base}/thumb.webp`])
  await assert.rejects(rpc(KIKE, 'public.finalizar_solicitud_busqueda($1,false,null)', [sol]), /NO_SE_PUEDE_CERRAR/, 'sin respuesta no se finaliza')
  const antes = await productos()
  await rpc(VEND, "public.responder_solicitud_busqueda($1,'PARCIAL','Sólo había una',1,$2)", [sol, ubi])
  assert.deepEqual(await productos(), antes, 'encontrar no cambia el stock')
  await assert.rejects(rpc(VEND, 'public.finalizar_solicitud_busqueda($1,false,null)', [sol]), /SOLO_KIKEADMIN/)
  await rpc(KIKE, "public.finalizar_solicitud_busqueda($1,false,'Gracias')", [sol])
  const fin = (await tareas(KIKE)).todas.find((s) => s.id === sol)
  assert.deepEqual([fin.estado, fin.respuesta, fin.respuesta_cantidad, fin.aceptada_por_nombre, fin.finalizada_por_nombre, fin.destinatarios.length], ['FINALIZADA', 'PARCIAL', 1, 'Ana', 'Kike', 2])
  assert.equal(await rpc(VEND, 'public.contar_tareas_ubicaciones()'), 0)
})

test('solicitud para todos: soltar la devuelve; cancelar; historial completo; tablas cerradas', { skip: omitir }, async () => {
  const id = (await rpc(KIKE, 'public.crear_solicitud_busqueda($1::jsonb)', [JSON.stringify({ descripcion: 'Cámaras 3.00-18', para_todos: true })])).id
  assert.equal(await rpc(ADMIN2, 'public.contar_tareas_ubicaciones()'), 1)
  await rpc(VEND2, 'public.aceptar_solicitud_busqueda($1)', [id])
  await assert.rejects(rpc(VEND, 'public.liberar_solicitud_busqueda($1)', [id]), /NO_ES_TUYA/)
  await rpc(VEND2, 'public.liberar_solicitud_busqueda($1)', [id])
  assert.equal((await tareas(VEND)).mias.some((s) => s.id === id && s.estado === 'ABIERTA'), true)
  await rpc(KIKE, "public.finalizar_solicitud_busqueda($1,true,'Ya no hace falta')", [id])
  await assert.rejects(rpc(VEND, 'public.aceptar_solicitud_busqueda($1)', [id]), /YA_TOMADA/)
  const ops = new Set((await rpc(KIKE, 'public.obtener_historial_ubicaciones()')).map((h) => h.operacion))
  for (const op of ['CREAR_SOLICITUD', 'ACEPTAR_SOLICITUD', 'LIBERAR_SOLICITUD', 'RESPONDER_SOLICITUD', 'FINALIZAR_SOLICITUD', 'CANCELAR_SOLICITUD']) assert.ok(ops.has(op), op)
  for (const usuario of [KIKE, VEND]) await assert.rejects(como(usuario, () => q('select * from public.ubicaciones_solicitudes')), /permission denied/)
  await assert.rejects(rpc(null, 'public.contar_tareas_ubicaciones()'), /permission denied/)
  assert.deepEqual(await verificacion('consultas/verificacion_ubicaciones_fase_b.sql'), [])
})

test('importar Sweet Home 3D con las funciones reales: vincula lo existente, crea lo nuevo, repetir no duplica; vendedor rechazado; stock intacto', { skip: omitir }, async () => {
  const { analizarHomeXml, planificarImportacion, operacionesElegidas, ejecutarImportacion } = await import('../../utils/importadorSh3d.ts')
  const objetos = analizarHomeXml(`<home><pieceOfFurniture id='obj-e6' name='E6 | Estante 6' x='0' y='0' width='9' depth='9' height='9'/>
    <pieceOfFurniture id='obj-e6-1' name='E6-1 | Seguros de cadena 428H' visible='false' description='productos: fl-01, FL-02' x='0' y='0' width='9' depth='9' height='9'/>
    <pieceOfFurniture id='obj-m2' name='M2 | Redes de colores' x='0' y='0' width='9' depth='9' height='9'/>
    <pieceOfFurniture id='obj-x' name='FastLook_Caja' x='0' y='0' width='9' depth='9' height='9'/></home>`)
  const llamar = (usuario) => (nombre, p) => rpc(usuario, {
    guardar_ubicacion: 'public.guardar_ubicacion($1,$2,$3::jsonb)', vincular_ubicacion_3d: 'public.vincular_ubicacion_3d($1,$2::jsonb)', asignar_producto_ubicacion: 'public.asignar_producto_ubicacion($1,$2,$3,$4)',
  }[nombre], nombre === 'asignar_producto_ubicacion' ? [p.p_producto_id, p.p_ubicacion_id, p.p_rol, p.p_notas] : nombre === 'vincular_ubicacion_3d' ? [p.p_id, JSON.stringify(p.p_referencia)] : [p.p_id, p.p_version, JSON.stringify(p.p_datos)])
  const planear = async () => {
    const { ubicaciones, asignaciones } = await rpc(KIKE, 'public.obtener_panel_ubicaciones()')
    return planificarImportacion({ objetos, ubicaciones, asignaciones, productos: await q('select id, codigo, nombre, archivado from public.productos'), publicado: null })
  }
  const antes = await productos(), totalAntes = (await uno('select count(*)::int n from public.ubicaciones')).n
  const plan = await planear()
  const ops = operacionesElegidas(plan, new Set(plan.cambios.filter((c) => c.marcado).map((c) => c.clave))).ops
  assert.deepEqual(plan.cambios.map((c) => c.tipo).sort(), ['asignar', 'asignar', 'crear', 'crear', 'vincular'], 'E6 existe (vincular); E6-1 y M2 nuevas; FL-01 y FL-02 por código exacto')
  assert.match((await ejecutarImportacion(ops, llamar(VEND))).error, /KIKEADMIN|autoriz/i, 'un vendedor no puede importar')
  assert.equal((await uno('select count(*)::int n from public.ubicaciones')).n, totalAntes)
  const r = await ejecutarImportacion(ops, llamar(KIKE))
  assert.equal(r.error, null); assert.equal(r.creadas, 2)
  const { ubicaciones } = await rpc(VEND, 'public.obtener_panel_ubicaciones()')
  const e61 = ubicaciones.find((x) => x.codigo === 'E6-1')
  assert.equal(e61.padre_id, ubi); assert.equal(e61.tipo, 'COMPARTIMENTO'); assert.equal(e61.referencia_3d.objeto_id, 'obj-e6-1')
  assert.equal(ubicaciones.find((x) => x.id === ubi).referencia_3d.objeto_id, 'obj-e6')
  assert.equal((await planear()).cambios.length, 0, 'importar otra vez no propone nada')
  assert.equal((await uno('select count(*)::int n from public.ubicaciones')).n, totalAntes + 2)
  assert.deepEqual(await productos(), antes, 'ni precio, ni costo, ni stock cambian')
})

test('cajas FL_COMPARTIMENTO con las funciones reales: código provisional aceptado, renombrar, reimportar y recuperar tras cortar/pegar', { skip: omitir }, async () => {
  const { analizarHomeXml, planificarImportacion, operacionesElegidas, operacionesCompartimentos, ejecutarImportacion } = await import('../../utils/importadorSh3d.ts')
  const llamar = (usuario) => (nombre, p) => rpc(usuario, {
    guardar_ubicacion: 'public.guardar_ubicacion($1,$2,$3::jsonb)', vincular_ubicacion_3d: 'public.vincular_ubicacion_3d($1,$2::jsonb)', asignar_producto_ubicacion: 'public.asignar_producto_ubicacion($1,$2,$3,$4)',
  }[nombre], nombre === 'asignar_producto_ubicacion' ? [p.p_producto_id, p.p_ubicacion_id, p.p_rol, p.p_notas] : nombre === 'vincular_ubicacion_3d' ? [p.p_id, JSON.stringify(p.p_referencia)] : [p.p_id, p.p_version, JSON.stringify(p.p_datos)])
  const caja = (id, y) => `<pieceOfFurniture id='${id}' name='FL_COMPARTIMENTO' x='300' y='${y}' elevation='40' width='60' depth='40' height='30'/>`
  const modelo = (cajas) => analizarHomeXml(`<home><pieceOfFurniture id='vit-9' name='FastLook_Vitrina_9' x='300' y='300' width='80' depth='300' height='120'/>${cajas}</home>`)
  const aplicar = async (objetos, decisiones = {}, publicado = null) => {
    const { ubicaciones, asignaciones } = await rpc(KIKE, 'public.obtener_panel_ubicaciones()')
    const plan = planificarImportacion({ objetos, ubicaciones, asignaciones, productos: [], publicado })
    const generales = operacionesElegidas(plan, new Set(plan.cambios.filter((c) => c.marcado).map((c) => c.clave))).ops
    const ops = [...generales, ...operacionesCompartimentos(plan, decisiones, generales).ops]
    return { plan, ops, r: ops.length ? await ejecutarImportacion(ops, llamar(KIKE)) : null }
  }
  const antes = await productos()
  const m1 = modelo(caja('c-1', 220) + caja('c-2', 380))
  const { r } = await aplicar(m1)
  assert.equal(r.error, null); assert.equal(r.creadas, 3, 'vitrina (M-) + 2 cajas en una sola operación')
  const panelDe = async () => (await rpc(VEND, 'public.obtener_panel_ubicaciones()')).ubicaciones
  const c1 = (await panelDe()).find((x) => x.referencia_3d?.objeto_id === 'c-1')
  assert.match(c1.codigo, /^C-[0-9A-F]{8}$/); assert.equal(c1.nombre, 'Compartimento sin nombre'); assert.equal(c1.tipo, 'COMPARTIMENTO')
  // KIKEADMIN le da identidad comercial; el vendedor no puede.
  await assert.rejects(rpc(VEND, 'public.guardar_ubicacion($1,$2,$3::jsonb)', [c1.id, c1.version, JSON.stringify({ codigo: 'X', nombre: 'X', tipo: 'COMPARTIMENTO' })]), /SOLO_KIKEADMIN/)
  await rpc(KIKE, 'public.guardar_ubicacion($1,$2,$3::jsonb)', [c1.id, c1.version, JSON.stringify({ codigo: 'FILTROS', nombre: 'Filtros de aceite', tipo: 'COMPARTIMENTO', padre_id: c1.padre_id, instrucciones: 'Repisa de arriba', observaciones: 'Revisar los lunes' })])
  await rpc(KIKE, "public.asignar_producto_ubicacion($1,$2,'PRINCIPAL',null)", [P2, c1.id])
  assert.equal((await aplicar(m1)).ops.length, 0, 'reimportar: nada que hacer; nombre y notas intactos')
  // Cortar/pegar c-1 → otro id. Sin confirmar no pasa nada; al confirmar recupera FILTROS con su producto.
  const m2 = modelo(caja('c-1-pegada', 222) + caja('c-2', 380))
  const sinConfirmar = await aplicar(m2, {}, { muebles: m1 })
  assert.equal(sinConfirmar.ops.length, 0)
  const { r: r2 } = await aplicar(m2, { 'c-1-pegada': { identidad: c1.id } }, { muebles: m1 })
  assert.equal(r2.error, null)
  const despues = (await panelDe()).find((x) => x.id === c1.id)
  assert.equal(despues.codigo, 'FILTROS'); assert.equal(despues.observaciones, 'Revisar los lunes'); assert.equal(despues.referencia_3d.objeto_id, 'c-1-pegada')
  assert.ok((await rpc(VEND, 'public.obtener_panel_ubicaciones()')).asignaciones.some((a) => a.ubicacion_id === c1.id && a.producto_id === P2))
  assert.deepEqual(await productos(), antes, 'ni precio, ni costo, ni stock cambian')
})

test('modelo REAL (fastlookmodel1.sh3d): todas las cajas de V1 en una sola importación, renombrar, reimportar sin cambios y nada se borra', { skip: omitir }, async () => {
  const { leerSh3d, planificarImportacion, operacionesElegidas, operacionesCompartimentos, ejecutarImportacion, lotesImportacion, resolverReferencias, NOMBRE_COMPARTIMENTO } = await import('../../utils/importadorSh3d.ts')
  // Respaldo local del modelo con sólo V1 (no se publica): sin él, esta prueba no aplica.
  const respaldo = new URL('../../mapa-fastlook/fastlookmodel1.sh3d', import.meta.url)
  if (!existsSync(respaldo)) return
  const objetos = await leerSh3d(new Uint8Array(readFileSync(respaldo)))
  const cajas = objetos.filter((o) => o.nombre === NOMBRE_COMPARTIMENTO)
  if (!cajas.length) return
  const llamar = (usuario) => (nombre, p) => rpc(usuario, {
    guardar_ubicacion: 'public.guardar_ubicacion($1,$2,$3::jsonb)', vincular_ubicacion_3d: 'public.vincular_ubicacion_3d($1,$2::jsonb)', asignar_producto_ubicacion: 'public.asignar_producto_ubicacion($1,$2,$3,$4)',
  }[nombre], nombre === 'asignar_producto_ubicacion' ? [p.p_producto_id, p.p_ubicacion_id, p.p_rol, p.p_notas] : nombre === 'vincular_ubicacion_3d' ? [p.p_id, JSON.stringify(p.p_referencia)] : [p.p_id, p.p_version, JSON.stringify(p.p_datos)])
  const planear = async (objs = objetos) => {
    const { ubicaciones, asignaciones } = await rpc(KIKE, 'public.obtener_panel_ubicaciones()')
    const plan = planificarImportacion({ objetos: objs, ubicaciones, asignaciones, productos: [], publicado: null })
    const generales = operacionesElegidas(plan, new Set(plan.cambios.filter((c) => c.marcado).map((c) => c.clave))).ops
    const cajasOps = operacionesCompartimentos(plan, {}, generales)
    return { plan, ops: [...generales, ...cajasOps.ops], omitidos: cajasOps.omitidos }
  }
  // Como el navegador: lotes con los ids ya creados.
  const aplicar = async (ops, usuario = KIKE) => { const ids = {}; let ultimo = null
    for (const lote of lotesImportacion(ops)) { ultimo = await ejecutarImportacion(resolverReferencias(lote, ids), llamar(usuario)); Object.assign(ids, ultimo.ids); if (ultimo.error) break }
    return ultimo }
  const antes = await productos(), totalAntes = (await uno('select count(*)::int n from public.ubicaciones')).n
  const { plan, ops, omitidos } = await planear()
  assert.equal(plan.compartimentos.length, cajas.length); assert.deepEqual(omitidos, [], 'ninguna elección pendiente')
  const vitrinas = new Set(plan.compartimentos.map((c) => c.sugerido.mueble)); assert.equal(vitrinas.size, 1, 'todas en el mismo mueble')
  assert.match((await aplicar(ops, VEND)).error, /KIKEADMIN/); assert.equal((await uno('select count(*)::int n from public.ubicaciones')).n, totalAntes, 'el vendedor no crea nada')
  const r = await aplicar(ops)
  assert.equal(r.error, null)
  const panel = await rpc(VEND, 'public.obtener_panel_ubicaciones()')
  const idsCajas = new Set(cajas.map((c) => c.id))
  const comp = panel.ubicaciones.filter((u) => u.tipo === 'COMPARTIMENTO' && idsCajas.has(u.referencia_3d?.objeto_id))
  assert.ok(comp.every((u) => /^C-[0-9A-F]{8}$/.test(u.codigo) && u.nombre === 'Compartimento sin nombre'))
  assert.equal(comp.length, cajas.length)
  assert.equal(new Set(comp.map((u) => u.padre_id)).size, 1)
  const vitrina = panel.ubicaciones.find((u) => u.id === comp[0].padre_id)
  assert.equal(vitrina.tipo, 'MUEBLE'); assert.equal(vitrina.referencia_3d.objeto_id, [...vitrinas][0])
  assert.deepEqual(new Set(comp.map((u) => u.referencia_3d.objeto_id)), new Set(cajas.map((c) => c.id)), 'cada caja vinculada a su id interno')
  // Nombre comercial y producto a una; reimportar el mismo modelo no cambia nada.
  const una = comp[0]
  await rpc(KIKE, 'public.guardar_ubicacion($1,$2,$3::jsonb)', [una.id, una.version, JSON.stringify({ codigo: 'V1-BUJIAS', nombre: 'Bujías', tipo: 'COMPARTIMENTO', padre_id: una.padre_id, instrucciones: 'Nivel de arriba', observaciones: 'Prueba' })])
  await rpc(KIKE, "public.asignar_producto_ubicacion($1,$2,'PRINCIPAL',null)", [P1, una.id])
  assert.equal((await planear()).ops.length, 0)
  // Si la caja desaparece del modelo: se reporta y no se borra nada.
  const sinUna = await planear(objetos.filter((o) => o.id !== una.referencia_3d.objeto_id))
  assert.ok(sinUna.plan.desaparecidas.some((x) => x.codigo === 'V1-BUJIAS')); assert.equal(sinUna.ops.length, 0)
  assert.equal((await uno('select count(*)::int n from public.ubicaciones')).n, totalAntes + cajas.length + 1)
  assert.ok((await rpc(VEND, 'public.obtener_panel_ubicaciones()')).asignaciones.some((a) => a.ubicacion_id === una.id && a.producto_id === P1))
  assert.deepEqual(await productos(), antes, 'ni precio, ni costo, ni stock cambian')
})

test('establecimiento COMPLETO (fastlookmodel1COMPARTIMIENTOS.sh3d) después de V1: una importación en lotes, V1 intacto, sueltas = ubicaciones independientes, reimportar = 0', { skip: omitir }, async () => {
  const archivo = new URL('../../mapa-fastlook/fastlookmodel1COMPARTIMIENTOS.sh3d', import.meta.url)
  if (!existsSync(archivo)) return
  const { leerSh3d, planificarImportacion, operacionesElegidas, operacionesCompartimentos, ejecutarImportacion, lotesImportacion, resolverReferencias, NOMBRE_COMPARTIMENTO } = await import('../../utils/importadorSh3d.ts')
  const objetos = await leerSh3d(new Uint8Array(readFileSync(archivo)))
  const cajas = objetos.filter((o) => o.nombre === NOMBRE_COMPARTIMENTO)
  const llamar = (nombre, p) => rpc(KIKE, {
    guardar_ubicacion: 'public.guardar_ubicacion($1,$2,$3::jsonb)', vincular_ubicacion_3d: 'public.vincular_ubicacion_3d($1,$2::jsonb)', asignar_producto_ubicacion: 'public.asignar_producto_ubicacion($1,$2,$3,$4)',
  }[nombre], nombre === 'asignar_producto_ubicacion' ? [p.p_producto_id, p.p_ubicacion_id, p.p_rol, p.p_notas] : nombre === 'vincular_ubicacion_3d' ? [p.p_id, JSON.stringify(p.p_referencia)] : [p.p_id, p.p_version, JSON.stringify(p.p_datos)])
  const planear = async (decidir) => {
    const { ubicaciones, asignaciones } = await rpc(KIKE, 'public.obtener_panel_ubicaciones()')
    const plan = planificarImportacion({ objetos, ubicaciones, asignaciones, productos: [], publicado: null })
    const generales = operacionesElegidas(plan, new Set(plan.cambios.filter((c) => c.marcado).map((c) => c.clave))).ops
    const r = operacionesCompartimentos(plan, decidir ? decidir(plan) : {}, generales)
    return { plan, ops: [...generales, ...r.ops], omitidos: r.omitidos }
  }
  const antes = await productos(), panelAntes = await rpc(KIKE, 'public.obtener_panel_ubicaciones()')
  const v1Antes = panelAntes.ubicaciones.filter((u) => u.tipo === 'COMPARTIMENTO' && u.referencia_3d?.objeto_id && cajas.some((c) => c.id === u.referencia_3d.objeto_id))
  // Sin decidir nada: las cajas fuera de todo mueble entran como ubicaciones independientes (sin padre); ninguna queda pendiente.
  const { plan, ops, omitidos } = await planear()
  assert.deepEqual(omitidos, [])
  const independientes = plan.compartimentos.filter((c) => c.sugerido.mueble === null)
  assert.equal(independientes.length, 28)
  const refs = ops.filter((o) => o.referencia?.objeto_id).map((o) => o.referencia.objeto_id)
  assert.equal(refs.length, new Set(refs).size, 'ningún objeto se vincula dos veces')
  const aplicar = async (lista, maxLotes = Infinity) => { const ids = {}; let n = 0
    for (const lote of lotesImportacion(lista)) { if (n++ >= maxLotes) break; const r = await ejecutarImportacion(resolverReferencias(lote, ids), llamar); assert.equal(r.error, null); Object.assign(ids, r.ids) } }
  // Se corta a la mitad (red, pestaña cerrada): lo aplicado queda; volver a importar planea sólo lo que falta y no duplica.
  await aplicar(ops, 4)
  const resto = await planear()
  assert.deepEqual(resto.omitidos, []); assert.ok(resto.ops.length > 0 && resto.ops.length < ops.length, `faltan ${resto.ops.length} de ${ops.length}`)
  await aplicar(resto.ops)
  const vinculados = (await rpc(KIKE, 'public.obtener_panel_ubicaciones()')).ubicaciones.filter((u) => u.activa && u.referencia_3d?.objeto_id).map((u) => u.referencia_3d.objeto_id)
  assert.equal(vinculados.length, new Set(vinculados).size, 'ningún objeto del mapa quedó con dos ubicaciones')
  assert.equal((await planear()).ops.length, 0, 'tras reanudar no queda nada pendiente')
  const panel = await rpc(KIKE, 'public.obtener_panel_ubicaciones()')
  const porObjeto = new Map(panel.ubicaciones.filter((u) => u.referencia_3d?.objeto_id).map((u) => [u.referencia_3d.objeto_id, u]))
  assert.ok(cajas.every((c) => porObjeto.get(c.id)?.tipo === 'COMPARTIMENTO'), 'las 127 cajas registradas')
  for (const u of v1Antes) { const ahora = porObjeto.get(u.referencia_3d.objeto_id); assert.equal(ahora.id, u.id); assert.equal(ahora.codigo, u.codigo); assert.equal(ahora.nombre, u.nombre) }
  for (const c of plan.compartimentos) { const padre = panel.ubicaciones.find((u) => u.id === porObjeto.get(c.objetoId).padre_id)
    assert.equal(padre?.referencia_3d?.objeto_id ?? null, c.sugerido.mueble, `padre de ${c.objetoId}`) }
  // Una independiente se edita igual que un compartimento (nombre, código, instrucciones, observaciones, producto) y sigue sin padre al reimportar.
  const ind = porObjeto.get(independientes[0].objetoId); assert.equal(ind.padre_id, null)
  await rpc(KIKE, 'public.guardar_ubicacion($1,$2,$3::jsonb)', [ind.id, ind.version, JSON.stringify({ codigo: 'PISO-LLANTAS', nombre: 'Llantas en el piso', tipo: 'COMPARTIMENTO', padre_id: null, instrucciones: 'Junto a la puerta', observaciones: 'Prueba' })])
  await rpc(KIKE, "public.asignar_producto_ubicacion($1,$2,'PRINCIPAL',null)", [P2, ind.id])
  assert.ok(panel.asignaciones.some((a) => a.producto_id === P1), 'los productos ya asignados siguen')
  assert.equal(panel.ubicaciones.length >= panelAntes.ubicaciones.length, true, 'nada se borra')
  assert.equal((await planear()).ops.length, 0, 'reimportar el mismo modelo no cambia nada')
  const despues = (await rpc(VEND, 'public.obtener_panel_ubicaciones()'))
  const indDespues = despues.ubicaciones.find((u) => u.id === ind.id)
  assert.equal(indDespues.codigo, 'PISO-LLANTAS'); assert.equal(indDespues.padre_id, null); assert.equal(indDespues.instrucciones, 'Junto a la puerta')
  assert.ok(despues.asignaciones.some((a) => a.ubicacion_id === ind.id && a.producto_id === P2), 'el vendedor la consulta con su producto')
  assert.deepEqual(await productos(), antes, 'ni precio, ni costo, ni stock cambian')
})

test('nombres automáticos de las 127 + 28 con las funciones reales: vista previa, sólo KIKEADMIN, versión, productos intactos, repetir = 0, reimportar = 0', { skip: omitir }, async () => {
  const archivoSh3d = new URL('../../mapa-fastlook/fastlookmodel1COMPARTIMIENTOS.sh3d', import.meta.url)
  if (!existsSync(archivoSh3d)) return
  const { leerSh3d, planificarImportacion, operacionesElegidas, operacionesCompartimentos, ejecutarImportacion, lotesImportacion, esCodigoProvisional, PATRON_CODIGO_UBICACION } = await import('../../utils/importadorSh3d.ts')
  const { proponerNombres, operacionesNombres, cuentaProvisionales } = await import('../../utils/nombresUbicaciones.ts')
  const sh3d = await leerSh3d(new Uint8Array(readFileSync(archivoSh3d)))
  // Igual que OrganizarNombres: los objetos salen del mapa publicado (distribucion.json).
  const objetos = JSON.parse(archivo('mapa-3d/fastlook/distribucion.json')).muebles.filter((m) => m.tipo === 'MUEBLE' || m.tipo === 'VOLUMEN')
  const llamar = (usuario) => (nombre, p) => rpc(usuario, {
    guardar_ubicacion: 'public.guardar_ubicacion($1,$2,$3::jsonb)', vincular_ubicacion_3d: 'public.vincular_ubicacion_3d($1,$2::jsonb)', asignar_producto_ubicacion: 'public.asignar_producto_ubicacion($1,$2,$3,$4)',
  }[nombre], nombre === 'asignar_producto_ubicacion' ? [p.p_producto_id, p.p_ubicacion_id, p.p_rol, p.p_notas] : nombre === 'vincular_ubicacion_3d' ? [p.p_id, JSON.stringify(p.p_referencia)] : [p.p_id, p.p_version, JSON.stringify(p.p_datos)])
  const aplicar = async (ops, usuario = KIKE) => { let r = null; for (const lote of lotesImportacion(ops)) { r = await ejecutarImportacion(lote, llamar(usuario)); if (r.error) break } return r }
  const panel = () => rpc(KIKE, 'public.obtener_panel_ubicaciones()')
  const reimportar = async (objs = sh3d) => { const { ubicaciones, asignaciones } = await panel()
    const plan = planificarImportacion({ objetos: objs, ubicaciones, asignaciones, productos: [], publicado: null })
    const generales = operacionesElegidas(plan, new Set(plan.cambios.filter((c) => c.marcado).map((c) => c.clave))).ops
    return [...generales, ...operacionesCompartimentos(plan, {}, generales).ops] }
  const antes = await panel(), prodAntes = await productos(), totalAntes = antes.ubicaciones.length
  assert.ok(cuentaProvisionales(antes.ubicaciones) > 100, 'hay nombres provisionales que organizar')
  // Abrir la vista previa no escribe nada.
  const propuestas = proponerNombres(antes.ubicaciones, objetos)
  assert.deepEqual((await panel()).ubicaciones, antes.ubicaciones)
  // Lo editado a mano no se toca (PISO-LLANTAS y V1-BUJIAS de las pruebas anteriores).
  const manuales = antes.ubicaciones.filter((u) => u.activa && u.referencia_3d?.objeto_id && !esCodigoProvisional(u.codigo))
  for (const m of manuales) assert.ok(!propuestas.some((p) => p.id === m.id && p.propuesto.codigo !== m.codigo), `código manual ${m.codigo} intacto`)
  assert.ok(propuestas.every((p) => esCodigoProvisional(p.actual.codigo)), 'sólo se proponen las de código provisional')
  // Sin colisiones: los códigos finales son únicos y válidos para la base.
  const finales = new Map(antes.ubicaciones.map((u) => [u.id, u.codigo])); for (const p of propuestas) finales.set(p.id, p.propuesto.codigo)
  assert.equal(new Set(finales.values()).size, finales.size)
  assert.ok(propuestas.every((p) => PATRON_CODIGO_UBICACION.test(p.propuesto.codigo)))
  const ind = propuestas.filter((p) => p.grupo === 'Independientes')
  assert.equal(ind.length + antes.ubicaciones.filter((u) => u.activa && u.padre_id === null && u.tipo === 'COMPARTIMENTO' && !esCodigoProvisional(u.codigo) && u.referencia_3d).length, 28, 'las 28 independientes')
  assert.ok(ind.every((p) => /^IND-\d{3}$/.test(p.propuesto.codigo) && /^Ubicación independiente \d+$/.test(p.propuesto.nombre)))
  const v1 = propuestas.filter((p) => p.grupo === 'V1' && p.tipo === 'COMPARTIMENTO')
  assert.ok(propuestas.some((p) => p.tipo === 'MUEBLE' && p.propuesto.codigo === 'V1'), 'la vitrina conserva V1 como código')
  assert.ok(v1.length > 0 && v1.every((p) => /^V1-[ABC]\d$/.test(p.propuesto.codigo) && /^Compartimento (superior|medio|inferior) \d$/.test(p.propuesto.nombre)), JSON.stringify(v1.slice(0, 3)))
  // El vendedor no puede aplicarlas; KIKEADMIN sí.
  const ops = operacionesNombres(propuestas)
  assert.match((await aplicar(ops, VEND)).error, /KIKEADMIN/)
  assert.deepEqual((await panel()).ubicaciones, antes.ubicaciones, 'el vendedor no cambió nada')
  assert.equal((await aplicar(ops)).error, null)
  const despues = await panel()
  assert.equal(despues.ubicaciones.length, totalAntes, 'no se crea ni borra nada')
  for (const u of despues.ubicaciones) { const a = antes.ubicaciones.find((x) => x.id === u.id)
    assert.equal(u.padre_id, a.padre_id); assert.deepEqual(u.referencia_3d?.objeto_id, a.referencia_3d?.objeto_id, 'el id de Sweet Home 3D se conserva') }
  assert.deepEqual(despues.asignaciones.map((a) => [a.ubicacion_id, a.producto_id]).sort(), antes.asignaciones.map((a) => [a.ubicacion_id, a.producto_id]).sort(), 'productos intactos')
  assert.equal(cuentaProvisionales(despues.ubicaciones.filter((u) => objetos.some((o) => o.id === u.referencia_3d?.objeto_id))), 0, 'ninguna del mapa queda provisional (las de objetos que ya no están en el mapa no tienen posición: se dejan)')
  // Repetir no propone nada; la vista previa vieja choca con la versión y no pisa lo nuevo.
  assert.deepEqual(proponerNombres(despues.ubicaciones, objetos), [])
  // «Asignar productos»: las 127 en orden físico, las 28 independientes al final y cada V1 de A1 a C9.
  const { recorridoCompartimentos } = await import('../../utils/nombresUbicaciones.ts')
  const { pasos, sinVinculo } = recorridoCompartimentos(despues.ubicaciones, objetos)
  assert.equal(pasos.length, 127); assert.equal(sinVinculo.filter((x) => objetos.some((o) => o.id === x.referencia_3d?.objeto_id)).length, 0)
  assert.ok(pasos.slice(-28).every((p) => p.muebleId === null) && pasos.slice(0, -28).every((p) => p.muebleId), 'independientes al final')
  const ordenV1 = pasos.filter((p) => despues.ubicaciones.find((x) => x.id === p.muebleId)?.codigo === 'V1').map((p) => p.ubicacion.codigo).filter((c) => /^V1-[ABC]\d$/.test(c))
  assert.deepEqual(ordenV1, [...ordenV1].sort(), JSON.stringify(ordenV1))
  assert.match((await aplicar(ops.slice(0, 1))).error, /Alguien más la modificó/)
  // Reimportar el mismo modelo (o con objetos movidos) no duplica ni cambia códigos.
  assert.equal((await reimportar()).length, 0, 'reimportar = 0')
  const movidos = await reimportar(sh3d.map((o) => ({ ...o, x: o.x + 15 })))
  assert.ok(movidos.every((o) => o.op !== 'crear' && (o.op !== 'editar' || despues.ubicaciones.find((u) => u.id === o.id).codigo === o.datos.codigo)), 'mover no crea ni recodifica')
  assert.deepEqual(await productos(), prodAntes, 'ni precio, ni costo, ni stock cambian')
})

test('borrar un producto (Eliminar definitivamente en Cascos) sigue funcionando con ubicación, solicitud y reporte', { skip: omitir }, async () => {
  const P3 = u('a3')
  await q("insert into public.productos (id,codigo,nombre,tipo,precio,costo,stock) values ($1,'FL-03','Casco a borrar','CASCOS',900,500,1)", [P3])
  await rpc(KIKE, "public.asignar_producto_ubicacion($1,$2,'SECUNDARIA',null)", [P3, ubi])
  const id = (await rpc(KIKE, 'public.crear_solicitud_busqueda($1::jsonb)', [JSON.stringify({ producto_id: P3, para_todos: true })])).id
  await rpc(VEND, "public.reportar_ubicacion($1,null,'NO_LOCALIZADO',null)", [P3])
  await q('delete from public.productos where id = $1', [P3])
  assert.equal((await uno('select producto_id from public.ubicaciones_solicitudes where id = $1', [id])).producto_id, null, 'la solicitud se conserva sin producto')
  assert.equal((await uno('select count(*)::int n from public.ubicaciones_productos where producto_id = $1', [P3])).n, 0)
})

test('rollback de Fase B protegido, repetible y deja la Fase A sana', { skip: omitir }, async () => {
  await assert.rejects(db.exec(archivo('fastlook_ubicaciones_fase_b_rollback.sql')), /FASE_B_CON_DATOS/)
  await db.exec('rollback')
  await db.exec("set fastlook.confirmar_borrado_fase_b = 'BORRAR_FASE_B'")
  await db.exec(archivo('fastlook_ubicaciones_fase_b_rollback.sql'))
  await db.exec(archivo('fastlook_ubicaciones_fase_b_rollback.sql'))
  assert.equal((await uno("select to_regclass('public.ubicaciones_solicitudes') t")).t, null)
  assert.equal((await uno("select count(*)::int n from public.ubicaciones_reportes where tipo = 'OTRO' and comentario like 'NECESITO_AYUDA%'")).n, 1, 'el reporte se conserva como OTRO')
  assert.deepEqual(await verificacion('consultas/verificacion_ubicaciones.sql'), [])
  await assert.rejects(rpc(VEND, "public.reportar_ubicacion(null,$1,'ESPACIO_LLENO',null)", [ubi]), /TIPO_INVALIDO/)
  await db.exec(archivo('fastlook_ubicaciones_fase_b.sql'))
  assert.deepEqual(await verificacion('consultas/verificacion_ubicaciones_fase_b.sql'), [])
})
