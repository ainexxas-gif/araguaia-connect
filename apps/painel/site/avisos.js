/* Tempo real e avisos do console.
   - Realtime do Supabase por WebSocket (protocolo Phoenix, sem biblioteca), escutando chamados e mensagens
     do schema central_atendimento. O Realtime respeita o RLS da migração 4: cada atendente só recebe o que pode ver.
     O evento só avisa que algo mudou; a tela busca os dados de novo pelas funções ca_*.
   - Som (gerado no navegador, sem arquivo), título da aba piscando e notificação do sistema
     quando chega atendimento novo ou mensagem do consultor. Preferência de som fica neste navegador. */
(function(){
"use strict";
var A=window.A,CFG=A.cfg;

/* ---------- Realtime ---------- */
var RT={ws:null,ref:0,hb:null,tkTimer:null,espera:1000,aoMudar:null,ligado:false,deb:null,topico:"realtime:ca-painel"};
function mandar(o){if(RT.ws&&RT.ws.readyState===1)RT.ws.send(JSON.stringify(o));}
function avisarMudou(){clearTimeout(RT.deb);RT.deb=setTimeout(function(){if(RT.aoMudar)RT.aoMudar();},250);}
async function entrar(){
  var tk=await A.tokenAtual();if(!tk)return;
  mandar({topic:RT.topico,event:"phx_join",ref:String(++RT.ref),payload:{access_token:tk,config:{
    broadcast:{self:false},presence:{key:""},
    postgres_changes:[{event:"*",schema:"central_atendimento",table:"chamados"},{event:"INSERT",schema:"central_atendimento",table:"mensagens"}]}}});
}
function conectar(){
  if(window.MOCK||!CFG.supabaseUrl||(RT.ws&&RT.ws.readyState<=1))return;
  var ws;try{ws=new WebSocket(CFG.supabaseUrl.replace(/^http/,"ws")+"/realtime/v1/websocket?apikey="+encodeURIComponent(CFG.chave)+"&vsn=1.0.0");}
  catch(e){return;}
  RT.ws=ws;
  ws.onopen=function(){RT.espera=1000;entrar();
    clearInterval(RT.hb);RT.hb=setInterval(function(){mandar({topic:"phoenix",event:"heartbeat",payload:{},ref:String(++RT.ref)});},25000);
    /* o token do login vence em 1 h: renova e entrega ao canal antes disso */
    clearInterval(RT.tkTimer);RT.tkTimer=setInterval(async function(){var tk=await A.tokenAtual();if(tk)mandar({topic:RT.topico,event:"access_token",ref:String(++RT.ref),payload:{access_token:tk}});},10*60000);};
  ws.onmessage=function(ev){var m;try{m=JSON.parse(ev.data);}catch(e){return;}
    if(m.topic!==RT.topico)return;
    if(m.event==="phx_reply"&&m.payload&&m.payload.status==="ok"&&!RT.ligado){RT.ligado=true;avisarMudou();}
    if(m.event==="phx_reply"&&m.payload&&m.payload.status==="error"&&window.console)console.warn("Realtime recusou o canal",m.payload.response);
    if(m.event==="system"&&m.payload&&m.payload.status==="error"&&window.console)console.warn("Realtime",m.payload.message);
    if(m.event==="postgres_changes")avisarMudou();
    if(m.event==="phx_close"||m.event==="phx_error"){RT.ligado=false;try{ws.close();}catch(e){}}};
  ws.onclose=function(){RT.ligado=false;clearInterval(RT.hb);clearInterval(RT.tkTimer);if(RT.ws!==ws)return;RT.ws=null;
    setTimeout(conectar,RT.espera);RT.espera=Math.min(RT.espera*2,30000);};
}
/* volta da aba/rede: reconecta na hora se caiu */
window.addEventListener("online",function(){RT.espera=1000;conectar();});
document.addEventListener("visibilitychange",function(){if(!document.hidden)conectar();});

/* ---------- som (Web Audio: liberado no primeiro clique ou tecla, regra dos navegadores) ---------- */
var ctx=null;
function audio(){if(!ctx){var C=window.AudioContext||window.webkitAudioContext;if(!C)return null;try{ctx=new C();}catch(e){return null;}}
  if(ctx.state==="suspended")ctx.resume().catch(function(){});return ctx;}
function liberar(){audio();document.removeEventListener("pointerdown",liberar,true);document.removeEventListener("keydown",liberar,true);}
document.addEventListener("pointerdown",liberar,true);document.addEventListener("keydown",liberar,true);
function nota(c,f,ini,dur,vol){var o=c.createOscillator(),g=c.createGain(),t=c.currentTime+ini;
  o.type="sine";o.frequency.value=f;g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(vol,t+0.02);
  g.gain.exponentialRampToValueAtTime(0.0001,t+dur);o.connect(g);g.connect(c.destination);o.start(t);o.stop(t+dur+0.05);}
function tocar(tipo){if(!somLigado())return;var c=audio();if(!c||c.state!=="running")return;
  if(tipo==="chamado"){nota(c,784,0,0.22,0.35);nota(c,1047,0.16,0.22,0.35);nota(c,1319,0.32,0.4,0.35);}   /* sol-dó-mi, sobe: chegou gente */
  else{nota(c,880,0,0.16,0.22);nota(c,1175,0.12,0.22,0.22);}}                                            /* duas notas curtas: mensagem */

/* ---------- preferência (só neste navegador) ---------- */
var CH="cai.som";
function somLigado(){return A.ls.get(CH)!=="0";}
function desenhaBotao(){var b=A.$("#btAviso");if(!b)return;var on=somLigado();
  /* alto-falante em linha (Fabrizzio achou o sino 🔔 com cara de antigo); com som: duas ondas; sem som: um x */
  var ic='<svg class="icSom" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z"/>'+
    (on?'<path d="M15.5 9.2a4 4 0 0 1 0 5.6"/><path d="M18.2 6.6a7.6 7.6 0 0 1 0 10.8"/>':'<path d="M16 9.5l5 5M21 9.5l-5 5"/>')+'</svg>';
  b.innerHTML=ic;b.setAttribute("aria-label",on?"Som ligado":"Som desligado");b.classList.toggle("mudo",!on);b.setAttribute("aria-pressed",on?"true":"false");
  b.title=on?"Toca um som e avisa quando chega atendimento novo. Clique para silenciar.":"Sem som. Clique para voltar a avisar com som.";}
function ligarBotao(){var b=A.$("#btAviso");if(!b)return;desenhaBotao();
  b.addEventListener("click",function(){var on=!somLigado();A.ls.set(CH,on?"1":"0");desenhaBotao();
    if(on){pedirPermissao();tocar("chamado");A.toast("Som ligado. Você ouve quando chegar atendimento novo.","ok");}});}
function pedirPermissao(){if("Notification" in window&&Notification.permission==="default"){try{var p=Notification.requestPermission();if(p&&p.catch)p.catch(function(){});}catch(e){}}}
/* primeiro clique na página também pede a permissão de notificação (o navegador exige um gesto) */
document.addEventListener("click",function pede(){document.removeEventListener("click",pede,true);if(somLigado())pedirPermissao();},true);

/* ---------- título piscando ---------- */
var tit={timer:null,txt:""};
function piscar(txt){tit.txt=txt;if(tit.timer)return;var alt=false;
  tit.timer=setInterval(function(){alt=!alt;document.title=alt?"🔔 "+tit.txt:(A.tituloBase||A.cfg.nomeProduto);},1000);}
function pararPiscar(){if(!tit.timer)return;clearInterval(tit.timer);tit.timer=null;document.title=A.tituloBase||A.cfg.nomeProduto;}
function atento(){return !document.hidden&&document.hasFocus();}
window.addEventListener("focus",pararPiscar);
document.addEventListener("visibilitychange",function(){if(atento())pararPiscar();});

/* ---------- notificação do sistema ---------- */
function notificar(titulo,corpo,id){
  if(!("Notification" in window)||Notification.permission!=="granted"||atento())return;
  try{var n=new Notification(titulo,{body:corpo,tag:"ca-"+(id||"x"),renotify:true,icon:"favicon32.png"});
    n.onclick=function(){window.focus();n.close();if(id&&A.modulos.console&&A.modulos.console.abrir)A.modulos.console.abrir(id);};}catch(e){}
}

/* ---------- API para o console ---------- */
A.avisos={
  ligar:function(aoMudar){RT.aoMudar=aoMudar;conectar();},
  aoVivo:function(){return RT.ligado;},
  piscando:function(){return !!tit.timer;},
  /* lista de chamados que acabaram de aparecer para mim (fila das minhas filas ou distribuídos para mim) */
  chamadosNovos:function(lista){if(!lista.length)return;var c=lista[0],q=lista.length;
    var t=q>1?q+" atendimentos novos":"Novo atendimento",corpo=q>1?lista.map(function(x){return x.solicitante.nome+" · "+x.assunto.nome;}).slice(0,4).join("\n"):
      c.solicitante.nome+" · "+c.assunto.nome+(c.fila&&c.fila.nome?"\n"+c.fila.nome:"");
    tocar("chamado");if(!atento())piscar(t);notificar(t,corpo,q===1?c.id:null);},
  /* mensagem do consultor num chamado meu que não está aberto na tela (ou a aba está em segundo plano) */
  mensagemNova:function(c){tocar("msg");if(!atento())piscar("Mensagem de "+c.solicitante.nome);
    notificar("Mensagem de "+c.solicitante.nome,(c.resumo||c.assunto.nome||"").split("\n")[0],c.id);}
};
ligarBotao();
})();
