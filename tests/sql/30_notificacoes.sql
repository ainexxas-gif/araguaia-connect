-- Notificação no celular (migração 13): quem grava inscrição e quando o banco chama a ca-push.
-- Roda num bloco que termina em erro: nada fica gravado (nem as chamadas HTTP, que o pg_net só faz depois do commit).
-- Uso local: depois de 00_stub_supabase.sql e das migrações, psql -f tests/sql/30_notificacoes.sql
create or replace function pg_temp.como(p_email text, p_oauth boolean default true) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object(
    'sub', md5(p_email)::uuid, 'email', p_email,
    'amr', case when p_oauth then json_build_array(json_build_object('method','oauth')) else json_build_array(json_build_object('method','password')) end)::text, true);
end $$;
create or replace function pg_temp.root() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
-- Chamadas para a ca-push feitas desde a marca (id da fila do pg_net)
create or replace function pg_temp.disparos(p_desde bigint) returns text[] language sql as $$
  select coalesce(array_agg((convert_from(body, 'utf8')::jsonb)->>'tipo' order by id), '{}')
  from net.http_request_queue where id > p_desde and url like '%/functions/v1/ca-push';
$$;

do $$
declare r text := ''; j jsonb; n int; t text; marca bigint; d text[];
  ass smallint; fila smallint; eq int; ana uuid; sol uuid; outro uuid; cid uuid;
  ep text := 'https://fcm.googleapis.com/fcm/send/teste-' || md5(random()::text);
begin
  perform pg_temp.root();
  select id, fila_id into ass, fila from central_atendimento.assuntos where codigo = 'OV';
  select id into eq from central_atendimento.equipes_venda order by id limit 1;
  insert into central_atendimento.atendentes(email, nome, area_id, papel, presenca)
    values ('ana.push@araguaia.com.br', 'Ana Push Teste', (select area_id from central_atendimento.assuntos where id = ass), 'atendente', 'offline') returning id into ana;
  insert into central_atendimento.fila_atendentes values (fila, ana, 1, true);
  insert into central_atendimento.solicitantes(matricula, nome, email, cargo, equipe_venda_id)
    values ('99001', 'Consultor Push', 'consultor.push@araguaia.com.br', 'CONSULTOR', eq) returning id into sol;
  insert into central_atendimento.solicitantes(matricula, nome, email, cargo, equipe_venda_id)
    values ('99002', 'Outro Push', 'outro.push@araguaia.com.br', 'CONSULTOR', eq) returning id into outro;
  update central_atendimento.push_config set vapid_publica = null, url_funcao = null where id = 1;

  -- N1. Sem a função preparada: chave nula e nenhum disparo (e nada quebra)
  perform pg_temp.como('consultor.push@araguaia.com.br');
  r := r || 'N1 ' || case when public.ca_push_chave() is null then 'ok' else 'FALHOU' end || '; ';
  perform pg_temp.root();
  update central_atendimento.push_config set vapid_publica = 'BChavePublicaDeTeste', vapid_privada = 'privada', url_funcao = 'https://x.supabase.co/functions/v1/ca-push' where id = 1;

  -- N2. Anônimo não usa; tabelas fechadas para leitura direta
  perform set_config('role', 'anon', true);
  begin perform public.ca_push_chave(); r := r || 'N2 FALHOU; '; exception when insufficient_privilege then r := r || 'N2 ok; '; end;
  perform pg_temp.como('consultor.push@araguaia.com.br');
  begin perform count(*) from central_atendimento.push_inscricoes; r := r || 'N2b FALHOU; '; exception when insufficient_privilege then r := r || 'N2b ok; '; end;
  begin perform count(*) from central_atendimento.push_config; r := r || 'N2c FALHOU; '; exception when insufficient_privilege then r := r || 'N2c ok; '; end;

  -- N3. Consultor pega a chave e inscreve o aparelho; repetir não duplica
  r := r || 'N3 ' || case when public.ca_push_chave() = 'BChavePublicaDeTeste' then 'ok' else 'FALHOU' end || '; ';
  perform public.ca_push_inscrever(ep, repeat('B', 87), repeat('a', 22), 'Android');
  perform public.ca_push_inscrever(ep, repeat('C', 87), repeat('a', 22), 'Android');
  perform pg_temp.root();
  select count(*) into n from central_atendimento.push_inscricoes where endpoint = ep and solicitante_id = sol and p256dh like 'C%';
  r := r || 'N3b ' || case when n = 1 then 'ok' else 'FALHOU ' || n end || '; ';
  perform pg_temp.como('consultor.push@araguaia.com.br');
  begin perform public.ca_push_inscrever('http://inseguro', repeat('B', 87), repeat('a', 22)); r := r || 'N3c FALHOU; ';
  exception when check_violation then r := r || 'N3c ok; '; end;

  -- N4. Outro consultor não remove a inscrição alheia
  perform pg_temp.como('outro.push@araguaia.com.br');
  r := r || 'N4 ' || case when public.ca_push_remover(ep) = 0 then 'ok' else 'FALHOU' end || '; ';

  -- N5. Ações do próprio consultor (enviar pedido, mensagem dele) não avisam
  perform pg_temp.root(); select coalesce(max(id), 0) into marca from net.http_request_queue;
  perform pg_temp.como('consultor.push@araguaia.com.br');
  j := public.ca_iniciar(ass); cid := (j->'chamado'->>'id')::uuid;
  perform public.ca_enviar_respostas(cid, '{"acao":"Liberar OV","numero_ov":"1234567"}');
  perform public.ca_enviar_mensagem(cid, 'Alguém aí?');
  perform pg_temp.root(); d := pg_temp.disparos(marca);
  r := r || 'N5 ' || case when cardinality(d) = 0 then 'ok' else 'FALHOU ' || d::text end || '; ';

  -- N6. Atendente assume (ficou online e recebeu da fila) e responde: avisa; nota interna não
  perform pg_temp.root(); select coalesce(max(id), 0) into marca from net.http_request_queue;
  perform pg_temp.como('ana.push@araguaia.com.br');
  perform public.ca_presenca('online');
  perform public.ca_enviar_mensagem(cid, 'Oi! Já estou vendo.');
  perform public.ca_enviar_mensagem(cid, 'nota da equipe', 'texto', null, true);
  perform pg_temp.root(); d := pg_temp.disparos(marca);
  r := r || 'N6 ' || case when d = array['assumido', 'mensagem'] then 'ok' else 'FALHOU ' || d::text end || '; ';

  -- N7. Encerrar manda o aviso de encerramento (mensagem do sistema)
  perform pg_temp.root(); select coalesce(max(id), 0) into marca from net.http_request_queue;
  perform pg_temp.como('ana.push@araguaia.com.br');
  perform public.ca_encerrar(cid, 'resolvido', 'OV', '1234567');
  perform pg_temp.root(); d := pg_temp.disparos(marca);
  r := r || 'N7 ' || case when d = array['mensagem'] then 'ok' else 'FALHOU ' || d::text end || '; ';

  -- N8. Dono remove a própria inscrição ao sair
  perform pg_temp.como('consultor.push@araguaia.com.br');
  r := r || 'N8 ' || case when public.ca_push_remover(ep) = 1 then 'ok' else 'FALHOU' end || '; ';

  raise exception 'RESULTADO: %', r;
end $$;
