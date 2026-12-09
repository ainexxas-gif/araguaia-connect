// Araguaia Connect · ca-push: manda a notificação para o celular do consultor (Web Push, igual WhatsApp).
// Quem chama: os gatilhos da migração 13 (pg_net), com {tipo: "mensagem" | "assumido", id}.
// {tipo: "preparar"} gera as chaves VAPID (uma vez) e grava a URL desta função no banco.
// Não confia no corpo da chamada: relê tudo no banco, só avisa evento recente e cada evento uma vez só
// (push_enviados). Por isso roda sem JWT (verify_jwt = false): o banco chama sem token.
import webpush from "npm:web-push@3.6.7";
import postgres from "npm:postgres@3.4.5";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 3, idle_timeout: 20 });
const URL_FUNCAO = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "") + "/functions/v1/ca-push";
// "subject" do VAPID: contato do servidor para os serviços de push (Google, Apple, Mozilla).
const CONTATO = Deno.env.get("PUSH_CONTATO") || "https://painel-araguaia-connect.onrender.com";
const ESPERA_MS = 4000; // tempo para o app aberto marcar como lida (aí não toca, como o WhatsApp)

type Cfg = { vapid_publica: string; vapid_privada: string };

async function preparar(): Promise<Cfg> {
  const [c] = await sql`select vapid_publica, vapid_privada, url_funcao from central_atendimento.push_config where id = 1`;
  if (c?.vapid_publica && c.url_funcao === URL_FUNCAO) return c as Cfg;
  if (!c?.vapid_publica) {
    const k = webpush.generateVAPIDKeys();
    await sql`insert into central_atendimento.push_config (id) values (1) on conflict do nothing`;
    await sql`update central_atendimento.push_config set vapid_publica = ${k.publicKey}, vapid_privada = ${k.privateKey},
              atualizado_em = now() where id = 1 and vapid_publica is null`;
  }
  await sql`update central_atendimento.push_config set url_funcao = ${URL_FUNCAO}, atualizado_em = now() where id = 1`;
  const [n] = await sql`select vapid_publica, vapid_privada from central_atendimento.push_config where id = 1`;
  return n as Cfg;
}

// Marca o evento como enviado; false se já foi (ou se outra chamada pegou antes).
async function primeiraVez(chave: string): Promise<boolean> {
  const r = await sql`insert into central_atendimento.push_enviados (chave) values (${chave}) on conflict do nothing returning chave`;
  return r.length > 0;
}

function primeiros(nome: string | null, n = 2) {
  return String(nome || "").trim().split(/\s+/).slice(0, n).join(" ");
}
function textoDe(m: { tipo: string; conteudo: string | null; anexo_nome: string | null }) {
  if (m.tipo === "audio") return "🎤 Mensagem de voz";
  if (m.tipo === "imagem") return "📷 Foto" + (m.conteudo ? ": " + m.conteudo : "");
  if (m.tipo === "arquivo") return "📎 " + (m.conteudo || m.anexo_nome || "Arquivo");
  return String(m.conteudo || "").replace(/\s+/g, " ").trim();
}
function cortar(t: string, n: number) { return t.length > n ? t.slice(0, n - 1) + "…" : t; }

async function naoLidas(solicitante: string): Promise<number> {
  const [r] = await sql`select count(*)::int n from central_atendimento.mensagens m
    join central_atendimento.chamados c on c.id = m.chamado_id
    where c.solicitante_id = ${solicitante} and not m.interna and m.lida_em is null and m.autor in ('atendente', 'sistema')`;
  return r?.n || 0;
}

async function enviar(cfg: Cfg, solicitante: string, aviso: Record<string, unknown>) {
  const subs = await sql`select id, endpoint, p256dh, auth from central_atendimento.push_inscricoes where solicitante_id = ${solicitante}`;
  if (!subs.length) return { aparelhos: 0, ok: 0 };
  const corpo = JSON.stringify({ ...aviso, badge: await naoLidas(solicitante) });
  let ok = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, corpo, {
        vapidDetails: { subject: CONTATO, publicKey: cfg.vapid_publica, privateKey: cfg.vapid_privada },
        TTL: 86400, urgency: "high",
      });
      ok++;
      await sql`update central_atendimento.push_inscricoes set ultimo_envio = now(), falhas = 0 where id = ${s.id}`;
    } catch (e) {
      const st = (e as { statusCode?: number }).statusCode || 0;
      console.warn("push falhou", st, String((e as Error).message || e).slice(0, 200));
      // 404/410: o aparelho desinstalou ou revogou. Muitas falhas seguidas: também sai.
      if (st === 404 || st === 410) await sql`delete from central_atendimento.push_inscricoes where id = ${s.id}`;
      else await sql`update central_atendimento.push_inscricoes set falhas = falhas + 1 where id = ${s.id}`;
    }
  }));
  await sql`delete from central_atendimento.push_inscricoes where solicitante_id = ${solicitante} and falhas >= 20`;
  return { aparelhos: subs.length, ok };
}

async function avisarMensagem(cfg: Cfg, id: number) {
  const [m] = await sql`select m.id, m.chamado_id, m.autor, m.tipo, m.conteudo, m.anexo_nome, m.interna, m.criada_em, m.lida_em,
      c.solicitante_id, c.protocolo, c.status, a.nome atendente, s.nome assunto
    from central_atendimento.mensagens m
    join central_atendimento.chamados c on c.id = m.chamado_id
    left join central_atendimento.atendentes a on a.id = m.atendente_id
    left join central_atendimento.assuntos s on s.id = c.assunto_id
    where m.id = ${id} and m.criada_em > now() - interval '5 minutes'`;
  if (!m || m.interna || !["atendente", "sistema"].includes(m.autor) || m.status === "bot") return { pulou: "fora da regra" };
  if (!(await primeiraVez("m:" + m.id))) return { pulou: "repetido" };
  await new Promise((r) => setTimeout(r, ESPERA_MS));
  const [l] = await sql`select lida_em from central_atendimento.mensagens where id = ${m.id}`;
  if (l?.lida_em) return { pulou: "já lida no app" };
  const titulo = m.autor === "atendente" ? primeiros(m.atendente) || "Atendente" : "Araguaia Connect";
  return enviar(cfg, m.solicitante_id, {
    titulo: cortar(titulo + (m.assunto ? " · " + m.assunto : ""), 60),
    corpo: cortar(textoDe(m) || "Nova mensagem", 180),
    url: "./#/c/" + m.chamado_id,
    tag: "c-" + m.chamado_id,
  });
}

async function avisarAssumido(cfg: Cfg, id: string) {
  const [c] = await sql`select c.id, c.solicitante_id, c.status, c.assumido_em, a.nome atendente, s.nome assunto
    from central_atendimento.chamados c
    left join central_atendimento.atendentes a on a.id = c.atendente_id
    left join central_atendimento.assuntos s on s.id = c.assunto_id
    where c.id = ${id}::uuid and c.status = 'em_atendimento' and c.assumido_em > now() - interval '5 minutes'`;
  if (!c) return { pulou: "fora da regra" };
  if (!(await primeiraVez("a:" + c.id + ":" + new Date(c.assumido_em).getTime()))) return { pulou: "repetido" };
  return enviar(cfg, c.solicitante_id, {
    titulo: cortar("Seu pedido foi assumido" + (c.assunto ? " · " + c.assunto : ""), 60),
    corpo: (primeiros(c.atendente) || "Um atendente") + " começou a te atender.",
    url: "./#/c/" + c.id,
    tag: "c-" + c.id,
  });
}

function resp(o: unknown, st = 200) {
  return new Response(JSON.stringify(o), { status: st, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return resp({ erro: "use POST" }, 405);
  let b: { tipo?: string; id?: unknown } = {};
  try { b = await req.json(); } catch { return resp({ erro: "json" }, 400); }
  try {
    const cfg = await preparar();
    if (Math.random() < 0.05) await sql`delete from central_atendimento.push_enviados where enviado_em < now() - interval '7 days'`;
    if (b.tipo === "preparar") return resp({ ok: true });
    if (b.tipo === "mensagem" && /^\d{1,18}$/.test(String(b.id))) return resp(await avisarMensagem(cfg, Number(b.id)));
    if (b.tipo === "assumido" && /^[0-9a-f-]{36}$/i.test(String(b.id))) return resp(await avisarAssumido(cfg, String(b.id)));
    return resp({ erro: "tipo" }, 400);
  } catch (e) {
    console.error("ca-push", String((e as Error).message || e));
    return resp({ erro: "interno" }, 500);
  }
});
