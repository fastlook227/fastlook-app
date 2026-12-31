-- FAST LOOK AI V5.2 P3 · rollback de memoria contextual.
-- No toca productos ni usuarios. Las columnas añadidas se eliminan; la tabla original queda intacta.
begin;

drop function if exists public.obtener_conocimiento_relacionado(uuid);

drop policy if exists vision_conocimiento_historial_lectura on public.vision_conocimiento_historial;
drop index if exists public.vision_conocimiento_historial_entrada_idx;
drop table if exists public.vision_conocimiento_historial;

drop policy if exists vision_conocimiento_lectura on public.vision_conocimiento_ventas;
-- Restaurar la política original (sin archivado).
create policy vision_conocimiento_lectura on public.vision_conocimiento_ventas for select to authenticated using (
  aprobado = true
  or exists (select 1 from public.usuarios u where u.id = auth.uid() and u.rol = 'Admin' and u.activo = true)
);

drop index if exists public.vision_conocimiento_categoria_idx;

alter table public.vision_conocimiento_ventas drop constraint if exists vision_conocimiento_destino_chk;
alter table public.vision_conocimiento_ventas alter column producto_id set not null;
alter table public.vision_conocimiento_ventas drop column if exists modificado_por;
alter table public.vision_conocimiento_ventas drop column if exists archivado;
alter table public.vision_conocimiento_ventas drop column if exists categoria;
alter table public.vision_conocimiento_ventas drop column if exists fuente;

commit;
