-- FAST LOOK Vision V5.2 · Fase 2-3 · índice SEMÁNTICO DE TEXTO con pgvector.
-- Ejecución MANUAL por el dueño. No modifica productos ni inventario.
-- Reversión: fastlook_vision_indice_texto_rollback.sql.
--
-- DIMENSIÓN DEL VECTOR: 1536. OpenAI text-embedding-3-small.
-- Si cambias de proveedor (Cohere embed-v4.0 = 1024, Vertex text-embedding-005 = 768),
-- debes ajustar vector(1536) ANTES de aplicar, y reindexar todo.
--
-- Pool distinto al índice visual (vision_indice_productos): aquí el embedding viene del TEXTO
-- del producto (nombre + código + tipo + proveedor). Un cambio de nombre invalida la fila.
begin;

create extension if not exists vector;

create table if not exists public.vision_indice_texto_productos (
  producto_id uuid primary key references public.productos(id) on delete cascade,
  texto_hash text not null check (length(texto_hash) between 8 and 128),
  embedding vector(1536) not null,
  modelo text not null check (length(modelo) between 1 and 80),
  version text not null check (length(version) between 1 and 40),
  dim integer not null check (dim between 64 and 4096),
  indexado_at timestamptz not null default now()
);

create index if not exists vision_indice_texto_embedding_idx
  on public.vision_indice_texto_productos using ivfflat (embedding vector_cosine_ops) with (lists = 100);

create index if not exists vision_indice_texto_indexado_idx
  on public.vision_indice_texto_productos (indexado_at desc);

alter table public.vision_indice_texto_productos enable row level security;

revoke all on table public.vision_indice_texto_productos from public, anon, authenticated;
grant select on table public.vision_indice_texto_productos to authenticated;

drop policy if exists vision_indice_texto_lectura on public.vision_indice_texto_productos;
create policy vision_indice_texto_lectura on public.vision_indice_texto_productos for select to authenticated using (true);

-- Búsqueda semántica. SECURITY DEFINER para no filtrar el vector a través de RLS.
create or replace function public.buscar_vecinos_texto(p_embedding vector(1536), p_limite integer)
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
    from public.vision_indice_texto_productos vi
    inner join public.productos p on p.id = vi.producto_id
    where p.archivado is not true
    order by vi.embedding <=> p_embedding asc
    limit p_limite;
end $$;

revoke all on function public.buscar_vecinos_texto(vector, integer) from public, anon;
grant execute on function public.buscar_vecinos_texto(vector, integer) to authenticated, service_role;

create or replace function public.estado_indice_texto()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_total integer; v_indexados integer; v_ultima timestamptz;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  select count(*) into v_total from public.productos where archivado is not true;
  select count(*) into v_indexados from public.vision_indice_texto_productos vi
    inner join public.productos p on p.id = vi.producto_id where p.archivado is not true;
  select max(indexado_at) into v_ultima from public.vision_indice_texto_productos;
  return jsonb_build_object(
    'total_productos', v_total,
    'indexados', v_indexados,
    'pendientes', greatest(v_total - v_indexados, 0),
    'ultima_actualizacion', v_ultima
  );
end $$;

revoke all on function public.estado_indice_texto() from public, anon;
grant execute on function public.estado_indice_texto() to authenticated, service_role;

create or replace function public.upsert_vision_indice_texto(
  p_producto_id uuid, p_texto_hash text, p_embedding vector(1536),
  p_modelo text, p_version text, p_dim integer
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_producto_id is null then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: producto_id obligatorio.'; end if;
  if p_texto_hash is null or length(p_texto_hash) < 8 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: texto_hash inválido.'; end if;
  if p_embedding is null then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: embedding obligatorio.'; end if;
  insert into public.vision_indice_texto_productos (producto_id, texto_hash, embedding, modelo, version, dim)
    values (p_producto_id, p_texto_hash, p_embedding, btrim(p_modelo), btrim(p_version), p_dim)
    on conflict (producto_id) do update
      set texto_hash = excluded.texto_hash,
          embedding = excluded.embedding,
          modelo = excluded.modelo,
          version = excluded.version,
          dim = excluded.dim,
          indexado_at = now();
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.upsert_vision_indice_texto(uuid, text, vector, text, text, integer) from public, anon, authenticated;
grant execute on function public.upsert_vision_indice_texto(uuid, text, vector, text, text, integer) to service_role;

commit;
