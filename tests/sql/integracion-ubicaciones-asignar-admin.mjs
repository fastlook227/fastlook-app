// FAST LOOK 3D · «Asignar lugar» para Admin (fastlook_ubicaciones_asignar_admin.sql) sobre ubicaciones Fase A + B, en PGlite. Ejecutar:
//   PGLITE_PATH=<…/pglite/dist/index.js> node --test tests/sql/integracion-ubicaciones-asignar-admin.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

let PGlite = null
try { ({ PGlite } = await import(process.env.PGLITE_PATH ? pathToFileURL(process.env.PGLITE_PATH).href : '@electric-sql/pglite')) } catch { /* se omite */ }
const omitir = PGlite ? false : 'PGlite no instalado'
const archivo = (ruta) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8')
const u = (n) => `00000000-0000-4000-8000-0000000000${n}`
const KIKE = u('0a'), VEND = u('0b'), ADMIN = u('0e'), ADMIN_INACTIVO = u('0f'), P1 = u('a1'), P2 = u('a2'), P3 = u('a3'), P4 = u('a4'), ARCH = u('a5')
let db, mueble, c1, c2, cInactivo
const q = async (sql, params = []) => (await db.query(sql, params)).rows, uno = async (sql, params) => (await q(sql, params))[0]
const como = async (usuario, fn) => { await q("select set_config('request.jwt.claim.sub',$1,false)", [usuario ?? '']); await q(usuario === null ? 'set role anon' : 'set role authenticated'); try { return await fn() } finally { await q('reset role') } }
const rpc = (usuario, sql, params) => como(usuario, () => uno(`select ${sql} as r`, params)).then((x) => x.r)
const control = async (ruta) => (await db.exec(archivo(ruta))).at(-1).rows.filter((f) => !f.ok).map((f) => f.control)
const productos = () => q('select id, precio::text, costo::text, stock from public.productos order by id')
const asignaciones = () => q('select ubicacion_id, producto_id, rol, notas from public.ubicaciones_productos order by producto_id, ubicacion_id')
const asignarLugar = (usuario, p, ubi) => rpc(usuario, 'public.asignar_lugar_producto($1,$2)', [p, ubi])

test('instalación: dependencia, preflight, repetible y verificación en verde', { skip: omitir }, async () => {
  db = new PGlite(); await db.exec(archivo('tests/sql/esquema_base_prueba.sql'))
  await db.exec(`insert into auth.users values ('${KIKE}'),('${VEND}'),('${ADMIN}'),('${ADMIN_INACTIVO}');
    insert into public.usuarios (id,correo,nombre,rol,activo) values ('${KIKE}','k@x','Kike','Admin',true),('${VEND}','v@x','Ana','Vendedor',true),
      ('${ADMIN}','a@x','Alma','Admin',true),('${ADMIN_INACTIVO}','i@x','Iván','Admin',false);
    create table public.configuracion_kikeadmin (id boolean primary key default true check (id = true), usuario_id uuid not null unique references public.usuarios(id), updated_at timestamptz not null default now());
    insert into public.configuracion_kikeadmin (usuario_id) values ('${KIKE}');
    create schema if not exists storage;
    create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    insert into public.productos (id,codigo,nombre,tipo,precio,costo,stock) values ('${P1}','FL-01','Bujía','BUJIAS',45,25,10),('${P2}','FL-02','Filtro','FILTROS',60,30,4),
      ('${P3}','FL-03','Cadena','CADENAS',90,50,2),('${P4}','FL-04','Balata','BALATAS',120,70,6);
    insert into public.productos (id,codigo,nombre,tipo,precio,costo,stock,archivado) values ('${ARCH}','FL-05','Archivado','OTROS',1,1,1,true);`)
  await assert.rejects(db.exec(archivo('fastlook_ubicaciones_asignar_admin.sql')), /DEPENDENCIA/, 'sin ubicaciones se niega')
  await db.exec('rollback')
  await db.exec(archivo('fastlook_ubicaciones.sql')); await db.exec(archivo('fastlook_ubicaciones_fase_b.sql'))
  assert.deepEqual(await control('consultas/preflight_ubicaciones_asignar_admin.sql'), [])
  await db.exec(archivo('fastlook_ubicaciones_asignar_admin.sql'))
  await db.exec(archivo('fastlook_ubicaciones_asignar_admin.sql'))
  assert.deepEqual(await control('consultas/verificacion_ubicaciones_asignar_admin.sql'), [])
  assert.deepEqual(await control('consultas/verificacion_ubicaciones.sql'), [])
  const guardar = async (datos) => (await rpc(KIKE, 'public.guardar_ubicacion(null,null,$1::jsonb)', [JSON.stringify(datos)])).id
  mueble = await guardar({ codigo: 'V1', nombre: 'Vitrina 1', tipo: 'MUEBLE' })
  c1 = await guardar({ codigo: 'V1-A1', nombre: 'Compartimento 1', tipo: 'COMPARTIMENTO', padre_id: mueble })
  c2 = await guardar({ codigo: 'V1-A2', nombre: 'Compartimento 2', tipo: 'COMPARTIMENTO', padre_id: mueble })
  cInactivo = await guardar({ codigo: 'V1-A3', nombre: 'Compartimento 3', tipo: 'COMPARTIMENTO', padre_id: mueble })
})

test('Admin asigna la PRIMERA ubicación de un producto a un compartimento activo; queda principal y en historial', { skip: omitir }, async () => {
  const antes = await productos()
  assert.deepEqual(await asignarLugar(ADMIN, P1, c1), { ok: true, rol: 'PRINCIPAL' })
  assert.deepEqual(await asignarLugar(KIKE, P2, c1), { ok: true, rol: 'PRINCIPAL' }, 'KIKEADMIN también puede usarla')
  const h = await rpc(KIKE, 'public.obtener_historial_ubicaciones()')
  assert.ok(h.some((x) => x.operacion === 'ASIGNAR' && x.producto_id === P1 && x.actor_nombre === 'Alma'))
  assert.deepEqual(await productos(), antes, 'ni precio, ni costo, ni stock cambian')
})

test('Admin NO duplica, NO cambia papeles, NO reemplaza principales y NO usa muebles completos', { skip: omitir }, async () => {
  const antes = await asignaciones()
  await assert.rejects(asignarLugar(ADMIN, P1, c1), /YA_TIENE_UBICACION/, 'mismo compartimento')
  await assert.rejects(asignarLugar(ADMIN, P1, c2), /YA_TIENE_UBICACION/, 'otro compartimento: ya tiene ubicación')
  await assert.rejects(asignarLugar(ADMIN, P3, mueble), /COMPARTIMENTO_INVALIDO/, 'mueble completo')
  await assert.rejects(asignarLugar(ADMIN, ARCH, c2), /PRODUCTO_INVALIDO/)
  await assert.rejects(asignarLugar(ADMIN, P3, u('99')), /COMPARTIMENTO_INVALIDO/)
  // Las funciones de edición siguen siendo sólo de KIKEADMIN.
  await assert.rejects(rpc(ADMIN, "public.asignar_producto_ubicacion($1,$2,'SECUNDARIA',null)", [P1, c1]), /SOLO_KIKEADMIN/)
  await assert.rejects(rpc(ADMIN, 'public.quitar_producto_ubicacion($1,$2)', [P1, c1]), /SOLO_KIKEADMIN/)
  await assert.rejects(rpc(ADMIN, 'public.mover_producto_ubicacion($1,$2,$3)', [P1, c1, c2]), /SOLO_KIKEADMIN/)
  await assert.rejects(rpc(ADMIN, 'public.cambiar_estado_ubicacion($1,false)', [c2]), /SOLO_KIKEADMIN/)
  await assert.rejects(rpc(ADMIN, 'public.guardar_ubicacion($1,1,$2::jsonb)', [c2, JSON.stringify({ codigo: 'X', nombre: 'X', tipo: 'COMPARTIMENTO' })]), /SOLO_KIKEADMIN/)
  await assert.rejects(rpc(ADMIN, "public.guardar_alias_producto($1,'x')", [P1]), /SOLO_KIKEADMIN/)
  await assert.rejects(rpc(ADMIN, 'public.vincular_ubicacion_3d($1,null)', [c2]), /SOLO_KIKEADMIN/)
  assert.deepEqual(await asignaciones(), antes, 'nada cambió')
})

test('Vendedor, Admin inactivo y anónimo no asignan; la interna no se puede llamar', { skip: omitir }, async () => {
  const antes = await asignaciones()
  await assert.rejects(asignarLugar(VEND, P3, c2), /SOLO_ADMIN/)
  await assert.rejects(asignarLugar(ADMIN_INACTIVO, P3, c2), /USUARIO_NO_AUTORIZADO/)
  await assert.rejects(asignarLugar(null, P3, c2), /permission denied/)
  await assert.rejects(rpc(ADMIN, 'public._admin_ubicaciones()'), /permission denied/)
  assert.deepEqual(await asignaciones(), antes)
})

test('compartimento inactivo rechazado; principal en ubicación desactivada se respeta (la nueva queda secundaria)', { skip: omitir }, async () => {
  await rpc(KIKE, "public.asignar_producto_ubicacion($1,$2,'PRINCIPAL',null)", [P4, cInactivo])
  await rpc(KIKE, 'public.quitar_producto_ubicacion($1,$2)', [P4, cInactivo]); await rpc(KIKE, "public.asignar_producto_ubicacion($1,$2,'PRINCIPAL',null)", [P4, cInactivo])
  // KIKEADMIN no puede desactivar con productos: se simula el caso histórico desactivando directo.
  await q('update public.ubicaciones set activa = false where id = $1', [cInactivo])
  await assert.rejects(asignarLugar(ADMIN, P3, cInactivo), /COMPARTIMENTO_INVALIDO/)
  assert.deepEqual(await asignarLugar(ADMIN, P4, c2), { ok: true, rol: 'SECUNDARIA' }, 'no se toca la principal existente')
  assert.equal((await uno("select rol from public.ubicaciones_productos where producto_id = $1 and ubicacion_id = $2", [P4, cInactivo])).rol, 'PRINCIPAL')
})

test('rollback: borra sólo las funciones, conserva las asignaciones; repetible', { skip: omitir }, async () => {
  const antes = await asignaciones()
  await db.exec(archivo('fastlook_ubicaciones_asignar_admin_rollback.sql')); await db.exec(archivo('fastlook_ubicaciones_asignar_admin_rollback.sql'))
  assert.equal((await uno("select to_regprocedure('public.asignar_lugar_producto(uuid,uuid)') f")).f, null)
  assert.deepEqual(await asignaciones(), antes)
  await q('update public.ubicaciones set activa = true where id = $1', [cInactivo]) // deshace el caso simulado (la verificación lo marcaría)
  assert.deepEqual(await control('consultas/verificacion_ubicaciones.sql'), [])
})
