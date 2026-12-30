-- Rollback FAST LOOK AI V5.
begin;

drop function if exists public.contar_tareas_pendientes_propias();

drop policy if exists vision_tareas_lectura on public.vision_tareas_empleados;
drop index if exists public.vision_tareas_creador_idx;
drop index if exists public.vision_tareas_responsable_idx;
drop table if exists public.vision_tareas_empleados;

drop type if exists public.tarea_empleado_prioridad;
drop type if exists public.tarea_empleado_estado;

drop policy if exists vision_conocimiento_lectura on public.vision_conocimiento_ventas;
drop index if exists public.vision_conocimiento_actualizado_idx;
drop index if exists public.vision_conocimiento_producto_idx;
drop table if exists public.vision_conocimiento_ventas;

commit;
