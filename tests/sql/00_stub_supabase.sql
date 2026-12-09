-- Stub mínimo do Supabase para testar as migrações num Postgres local.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create schema if not exists extensions;
create or replace function auth.jwt() returns jsonb language sql stable as
$$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create or replace function auth.uid() returns uuid language sql stable as
$$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
grant usage on schema auth to anon, authenticated;
create table if not exists public.employees(employee_id text primary key, first_name text, last_name text, email text, updated_at timestamptz);
create table if not exists public.sales_team_mappings(id serial primary key, equipe_vendas text, descr_equipe text, uf text, canal_vendas text, regiao_equipe text, vigente boolean);
insert into public.employees values ('10001','Fulano','Teste','fulano.teste@araguaia.com.br',now()),('10002','Ciclana','Silva','ciclana.silva@araguaia.com.br',now()) on conflict do nothing;
insert into public.sales_team_mappings(equipe_vendas,descr_equipe,uf,canal_vendas,regiao_equipe,vigente) values ('E01','Equipe Rio Verde','GO','Revenda','Centro',true),('E02','Equipe Antiga','MT','Revenda','Norte',false),
  ('L71','Loja Araguaína','TO','lojas','lojas_to_pa',true),('E038','Loja Araguaína','TO','lojas','nao_atribuido',true),('E071','LOJA IPORA','GO','lojas','nao_atribuido',true),('L77','Loja Iporá','GO','lojas','lojas_go_oe',true),
  ('V08','Regional Sorriso','MT','presenca_no_campo','regional_br_163',true),('V09','Redistribuição','GO','presenca_no_campo','regional_anapolis',true),('V64','Não atribuído','GO','nao_atribuido','nao_atribuido',true);
do $$ begin if not exists (select 1 from pg_publication where pubname='supabase_realtime') then create publication supabase_realtime; end if; end $$;
-- Storage (migrações 8 e 10)
create schema if not exists storage;
create table if not exists storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
-- pg_net (migração 13): fila de chamadas HTTP, igual ao formato real (body em bytea). Só local.
do $$ begin
  if not exists (select 1 from pg_namespace where nspname = 'net') then
    create schema net;
    create table net.http_request_queue(id bigserial primary key, method text, url text, headers jsonb, body bytea, timeout_milliseconds int);
    create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
      returns bigint language sql as $f$
      insert into net.http_request_queue(method, url, headers, body, timeout_milliseconds)
      values ('POST', url, headers, convert_to(body::text, 'utf8'), timeout_milliseconds) returning id $f$;
  end if;
end $$;
