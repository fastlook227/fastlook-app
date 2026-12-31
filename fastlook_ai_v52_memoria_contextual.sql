-- FAST LOOK AI V5.2 P3 · Memoria contextual sobre vision_conocimiento_ventas.
-- Ejecución MANUAL. No toca productos, precios, stock, ventas ni ubicaciones.
-- Reversión: fastlook_ai_v52_memoria_contextual_rollback.sql.
--
-- Extiende la tabla ya existente (NO la recrea) con:
--   · fuente       enum lógico (kikeadmin|fabricante|proveedor|externa|hipotesis_ia)
--   · categoria    conocimiento ligado a un tipo/familia en vez de a un producto concreto
--   · archivado    para retirar entradas sin borrarlas
--   · modificado_por para auditoría
-- Y añade:
--   · tabla vision_conocimiento_historial  → cada edición registra la versión previa
--   · RPC obtener_conocimiento_relacionado(p_producto_id) → unifica entradas directas + de la familia

begin;

-- 1. Columnas nuevas (idempotente).
alter table public.vision_conocimiento_ventas
  add column if not exists fuente text not null default 'kikeadmin'
    check (fuente in ('kikeadmin','fabricante','proveedor','externa','hipotesis_ia'));

alter table public.vision_conocimiento_ventas
  add column if not exists categoria text check (length(categoria) <= 120);

alter table public.vision_conocimiento_ventas
  add column if not exists archivado boolean not null default false;

alter table public.vision_conocimiento_ventas
  add column if not exists modificado_por uuid references auth.users(id) on delete set null;

-- Con la nueva columna categoria, el producto puede ser null si es conocimiento de familia.
alter table public.vision_conocimiento_ventas
  alter column producto_id drop not null;

-- Debe tener O producto_id O categoria (nunca ambos nulos). La IA nunca escribe directo:
-- el POST ya valida esto, pero la restricción en la BD es segunda red.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'vision_conocimiento_destino_chk') then
    alter table public.vision_conocimiento_ventas
      add constraint vision_conocimiento_destino_chk
      check (producto_id is not null or categoria is not null);
  end if;
end $$;

create index if not exists vision_conocimiento_categoria_idx
  on public.vision_conocimiento_ventas (categoria, aprobado) where categoria is not null;

-- Actualizar política de lectura para excluir archivados excepto para Admin.
drop policy if exists vision_conocimiento_lectura on public.vision_conocimiento_ventas;
create policy vision_conocimiento_lectura on public.vision_conocimiento_ventas for select to authenticated using (
  (aprobado = true and archivado = false)
  or exists (select 1 from public.usuarios u where u.id = auth.uid() and u.rol = 'Admin' and u.activo = true)
);

-- 2. Historial de revisiones.
create table if not exists public.vision_conocimiento_historial (
  id uuid primary key default gen_random_uuid(),
  entrada_id uuid not null references public.vision_conocimiento_ventas(id) on delete cascade,
  snapshot jsonb not null,
  autor_id uuid references auth.users(id) on delete set null,
  accion text not null check (accion in ('crear','editar','aprobar','archivar','corregir')),
  nota text check (length(nota) <= 500),
  creado_at timestamptz not null default now()
);

create index if not exists vision_conocimiento_historial_entrada_idx
  on public.vision_conocimiento_historial (entrada_id, creado_at desc);

alter table public.vision_conocimiento_historial enable row level security;
revoke all on table public.vision_conocimiento_historial from public, anon, authenticated;
grant select on table public.vision_conocimiento_historial to authenticated;

drop policy if exists vision_conocimiento_historial_lectura on public.vision_conocimiento_historial;
create policy vision_conocimiento_historial_lectura on public.vision_conocimiento_historial
  for select to authenticated using (
    exists (select 1 from public.usuarios u where u.id = auth.uid() and u.rol = 'Admin' and u.activo = true)
  );

-- 3. RPC de recuperación contextual: entradas directas del producto + de su categoría/tipo.
-- El vendedor ve sólo aprobadas no archivadas. La RPC lo aplica por si acaso (SECURITY DEFINER).
create or replace function public.obtener_conocimiento_relacionado(p_producto_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_tipo text;
  v_es_admin boolean := false;
  v_directas jsonb;
  v_categoria jsonb;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  if p_producto_id is null then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: producto_id obligatorio.'; end if;

  select true into v_es_admin from public.usuarios u where u.id = v_actor and u.rol = 'Admin' and u.activo = true;
  v_es_admin := coalesce(v_es_admin, false);

  select p.tipo into v_tipo from public.productos p where p.id = p_producto_id;

  -- Entradas directas al producto.
  select coalesce(jsonb_agg(row_to_jsonb(k) - 'autor_id' - 'modificado_por' order by k.actualizado_at desc), '[]'::jsonb)
    into v_directas
    from (
      select id, titulo, descripcion_venta, beneficios, caracteristicas, compatibilidades,
             preguntas_frecuentes, objeciones, respuestas_recomendadas,
             instrucciones_instalacion, venta_cruzada, advertencias,
             fuente, aprobado, archivado, categoria, producto_id, actualizado_at
        from public.vision_conocimiento_ventas
        where producto_id = p_producto_id
          and (v_es_admin or (aprobado = true and archivado = false))
    ) k;

  -- Entradas por categoría (misma familia); sólo si hay categoría.
  if v_tipo is not null then
    select coalesce(jsonb_agg(row_to_jsonb(k) - 'autor_id' - 'modificado_por' order by k.actualizado_at desc), '[]'::jsonb)
      into v_categoria
      from (
        select id, titulo, descripcion_venta, beneficios, caracteristicas, compatibilidades,
               preguntas_frecuentes, objeciones, respuestas_recomendadas,
               instrucciones_instalacion, venta_cruzada, advertencias,
               fuente, aprobado, archivado, categoria, producto_id, actualizado_at
          from public.vision_conocimiento_ventas
          where producto_id is null
            and categoria = v_tipo
            and (v_es_admin or (aprobado = true and archivado = false))
      ) k;
  else
    v_categoria := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'producto_id', p_producto_id,
    'categoria', v_tipo,
    'directas', coalesce(v_directas, '[]'::jsonb),
    'por_categoria', coalesce(v_categoria, '[]'::jsonb),
    'es_admin', v_es_admin
  );
end $$;

revoke all on function public.obtener_conocimiento_relacionado(uuid) from public, anon;
grant execute on function public.obtener_conocimiento_relacionado(uuid) to authenticated, service_role;

commit;
