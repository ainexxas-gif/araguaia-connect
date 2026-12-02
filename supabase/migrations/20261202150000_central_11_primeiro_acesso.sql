-- =====================================================================
-- Central de Atendimento Interno · 11 · Primeiro acesso: SSO + cadastro feito pela própria pessoa
-- Data: 02/12/2026 · Pedido: Fabrizzio ("as matrículas estão todas erradas lá";
--   "vamos mudar a autenticação ... ele vai digitar a matrícula, selecionar o cargo e a loja ou regional;
--    quando for administrativo, pode colocar Matriz").
-- O que muda:
--   * public.employees deixa de ser consultada: a matrícula é digitada pela pessoa e fica ligada ao
--     e-mail do login Microsoft (o e-mail vem do token, nunca do front).
--   * solicitantes ganha a coluna cargo (CONSULTOR, GERENTE, FATURISTA, ESTOQUISTA, ADMINISTRATIVO).
--     A coluna antiga funcao fica como estava (só leitura do histórico) para não precisar de DROP.
--   * Loja/regional = equipes_venda (cópia do cadastro comercial). Entra uma linha "Matriz" para o
--     administrativo. ca_unidades() devolve a lista suspensa já sem as duplicatas do cadastro.
--   * Quem já tinha entrado (com a matrícula tirada da base errada) refaz o primeiro acesso:
--     cadastro sem cargo conta como incompleto e pode corrigir a própria matrícula.
--   * ca_primeiro_acesso(matrícula, cargo, unidade) substitui ca_identificar(matrícula), que vira aviso
--     de "recarregue a página" para quem estiver com o app antigo aberto.
-- Sem DROP.
-- =====================================================================
set local search_path = central_atendimento, public;

alter table solicitantes add column if not exists cargo text
  check (cargo is null or cargo in ('CONSULTOR','GERENTE','FATURISTA','ESTOQUISTA','ADMINISTRATIVO'));
comment on column solicitantes.cargo is 'Informado pela própria pessoa no primeiro acesso. Substitui funcao.';
comment on column solicitantes.funcao is 'Legado (até a migração 10). Usar cargo.';
comment on table solicitantes is 'Quem pede atendimento. Cadastro feito pela própria pessoa no 1º acesso: login Microsoft (e-mail) + matrícula, cargo e loja/regional.';

insert into equipes_venda(codigo, descricao, uf, canal, regiao, ativa)
values ('MATRIZ', 'Matriz', 'GO', 'matriz', 'matriz', true)
on conflict (codigo) do nothing;

-- Chave para juntar as duplicatas do cadastro comercial ("LOJA IPORA" = "Loja Iporá", "LOJA/CN COLÍDER" = "Loja Colíder").
create or replace function central_atendimento.chave_unidade(p text) returns text
language sql immutable set search_path = central_atendimento as $$
  select regexp_replace(
           regexp_replace(
             translate(lower(coalesce(p, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'),
             '^(loja(/cn)?|regional|reg\.)\s*', ''),
           '[^a-z0-9]+', '', 'g') $$;

-- Tipo da unidade para a lista suspensa: loja, regional, matriz ou outra (grandes contas, direct, digital…).
create or replace function central_atendimento.tipo_unidade(e central_atendimento.equipes_venda) returns text
language sql immutable set search_path = central_atendimento as $$
  select case
    when e.canal = 'matriz' then 'matriz'
    when e.canal = 'lojas' then 'loja'
    when e.canal in ('presenca_no_campo','pres_campo_hf_pec') and e.descricao ~* '^reg' then 'regional'
    when e.canal in ('nao_atribuido') or e.descricao ~* '^(n[aã]o atribu|redistribui)' then null
    else 'outra' end $$;

-- Nome curto para mostrar: "Loja Iporá" → "Iporá"; "Regional Sorriso" → "Sorriso".
create or replace function central_atendimento.nome_unidade(e central_atendimento.equipes_venda) returns text
language sql immutable set search_path = central_atendimento as $$
  select case when e.descricao = upper(e.descricao) then initcap(x) else x end
  from (select case when tipo_unidade(e) in ('loja','regional')
                    then btrim(regexp_replace(e.descricao, '^(loja(/cn)?|regional)\s*', '', 'i'))
                    else btrim(e.descricao) end as x) t $$;

-- Lista suspensa do primeiro acesso: uma linha por loja/regional (a duplicata com código mais "oficial" vence).
create or replace function public.ca_unidades() returns jsonb
language plpgsql stable security definer set search_path = central_atendimento as $$
begin
  perform exige_login();
  return (
    with base as (
      select e.*, tipo_unidade(e) as tipo, nome_unidade(e) as nome, chave_unidade(e.descricao) as chave
      from equipes_venda e where e.ativa
    ), unica as (
      select distinct on (tipo, chave) id, tipo, nome, uf, codigo
      from base where tipo is not null
      order by tipo, chave,
               (regiao = 'nao_atribuido'),          -- prefere a que está numa regional
               (codigo !~ '^[LV][0-9]'),             -- prefere L../V.. aos códigos E...
               (descricao = upper(descricao)),       -- prefere o nome com acento e caixa certa
               codigo
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'tipo', tipo, 'nome', nome, 'uf', uf, 'codigo', codigo)
                              order by array_position(array['loja','regional','outra','matriz'], tipo), nome), '[]')
    from unica);
end $$;

-- Sessão: devolve cargo e unidade; cadastro sem cargo conta como incompleto.
create or replace function public.ca_sessao() returns jsonb
language plpgsql stable security definer set search_path = central_atendimento as $$
declare em text := exige_login(); s solicitantes; a atendentes;
begin
  s := meu_solicitante(); a := meu_atendente();
  return jsonb_build_object(
    'email', em,
    'nome', coalesce(a.nome, s.nome, nome_de_email(em)),
    'solicitante', case when s.id is null then null else jsonb_build_object(
        'id', s.id, 'matricula', s.matricula, 'nome', s.nome, 'funcao', s.funcao, 'cargo', s.cargo,
        'completo', s.cargo is not null and s.equipe_venda_id is not null,
        'equipe', (select jsonb_build_object('id', e.id, 'codigo', e.codigo, 'descricao', e.descricao,
                                             'nome', nome_unidade(e), 'tipo', tipo_unidade(e), 'uf', e.uf)
                   from equipes_venda e where e.id = s.equipe_venda_id)) end,
    'atendente', case when a.id is null then null else jsonb_build_object(
        'id', a.id, 'nome', a.nome, 'papel', a.papel, 'presenca', a.presenca, 'capacidade', a.capacidade, 'area_id', a.area_id,
        'filas', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'codigo', f.codigo, 'nome', f.nome, 'area_id', f.area_id) order by f.nome), '[]')
                  from fila_atendentes fa join filas f on f.id = fa.fila_id where fa.atendente_id = a.id and fa.ativo and f.ativa)) end,
    'admin', coalesce(a.papel = 'admin', false),
    -- App do consultor: precisa do cadastro completo. Painel: atendente entra sem ele.
    'precisa_identificar', (s.id is null or s.cargo is null or s.equipe_venda_id is null) and a.id is null,
    'precisa_cadastro', s.id is null or s.cargo is null or s.equipe_venda_id is null);
end $$;

-- Primeiro acesso: a pessoa informa matrícula, cargo e loja/regional (administrativo = Matriz).
-- Regras: (1) cadastro já completo → não muda nada por aqui (troca é com a administração);
-- (2) cadastro incompleto do mesmo e-mail → completa e pode corrigir a matrícula;
-- (3) matrícula pré-cadastrada sem e-mail → liga ao login; (4) matrícula de outro login → recusa;
-- (5) senão cria. Nome vem da conta Microsoft (ou do e-mail).
create or replace function public.ca_primeiro_acesso(p_matricula text, p_cargo text, p_unidade integer) returns jsonb
language plpgsql volatile security definer set search_path = central_atendimento as $$
declare em text := exige_login(); m text := btrim(coalesce(p_matricula, '')); cg text := upper(btrim(coalesce(p_cargo, '')));
  s solicitantes; outro solicitantes; u equipes_venda; tipo text; nome_ms text;
begin
  if m !~ '^[0-9]{3,20}$' then
    raise exception 'Informe a sua matrícula (só números, de 3 a 20 dígitos).' using errcode = '23514';
  end if;
  if cg not in ('CONSULTOR','GERENTE','FATURISTA','ESTOQUISTA','ADMINISTRATIVO') then
    raise exception 'Escolha o seu cargo.' using errcode = '23514';
  end if;
  if cg = 'ADMINISTRATIVO' then
    select * into u from equipes_venda where codigo = 'MATRIZ';
  else
    select * into u from equipes_venda where id = p_unidade and ativa;
    tipo := case when u.id is null then null else tipo_unidade(u) end;
    if tipo is null or tipo = 'matriz' then
      raise exception 'Escolha a sua loja ou regional na lista.' using errcode = '23514';
    end if;
  end if;

  select * into s from solicitantes where email = em;
  if s.id is not null and not s.ativo then
    raise exception 'Seu acesso à Central está desativado. Fale com a administração.' using errcode = '42501';
  end if;
  if s.id is not null and s.cargo is not null and s.equipe_venda_id is not null then
    return public.ca_sessao();
  end if;

  select * into outro from solicitantes where matricula = m and (s.id is null or id <> s.id);
  if outro.id is not null and (outro.email is not null or s.id is not null) then
    raise exception 'A matrícula % já está ligada a outra pessoa. Confira o número ou fale com a administração da Central.', m using errcode = '23505';
  end if;
  if outro.id is not null and not outro.ativo then
    raise exception 'Esta matrícula está inativa na Central. Fale com a administração.' using errcode = '42501';
  end if;

  if to_regclass('auth.users') is not null then
    execute 'select nullif(btrim(coalesce(u.raw_user_meta_data->>''full_name'', u.raw_user_meta_data->>''name'')), '''') from auth.users u where u.id = auth.uid()'
      into nome_ms;
  end if;

  if s.id is not null then
    update solicitantes set matricula = m, cargo = cg, equipe_venda_id = u.id,
           identificado_em = now(), atualizado_em = now()
     where id = s.id;
  elsif outro.id is not null then
    update solicitantes set email = em, cargo = cg, equipe_venda_id = u.id,
           identificado_em = now(), atualizado_em = now()
     where id = outro.id;
  else
    insert into solicitantes(matricula, nome, email, cargo, equipe_venda_id, identificado_em)
    values (m, coalesce(nome_ms, nome_de_email(em)), em, cg, u.id, now());
  end if;
  return public.ca_sessao();
end $$;

-- App antigo aberto no celular: pede para recarregar (mesma assinatura, sem DROP).
create or replace function public.ca_identificar(p_matricula text) returns jsonb
language plpgsql volatile security definer set search_path = central_atendimento as $$
begin
  perform exige_login();
  raise exception 'O aplicativo foi atualizado. Feche e abra de novo (ou puxe a tela para baixo) para continuar.' using errcode = '23514';
end $$;

revoke all on function central_atendimento.chave_unidade(text) from public, anon, authenticated;
revoke all on function central_atendimento.tipo_unidade(central_atendimento.equipes_venda) from public, anon, authenticated;
revoke all on function central_atendimento.nome_unidade(central_atendimento.equipes_venda) from public, anon, authenticated;
revoke all on function public.ca_unidades() from public, anon;
revoke all on function public.ca_primeiro_acesso(text, text, integer) from public, anon;
grant execute on function public.ca_unidades() to authenticated;
grant execute on function public.ca_primeiro_acesso(text, text, integer) to authenticated;
