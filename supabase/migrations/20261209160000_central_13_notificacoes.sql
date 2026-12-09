-- =====================================================================
-- Central de Atendimento Interno · 13 · Notificação no celular do consultor (Web Push)
-- Data: 09/12/2026 · Pedido: Fabrizzio ("vamo por uma notificação, igual wpp"; o consultor Leonardo:
--   "Faltou a notificação do app / Não notificou aqui").
-- O que muda:
--   * push_inscricoes: cada aparelho que aceitou receber avisos (endpoint + chaves do navegador).
--     Ninguém lê pela API; o app só grava/remove a própria inscrição pelas funções abaixo.
--   * push_config: chaves VAPID do servidor e a URL da Edge Function ca-push. Quem preenche é a
--     própria função na primeira chamada (gera as chaves sozinha; a privada nunca sai do banco/função).
--   * push_enviados: cada aviso sai uma vez só (a função recusa repetir o mesmo evento).
--   * Gatilhos: mensagem do atendente (ou do sistema: transferido, encerrado) e chamado assumido chamam a
--     ca-push por pg_net, depois do commit. Mensagem interna, do próprio consultor ou causada por ele não avisa.
--   * ca_push_chave / ca_push_inscrever / ca_push_remover: usadas pelo app do consultor.
-- Só cria ou substitui. Idempotente. Sem DROP.
-- =====================================================================
set local search_path = central_atendimento, public;

create table if not exists push_inscricoes (
  id             bigint generated always as identity primary key,
  solicitante_id uuid references solicitantes(id) on delete cascade,
  atendente_id   uuid references atendentes(id) on delete cascade,
  endpoint       text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh         text not null check (length(p256dh) between 40 and 200),
  auth           text not null check (length(auth) between 10 and 100),
  aparelho       text,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  ultimo_envio   timestamptz,
  falhas         smallint not null default 0,
  check (num_nonnulls(solicitante_id, atendente_id) = 1)
);
comment on table push_inscricoes is 'Aparelhos que aceitaram notificação (Web Push). Uma linha por navegador/app instalado.';
create index if not exists push_inscricoes_solicitante on push_inscricoes (solicitante_id) where solicitante_id is not null;
alter table push_inscricoes enable row level security;
revoke all on push_inscricoes from anon, authenticated, public;

create table if not exists push_config (
  id            smallint primary key default 1 check (id = 1),
  vapid_publica text,
  vapid_privada text,
  url_funcao    text,
  atualizado_em timestamptz not null default now()
);
comment on table push_config is 'Chaves VAPID e URL da Edge Function ca-push. Preenchida pela própria função. Nunca exposta.';
alter table push_config enable row level security;
revoke all on push_config from anon, authenticated, public;
insert into push_config(id) values (1) on conflict do nothing;

create table if not exists push_enviados (
  chave      text primary key,
  enviado_em timestamptz not null default now()
);
comment on table push_enviados is 'Eventos já notificados (a ca-push não repete). Limpa sozinha depois de 7 dias.';
alter table push_enviados enable row level security;
revoke all on push_enviados from anon, authenticated, public;

-- ---------------------------------------------------------------------
-- Chamada da Edge Function (assíncrona, só depois do commit). Nunca derruba quem gravou.
-- ---------------------------------------------------------------------
create or replace function central_atendimento.push_disparar(p_corpo jsonb) returns void
language plpgsql volatile security definer set search_path = central_atendimento as $$
declare u text;
begin
  select url_funcao into u from push_config where id = 1;
  if u is null then return; end if;
  perform net.http_post(url := u, body := p_corpo, headers := '{"Content-Type": "application/json"}'::jsonb,
                        timeout_milliseconds := 15000);
exception when others then
  raise warning 'push_disparar: %', sqlerrm;
end $$;

-- O próprio consultor do chamado fez a ação? (ex.: enviou o pedido e o sistema respondeu "entrou na fila")
create or replace function central_atendimento.push_foi_o_dono(p_chamado uuid) returns boolean
language sql stable security definer set search_path = central_atendimento as $$
  select exists (select 1 from chamados c join solicitantes s on s.id = c.solicitante_id
                 where c.id = p_chamado and s.email = meu_email());
$$;

create or replace function central_atendimento.tg_push_mensagem() returns trigger
language plpgsql security definer set search_path = central_atendimento as $$
begin
  if new.interna or new.autor not in ('atendente', 'sistema') then return null; end if;
  if push_foi_o_dono(new.chamado_id) then return null; end if;
  if exists (select 1 from chamados where id = new.chamado_id and status = 'bot') then return null; end if;
  perform push_disparar(jsonb_build_object('tipo', 'mensagem', 'id', new.id));
  return null;
end $$;

create or replace function central_atendimento.tg_push_chamado() returns trigger
language plpgsql security definer set search_path = central_atendimento as $$
begin
  if old.status = 'na_fila' and new.status = 'em_atendimento' then
    perform push_disparar(jsonb_build_object('tipo', 'assumido', 'id', new.id));
  end if;
  return null;
end $$;

create or replace trigger tg_mensagens_push after insert on mensagens
  for each row execute function central_atendimento.tg_push_mensagem();
create or replace trigger tg_chamados_push after update of status on chamados
  for each row execute function central_atendimento.tg_push_chamado();

-- ---------------------------------------------------------------------
-- API do app do consultor
-- ---------------------------------------------------------------------
-- Chave pública VAPID (o navegador precisa dela para criar a inscrição). Null = servidor ainda sem push.
create or replace function public.ca_push_chave() returns text
language plpgsql stable security definer set search_path = central_atendimento as $$
declare em text := exige_login();
begin
  return (select vapid_publica from push_config where id = 1 and url_funcao is not null);
end $$;

-- Grava (ou atualiza) a inscrição deste aparelho para a pessoa logada.
create or replace function public.ca_push_inscrever(p_endpoint text, p_p256dh text, p_auth text, p_aparelho text default null)
returns jsonb language plpgsql volatile security definer set search_path = central_atendimento as $$
declare em text := exige_login(); s solicitantes; a atendentes;
begin
  s := meu_solicitante();
  if s.id is null then a := meu_atendente(); end if;
  if s.id is null and a.id is null then raise exception 'Termine o cadastro antes de ativar as notificações.' using errcode = '42501'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or length(p_endpoint) > 1000 then
    raise exception 'Inscrição de notificação inválida.' using errcode = '23514';
  end if;
  insert into push_inscricoes(solicitante_id, atendente_id, endpoint, p256dh, auth, aparelho)
  values (s.id, case when s.id is null then a.id end, p_endpoint, p_p256dh, p_auth, left(p_aparelho, 200))
  on conflict (endpoint) do update set solicitante_id = excluded.solicitante_id, atendente_id = excluded.atendente_id,
    p256dh = excluded.p256dh, auth = excluded.auth, aparelho = excluded.aparelho, atualizado_em = now(), falhas = 0;
  return jsonb_build_object('ok', true);
end $$;

-- Remove a inscrição deste aparelho (ao sair ou desligar). Só a própria.
create or replace function public.ca_push_remover(p_endpoint text) returns integer
language plpgsql volatile security definer set search_path = central_atendimento as $$
declare em text := exige_login(); n int;
begin
  delete from push_inscricoes p where p.endpoint = p_endpoint
    and (p.solicitante_id = (meu_solicitante()).id or p.atendente_id = (meu_atendente()).id);
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function central_atendimento.push_disparar(jsonb) from public, anon, authenticated;
revoke all on function central_atendimento.push_foi_o_dono(uuid) from public, anon, authenticated;
revoke all on function public.ca_push_chave() from public, anon;
revoke all on function public.ca_push_inscrever(text, text, text, text) from public, anon;
revoke all on function public.ca_push_remover(text) from public, anon;
grant execute on function public.ca_push_chave() to authenticated;
grant execute on function public.ca_push_inscrever(text, text, text, text) to authenticated;
grant execute on function public.ca_push_remover(text) to authenticated;
