/* Histórico de atendimentos: consulta de chamados antigos, só leitura, com filtros e a conversa completa.
   Quem vê o quê é decidido no banco (ca_historico_*): cada pessoa só recebe as áreas liberadas para ela
   em Cadastros › Atendentes; administrador vê todas. A tela só mostra o que o servidor devolve. */
(function(){
"use strict";
var A=window.A,$=A.$,$$=A.$$,esc=A.esc;
var PAG=50;
var S={per:"30",de:null,ate:null,f:{area:"",assunto:"",atendente:"",status:"",resultado:"",nota:""},busca:"",
  itens:[],total:0,resumo:null,carregando:false,pedido:0,sel:null,det:null,montado:false,maisAberto:false,yLista:0,tBusca:null};
var EV={aberto:"Chamado aberto",entrou_fila:"Entrou na fila",atribuido:"Distribuído",assumido:"Assumido",repasse:"Repassado",transferencia:"Transferido",
  devolvido_fila:"Devolvido à fila",aguardando_solicitante:"Pediu informação ao consultor",retomado:"Consultor respondeu",encerrado:"Encerrado",
  reaberto:"Reaberto",desistencia:"Consultor desistiu",avaliado:"Avaliado",prioridade:"Prioridade alterada"};
var SITUACOES=[["","Todas"],["encerrado","Encerrados"],["desistiu","Desistências"],["andamento","Em andamento"]];
var NOTAS=[["","Todas"],["boa","9 ou 10"],["media","7 ou 8"],["baixa","6 ou menos"],["sem","Sem nota"]];
var PERIODOS=[["7","7 dias"],["30","30 dias"],["90","90 dias"],["custom","Escolher datas"]];

function hojeISO(){return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo"}).format(new Date());}
function menosDias(iso,n){var d=new Date(iso+"T12:00:00");d.setDate(d.getDate()-n);return d.toISOString().slice(0,10);}
function periodo(){var h=hojeISO();if(S.per==="custom")return [S.de||menosDias(h,29),S.ate||h];return [menosDias(h,(+S.per)-1),h];}
function areasOk(){return (A.hist&&A.hist.areas)||[];}
function idsOk(){return areasOk().map(function(a){return a.id;});}
function nomeLista(l,id){var o=(l||[]).find(function(x){return String(x.id)===String(id);});return o?o.nome:"";}
function rotulo(par,v){var o=par.find(function(x){return x[0]===v;});return o?o[1]:v;}
function minutos(seg){return seg==null?null:seg/60;}
function notaCls(n){return n>=9?"ok":n>=7?"bom":n>=5?"med":"ruim";}
function situacao(c){
  if(c.status==="desistiu")return '<span class="tag rd">Desistência</span>';
  if(c.status!=="encerrado")return '<span class="tag az">'+esc(A.STATUS[c.status]||c.status)+'</span>';
  var r=c.resultado,cl=r==="resolvido"?"ok":r==="resolvido_parcial"?"at":r==="nao_resolvido"?"rd":"";
  return '<span class="tag '+cl+'">'+esc(A.nomeResultado(r))+'</span>';
}

/* ---------- montagem ---------- */
function opcoes(l,v,todas){return '<option value="">'+(todas||"Todas")+'</option>'+l.map(function(x){var id=x.id!=null?x.id:x[0],nm=x.nome!=null?x.nome:x[1];
  return '<option value="'+esc(id)+'"'+(String(id)===String(v)?" selected":"")+'>'+esc(nm)+'</option>';}).join("");}
function listasFiltro(){
  var ok=idsOk(),area=S.f.area?+S.f.area:null;
  var assuntos=(A.cad.assuntos||[]).filter(function(s){return ok.indexOf(s.area_id)>=0&&(!area||s.area_id===area);});
  var ats=(A.cad.atendentes||[]).filter(function(a){return A.hist.todas||ok.indexOf(a.area_id)>=0;});
  return {assuntos:assuntos,atendentes:ats};
}
function montar(){
  var ar=areasOk(),l=listasFiltro();
  $("#pane-historico").innerHTML=
  '<div class="hi-acesso" id="hiAcesso"></div>'+
  '<div class="filtros hi-fil" id="hiFil">'+
    '<div class="hi-l1">'+
      '<div class="fl"><label>Período (data de abertura)</label><div class="per" id="hiPer">'+PERIODOS.map(function(p){return '<button type="button" data-p="'+p[0]+'">'+p[1]+'</button>';}).join("")+'</div></div>'+
      '<div class="fl hi-busca"><label for="hiBusca">Buscar</label><input type="search" id="hiBusca" autocomplete="off" enterkeyhint="search" placeholder="Protocolo, consultor, matrícula, nº do documento ou palavra da conversa"></div>'+
      '<button type="button" class="bt hi-mais" id="hiMais" aria-expanded="false">Mais filtros</button>'+
    '</div>'+
    '<div class="hi-datas" id="hiDatas" hidden><div class="fl"><label for="hiDe">De</label><input type="date" id="hiDe"></div><div class="fl"><label for="hiAte">Até</label><input type="date" id="hiAte"></div></div>'+
    '<div class="hi-extra" id="hiExtra">'+
      (ar.length>1?'<div class="fl"><label for="hiArea">Área</label><select id="hiArea" data-f="area">'+opcoes(ar,S.f.area)+'</select></div>':"")+
      '<div class="fl"><label for="hiAssunto">Assunto</label><select id="hiAssunto" data-f="assunto">'+opcoes(l.assuntos,S.f.assunto,"Todos")+'</select></div>'+
      '<div class="fl"><label for="hiAt">Atendente</label><select id="hiAt" data-f="atendente">'+opcoes(l.atendentes,S.f.atendente,"Todos")+'</select></div>'+
      '<div class="fl"><label for="hiSit">Situação</label><select id="hiSit" data-f="status">'+SITUACOES.map(function(s){return '<option value="'+s[0]+'">'+s[1]+'</option>';}).join("")+'</select></div>'+
      '<div class="fl"><label for="hiRes">Resultado</label><select id="hiRes" data-f="resultado">'+opcoes(A.RESULTADOS,S.f.resultado,"Todos")+'</select></div>'+
      '<div class="fl"><label for="hiNota">Avaliação</label><select id="hiNota" data-f="nota">'+NOTAS.map(function(s){return '<option value="'+s[0]+'">'+s[1]+'</option>';}).join("")+'</select></div>'+
      '<div class="fl"><button type="button" class="bt" id="hiLimpa">Limpar filtros</button></div>'+
    '</div>'+
    '<div class="per hi-tags" id="hiTags" hidden></div>'+
  '</div>'+
  '<div id="hiKpis"></div>'+
  '<div class="hi" id="hiGrid">'+
    '<section class="hi-lista"><div class="hi-lt"><span id="hiConta">Carregando…</span><button type="button" class="bt sm" id="hiCsv">Baixar Excel</button></div><div class="hi-itens" id="hiLista"></div></section>'+
    '<section class="hi-leitura" id="hiLeitura"><div class="vazio hi-guia"><b>Escolha um atendimento na lista</b><br>A conversa completa aparece aqui: o que o assistente coletou, as mensagens do consultor e do atendente, as notas internas da equipe, a linha do tempo e a avaliação.</div></section>'+
  '</div>';
  $("#hiPer").addEventListener("click",function(e){var b=e.target.closest("button");if(!b)return;S.per=b.getAttribute("data-p");recarregar();});
  $("#hiDe").addEventListener("change",function(e){S.de=e.target.value;recarregar();});
  $("#hiAte").addEventListener("change",function(e){S.ate=e.target.value;recarregar();});
  $("#hiBusca").addEventListener("input",function(e){S.busca=e.target.value;clearTimeout(S.tBusca);S.tBusca=setTimeout(recarregar,350);});
  $("#hiExtra").addEventListener("change",function(e){var s=e.target.closest("select[data-f]");if(!s)return;var k=s.getAttribute("data-f");S.f[k]=s.value;
    if(k==="area"){S.f.assunto="";atualizaAssuntos();}recarregar();});
  $("#hiLimpa").addEventListener("click",limpar);
  $("#hiMais").addEventListener("click",function(){S.maisAberto=!S.maisAberto;desenhaFiltros();});
  $("#hiTags").addEventListener("click",function(e){var b=e.target.closest("[data-tf]");if(!b)return;var k=b.getAttribute("data-tf");
    if(k==="busca"){S.busca="";$("#hiBusca").value="";}else{S.f[k]="";if(k==="area"){S.f.assunto="";atualizaAssuntos();}}recarregar();});
  $("#hiLista").addEventListener("click",cliqueLista);
  $("#hiLeitura").addEventListener("click",cliqueLeitura);
  $("#hiCsv").addEventListener("click",baixarExcel);
  S.montado=true;
}
function atualizaAssuntos(){var s=$("#hiAssunto");if(s)s.innerHTML=opcoes(listasFiltro().assuntos,S.f.assunto,"Todos");}
function limpar(){Object.keys(S.f).forEach(function(k){S.f[k]="";});S.busca="";$("#hiBusca").value="";atualizaAssuntos();recarregar();}
function qtdFiltros(){return Object.keys(S.f).filter(function(k){return S.f[k];}).length;}

function desenhaAcesso(){
  var ar=areasOk(),t=A.hist.todas?'<b>todas as áreas</b> (administrador)':ar.map(function(a){return '<b>'+esc(a.nome)+'</b>';}).join(", ").replace(/, ([^,]*)$/," e $1");
  $("#hiAcesso").innerHTML='<div class="hi-acesso-tx"><span class="hi-cad" aria-hidden="true">🔒</span><span>Você vê o histórico de '+t+'.'+
    (A.hist.todas?' Quem libera as áreas de cada pessoa é a administração, em Cadastros › Atendentes.':' Precisa ver outra área? Peça à administração da Central.')+'</span></div>'+
    (A.pode("admin")?'<button type="button" class="bt sm" id="hiQuem">Quem pode ver cada área</button>':"");
  var q=$("#hiQuem");if(q)q.addEventListener("click",quemVe);
}
function desenhaFiltros(){
  var p=periodo();
  $$("#hiPer button").forEach(function(b){b.classList.toggle("ativa",b.getAttribute("data-p")===S.per);});
  $("#hiDatas").hidden=S.per!=="custom";if(S.per==="custom"){$("#hiDe").value=p[0];$("#hiAte").value=p[1];}
  $$("#hiExtra select[data-f]").forEach(function(s){s.value=S.f[s.getAttribute("data-f")]||"";});
  var n=qtdFiltros();
  $("#hiFil").classList.toggle("aberto",S.maisAberto);
  var m=$("#hiMais");m.textContent=S.maisAberto?"Fechar filtros":"Mais filtros"+(n?" ("+n+")":"");m.setAttribute("aria-expanded",S.maisAberto?"true":"false");
  var tags=[];
  if(S.f.area)tags.push(["area",nomeLista(areasOk(),S.f.area)]);
  if(S.f.assunto)tags.push(["assunto",nomeLista(A.cad.assuntos,S.f.assunto)]);
  if(S.f.atendente)tags.push(["atendente","Atendente: "+nomeLista(A.cad.atendentes,S.f.atendente)]);
  if(S.f.status)tags.push(["status",rotulo(SITUACOES,S.f.status)]);
  if(S.f.resultado)tags.push(["resultado",A.nomeResultado(S.f.resultado)]);
  if(S.f.nota)tags.push(["nota","Avaliação "+rotulo(NOTAS,S.f.nota).toLowerCase()]);
  if(S.busca.trim())tags.push(["busca","“"+S.busca.trim()+"”"]);
  $("#hiTags").innerHTML=tags.map(function(t){return '<button type="button" class="tag az" data-tf="'+t[0]+'" title="Tirar este filtro">'+esc(t[1])+' ✕</button>';}).join("");
  $("#hiTags").hidden=!tags.length;
  A.setTop();
}
function recorteTxt(){var p=periodo(),t=A.data(p[0]+"T12:00:00")+" a "+A.data(p[1]+"T12:00:00");
  $$("#hiTags .tag").forEach(function(b){t+=" · "+b.textContent.replace(/ ✕$/,"");});return t;}

/* ---------- busca no servidor ---------- */
function args(off,lim){var p=periodo();
  return {p_de:p[0],p_ate:p[1],p_areas:S.f.area?[+S.f.area]:null,p_assunto:S.f.assunto?+S.f.assunto:null,p_atendente:S.f.atendente||null,
    p_status:S.f.status||null,p_resultado:S.f.resultado||null,p_nota:S.f.nota||null,p_busca:S.busca.trim()||null,p_limite:lim||PAG,p_offset:off||0};}
async function recarregar(){
  desenhaFiltros();
  var meu=++S.pedido;S.carregando=true;
  $("#hiConta").textContent="Carregando…";
  if(!S.itens.length)$("#hiLista").innerHTML='<div class="vazio">Carregando atendimentos…</div>';
  try{var r=await A.rpc("ca_historico_buscar",args(0));}
  catch(e){if(meu!==S.pedido)return;S.carregando=false;S.itens=[];S.total=0;S.resumo=null;
    $("#hiKpis").innerHTML="";$("#hiConta").textContent="—";$("#hiLista").innerHTML='<div class="vazio">'+esc(A.traduz(e))+'</div>';return;}
  if(meu!==S.pedido)return;
  S.carregando=false;S.itens=r.itens||[];S.total=r.total||0;S.resumo=r.resumo;
  var lst=$("#hiLista");if(lst)lst.scrollTop=0;
  desenhaKpis();desenhaLista();
}
async function maisItens(bt){
  bt.disabled=true;bt.textContent="Carregando…";var meu=S.pedido;
  try{var r=await A.rpc("ca_historico_buscar",args(S.itens.length));}catch(e){A.toast(A.traduz(e),"erro");bt.disabled=false;bt.textContent="Carregar mais";return;}
  if(meu!==S.pedido)return;
  S.itens=S.itens.concat(r.itens||[]);S.total=r.total;desenhaLista();
}

/* ---------- números do recorte ---------- */
function desenhaKpis(){
  var r=S.resumo;if(!r||!S.total){$("#hiKpis").innerHTML="";return;}
  var enc=r.encerrados||0,pr=enc?r.resolvidos/enc:null;
  $("#hiKpis").innerHTML='<div class="kpis hi-kpis">'+
    kpi("Atendimentos",A.num(S.total),A.num(enc)+" encerrados · "+A.num(r.desistencias)+" desistências"+(r.andamento?" · "+A.num(r.andamento)+" em andamento":""))+
    kpi("Resolvidos",pr==null?"—":'<span class="'+(pr>=.9?"t-ok":pr>=.7?"t-at":"t-rd")+'">'+A.pct(pr)+'</span>',"dos encerrados (inclui resolvido em parte)")+
    kpi("Tempo de atendimento",A.dur(minutos(r.atendimento_med_seg)),"mediana · espera na fila "+A.dur(minutos(r.espera_med_seg)))+
    kpi("Avaliação média",r.nota_media==null?"—":'<span class="'+(r.nota_media>=9?"t-ok":r.nota_media>=8?"t-at":"t-rd")+'">'+A.num(r.nota_media,1)+'</span>',r.notas?A.num(r.notas)+" notas de 1 a 10":"nenhuma nota no recorte")+
  '</div>';
}
function kpi(r,v,c){return '<div class="kpi"><span class="r">'+r+'</span><span class="v">'+v+'</span><span class="c">'+c+'</span></div>';}

/* ---------- lista ---------- */
function desenhaLista(){
  $("#hiConta").innerHTML=S.total?'<b>'+A.num(S.total)+'</b> atendimento'+(S.total>1?"s":"")+' · mais recentes primeiro':"Nenhum atendimento";
  $("#hiCsv").disabled=!S.total;
  if(!S.itens.length){
    $("#hiLista").innerHTML='<div class="vazio">Nenhum atendimento neste recorte.<br><span class="sub">Amplie o período, confira a busca ou limpe os filtros.</span>'+
      (qtdFiltros()||S.busca.trim()?'<br><button type="button" class="bt sm" data-a="limpar" style="margin-top:10px">Limpar filtros</button>':"")+'</div>';
    return;}
  var h=S.itens.map(function(c){
    return '<button type="button" class="it hi-it'+(c.id===S.sel?" sel":"")+'" data-id="'+esc(c.id)+'">'+
      '<div class="l1"><span class="nome">'+esc(c.solicitante)+'</span><span class="tempo">'+A.data(c.criado_em)+' '+A.hora(c.criado_em)+'</span></div>'+
      '<div class="l2">'+esc(c.assunto)+' · '+esc(c.area)+' · <span class="id">'+esc(c.protocolo)+'</span></div>'+
      '<div class="l3">'+situacao(c)+(c.nota!=null?'<span class="notaChip '+notaCls(c.nota)+'" title="Avaliação do consultor">'+c.nota+'</span>':"")+
        (c.atendente?'<span class="sub">'+esc(c.atendente)+'</span>':'<span class="sub">Sem atendente</span>')+
        (c.documento_numero?'<span class="sub">· '+esc(c.documento_tipo||"Doc.")+' '+esc(c.documento_numero)+'</span>':"")+'</div>'+
    '</button>';}).join("");
  if(S.itens.length<S.total)h+='<div class="hi-mais-it"><button type="button" class="bt" data-a="mais">Carregar mais ('+A.num(S.itens.length)+' de '+A.num(S.total)+')</button></div>';
  $("#hiLista").innerHTML=h;
}
function cliqueLista(e){
  var a=e.target.closest("[data-a]");
  if(a){if(a.getAttribute("data-a")==="mais")maisItens(a);else if(a.getAttribute("data-a")==="limpar")limpar();return;}
  var b=e.target.closest(".hi-it");if(b)abrir(b.getAttribute("data-id"));
}

/* ---------- leitura do atendimento ---------- */
async function abrir(id,semHash){
  if(!id)return;
  if(window.matchMedia("(max-width:760px)").matches&&!$("#hiGrid").classList.contains("ver"))S.yLista=window.pageYOffset;
  S.sel=id;S.det=null;if(!semHash)A.subHash(id);
  $$("#hiLista .hi-it").forEach(function(b){b.classList.toggle("sel",b.getAttribute("data-id")===id);});
  $("#hiGrid").classList.add("ver");
  $("#hiLeitura").innerHTML='<div class="vazio hi-guia">Carregando a conversa…</div>';
  var d;try{d=await A.rpc("ca_historico_chamado",{p_chamado:id});}
  catch(e){if(S.sel!==id)return;$("#hiLeitura").innerHTML='<div class="cv-top"><button type="button" class="bt sm voltar" data-a="voltar">← Atendimentos</button></div><div class="vazio hi-guia">Não foi possível abrir este atendimento.<br>'+esc(A.traduz(e))+'</div>';return;}
  if(S.sel!==id)return;
  S.det=d;desenhaLeitura();
  if(window.matchMedia("(max-width:760px)").matches)window.scrollTo(0,Math.max(0,$("#hiGrid").getBoundingClientRect().top+window.pageYOffset-parseInt(getComputedStyle(document.documentElement).getPropertyValue("--htop")||"0",10)-8));
}
function itensConversa(d){
  var it=d.mensagens.map(function(m){return {em:m.criada_em,m:m};});
  (d.eventos||[]).forEach(function(e){if(["aberto","entrou_fila"].indexOf(e.tipo)<0)it.push({em:e.criado_em,e:e});});
  return it.sort(function(a,b){return new Date(a.em)-new Date(b.em);});
}
function htmlEvento(e){
  var t=EV[e.tipo]||e.tipo,det="";
  if(e.tipo==="transferencia")det=(e.de_fila||"")+" → "+(e.para_fila||"")+(e.para_atendente?" ("+e.para_atendente+")":"");
  else if(e.tipo==="repasse")det=(e.de_atendente||"")+" → "+(e.para_atendente||"");
  else if(e.tipo==="atribuido"||e.tipo==="assumido")det=e.para_atendente||"";
  else if(e.tipo==="encerrado")det=A.nomeResultado(e.motivo);
  var mot=e.motivo&&["encerrado","aguardando_solicitante"].indexOf(e.tipo)<0?" · “"+e.motivo+"”":"";
  return '<div class="msg sis">'+A.hora(e.criado_em)+' · <b>'+esc(t)+'</b>'+(det?" · "+esc(det):"")+esc(mot)+'</div>';
}
function htmlAnexo(m){
  if(!m.anexo_path)return "";
  if(window.VozCA&&VozCA.ehAudio(m))return VozCA.html(m);var nome=m.anexo_nome||"anexo";
  if(/^image\//.test(m.anexo_mime||"")&&!/hei[cf]/.test(m.anexo_mime||""))
    return '<button type="button" class="anexo-img" data-a="anexo" data-p="'+esc(m.anexo_path)+'" title="Abrir '+esc(nome)+'"><img alt="'+esc(nome)+'" data-img="'+esc(m.anexo_path)+'"></button>';
  var ext=(nome.split(".").pop()||"").toUpperCase().slice(0,4);
  return '<button type="button" class="anexo-arq" data-a="anexo" data-p="'+esc(m.anexo_path)+'"><span class="anexo-ic">'+esc(ext||"ARQ")+'</span><span class="anexo-nome">'+esc(nome)+'</span></button>';
}
function htmlMsg(m,d){
  if(m.autor==="sistema")return '<div class="msg sis">'+esc(m.conteudo)+'</div>';
  var cls=m.interna?"nota":m.autor==="atendente"?"eu":m.autor==="bot"?"bot":"";
  var quem=m.interna?"Nota interna · "+(m.atendente||""):m.autor==="bot"?"Assistente":m.autor==="atendente"?(m.atendente||"Atendente"):d.solicitante.nome+" (consultor)";
  var chk=m.autor==="atendente"&&!m.interna?' <span class="chk'+(m.lida_em?" lida":"")+'" title="'+(m.lida_em?"Lida pelo consultor":"Entregue")+'">✓✓</span>':"";
  return '<div class="msg '+cls+'"><div class="au">'+esc(quem)+'</div>'+esc(m.conteudo||"")+htmlAnexo(m)+'<div class="hr">'+A.hora(m.criada_em)+chk+'</div></div>';
}
function htmlColeta(d){
  var it=d.resumo_itens&&d.resumo_itens.length?d.resumo_itens:(d.resumo||"").split("\n").filter(Boolean).map(function(l){var i=l.indexOf(": ");return {rotulo:l.slice(0,i),valor:l.slice(i+2)};});
  if(!it.length)return "";
  return '<div class="coleta"><h4>Coletado pelo assistente · '+esc(d.assunto.nome)+'</h4><dl>'+it.map(function(c){return '<dt>'+esc(c.rotulo)+'</dt><dd>'+esc(c.valor)+'</dd>';}).join("")+'</dl></div>';
}
function ficha(rot,val,cl){return '<div class="hi-fi'+(cl?" "+cl:"")+'"><span>'+rot+'</span><b>'+val+'</b></div>';}
function desenhaLeitura(){
  var d=S.det,s=d.solicitante,av=d.avaliacao;
  var fim=d.status==="desistiu"?d.desistencia_em:d.encerrado_em;
  var res=d.status==="encerrado"?esc(A.nomeResultado(d.resultado)):d.status==="desistiu"?"Desistência"+(d.desistencia_etapa?" ("+esc({fluxo:"no assistente",fila:"na fila",atendimento:"no atendimento"}[d.desistencia_etapa]||d.desistencia_etapa)+")":""):esc(A.STATUS[d.status]||d.status);
  var conversa="",ult="";
  itensConversa(d).forEach(function(x){var dia=A.data(x.em);if(dia!==ult){ult=dia;conversa+='<div class="msg sis dia"><b>'+dia+'</b></div>';}conversa+=x.e?htmlEvento(x.e):htmlMsg(x.m,d);});
  var notas=d.mensagens.filter(function(m){return m.interna;}).length;
  $("#hiLeitura").innerHTML=
    '<div class="cv-top"><button type="button" class="bt sm voltar" data-a="voltar">← Atendimentos</button>'+
      '<div class="quem"><b>'+esc(s.nome)+'</b><div class="sub">'+esc(d.assunto.nome)+' · '+esc(d.area.nome)+' · <span class="id">'+esc(d.protocolo)+'</span></div></div>'+
      '<div class="cv-acoes"><button type="button" class="bt sm" data-a="link" title="Copia o endereço deste atendimento para mandar a um colega com acesso">Copiar link</button><button type="button" class="bt sm" data-a="imprimir">Imprimir</button></div></div>'+
    '<div class="hi-corpo" id="hiCorpo">'+
      '<div class="hi-ficha">'+
        ficha("Situação",'<span class="hi-sit">'+situacao(d)+'</span>')+
        ficha("Aberto em",A.dataHora(d.entrou_fila_em||d.criado_em))+
        ficha(d.status==="desistiu"?"Desistiu em":"Encerrado em",fim?A.dataHora(fim):"—")+
        ficha("Atendido por",esc(d.atendente?d.atendente.nome:"Ninguém assumiu"))+
        ficha("Espera na fila",A.dur(minutos(d.espera_seg)))+
        ficha("Atendimento",A.dur(minutos(d.atendimento_seg)))+
        ficha("Consultor",esc(s.nome)+'<span class="sub"> · matrícula '+esc(s.matricula)+'</span>')+
        ficha("Loja / regional",esc(s.equipe||"Não informada"))+
        (d.documento_numero?ficha("Documento",esc(d.documento_tipo||"Documento")+" "+esc(d.documento_numero)):"")+
        (d.status==="encerrado"?ficha("Avaliação",av?'<span class="notaChip '+notaCls(av.nota)+'">'+av.nota+' de 10</span>':"Não respondida"):"")+
        (d.qtd_transferencias?ficha("Transferências",A.num(d.qtd_transferencias)):"")+
      '</div>'+
      (d.resultado_obs?'<div class="hi-obs"><span>Observação do encerramento</span>'+esc(d.resultado_obs)+'</div>':"")+
      (av&&av.comentario?'<div class="hi-obs hi-coment"><span>Comentário do consultor na avaliação</span>“'+esc(av.comentario)+'”</div>':"")+
      (d.desistencia_motivo?'<div class="hi-obs"><span>Motivo da desistência</span>'+esc(d.desistencia_motivo)+'</div>':"")+
      '<div class="hi-tit"><h4>Conversa completa</h4><span class="hi-leg"><i class="lg-cons"></i>Consultor <i class="lg-at"></i>Atendente'+(notas?' <i class="lg-nota"></i>Nota interna (o consultor não vê)':"")+'</span></div>'+
      '<div class="cv-msgs hi-msgs" id="hiMsgs">'+htmlColeta(d)+(conversa||'<div class="msg sis">Sem mensagens neste atendimento.</div>')+'</div>'+
      '<div class="hi-tit"><h4>Outros atendimentos deste consultor ('+d.outros.length+')</h4></div>'+
      '<div class="hist hi-outros">'+(d.outros.length?d.outros.map(function(h){
        return '<button type="button" data-a="outro" data-id="'+esc(h.id)+'"><b>'+esc(h.assunto)+'</b> · '+A.data(h.criado_em)+' · <span class="id">'+esc(h.protocolo)+'</span><br><span class="sub">'+
          esc(h.status==="encerrado"?A.nomeResultado(h.resultado):A.STATUS[h.status]||h.status)+(h.documento_numero?" · "+esc(h.documento_numero):"")+'</span></button>';}).join(""):
        '<span class="sub">Nenhum outro atendimento deste consultor nas áreas que você pode ver.</span>')+'</div>'+
    '</div>';
  var el=$("#hiMsgs");
  $$("img[data-img]:not([src])",el).forEach(function(img){A.linkArquivo(img.getAttribute("data-img")).then(function(u){img.src=u;}).catch(function(){img.parentNode.classList.add("falhou");});});
  if(window.VozCA){VozCA.ligarTocadores(el,A.linkArquivo,function(t){A.toast(t,"erro");});VozCA.prepararLinks(el,A.linkArquivo);}
  var c=$("#hiCorpo");if(c)c.scrollTop=0;
}
function voltar(){
  S.sel=null;S.det=null;A.subHash("");
  $("#hiGrid").classList.remove("ver");
  $$("#hiLista .hi-it").forEach(function(b){b.classList.remove("sel");});
  $("#hiLeitura").innerHTML='<div class="vazio hi-guia"><b>Escolha um atendimento na lista</b></div>';
  if(window.matchMedia("(max-width:760px)").matches)window.scrollTo(0,S.yLista||0);
}
function cliqueLeitura(e){
  var b=e.target.closest("[data-a]");if(!b)return;var a=b.getAttribute("data-a");
  if(a==="voltar")voltar();
  else if(a==="outro")abrir(b.getAttribute("data-id"));
  else if(a==="imprimir")A.imprimir($("#hiLeitura"));
  else if(a==="link"){var u=location.origin+location.pathname+"#historico/"+S.sel;
    var ok=function(){A.toast("Link copiado. Só abre para quem tem acesso a esta área.","ok");};
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(u).then(ok,function(){A.toast(u);});else A.toast(u);}
  else if(a==="anexo"){
    if(b.classList.contains("anexo-img")&&window.VisorCA){var bs=$$("#hiMsgs .anexo-img[data-p]");
      VisorCA.abrir(bs.map(function(x){return {path:x.getAttribute("data-p"),nome:(x.getAttribute("title")||"").replace(/^Abrir /,"")||"Foto"};}),bs.indexOf(b),A.linkArquivo);return;}
    var w=window.open("","_blank");
    A.linkArquivo(b.getAttribute("data-p")).then(function(u){if(w)w.location=u;else location.href=u;}).catch(function(er){if(w)w.close();A.toast(A.traduz(er),"erro");});}
}

/* ---------- Excel do recorte (todas as páginas, até 5.000 linhas) ---------- */
async function baixarExcel(){
  var bt=$("#hiCsv");bt.disabled=true;bt.textContent="Gerando…";
  try{var tudo=[],pg;
    do{pg=await A.rpc("ca_historico_buscar",args(tudo.length,200));tudo=tudo.concat(pg.itens||[]);}while((pg.itens||[]).length===200&&tudo.length<5000);
    var cab=["Protocolo","Aberto em","Encerrado em","Área","Assunto","Consultor","Matrícula","Loja/regional","Atendente","Situação","Resultado","Tipo do documento","Nº do documento","Espera (min)","Atendimento (min)","Nota","Comentário","Transferências","Mensagens"];
    A.baixarCsv("historico_atendimentos","Histórico de atendimentos",recorteTxt()+(tudo.length<S.total?" · primeiras "+tudo.length+" linhas":""),cab,tudo.map(function(c){
      return [c.protocolo,A.dataHora(c.criado_em),c.encerrado_em?A.dataHora(c.encerrado_em):"",c.area,c.assunto,c.solicitante,c.matricula,c.equipe||"",c.atendente||"",
        c.status==="encerrado"?"Encerrado":c.status==="desistiu"?"Desistência":(A.STATUS[c.status]||c.status),c.resultado?A.nomeResultado(c.resultado):"",c.documento_tipo||"",c.documento_numero||"",
        c.espera_seg!=null?A.num(c.espera_seg/60,1):"",c.atendimento_seg!=null?A.num(c.atendimento_seg/60,1):"",c.nota!=null?c.nota:"",c.comentario||"",c.qtd_transferencias||0,c.mensagens||0];}));
  }catch(e){A.toast(A.traduz(e),"erro");}
  finally{bt.disabled=!S.total;bt.textContent="Baixar Excel";}
}

/* ---------- administração: quem pode ver cada área ---------- */
async function quemVe(){
  var ls;try{ls=await Promise.all([A.rpc("ca_admin_listar",{p_entidade:"historico_acesso"}),A.rpc("ca_admin_listar",{p_entidade:"atendentes"}),A.rpc("ca_admin_listar",{p_entidade:"areas"})]);}
  catch(e){A.toast(A.traduz(e),"erro");return;}
  var ac=ls[0],ats=ls[1].filter(function(a){return a.ativo!==false;}),ars=ls[2].sort(function(a,b){return (a.ordem||0)-(b.ordem||0);});
  var adms=ats.filter(function(a){return a.papel==="admin";}).map(function(a){return a.nome;}).sort();
  var corpo='<p class="ajuda" style="margin-top:0">Administradores veem todas as áreas: '+esc(adms.join(", ")||"—")+'. Para mudar o acesso de alguém, abra a pessoa em Cadastros › Atendentes e marque as áreas em “Histórico de atendimentos”.</p>'+
    ars.map(function(ar){var ns=ac.filter(function(h){return h.area_id===ar.id;}).map(function(h){var a=ats.find(function(x){return x.id===h.atendente_id;});return a&&a.papel!=="admin"?a.nome:null;}).filter(Boolean).sort();
      return '<div class="hi-quem"><b>'+esc(ar.nome)+'</b><span>'+(ns.length?ns.map(esc).join(", "):'<span class="sub">Só administradores</span>')+'</span></div>';}).join("");
  var m=A.modal({titulo:"Quem pode ver o histórico de cada área",corpo:corpo,rodape:'<button type="button" class="bt" data-x>Fechar</button><button type="button" class="bt pri" id="hiIrCad">Abrir Cadastros › Atendentes</button>'});
  $("#hiIrCad",m.el).addEventListener("click",function(){m.fechar();A.irPara("cadastros","atendentes");});
}

A.modulos.historico={
  mostrar:function(sub){
    if(!A.hist||!areasOk().length){$("#pane-historico").innerHTML='<div class="vazio card">Você ainda não tem acesso ao histórico de nenhuma área. Peça à administração da Central.</div>';S.montado=false;return;}
    if(!S.montado){montar();desenhaAcesso();recarregar();}
    else if(!S.itens.length&&!S.carregando)recarregar();
    if(sub&&sub!==S.sel)abrir(sub,true);
  }
};
})();
