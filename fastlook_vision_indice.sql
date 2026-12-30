-- FAST LOOK Vision · Fase 4 · índice visual de productos con pgvector.
-- Ejecución MANUAL por el dueño. No modifica tablas existentes ni productos.
-- Reversión: fastlook_vision_indice_rollback.sql.
--
-- DIMENSIÓN DEL VECTOR: por defecto 1024. Elíge según el proveedor que vayas a usar:
--   - Cohere embed-v3 (image): 1024  ← default
--   - Google Vertex multimodalembedding@001: 1408 → cambia vector(1024) a vector(1408)
--   - CLIP ViT-L/14 (Replicate/HF): 768  → cambia vector(1024) a vector(768)
-- Si cambias la dimensión después de indexar, hay que reindexar todo.
--
-- No cambia ventas, precios, stock, codigo ni ubicacion. Solo lectura de productos.imagen_url / imagen_thumbnail_url.
begin;

create extension if not exists vector;

create table if not exists public.vision_indice_productos (
  producto_id uuid primary key references public.productos(id) on delete cascade,
  imagen_hash text not null check (length(imagen_hash) between 8 and 128),
  embedding vector(1024) not null,
  modelo text not null check (length(modelo) between 1 and 80),
  version text not null check (length(version) between 1 and 40),
  dim integer not null check (dim between 64 and 4096),
  indexado_at timestamptz not null default now()
);

-- Índice ANN para búsqueda por similitud coseno. ivfflat requiere ANALYZE para que las listas tengan sentido.
-- 100 listas: razonable hasta ~100k productos; ajustar si escala más.
create index if not exists vision_indice_productos_embedding_idx
  on public.vision_indice_productos using ivfflat (embedding vector_cosine_ops) with (lists = 100);

create index if not exists vision_indice_productos_indexado_idx on public.vision_indice_productos (indexado_at desc);

alter table public.vision_indice_productos enable row level security;

revoke all on table public.vision_indice_productos from public, anon, authenticated;
-- Lectura mínima para que el servidor pueda resolver resultados desde el token del usuario si hiciera falta;
-- la escritura queda sólo para service_role (desde /api/vision/indexar con sesión Admin verificada en server).
grant select on table public.vision_indice_productos to authenticated;

drop policy if exists vision_indice_lectura on public.vision_indice_productos;
create policy vision_indice_lectura on public.vision_indice_productos for select to authenticated using (true);

-- Búsqueda de vecinos visuales. SECURITY DEFINER para no filtrar el vector a través de RLS.
-- Devuelve producto completo + distancia coseno (0 = idéntico, 2 = opuesto).
create or replace function public.buscar_vecinos_visuales(p_embedding vector(1024), p_limite integer)
returns table (
  producto_id uuid, nombre text, codigo text, codigo_barras text,
  precio numeric, costo numeric, stock numeric,
  ubicacion text, proveedor text, tipo text,
  imagen_url text, imagen_thumbnail_url text,
  distancia double precision
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_embedding is null then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: embedding obligatorio.'; end if;
  if p_limite is null or p_limite <= 0 or p_limite > 50 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: limite 1-50.'; end if;
  if auth.uid() is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;

  return query
    select p.id, p.nombre, p.codigo, p.codigo_barras,
      p.precio, p.costo, p.stock, p.ubicacion, p.proveedor, p.tipo,
      p.imagen_url, p.imagen_thumbnail_url,
      (vi.embedding <=> p_embedding)::double precision as distancia
    from public.vision_indice_productos vi
    inner join public.productos p on p.id = vi.producto_id
    where p.archivado is not true
    order by vi.embedding <=> p_embedding asc
    limit p_limite;
end $$;

revoke all on function public.buscar_vecinos_visuales(vector, integer) from public, anon;
grant execute on function public.buscar_vecinos_visuales(vector, integer) to authenticated, service_role;

-- Estado agregado del índice: cuántos productos con foto, cuántos indexados, cuántos pendientes.
create or replace function public.estado_indice_visual()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_total integer; v_con_imagen integer; v_indexados integer; v_ultima timestamptz;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  select count(*) into v_total from public.productos where archivado is not true;
  select count(*) into v_con_imagen from public.productos where archivado is not true and imagen_url is not null and length(imagen_url) > 0;
  select count(*) into v_indexados from public.vision_indice_productos vi
    inner join public.productos p on p.id = vi.producto_id where p.archivado is not true;
  select max(indexado_at) into v_ultima from public.vision_indice_productos;
  return jsonb_build_object(
    'total_productos', v_total,
    'con_imagen', v_con_imagen,
    'indexados', v_indexados,
    'pendientes', greatest(v_con_imagen - v_indexados, 0),
    'ultima_actualizacion', v_ultima
  );
end $$;

revoke all on function public.estado_indice_visual() from public, anon;
grant execute on function public.estado_indice_visual() to authenticated, service_role;

-- Upsert atómico desde /api/vision/indexar; sólo service_role.
create or replace function public.upsert_vision_indice(
  p_producto_id uuid, p_imagen_hash text, p_embedding vector(1024),
  p_modelo text, p_version text, p_dim integer
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_producto_id is null then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: producto_id obligatorio.'; end if;
  if p_imagen_hash is null or length(p_imagen_hash) < 8 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: imagen_hash inválido.'; end if;
  if p_embedding is null then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: embedding obligatorio.'; end if;
  insert into public.vision_indice_productos (producto_id, imagen_hash, embedding, modelo, version, dim)
    values (p_producto_id, p_imagen_hash, p_embedding, btrim(p_modelo), btrim(p_version), p_dim)
    on conflict (producto_id) do update
      set imagen_hash = excluded.imagen_hash,
          embedding = excluded.embedding,
          modelo = excluded.modelo,
          version = excluded.version,
          dim = excluded.dim,
          indexado_at = now();
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.upsert_vision_indice(uuid, text, vector, text, text, integer) from public, anon, authenticated;
grant execute on function public.upsert_vision_indice(uuid, text, vector, text, text, integer) to service_role;

commit;
