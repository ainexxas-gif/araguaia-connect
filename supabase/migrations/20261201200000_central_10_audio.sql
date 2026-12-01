-- =====================================================================
-- Central de Atendimento Interno · 10 · Mensagens de áudio (estilo WhatsApp)
-- Data: 01/12/2026 · Pedido: Fabrizzio ("será que é possível colocarmos p gravar áudio?")
-- O áudio é um anexo como os outros: mesmo bucket privado, mesma pasta do chamado, link assinado.
-- Chrome/Android grava audio/webm (opus); iPhone/Safari grava audio/mp4 (aac). Os dois tocam nos dois.
-- A duração (segundos) vai em mensagens.metadados e volta no ca_chamado. Sem DROP.
-- =====================================================================

-- Bucket: aceita também áudio (o resto da lista fica igual).
update storage.buckets
   set allowed_mime_types = (select array_agg(distinct t) from unnest(allowed_mime_types ||
         array['audio/webm','audio/ogg','audio/mp4','audio/aac','audio/mpeg','audio/x-m4a','audio/wav']) t)
 where id = 'central-atendimento';

-- Mensagem com áudio: tipo 'audio' e duração em metadados.
create or replace function public.ca_enviar_mensagem(p_chamado uuid, p_conteudo text, p_tipo text default 'texto',
  p_anexo jsonb default null, p_interna boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = central_atendimento as $$
declare em text := exige_login(); c chamados; a atendentes; autor autor_mensagem; mid bigint; tipo text := coalesce(p_tipo, 'texto'); seg int;
begin
  select * into c from chamados where id = p_chamado for update;
  if c.id is null then raise exception 'Chamado não encontrado.' using errcode = '42501'; end if;
  a := meu_atendente();
  if a.id is not null and atende_chamado(c.id) and (not dono_chamado(c.id) or c.atendente_id = a.id) then
    autor := 'atendente';
  elsif dono_chamado(c.id) then
    autor := 'solicitante';
    if p_interna then raise exception 'Notas internas são só para atendentes.' using errcode = '42501'; end if;
  else
    raise exception 'Chamado não encontrado.' using errcode = '42501';
  end if;
  if c.status in ('encerrado','desistiu') then
    raise exception 'Este chamado está encerrado. Abra um novo pelo menu.' using errcode = '23514';
  end if;
  if c.status = 'bot' then raise exception 'Termine de responder as perguntas antes de conversar.' using errcode = '23514'; end if;
  if p_anexo is not null then
    if coalesce(p_anexo->>'path', '') not like c.id::text || '/%' then
      raise exception 'Anexo inválido para este chamado.' using errcode = '23514';
    end if;
    tipo := case when coalesce(p_anexo->>'mime', '') like 'image/%' then 'imagem'
                 when coalesce(p_anexo->>'mime', '') like 'audio/%' then 'audio' else 'arquivo' end;
    if tipo = 'audio' then
      seg := case when coalesce(p_anexo->>'segundos', '') ~ '^[0-9]{1,4}$' then (p_anexo->>'segundos')::int end;
      if seg is not null and seg > 900 then raise exception 'Áudio longo demais (máximo 15 minutos).' using errcode = '23514'; end if;
    end if;
  end if;
  if coalesce(btrim(p_conteudo), '') = '' and p_anexo is null then raise exception 'Mensagem vazia.' using errcode = '23514'; end if;
  if autor = 'atendente' and not p_interna then
    if c.status = 'na_fila' then
      update chamados set atendente_id = a.id, status = 'em_atendimento', assumido_em = coalesce(assumido_em, now()) where id = c.id;
      perform evento(c.id, 'assumido', null, null, null, null, a.id);
    elsif c.atendente_id is distinct from a.id and a.papel = 'atendente' then
      raise exception 'Este chamado está com outro atendente.' using errcode = '42501';
    end if;
  end if;
  if autor = 'solicitante' and c.status = 'aguardando_solicitante' then
    update chamados set status = 'em_atendimento' where id = c.id;
    perform evento(c.id, 'retomado');
  end if;
  insert into mensagens(chamado_id, autor, atendente_id, conteudo, tipo, anexo_path, anexo_nome, anexo_mime, interna, metadados)
  values (c.id, autor, case when autor = 'atendente' then a.id end, nullif(btrim(p_conteudo), ''),
          tipo, p_anexo->>'path', left(p_anexo->>'nome', 200), left(p_anexo->>'mime', 100), coalesce(p_interna, false),
          case when seg is not null then jsonb_build_object('segundos', seg) end)
  returning id into mid;
  return jsonb_build_object('id', mid, 'autor', autor, 'criada_em', now());
end $$;
revoke all on function public.ca_enviar_mensagem(uuid, text, text, jsonb, boolean) from public, anon;
grant execute on function public.ca_enviar_mensagem(uuid, text, text, jsonb, boolean) to authenticated;

-- Chamado completo (consultor ou atendente). Notas internas só para atendentes.
create or replace function public.ca_chamado(p_chamado uuid) returns jsonb
language plpgsql stable security definer set search_path = central_atendimento as $$
declare em text := exige_login(); sou_at boolean := atende_chamado(p_chamado); c chamados;
begin
  if not (sou_at or dono_chamado(p_chamado)) then raise exception 'Chamado não encontrado.' using errcode = '42501'; end if;
  select * into c from chamados where id = p_chamado;
  return chamado_json(p_chamado) || jsonb_build_object(
    'mensagens', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'autor', m.autor, 'atendente', (select a.nome from atendentes a where a.id = m.atendente_id),
        'conteudo', m.conteudo, 'tipo', m.tipo, 'anexo_path', m.anexo_path, 'anexo_nome', m.anexo_nome, 'anexo_mime', m.anexo_mime,
        'segundos', (m.metadados->>'segundos')::int,
        'interna', m.interna, 'criada_em', m.criada_em, 'lida_em', m.lida_em) order by m.id), '[]')
      from mensagens m where m.chamado_id = p_chamado and (sou_at or not m.interna)),
    'eventos', case when sou_at then (select coalesce(jsonb_agg(jsonb_build_object(
        'tipo', e.tipo, 'motivo', e.motivo, 'criado_em', e.criado_em, 'por_email', e.por_email,
        'de_fila', (select nome from filas where id = e.de_fila_id), 'para_fila', (select nome from filas where id = e.para_fila_id),
        'de_atendente', (select nome from atendentes where id = e.de_atendente_id),
        'para_atendente', (select nome from atendentes where id = e.para_atendente_id)) order by e.id), '[]')
      from chamado_eventos e where e.chamado_id = p_chamado) end,
    'historico_solicitante', case when sou_at then (select coalesce(jsonb_agg(jsonb_build_object(
        'id', h.id, 'protocolo', h.protocolo, 'assunto', (select nome from assuntos where id = h.assunto_id),
        'status', h.status, 'resultado', h.resultado, 'criado_em', h.criado_em, 'documento_numero', h.documento_numero) order by h.criado_em desc), '[]')
      from (select * from chamados where solicitante_id = c.solicitante_id and id <> c.id and status <> 'bot'
            order by criado_em desc limit 10) h) end);
end $$;
