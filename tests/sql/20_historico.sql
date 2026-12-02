-- Histórico de atendimentos (migração 12): quem vê o quê. Roda num bloco que termina em erro: nada fica gravado.
-- Uso local: depois de 00_stub_supabase.sql e das migrações, psql -f tests/sql/20_historico.sql
create or replace function pg_temp.como(p_email text, p_oauth boolean default true) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object(
    'sub', md5(p_email)::uuid, 'email', p_email,
    'amr', case when p_oauth then json_build_array(json_build_object('method','oauth')) else json_build_array(json_build_object('method','password')) end)::text, true);
end $$;
create or replace function pg_temp.root() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;

do $$
declare r text := ''; j jsonb; n int; ok boolean;
  a_pi smallint; a_oc smallint; a_sac smallint; f_pi smallint; f_oc smallint; s_pi smallint; s_oc smallint;
  adm uuid; brenda uuid; ana uuid; sup uuid; sol uuid; c_pi uuid; c_oc uuid; c_oc2 uuid;
begin
  perform pg_temp.root();
  select id into a_pi from central_atendimento.areas where codigo = 'PI';
  select id into a_oc from central_atendimento.areas where codigo = 'OC';
  select id into a_sac from central_atendimento.areas where codigo = 'SAC';
  select id, fila_id into s_pi, f_pi from central_atendimento.assuntos where area_id = a_pi order by id limit 1;
  select id, fila_id into s_oc, f_oc from central_atendimento.assuntos where area_id = a_oc order by id limit 1;
  insert into central_atendimento.atendentes(email, nome, papel) values ('admin.geral@araguaia.com.br', 'Admin Geral', 'admin') returning id into adm;
  insert into central_atendimento.atendentes(email, nome, area_id, papel) values ('brenda.oc@araguaia.com.br', 'Brenda OC', a_oc, 'atendente') returning id into brenda;
  insert into central_atendimento.atendentes(email, nome, area_id, papel) values ('ana.pi@araguaia.com.br', 'Ana PI', a_pi, 'atendente') returning id into ana;
  insert into central_atendimento.atendentes(email, nome, area_id, papel) values ('sup.sac@araguaia.com.br', 'Sup SAC', a_sac, 'supervisor') returning id into sup;
  insert into central_atendimento.solicitantes(matricula, nome, email, cargo) values ('77001', 'Consultor Histórico', 'consultor.hist@araguaia.com.br', 'CONSULTOR') returning id into sol;
  insert into central_atendimento.chamados(protocolo, solicitante_id, area_id, assunto_id, fila_id, status, atendente_id,
      entrou_fila_em, assumido_em, encerrado_em, resultado, documento_tipo, documento_numero)
    values ('2612-90001', sol, a_pi, s_pi, f_pi, 'encerrado', ana, now() - interval '50 min', now() - interval '45 min', now() - interval '30 min', 'resolvido', 'OV', '1234567890')
    returning id into c_pi;
  insert into central_atendimento.chamados(protocolo, solicitante_id, area_id, assunto_id, fila_id, status, atendente_id,
      entrou_fila_em, assumido_em, encerrado_em, resultado)
    values ('2612-90002', sol, a_oc, s_oc, f_oc, 'encerrado', brenda, now() - interval '40 min', now() - interval '35 min', now() - interval '10 min', 'nao_resolvido')
    returning id into c_oc;
  insert into central_atendimento.chamados(protocolo, solicitante_id, area_id, assunto_id, fila_id, status, entrou_fila_em, desistencia_em, desistencia_etapa)
    values ('2612-90003', sol, a_oc, s_oc, f_oc, 'desistiu', now() - interval '20 min', now() - interval '5 min', 'fila')
    returning id into c_oc2;
  insert into central_atendimento.mensagens(chamado_id, autor, conteudo) values (c_oc, 'solicitante', 'Preciso alterar a data de remessa do caminhão');
  insert into central_atendimento.mensagens(chamado_id, autor, atendente_id, conteudo, interna) values (c_oc, 'atendente', brenda, 'Nota só da equipe', true);
  insert into central_atendimento.avaliacoes(chamado_id, nota) values (c_oc, 4);

  -- H1. Anônimo, login sem OAuth e e-mail fora do painel são recusados
  perform set_config('role', 'anon', true);
  begin perform public.ca_historico_buscar(current_date - 1, current_date); r := r || 'H1 FALHOU; '; exception when insufficient_privilege then r := r || 'H1 ok; '; end;
  perform pg_temp.como('brenda.oc@araguaia.com.br', false);
  begin perform public.ca_historico_buscar(current_date - 1, current_date); r := r || 'H1b FALHOU; '; exception when sqlstate '28000' then r := r || 'H1b ok; '; end;
  perform pg_temp.como('consultor.hist@araguaia.com.br');
  begin perform public.ca_historico_contexto(); r := r || 'H1c FALHOU; '; exception when insufficient_privilege then r := r || 'H1c ok; '; end;

  -- H2. Sem área liberada: contexto vazio e busca recusada com mensagem clara
  perform pg_temp.como('brenda.oc@araguaia.com.br');
  j := public.ca_historico_contexto();
  r := r || 'H2 ' || case when jsonb_array_length(j->'areas') = 0 and not (j->>'todas')::boolean then 'ok' else 'FALHOU '||j::text end || '; ';
  begin perform public.ca_historico_buscar(current_date - 1, current_date); r := r || 'H2b FALHOU; ';
  exception when insufficient_privilege then r := r || 'H2b ok; '; end;

  -- H3. Só a administração libera áreas
  begin perform public.ca_admin_salvar('historico_acesso', jsonb_build_object('atendente_id', brenda, 'area_id', a_oc)); r := r || 'H3 FALHOU; ';
  exception when insufficient_privilege then r := r || 'H3 ok; '; end;
  begin perform count(*) from central_atendimento.historico_acesso; r := r || 'H3b FALHOU; '; exception when insufficient_privilege then r := r || 'H3b ok; '; end;
  perform pg_temp.como('admin.geral@araguaia.com.br');
  perform public.ca_admin_salvar('historico_acesso', jsonb_build_object('atendente_id', brenda, 'area_id', a_oc));
  j := public.ca_admin_listar('historico_acesso');
  r := r || 'H3c ' || case when jsonb_array_length(j) = 1 then 'ok' else 'FALHOU '||j::text end || '; ';

  -- H4. Brenda vê só Operações Comerciais
  perform pg_temp.como('brenda.oc@araguaia.com.br');
  j := public.ca_historico_contexto();
  r := r || 'H4 ' || case when jsonb_array_length(j->'areas') = 1 and (j->'areas'->0->>'id')::smallint = a_oc then 'ok' else 'FALHOU '||j::text end || '; ';
  j := public.ca_historico_buscar(current_date - 1, current_date);
  r := r || 'H4b ' || case when (j->>'total')::int = 2 and not exists (select 1 from jsonb_array_elements(j->'itens') x where (x->>'area_id')::smallint <> a_oc)
       and (j->'resumo'->>'desistencias')::int = 1 and (j->'resumo'->>'encerrados')::int = 1 then 'ok' else 'FALHOU '||j::text end || '; ';
  -- pedir outra área não amplia o acesso
  j := public.ca_historico_buscar(current_date - 1, current_date, array[a_pi]::smallint[]);
  r := r || 'H4c ' || case when (j->>'total')::int = 0 then 'ok' else 'FALHOU '||j::text end || '; ';
  begin perform public.ca_historico_chamado(c_pi); r := r || 'H4d FALHOU; '; exception when insufficient_privilege then r := r || 'H4d ok; '; end;
  j := public.ca_historico_chamado(c_oc);
  r := r || 'H4e ' || case when jsonb_array_length(j->'mensagens') = 2 and jsonb_array_length(j->'outros') = 1
       and (j->'avaliacao'->>'nota')::int = 4 then 'ok' else 'FALHOU '||j::text end || '; ';

  -- H5. Filtros: palavra da conversa sem acento, situação, nota, protocolo, matrícula
  j := public.ca_historico_buscar(current_date - 1, current_date, p_busca => 'CAMINHAO');
  r := r || 'H5 ' || case when (j->>'total')::int = 1 and j->'itens'->0->>'protocolo' = '2612-90002' then 'ok' else 'FALHOU '||j::text end || '; ';
  j := public.ca_historico_buscar(current_date - 1, current_date, p_status => 'desistiu');
  r := r || 'H5b ' || case when (j->>'total')::int = 1 and j->'itens'->0->>'status' = 'desistiu' then 'ok' else 'FALHOU' end || '; ';
  j := public.ca_historico_buscar(current_date - 1, current_date, p_nota => 'baixa');
  r := r || 'H5c ' || case when (j->>'total')::int = 1 then 'ok' else 'FALHOU' end || '; ';
  j := public.ca_historico_buscar(current_date - 1, current_date, p_busca => '77001');
  r := r || 'H5d ' || case when (j->>'total')::int = 2 then 'ok' else 'FALHOU' end || '; ';
  j := public.ca_historico_buscar(current_date - 1, current_date, p_busca => '90003');
  r := r || 'H5e ' || case when (j->>'total')::int = 1 then 'ok' else 'FALHOU' end || '; ';
  begin perform public.ca_historico_buscar(current_date, current_date - 1); r := r || 'H5f FALHOU; '; exception when check_violation then r := r || 'H5f ok; '; end;
  j := public.ca_historico_buscar(current_date - 1, current_date, p_limite => 1);
  r := r || 'H5g ' || case when (j->>'total')::int = 2 and jsonb_array_length(j->'itens') = 1 then 'ok' else 'FALHOU' end || '; ';

  -- H6. Anexos: lê os da área liberada, nunca envia; fora da área, nada
  ok := central_atendimento.anexo_ok(c_oc::text || '/foto.png', false);
  r := r || 'H6 ' || case when ok then 'ok' else 'FALHOU' end || '; ';
  ok := central_atendimento.anexo_ok(c_oc::text || '/foto.png', true);
  r := r || 'H6b ' || case when not ok then 'ok' else 'FALHOU' end || '; ';
  ok := central_atendimento.anexo_ok(c_pi::text || '/foto.png', false);
  r := r || 'H6c ' || case when not ok then 'ok' else 'FALHOU' end || '; ';

  -- H7. Atendente sem liberação não vê, mesmo tendo atendido (o console continua sendo o lugar dela)
  perform pg_temp.como('ana.pi@araguaia.com.br');
  begin perform public.ca_historico_chamado(c_pi); r := r || 'H7 FALHOU; '; exception when insufficient_privilege then r := r || 'H7 ok; '; end;

  -- H8. Administrador vê todas as áreas
  perform pg_temp.como('admin.geral@araguaia.com.br');
  j := public.ca_historico_contexto();
  r := r || 'H8 ' || case when (j->>'todas')::boolean and jsonb_array_length(j->'areas') = 3 then 'ok' else 'FALHOU' end || '; ';
  j := public.ca_historico_buscar(current_date - 1, current_date);
  r := r || 'H8b ' || case when (j->>'total')::int = 3 then 'ok' else 'FALHOU '||(j->>'total') end || '; ';
  j := public.ca_historico_chamado(c_pi);
  r := r || 'H8c ' || case when j->>'protocolo' = '2612-90001' then 'ok' else 'FALHOU' end || '; ';

  -- H9. Retirar o acesso corta na hora; ficar inativo também
  perform public.ca_admin_remover('historico_acesso', jsonb_build_object('atendente_id', brenda, 'area_id', a_oc));
  perform pg_temp.como('brenda.oc@araguaia.com.br');
  begin perform public.ca_historico_chamado(c_oc); r := r || 'H9 FALHOU; '; exception when insufficient_privilege then r := r || 'H9 ok; '; end;
  perform pg_temp.root();
  insert into central_atendimento.historico_acesso values (sup, a_sac, now());
  update central_atendimento.atendentes set ativo = false where id = sup;
  perform pg_temp.como('sup.sac@araguaia.com.br');
  begin perform public.ca_historico_contexto(); r := r || 'H9b FALHOU; '; exception when insufficient_privilege then r := r || 'H9b ok; '; end;

  -- H10. Auditoria registra quem liberou
  perform pg_temp.root();
  select count(*) into n from central_atendimento.auditoria where tabela = 'historico_acesso' and por_email = 'admin.geral@araguaia.com.br';
  r := r || 'H10 ' || case when n = 2 then 'ok' else 'FALHOU '||n end || '; ';

  raise exception 'RESULTADO: %', r;
end $$;
