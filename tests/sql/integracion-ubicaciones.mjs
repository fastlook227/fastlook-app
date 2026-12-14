// FAST LOOK 3D · Fase A (fastlook_ubicaciones.sql) contra el SQL real, en PGlite. Ejecutar:
//   PGLITE_PATH=<…/pglite/dist/index.js> node --test tests/sql/integracion-ubicaciones.mjs
// Sin PGlite se omite. Nada toca Supabase.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

let PGlite = null
try { ({ PGlite } = await import(process.env.PGLITE_PATH ? pathToFileURL(process.env.PGLITE_PATH).href : '@electric-sql/pglite')) } catch { /* se omite */ }
const omitir = PGlite ? false : 'PGlite no instalado'
const archivo = (ruta) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8')
const u = (n) => `00000000-0000-4000-8000-0000000000${n}`
const KIKE = u('0a'), ADMIN2 = u('0e'), VEND = u('0b'), INACTIVO = u('0c'), SIN_PERFIL = u('0d')
const P1 = u('a1'), P2 = u('a2'), P_ARCH = u('a3')
let db
const q = async (sql, params = []) => (await db.query(sql, params)).rows, uno = async (sql, params) => (await q(sql, params))[0]
const como = async (usuario, fn) => { await q("select set_config('request.jwt.claim.sub',$1,false)", [usuario ?? '']); await q(usuario === null ? 'set role anon' : 'set role authenticated'); try { return await fn() } finally { await q('reset role') } }
const rpc = (usuario, sql, params) => como(usuario, () => uno(`select ${sql} as r`, params)).then((x) => x.r)
const panel = (usuario) => rpc(usuario, 'public.obtener_panel_ubicaciones()')
const guardar = (usuario, id, version, datos) => rpc(usuario, 'public.guardar_ubicacion($1,$2,$3::jsonb)', [id, version, JSON.stringify(datos)])
const asignar = (usuario, prod, ubi, rol, notas = null) => rpc(usuario, 'public.asignar_producto_ubicacion($1,$2,$3,$4)', [prod, ubi, rol, notas])
const estado = (usuario, id, activa) => rpc(usuario, 'public.cambiar_estado_ubicacion($1,$2)', [id, activa])
const verificacion = async () => (await db.exec(archivo('consultas/verificacion_ubicaciones.sql'))).at(-1).rows.filter((f) => !f.ok).map((f) => f.control)
const productos = () => q('select id, precio::text, costo::text, stock, ubicacion from public.productos order by id')
const ids = {}

test('instala (repetible), preflight y verificación en verde', { skip: omitir }, async () => {
  db = new PGlite(); await db.exec(archivo('tests/sql/esquema_base_prueba.sql'))
  await db.exec(`insert into auth.users values ('${KIKE}'),('${ADMIN2}'),('${VEND}'),('${INACTIVO}'),('${SIN_PERFIL}');
    insert into public.usuarios (id,correo,nombre,rol,activo) values ('${KIKE}','k@x','Kike','Admin',true),('${ADMIN2}','a@x','Alma','Admin',true),
      ('${VEND}','v@x','Ana','Vendedor',true),('${INACTIVO}','i@x','Iván','Vendedor',false);
    create table public.configuracion_kikeadmin (id boolean primary key default true check (id = true), usuario_id uuid not null unique references public.usuarios(id), updated_at timestamptz not null default now());
    insert into public.configuracion_kikeadmin (usuario_id) values ('${KIKE}');
    create schema if not exists storage;
    create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    insert into public.productos (id,codigo,nombre,tipo,precio,costo,stock,ubicacion,archivado) values
      ('${P1}','FL-01','Chicote de clutch FT150','CHICOTES',120,80,4,'estante viejo',false),
      ('${P2}','FL-02','Balata delantera DM150','BALATAS',95,60,0,null,false),
      ('${P_ARCH}','FL-03','Producto archivado','OTROS',10,5,1,null,true);`)
  const pre = (await db.exec(archivo('consultas/preflight_ubicaciones.sql'))).at(-1).rows
  assert.deepEqual(pre.filter((f) => !f.ok).map((f) => f.control), [])
  await assert.rejects(db.exec(archivo('fastlook_ubicaciones.sql').replace("to_regclass('public.configuracion_kikeadmin') is null", 'true')), /DEPENDENCIA/)
  await db.exec('rollback')
  await db.exec(archivo('fastlook_ubicaciones.sql'))
  await db.exec(archivo('fastlook_ubicaciones.sql'))
  assert.deepEqual(await verificacion(), [])
})

test('permisos: consultar = usuario activo; organizar = sólo KIKEADMIN; anon y tablas directas rechazados', { skip: omitir }, async () => {
  assert.equal((await panel(KIKE)).es_kikeadmin, true)
  assert.equal((await panel(VEND)).es_kikeadmin, false)
  assert.equal((await panel(ADMIN2)).es_kikeadmin, false, 'otro Admin no es KIKEADMIN')
  for (const usuario of ['', INACTIVO, SIN_PERFIL]) await assert.rejects(panel(usuario), /USUARIO_NO_AUTORIZADO/)
  await assert.rejects(panel(null), /permission denied/)
  for (const usuario of [VEND, ADMIN2]) {
    await assert.rejects(guardar(usuario, null, null, { codigo: 'X1', nombre: 'X', tipo: 'ZONA' }), /SOLO_KIKEADMIN/)
    await assert.rejects(rpc(usuario, 'public.obtener_historial_ubicaciones()'), /SOLO_KIKEADMIN/)
    await assert.rejects(rpc(usuario, 'public.guardar_alias_producto($1,$2)', [P1, 'x']), /SOLO_KIKEADMIN/)
  }
  for (const usuario of [KIKE, VEND]) {
    await assert.rejects(como(usuario, () => q('select * from public.ubicaciones')), /permission denied/)
    await assert.rejects(como(usuario, () => q(`insert into public.ubicaciones_reportes (tipo, creado_por, producto_id) values ('OTRO','${usuario}','${P1}')`)), /permission denied/)
  }
  await assert.rejects(como(KIKE, () => q('select public._kikeadmin_ubicaciones()')), /permission denied/)
})

test('crear jerarquía, normalizar código, código repetido, ciclo y versión', { skip: omitir }, async () => {
  ids.local = (await guardar(KIKE, null, null, { codigo: 'fl', nombre: 'Local FAST LOOK', tipo: 'ESTABLECIMIENTO' })).id
  ids.v1 = (await guardar(KIKE, null, null, { codigo: ' v1 ', nombre: 'Vitrina 1', tipo: 'MUEBLE', padre_id: ids.local, instrucciones: 'Junto a la caja' })).id
  ids.a2 = (await guardar(KIKE, null, null, { codigo: 'V1-A2', nombre: 'Fila A · 2', tipo: 'COMPARTIMENTO', padre_id: ids.v1 })).id
  ids.z7 = (await guardar(KIKE, null, null, { codigo: 'Z7', nombre: 'Bodega', tipo: 'ZONA', padre_id: ids.local })).id
  const { ubicaciones } = await panel(VEND)
  assert.deepEqual(ubicaciones.map((x) => x.codigo).sort(), ['FL', 'V1', 'V1-A2', 'Z7'])
  await assert.rejects(guardar(KIKE, null, null, { codigo: 'v1', nombre: 'Otra', tipo: 'MUEBLE' }), /CODIGO_REPETIDO/)
  await assert.rejects(guardar(KIKE, null, null, { codigo: 'V 1?', nombre: 'Mal', tipo: 'MUEBLE' }), /CODIGO_INVALIDO/)
  await assert.rejects(guardar(KIKE, null, null, { codigo: 'OK', nombre: '  ', tipo: 'MUEBLE' }), /NOMBRE_INVALIDO/)
  await assert.rejects(guardar(KIKE, ids.v1, 1, { codigo: 'V1', nombre: 'Vitrina 1', tipo: 'MUEBLE', padre_id: ids.a2 }), /CICLO/)
  // Editar: el código visible cambia, el id no.
  await guardar(KIKE, ids.v1, 1, { codigo: 'VIT1', nombre: 'Vitrina 1', tipo: 'MUEBLE', padre_id: ids.local, instrucciones: 'Junto a la caja' })
  await assert.rejects(guardar(KIKE, ids.v1, 1, { codigo: 'VIT1', nombre: 'Vitrina 1', tipo: 'MUEBLE' }), /VERSION_DESACTUALIZADA/)
  const v1 = (await panel(KIKE)).ubicaciones.find((x) => x.id === ids.v1)
  assert.deepEqual([v1.codigo, v1.version], ['VIT1', 2])
})

test('asignaciones: varias por producto, varios productos por ubicación, una sola principal', { skip: omitir }, async () => {
  const antes = await productos()
  await asignar(KIKE, P1, ids.a2, 'PRINCIPAL')
  await asignar(KIKE, P1, ids.z7, 'ALMACEN', 'Caja 3')
  await asignar(KIKE, P2, ids.a2, 'SECUNDARIA')
  await asignar(KIKE, P1, ids.z7, 'PRINCIPAL')   // la anterior principal pasa a secundaria
  const roles = (await panel(VEND)).asignaciones.filter((a) => a.producto_id === P1).map((a) => [a.ubicacion_id, a.rol]).sort()
  assert.deepEqual(roles, [[ids.a2, 'SECUNDARIA'], [ids.z7, 'PRINCIPAL']].sort())
  assert.equal((await panel(VEND)).asignaciones.filter((a) => a.ubicacion_id === ids.a2).length, 2)
  await assert.rejects(asignar(KIKE, P_ARCH, ids.a2, 'PRINCIPAL'), /PRODUCTO_INVALIDO/)
  await assert.rejects(asignar(KIKE, P1, ids.a2, 'OTRO'), /ROL_INVALIDO/)
  await assert.rejects(asignar(VEND, P2, ids.z7, 'PRINCIPAL'), /SOLO_KIKEADMIN/)
  // Mover conserva el papel; quitar borra sólo esa asignación.
  await rpc(KIKE, 'public.mover_producto_ubicacion($1,$2,$3)', [P2, ids.a2, ids.z7])
  assert.deepEqual((await panel(KIKE)).asignaciones.filter((a) => a.producto_id === P2).map((a) => [a.ubicacion_id, a.rol]), [[ids.z7, 'SECUNDARIA']])
  await rpc(KIKE, 'public.quitar_producto_ubicacion($1,$2)', [P2, ids.z7])
  await assert.rejects(rpc(KIKE, 'public.quitar_producto_ubicacion($1,$2)', [P2, ids.z7]), /NO_ASIGNADO/)
  assert.deepEqual(await productos(), antes, 'ni precio, ni costo, ni stock, ni la columna ubicacion cambian')
})

test('registro rápido: compartimento nuevo y varios productos seguidos; repetir no duplica; stock intacto', { skip: omitir }, async () => {
  // Lo que hace «Agregar producto» del mapa: guardar_ubicacion (si falta) y luego asignar uno tras otro.
  const antes = await productos()
  const rapido = (await guardar(KIKE, null, null, { codigo: 'V1-B1', nombre: 'V1-B1', tipo: 'COMPARTIMENTO', padre_id: ids.v1 })).id
  await asignar(KIKE, P1, rapido, 'SECUNDARIA')
  await asignar(KIKE, P2, rapido, 'PRINCIPAL')
  await asignar(KIKE, P2, rapido, 'PRINCIPAL')   // doble toque o reintento
  const aqui = (await panel(KIKE)).asignaciones.filter((a) => a.ubicacion_id === rapido)
  assert.deepEqual(aqui.map((a) => [a.producto_id, a.rol]).sort(), [[P1, 'SECUNDARIA'], [P2, 'PRINCIPAL']].sort(), 'uno por producto')
  await assert.rejects(guardar(VEND, null, null, { codigo: 'V1-B2', nombre: 'x', tipo: 'COMPARTIMENTO', padre_id: ids.v1 }), /SOLO_KIKEADMIN/)
  assert.deepEqual(await productos(), antes, 'ni precio, ni costo, ni stock cambian')
  for (const p of [P1, P2]) await rpc(KIKE, 'public.quitar_producto_ubicacion($1,$2)', [p, rapido])
})

test('vendedor confirma y reporta; no duplica reportes; KIKEADMIN resuelve; stock intacto', { skip: omitir }, async () => {
  const antes = await productos()
  const conf = await rpc(VEND, 'public.confirmar_producto_ubicacion($1,$2)', [P1, ids.z7])
  assert.ok(conf.confirmado_at)
  const a = (await panel(VEND)).asignaciones.find((x) => x.producto_id === P1 && x.ubicacion_id === ids.z7)
  assert.equal(a.confirmado_por_nombre, 'Ana')
  await assert.rejects(rpc(VEND, 'public.confirmar_producto_ubicacion($1,$2)', [P2, ids.z7]), /NO_ASIGNADO/)
  const r1 = await rpc(VEND, 'public.reportar_ubicacion($1,$2,$3,$4)', [P1, ids.a2, 'UBICACION_INCORRECTA', 'No está'])
  const r2 = await rpc(VEND, 'public.reportar_ubicacion($1,$2,$3,$4)', [P1, ids.a2, 'UBICACION_INCORRECTA', 'Doble toque'])
  assert.equal(r2.id, r1.id); assert.equal(r2.duplicado, true)
  await rpc(VEND, 'public.reportar_ubicacion($1,$2,$3,$4)', [P2, null, 'NO_LOCALIZADO', null])
  assert.equal((await panel(VEND)).reportes.length, 2)
  assert.equal((await panel(ADMIN2)).reportes.length, 0, 'otro usuario no ve reportes ajenos')
  await assert.rejects(rpc(VEND, 'public.resolver_reporte_ubicacion($1,$2)', [r1.id, 'ok']), /SOLO_KIKEADMIN/)
  await rpc(KIKE, 'public.resolver_reporte_ubicacion($1,$2)', [r1.id, 'Corregido'])
  await assert.rejects(rpc(KIKE, 'public.resolver_reporte_ubicacion($1,$2)', [r1.id, 'otra vez']), /NO_EXISTE/)
  assert.equal((await panel(VEND)).reportes.length, 1, 'el vendedor sólo ve sus reportes abiertos')
  assert.deepEqual(await productos(), antes, 'confirmar NO incrementa el stock')
})

test('desactivar sólo vacías; inactivas ocultas al vendedor; alias, fotos e historial', { skip: omitir }, async () => {
  await assert.rejects(estado(KIKE, ids.z7, false), /TIENE_PRODUCTOS/)
  await assert.rejects(estado(KIKE, ids.local, false), /TIENE_SUBUBICACIONES/)
  const vacia = (await guardar(KIKE, null, null, { codigo: 'E6', nombre: 'Estante 6', tipo: 'MUEBLE', padre_id: ids.local })).id
  await estado(KIKE, vacia, false)
  assert.equal((await panel(VEND)).ubicaciones.some((x) => x.id === vacia), false)
  assert.equal((await panel(KIKE)).ubicaciones.find((x) => x.id === vacia).activa, false)
  await assert.rejects(asignar(KIKE, P2, vacia, 'PRINCIPAL'), /UBICACION_INVALIDA/)
  await estado(KIKE, vacia, true)

  await rpc(KIKE, 'public.guardar_alias_producto($1,$2)', [P1, 'cable clutch, chicotito'])
  assert.deepEqual((await panel(VEND)).alias, [{ producto_id: P1, palabras: 'cable clutch, chicotito' }])
  await rpc(KIKE, 'public.guardar_alias_producto($1,$2)', [P1, '  '])
  assert.deepEqual((await panel(VEND)).alias, [])

  const ruta = `${ids.a2}/11111111-1111-4111-8111-111111111111`
  await assert.rejects(rpc(KIKE, 'public.registrar_foto_ubicacion($1,$2,$3)', [ids.a2, `${ids.z7}/x/foto.webp`, `${ruta}/thumb.webp`]), /RUTA_INVALIDA/)
  await rpc(KIKE, 'public.registrar_foto_ubicacion($1,$2,$3)', [ids.a2, `${ruta}/foto.webp`, `${ruta}/thumb.webp`])
  assert.equal((await panel(VEND)).ubicaciones.find((x) => x.id === ids.a2).foto_ruta, `${ruta}/foto.webp`)

  const historial = await rpc(KIKE, 'public.obtener_historial_ubicaciones()')
  const ops = new Set(historial.map((h) => h.operacion))
  for (const op of ['CREAR', 'EDITAR', 'ASIGNAR', 'PRINCIPAL_A_SECUNDARIA', 'MOVER', 'QUITAR', 'CONFIRMAR_FISICO', 'DESACTIVAR', 'REACTIVAR', 'GUARDAR', 'FOTO', 'RESOLVER'])
    assert.ok(ops.has(op), `historial ${op}`)
  assert.equal(historial[0].actor_nombre, 'Kike')
})

test('borrar un producto limpia sus asignaciones y alias; el historial queda; rollback protegido y repetible', { skip: omitir }, async () => {
  await rpc(KIKE, 'public.guardar_alias_producto($1,$2)', [P1, 'chicotito'])
  await q(`delete from public.productos where id = '${P1}'`)
  assert.equal((await uno(`select count(*)::int n from public.ubicaciones_productos where producto_id='${P1}'`)).n, 0)
  assert.equal((await uno(`select count(*)::int n from public.productos_alias where producto_id='${P1}'`)).n, 0)
  assert.ok((await uno(`select count(*)::int n from public.ubicaciones_historial where producto_id='${P1}'`)).n > 0)
  assert.deepEqual(await verificacion(), [])

  await assert.rejects(db.exec(archivo('fastlook_ubicaciones_rollback.sql')), /UBICACIONES_CON_DATOS/)
  await db.exec('rollback')
  await db.exec("set fastlook.confirmar_borrado_ubicaciones = 'BORRAR_UBICACIONES'")
  await db.exec(archivo('fastlook_ubicaciones_rollback.sql'))
  await db.exec(archivo('fastlook_ubicaciones_rollback.sql'))
  assert.equal((await uno("select to_regclass('public.ubicaciones') t")).t, null)
  assert.equal((await uno('select count(*)::int n from public.productos')).n, 2, 'productos intactos')
  // Se puede reinstalar después de revertir.
  await db.exec(archivo('fastlook_ubicaciones.sql'))
  assert.deepEqual(await verificacion(), [])
})
