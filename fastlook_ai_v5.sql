-- FAST LOOK AI V5 · migración preparada (NO ejecutar sin autorización).
-- Añade dos tablas operativas:
--   1. vision_conocimiento_ventas: lo que el dueño enseña a la IA sobre cada producto.
--   2. vision_tareas_empleados:    tareas asignadas a un vendedor sobre un producto/ubicación.
-- Nada de precios, stock, inventario, auth.users ni ventas se toca.
--
-- Reversión: fastlook_ai_v5_rollback.sql.
begin;

-- ---------------------------------------------------------------------------
-- 1. Conocimiento de ventas
-- ---------------------------------------------------------------------------
create table if not exists public.vision_conocimiento_ventas (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid not null references public.productos(id) on delete cascade,
  titulo text not null check (length(titulo) between 1 and 160),
  descripcion_venta text check (length(descripcion_venta) <= 4000),
  beneficios text check (length(beneficios) <= 2000),
  caracteristicas text check (length(caracteristicas) <= 2000),
  compatibilidades text check (length(compatibilidades) <= 2000),
  preguntas_frecuentes text check (length(preguntas_frecuentes) <= 4000),
  objeciones text check (length(objeciones) <= 2000),
  respuestas_recomendadas text check (length(respuestas_recomendadas) <= 4000),
  instrucciones_instalacion text check (length(instrucciones_instalacion) <= 4000),
  venta_cruzada text check (length(venta_cruzada) <= 2000),
  advertencias text check (length(advertencias) <= 2000),
  aprobado boolean not null default false,
  autor_id uuid references auth.users(id) on delete set null,
  creado_at timestamptz not null default now(),
  actualizado_at timestamptz not null default now()
);

create index if not exists vision_conocimiento_producto_idx on public.vision_conocimiento_ventas (producto_id, aprobado);
create index if not exists vision_conocimiento_actualizado_idx on public.vision_conocimiento_ventas (actualizado_at desc);

alter table public.vision_conocimiento_ventas enable row level security;

revoke all on table public.vision_conocimiento_ventas from public, anon;
grant select on table public.vision_conocimiento_ventas to authenticated;

-- Lectura: cualquier usuario autenticado puede ver sólo lo APROBADO. El dueño (role Admin en usuarios) ve todo, inclusive borradores.
drop policy if exists vision_conocimiento_lectura on public.vision_conocimiento_ventas;
create policy vision_conocimiento_lectura on public.vision_conocimiento_ventas for select to authenticated using (
  aprobado = true
  or exists (select 1 from public.usuarios u where u.id = auth.uid() and u.rol = 'Admin' and u.activo = true)
);

-- Escritura sólo service_role (la API server-side valida que el usuario sea Admin antes de llamar).
-- Ningún authenticated puede insertar/update/delete directamente desde el navegador.
revoke insert, update, delete on table public.vision_conocimiento_ventas from authenticated;

-- ---------------------------------------------------------------------------
-- 2. Tareas a empleados
-- ---------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_type where typname = 'tarea_empleado_estado') then
    create type public.tarea_empleado_estado as enum ('pendiente', 'en_curso', 'completada', 'cancelada');
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_type where typname = 'tarea_empleado_prioridad') then
    create type public.tarea_empleado_prioridad as enum ('baja', 'normal', 'alta');
  end if;
end $$;

create table if not exists public.vision_tareas_empleados (
  id uuid primary key default gen_random_uuid(),
  responsable_id uuid not null references auth.users(id) on delete cascade,
  creador_id uuid not null references auth.users(id) on delete set null,
  producto_id uuid references public.productos(id) on delete set null,
  ubicacion text check (length(ubicacion) between 1 and 160),
  descripcion text not null check (length(descripcion) between 1 and 800),
  prioridad public.tarea_empleado_prioridad not null default 'normal',
  fecha_limite date,
  estado public.tarea_empleado_estado not null default 'pendiente',
  observaciones text check (length(observaciones) <= 2000),
  evidencia_url text check (length(evidencia_url) <= 500),
  creada_at timestamptz not null default now(),
  actualizada_at timestamptz not null default now(),
  completada_at timestamptz
);

create index if not exists vision_tareas_responsable_idx on public.vision_tareas_empleados (responsable_id, estado, creada_at desc);
create index if not exists vision_tareas_creador_idx on public.vision_tareas_empleados (creador_id, creada_at desc);

alter table public.vision_tareas_empleados enable row level security;

revoke all on table public.vision_tareas_empleados from public, anon;
grant select on table public.vision_tareas_empleados to authenticated;

-- Lectura: el responsable, el creador, o un Admin.
drop policy if exists vision_tareas_lectura on public.vision_tareas_empleados;
create policy vision_tareas_lectura on public.vision_tareas_empleados for select to authenticated using (
  responsable_id = auth.uid() or creador_id = auth.uid()
  or exists (select 1 from public.usuarios u where u.id = auth.uid() and u.rol = 'Admin' and u.activo = true)
);

-- Escritura (insert/update/delete) sólo service_role. La API server-side valida rol y crea/actualiza.
-- Esto evita que un vendedor comprometido pueda darse tareas o cambiar de responsable desde su navegador.
revoke insert, update, delete on table public.vision_tareas_empleados from authenticated;

-- ---------------------------------------------------------------------------
-- RPC de ayuda: contar tareas pendientes propias (segura, sólo lee las propias del responsable).
-- ---------------------------------------------------------------------------
create or replace function public.contar_tareas_pendientes_propias()
returns integer language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_cuenta integer := 0;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  select count(*) into v_cuenta from public.vision_tareas_empleados
    where responsable_id = v_actor and estado in ('pendiente', 'en_curso');
  return v_cuenta;
end $$;

revoke all on function public.contar_tareas_pendientes_propias() from public, anon;
grant execute on function public.contar_tareas_pendientes_propias() to authenticated, service_role;

commit;
