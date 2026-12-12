// FAST LOOK 3D · Fase B (fastlook_ubicaciones_fase_b.sql) sobre la Fase A, en PGlite. Ejecutar:
//   PGLITE_PATH=<…/pglite/dist/index.js> node --test tests/sql/integracion-ubicaciones-fase-b.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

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
