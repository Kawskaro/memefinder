create extension if not exists vector with schema extensions;

create table public.memes (
  id bigint primary key generated always as identity,
  image_path text not null,
  ocr_text text,
  description text,
  situations_es text[] not null default '{}',
  situations_en text,
  embedding extensions.vector(384),
  created_at timestamptz not null default now()
);

alter table public.memes enable row level security;
create policy "memes are publicly readable" on public.memes for select to anon, authenticated using (true);

create index memes_embedding_idx on public.memes using hnsw (embedding extensions.vector_ip_ops);

create or replace function public.match_memes(query_embedding extensions.vector(384), match_count int default 6)
returns table (id bigint, image_path text, ocr_text text, description text, situations_es text[], similarity float)
language sql stable
set search_path = public, extensions
as $$
  select m.id, m.image_path, m.ocr_text, m.description, m.situations_es,
         -(m.embedding <#> query_embedding) as similarity
  from public.memes m
  where m.embedding is not null
  order by m.embedding <#> query_embedding
  limit match_count;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('memes', 'memes', true, 5242880, array['image/jpeg','image/png','image/webp','image/gif']);

create policy "anyone can upload memes" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'memes');
