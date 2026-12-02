-- FAST LOOK · «Proponer como precio oficial»: durante una venta, quien edita un precio puede proponerlo como precio
-- permanente. La propuesta queda PENDIENTE; sólo un Admin la aprueba o rechaza. Aprobar cambia el precio oficial para
-- ventas NUEVAS (productos.precio o catalogo_productos.precio_venta_override) y deja historial; nunca toca ventas pasadas.
-- Convive con las sugerencias por cuatro tickets (obtener_sugerencias_precio_admin), que no cambian.
-- Ejecución manual; atómica; repetible. Requiere fastlook_venta_flexible_proveedores.sql (historiales y oferta vigente)
-- y fastlook_costos_proveedor_protegidos.sql (costos externos sólo con el permiso del ojo).
-- Verificación: consultas/verificacion_propuestas_precio.sql · Reversión: fastlook_propuestas_precio_rollback.sql
begin;

create table if not exists public.propuestas_precio_oficial (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('inventario', 'externo')),
  articulo_id uuid not null,
  precio_anterior numeric(12,2) not null,
  precio_propuesto numeric(12,2) not null check (precio_propuesto >= 0),
  motivo text not null check (length(motivo) between 3 and 250),
  estado text not null default 'PENDIENTE' check (estado in ('PENDIENTE', 'APROBADA', 'RECHAZADA')),
  solicitado_por uuid not null references public.usuarios(id),
  created_at timestamptz not null default now(),
  revisado_por uuid references public.usuarios(id),
  revisado_at timestamptz,
  nota_revision text check (nota_revision is null or length(nota_revision) <= 250)
);
-- La misma persona no duplica la misma propuesta pendiente (doble clic o reintento).
create unique index if not exists propuestas_precio_pendiente_uidx on public.propuestas_precio_oficial (tipo, articulo_id, precio_propuesto, solicitado_por) where estado = 'PENDIENTE';
create index if not exists propuestas_precio_estado_idx on public.propuestas_precio_oficial (estado, created_at desc);
alter table public.propuestas_precio_oficial enable row level security;
revoke all on table public.propuestas_precio_oficial from public, anon, authenticated;

-- Precio oficial vigente: inventario = productos.precio; externo = precio aprobado o oferta vigente × 1.30 (lo que cobra la venta).
create or replace function public._precio_oficial_actual(p_tipo text, p_articulo_id uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when p_tipo = 'inventario' then (select p.precio from public.productos p where p.id = p_articulo_id and not coalesce(p.archivado, false))
    else (select coalesce(cp.precio_venta_override, (select o.precio_sugerido from public._oferta_vigente_catalogo(cp.id) o))
          from public.catalogo_productos cp where cp.id = p_articulo_id and cp.activo and not cp.ambiguo) end
$$;

create or replace function public.proponer_precio_oficial(p_tipo text, p_articulo_id uuid, p_precio numeric, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_actual numeric; v_motivo text := nullif(btrim(p_motivo), ''); v_id uuid;
begin
  if not exists (select 1 from public.usuarios u where u.id = v_actor and u.activo = true and u.rol in ('Admin', 'Vendedor')) then
    raise exception using errcode = '42501', message = 'ROL_NO_PERMITIDO: Perfil no autorizado.';
  end if;
  if p_tipo is null or p_tipo not in ('inventario', 'externo') or p_articulo_id is null or p_precio is null or p_precio < 0 or p_precio <> round(p_precio, 2)
     or v_motivo is null or length(v_motivo) not between 3 and 250 then
    raise exception using errcode = '22023', message = 'DATOS_INVALIDOS: Indica artículo, precio con máximo dos decimales y un motivo de 3 a 250 caracteres.';
  end if;
  v_actual := public._precio_oficial_actual(p_tipo, p_articulo_id);
  if v_actual is null then raise exception using errcode = 'P0002', message = 'ARTICULO_NO_DISPONIBLE: El artículo no existe, está archivado o no tiene precio vigente.'; end if;
  if v_actual = p_precio then raise exception using errcode = '22023', message = 'SIN_CAMBIO: Ese ya es el precio oficial.'; end if;
  insert into public.propuestas_precio_oficial (tipo, articulo_id, precio_anterior, precio_propuesto, motivo, solicitado_por)
  values (p_tipo, p_articulo_id, v_actual, p_precio, v_motivo, v_actor)
  on conflict (tipo, articulo_id, precio_propuesto, solicitado_por) where estado = 'PENDIENTE' do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.propuestas_precio_oficial
    where tipo = p_tipo and articulo_id = p_articulo_id and precio_propuesto = p_precio and solicitado_por = v_actor and estado = 'PENDIENTE';
    return jsonb_build_object('ok', true, 'id', v_id, 'duplicada', true);
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'duplicada', false, 'precio_anterior', v_actual);
end $$;

create or replace function public.listar_propuestas_precio()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_costos boolean := public._costos_proveedor_expira() is not null; v_resultado jsonb;
begin
  if not exists (select 1 from public.usuarios where id = auth.uid() and activo = true and rol = 'Admin') then
    raise exception using errcode = '42501', message = 'ROL_NO_PERMITIDO: Sólo Admin revisa propuestas de precio.';
  end if;
  select coalesce(jsonb_agg(x order by (x->>'estado') <> 'PENDIENTE', x->>'created_at' desc), '[]'::jsonb) into v_resultado from (
    select jsonb_build_object('id', pp.id, 'tipo', pp.tipo, 'articulo_id', pp.articulo_id, 'codigo', n.codigo, 'nombre', n.nombre, 'proveedor', n.proveedor,
      'precio_anterior', pp.precio_anterior, 'precio_propuesto', pp.precio_propuesto, 'precio_actual', public._precio_oficial_actual(pp.tipo, pp.articulo_id),
      'costo', case when pp.tipo = 'inventario' or v_costos then n.costo end, 'motivo', pp.motivo, 'estado', pp.estado,
      'solicitado_por', s.nombre, 'created_at', pp.created_at, 'revisado_por', r.nombre, 'revisado_at', pp.revisado_at, 'nota_revision', pp.nota_revision) x
    from public.propuestas_precio_oficial pp
    join public.usuarios s on s.id = pp.solicitado_por
    left join public.usuarios r on r.id = pp.revisado_por
    cross join lateral (
      select p.codigo::text codigo, p.nombre::text nombre, null::text proveedor, p.costo::numeric costo from public.productos p where pp.tipo = 'inventario' and p.id = pp.articulo_id
      union all
      select cp.codigo_original, cp.nombre, pr.nombre, (select o.costo_efectivo from public._oferta_vigente_catalogo(cp.id) o)
      from public.catalogo_productos cp join public.catalogo_proveedores pr on pr.id = cp.proveedor_id where pp.tipo = 'externo' and cp.id = pp.articulo_id
    ) n
    where pp.estado = 'PENDIENTE' or pp.revisado_at > now() - interval '30 days'
  ) t;
  return v_resultado;
end $$;

-- Aprobar exige que el precio oficial siga siendo el de la propuesta: si cambió (otra aprobación, regla o edición), no se
-- sobrescribe en silencio; se rechaza con PRECIO_CAMBIO y hay que proponer de nuevo sobre el precio vigente.
create or replace function public.revisar_propuesta_precio(p_id uuid, p_aprobar boolean, p_nota text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_p public.propuestas_precio_oficial%rowtype; v_actual numeric;
begin
  if not exists (select 1 from public.usuarios where id = v_actor and activo = true and rol = 'Admin') then
    raise exception using errcode = '42501', message = 'ROL_NO_PERMITIDO: Sólo Admin aprueba o rechaza precios.';
  end if;
  if p_aprobar is null or length(coalesce(p_nota, '')) > 250 then raise exception using errcode = '22023', message = 'DATOS_INVALIDOS: Decisión requerida y nota de hasta 250 caracteres.'; end if;
  select * into v_p from public.propuestas_precio_oficial where id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROPUESTA_INEXISTENTE: La propuesta no existe.'; end if;
  if v_p.estado <> 'PENDIENTE' then raise exception using errcode = '55000', message = 'PROPUESTA_REVISADA: Ya fue ' || lower(v_p.estado) || '.'; end if;
  if p_aprobar then
    -- Bloquear el artículo serializa esta aprobación con ventas, sugerencias y otras propuestas del mismo artículo.
    if v_p.tipo = 'inventario' then perform 1 from public.productos where id = v_p.articulo_id for update;
    else perform 1 from public.catalogo_productos where id = v_p.articulo_id for update; end if;
    v_actual := public._precio_oficial_actual(v_p.tipo, v_p.articulo_id);
    if v_actual is null or v_actual <> v_p.precio_anterior then
      raise exception using errcode = '55000', message = 'PRECIO_CAMBIO: El precio oficial cambió desde la propuesta; recházala o pide una nueva.';
    end if;
    if v_p.tipo = 'inventario' then
      update public.productos set precio = v_p.precio_propuesto where id = v_p.articulo_id;
      insert into public.historial_precios_productos (producto_id, precio_anterior, precio_nuevo, origen, aprobado_por) values (v_p.articulo_id, v_actual, v_p.precio_propuesto, 'MANUAL', v_actor);
    else
      update public.catalogo_productos set precio_venta_override = v_p.precio_propuesto, updated_at = now() where id = v_p.articulo_id;
      insert into public.historial_precios_catalogo (catalogo_producto_id, precio_anterior, precio_nuevo, aprobado_por) values (v_p.articulo_id, v_actual, v_p.precio_propuesto, v_actor);
    end if;
  end if;
  update public.propuestas_precio_oficial set estado = case when p_aprobar then 'APROBADA' else 'RECHAZADA' end, revisado_por = v_actor, revisado_at = now(), nota_revision = nullif(btrim(p_nota), '')
  where id = p_id;
  return jsonb_build_object('ok', true, 'estado', case when p_aprobar then 'APROBADA' else 'RECHAZADA' end, 'precio_nuevo', case when p_aprobar then v_p.precio_propuesto end);
end $$;

revoke all on function public._precio_oficial_actual(text, uuid) from public, anon, authenticated;
revoke all on function public.proponer_precio_oficial(text, uuid, numeric, text) from public, anon;
revoke all on function public.listar_propuestas_precio() from public, anon;
revoke all on function public.revisar_propuesta_precio(uuid, boolean, text) from public, anon;
grant execute on function public.proponer_precio_oficial(text, uuid, numeric, text) to authenticated;
grant execute on function public.listar_propuestas_precio() to authenticated;
grant execute on function public.revisar_propuesta_precio(uuid, boolean, text) to authenticated;

commit;
