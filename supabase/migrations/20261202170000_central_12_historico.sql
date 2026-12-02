-- =====================================================================
-- Central de Atendimento Interno · 12 · Histórico de atendimentos no painel, com acesso por área
-- Data: 02/12/2026 · Pedido: Fabrizzio ("preciso de uma aba no administrador, com os históricos dos
--   atendimentos ... cada um vai poder ver da sua equipe ... por perfil por dpto, por exemplo Brenda pode
--   ver do Operações Comerciais ... nem todos podem ter acesso a todos").
-- O que muda:
--   * Tabela historico_acesso: quais áreas cada pessoa do painel (atendentes) pode consultar no Histórico.
--     Quem decide é a administração, em Cadastros › Atendentes. Administrador vê todas as áreas.
--   * Supervisores já cadastrados começam vendo a própria área (é o que já viam nos Indicadores).
--     A administração tira ou acrescenta áreas depois.
--   * ca_historico_contexto / ca_historico_buscar / ca_historico_chamado: leitura, sempre filtrada no banco
--     pelas áreas liberadas. Esconder a aba não é a proteção; estas funções são.
--   * anexo_ok passa a liberar a LEITURA dos anexos para quem pode ver o chamado no Histórico.
--   * ca_admin_listar/salvar/remover aceitam historico_acesso (só administração).
-- Só cria ou substitui (create if not exists / create or replace). Idempotente.
-- =====================================================================
set local search_path = central_atendimento, public;

create table if not exists historico_acesso (
  atendente_id  uuid not null references atendentes(id) on delete cascade,
  area_id       smallint not null references areas(id) on delete cascade,
  criado_em     timestamptz not null default now(),
  primary key (atendente_id, area_id)
);
comment on table historico_acesso is 'Áreas que cada pessoa do painel pode consultar na aba Histórico. Administrador vê todas sem precisar de linha aqui.';
alter table historico_acesso enable row level security;
revoke all on historico_acesso from anon, authenticated, public;
create or replace trigger tg_historico_acesso_auditoria after insert or update or delete on historico_acesso
  for each row execute function central_atendimento.tg_auditoria();

-- Ponto de partida: cada supervisor ativo vê a própria área.
insert into historico_acesso(atendente_id, area_id)
select a.id, a.area_id from atendentes a where a.ativo and a.papel = 'supervisor' and a.area_id is not null
on conflict do nothing;

-- Índice para a busca por período (ordem mais recente primeiro).
create index if not exists chamados_area_criado on chamados (area_id, criado_em desc);

-- Áreas que a pessoa logada pode consultar no Histórico.
create or replace function central_atendimento.areas_historico() returns smallint[]
language sql stable security definer set search_path = central_atendimento as $$
  select case
    when eh_admin() then (select coalesce(array_agg(id order by id), '{}') from areas)
    else (select coalesce(array_agg(h.area_id order by h.area_id), '{}')
          from historico_acesso h join atendentes a on a.id = h.atendente_id
          where a.email = meu_email() and a.ativo) end;
$$;

create or replace function central_atendimento.ve_historico(p_chamado uuid) returns boolean
language sql stable security definer set search_path = central_atendimento as $$
  select exists (select 1 from chamados c where c.id = p_chamado and c.status <> 'bot'
                 and c.area_id = any(central_atendimento.areas_historico()));
$$;

-- Texto sem acento e em minúsculas, para a busca.
create or replace function central_atendimento.sem_acento(p text) returns text
language sql immutable set search_path = central_atendimento as $$
  select translate(lower(coalesce(p, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc');
$$;

-- 1) O que a pessoa pode ver (a tela usa para mostrar a aba e o aviso "Você vê: ...").
create or replace function public.ca_historico_contexto() returns jsonb
language plpgsql stable security definer set search_path = central_atendimento as $$
declare em text := exige_login(); a atendentes; ar smallint[];
begin
  a := meu_atendente();
  if a.id is null then raise exception 'Você não está cadastrado no painel.' using errcode = '42501'; end if;
  ar := areas_historico();
  return jsonb_build_object(
    'todas', eh_admin(),
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome) order by x.ordem, x.nome), '[]')
              from areas x where x.id = any(ar)));
end $$;

-- 2) Busca no histórico. Sempre limitada às áreas liberadas; filtros opcionais.
--    p_status: 'encerrado' | 'desistiu' | 'andamento' (na fila, em atendimento, aguardando) | null (todos)
--    p_nota:   'boa' (9-10) | 'media' (7-8) | 'baixa' (0-6) | 'sem' | null
--    p_busca:  protocolo, nome ou matrícula do consultor, nº do documento, ou palavra da conversa.
--    Devolve {total, resumo, itens[]}; itens em ordem do mais recente, paginados (máx. 200 por vez).
create or replace function public.ca_historico_buscar(
  p_de date, p_ate date, p_areas smallint[] default null, p_assunto smallint default null,
  p_atendente uuid default null, p_status text default null, p_resultado text default null,
  p_nota text default null, p_busca text default null, p_limite integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = central_atendimento as $$
declare em text := exige_login(); a atendentes; ok smallint[]; ar smallint[]; b text; r jsonb;
begin
  a := meu_atendente();
  if a.id is null then raise exception 'Você não está cadastrado no painel.' using errcode = '42501'; end if;
  ok := areas_historico();
  if cardinality(ok) = 0 then
    raise exception 'Você ainda não tem acesso ao histórico de nenhuma área. Peça à administração da Central.' using errcode = '42501';
  end if;
  if p_de is null or p_ate is null or p_ate < p_de then raise exception 'Escolha um período válido.' using errcode = '23514'; end if;
  if p_ate - p_de > 400 then raise exception 'Escolha um período de até 400 dias.' using errcode = '23514'; end if;
  if p_status is not null and p_status not in ('encerrado','desistiu','andamento') then raise exception 'Situação inválida.' using errcode = '23514'; end if;
  if p_nota is not null and p_nota not in ('boa','media','baixa','sem') then raise exception 'Faixa de nota inválida.' using errcode = '23514'; end if;
  -- área pedida fora das liberadas é simplesmente ignorada (não amplia o acesso)
  ar := case when p_areas is null or cardinality(p_areas) = 0 then ok
             else array(select x from unnest(p_areas) x where x = any(ok)) end;
  b := nullif(sem_acento(btrim(coalesce(p_busca, ''))), '');

  with base as (
    select c.*, av.nota, av.comentario
    from chamados c
    join solicitantes so on so.id = c.solicitante_id
    left join avaliacoes av on av.chamado_id = c.id
    where c.status <> 'bot'
      and c.area_id = any(ar)
      and (c.criado_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
      and (p_assunto is null or c.assunto_id = p_assunto)
      and (p_atendente is null or c.atendente_id = p_atendente
           or exists (select 1 from chamado_eventos e where e.chamado_id = c.id
                      and p_atendente in (e.para_atendente_id, e.de_atendente_id)))
      and (p_status is null
           or (p_status = 'encerrado' and c.status = 'encerrado')
           or (p_status = 'desistiu' and c.status = 'desistiu')
           or (p_status = 'andamento' and c.status in ('na_fila','em_atendimento','aguardando_solicitante')))
      and (p_resultado is null or c.resultado::text = p_resultado)
      and (p_nota is null
           or (p_nota = 'boa' and av.nota >= 9) or (p_nota = 'media' and av.nota between 7 and 8)
           or (p_nota = 'baixa' and av.nota <= 6) or (p_nota = 'sem' and av.nota is null))
      and (b is null
           or sem_acento(c.protocolo) like '%' || b || '%'
           or sem_acento(so.nome) like '%' || b || '%'
           or so.matricula = btrim(p_busca)
           or sem_acento(c.documento_numero) like '%' || b || '%'
           or sem_acento(c.resumo) like '%' || b || '%'
           or exists (select 1 from mensagens m where m.chamado_id = c.id and sem_acento(m.conteudo) like '%' || b || '%'))
  ), pagina as (
    select * from base order by criado_em desc, id
    limit least(greatest(coalesce(p_limite, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from base),
    'resumo', (select jsonb_build_object(
        'encerrados', count(*) filter (where status = 'encerrado'),
        'desistencias', count(*) filter (where status = 'desistiu'),
        'andamento', count(*) filter (where status in ('na_fila','em_atendimento','aguardando_solicitante')),
        'resolvidos', count(*) filter (where resultado in ('resolvido','resolvido_parcial')),
        'notas', count(nota), 'nota_media', round(avg(nota), 1),
        'atendimento_med_seg', percentile_cont(0.5) within group (order by atendimento_seg),
        'espera_med_seg', percentile_cont(0.5) within group (order by espera_seg)) from base),
    'itens', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'protocolo', p.protocolo, 'status', p.status,
        'area_id', p.area_id, 'area', ar2.nome, 'assunto_id', p.assunto_id, 'assunto', s.nome,
        'solicitante', so.nome, 'matricula', so.matricula,
        'equipe', (select coalesce(nome_unidade(e), e.codigo) from equipes_venda e where e.id = p.equipe_venda_id),
        'atendente', at.nome, 'criado_em', p.criado_em, 'encerrado_em', coalesce(p.encerrado_em, p.desistencia_em),
        'espera_seg', p.espera_seg, 'atendimento_seg', p.atendimento_seg,
        'resultado', p.resultado, 'documento_tipo', p.documento_tipo, 'documento_numero', p.documento_numero,
        'nota', p.nota, 'comentario', p.comentario, 'qtd_transferencias', p.qtd_transferencias,
        'mensagens', (select count(*) from mensagens m where m.chamado_id = p.id and m.autor in ('solicitante','atendente') and not m.interna))
        order by p.criado_em desc, p.id), '[]')
      from pagina p
      join areas ar2 on ar2.id = p.area_id
      join assuntos s on s.id = p.assunto_id
      join solicitantes so on so.id = p.solicitante_id
      left join atendentes at on at.id = p.atendente_id))
  into r;
  return r;
end $$;

-- 3) Chamado completo para leitura no Histórico (conversa, notas internas, linha do tempo, avaliação).
--    Só leitura: nenhuma ação sai daqui. "Outros atendimentos" do consultor também respeitam as áreas liberadas.
create or replace function public.ca_historico_chamado(p_chamado uuid) returns jsonb
language plpgsql stable security definer set search_path = central_atendimento as $$
declare em text := exige_login(); a atendentes; c chamados; ok smallint[];
begin
  a := meu_atendente();
  if a.id is null then
    raise exception 'Você não está cadastrado no painel.' using errcode = '42501';
  end if;
  ok := areas_historico();
  select * into c from chamados where id = p_chamado;
  if c.id is null or c.status = 'bot' or not (c.area_id = any(ok)) then
    raise exception 'Atendimento não encontrado ou fora das áreas que você pode ver.' using errcode = '42501';
  end if;
  return chamado_json(c.id) || jsonb_build_object(
    'desistencia_em', c.desistencia_em, 'desistencia_etapa', c.desistencia_etapa, 'desistencia_motivo', c.desistencia_motivo,
    'mensagens', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'autor', m.autor, 'atendente', (select x.nome from atendentes x where x.id = m.atendente_id),
        'conteudo', m.conteudo, 'tipo', m.tipo, 'anexo_path', m.anexo_path, 'anexo_nome', m.anexo_nome, 'anexo_mime', m.anexo_mime,
        'segundos', (m.metadados->>'segundos')::int,
        'interna', m.interna, 'criada_em', m.criada_em, 'lida_em', m.lida_em) order by m.id), '[]')
      from mensagens m where m.chamado_id = c.id),
    'eventos', (select coalesce(jsonb_agg(jsonb_build_object(
        'tipo', e.tipo, 'motivo', e.motivo, 'criado_em', e.criado_em,
        'de_fila', (select nome from filas where id = e.de_fila_id), 'para_fila', (select nome from filas where id = e.para_fila_id),
        'de_atendente', (select nome from atendentes where id = e.de_atendente_id),
        'para_atendente', (select nome from atendentes where id = e.para_atendente_id)) order by e.id), '[]')
      from chamado_eventos e where e.chamado_id = c.id),
    'outros', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', h.id, 'protocolo', h.protocolo, 'assunto', (select nome from assuntos where id = h.assunto_id),
        'status', h.status, 'resultado', h.resultado, 'criado_em', h.criado_em, 'documento_numero', h.documento_numero) order by h.criado_em desc), '[]')
      from (select * from chamados where solicitante_id = c.solicitante_id and id <> c.id and status <> 'bot'
              and area_id = any(ok) order by criado_em desc limit 30) h));
end $$;

-- 4) Anexos: quem vê o chamado no Histórico pode abrir (nunca enviar) os arquivos dele.
create or replace function central_atendimento.anexo_ok(p_nome text, p_escrever boolean) returns boolean
language plpgsql stable security definer set search_path = central_atendimento as $$
declare cid uuid; st status_chamado;
begin
  if p_nome !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$' then return false; end if;
  cid := split_part(p_nome, '/', 1)::uuid;
  if p_escrever then
    if not pode_ver_chamado(cid) then return false; end if;
    select status into st from chamados where id = cid;
    return st in ('bot','na_fila','em_atendimento','aguardando_solicitante');
  end if;
  return pode_ver_chamado(cid) or ve_historico(cid);
end $$;

-- 5) Cadastro do acesso pela administração (mesmas funções genéricas dos outros cadastros).
create or replace function central_atendimento.entidade_ok(p text) returns boolean
language sql immutable set search_path = central_atendimento as $$
  select p in ('areas','equipes_venda','solicitantes','atendentes','filas','fila_atendentes','horarios','feriados','assuntos','respostas_rapidas','config','historico_acesso');
$$;

create or replace function public.ca_admin_remover(p_entidade text, p_chave jsonb) returns integer
language plpgsql volatile security definer set search_path = central_atendimento as $$
declare n int;
begin
  perform exige_admin();
  if p_entidade = 'fila_atendentes' then
    delete from fila_atendentes where fila_id = (p_chave->>'fila_id')::smallint and atendente_id = (p_chave->>'atendente_id')::uuid;
  elsif p_entidade = 'historico_acesso' then
    delete from historico_acesso where area_id = (p_chave->>'area_id')::smallint and atendente_id = (p_chave->>'atendente_id')::uuid;
  elsif p_entidade = 'horarios' then delete from horarios where id = (p_chave->>'id')::int;
  elsif p_entidade = 'feriados' then delete from feriados where id = (p_chave->>'id')::int;
  elsif p_entidade = 'respostas_rapidas' then delete from respostas_rapidas where id = (p_chave->>'id')::int;
  else raise exception 'Este cadastro não se apaga; marque como inativo.' using errcode = '23514';
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

-- Permissões: internas fechadas; públicas só para quem está logado.
revoke all on function central_atendimento.areas_historico() from public, anon, authenticated;
revoke all on function central_atendimento.sem_acento(text) from public, anon, authenticated;
revoke all on function central_atendimento.entidade_ok(text) from public, anon, authenticated;
-- ve_historico é chamada pela política do Storage (via anexo_ok, security definer): não precisa de grant.
revoke all on function central_atendimento.ve_historico(uuid) from public, anon, authenticated;
revoke all on function central_atendimento.anexo_ok(text, boolean) from public, anon;
grant execute on function central_atendimento.anexo_ok(text, boolean) to authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('ca_historico_contexto','ca_historico_buscar','ca_historico_chamado','ca_admin_remover') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
