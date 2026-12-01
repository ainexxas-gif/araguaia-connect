/* Araguaia Connect · Mensagens de voz (gravar e ouvir), igual no app do consultor e no painel.
   Fonte única: compartilhado/voz.js. Os dois montar.py copiam este arquivo; não editar a cópia.

   Formatos: o Safari/iPhone grava audio/mp4 (AAC) e o Chrome/Android grava audio/webm (Opus) ou,
   nas versões novas, audio/mp4. Preferimos mp4 quando o navegador grava, porque toca em todo lugar
   (iPhone antigo inclusive). O tipo vai sem parâmetros (";codecs=...") para o Storage aceitar.

   Uso:
     VozCA.suportado()                       -> true se o navegador grava
     VozCA.ligarBotao(botao, opcoes)         -> segurar = grava e solta envia; toque = trava com Cancelar/Enviar
         opcoes: { linha: elemento a esconder durante a gravação,
                   enviar: async function (arquivo, segundos) {}, erro: function (texto) {} }
     VozCA.html(mensagem)                    -> tocador da bolha (precisa de anexo_path e anexo_mime audio/*)
     VozCA.ligarTocadores(container, link)   -> uma vez por container; link(path) devolve a URL assinada
     VozCA.prepararLinks(container, link)    -> busca as URLs antes do toque (o iPhone só toca dentro do toque)
*/
(function () {
  "use strict";
  var MAX_SEG = 900, MIN_MS = 800, SEGURAR_MS = 450, CANCELAR_PX = 90;
  var TIPOS = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
  /* Ícones desenhados (o emoji muda de cara em cada aparelho e no Windows fica fino e sem cor) */
  var ICONES = {
    mic: "M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z",
    lixo: "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z",
    play: "M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z",
    pausa: "M6 19h4V5H6v14zm8-14v14h4V5h-4z",
    enviar: "M3.4 20.4l17.45-7.48a1 1 0 0 0 0-1.84L3.4 3.6a.993.993 0 0 0-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z"
  };
  function icone(n, tam) { tam = tam || 24; return '<svg viewBox="0 0 24 24" width="' + tam + '" height="' + tam + '" fill="currentColor" aria-hidden="true" focusable="false"><path d="' + ICONES[n] + '"/></svg>'; }
  var EXT = { "audio/mp4": "m4a", "audio/webm": "webm", "audio/ogg": "ogg", "audio/aac": "aac", "audio/mpeg": "mp3", "audio/wav": "wav" };

  function suportado() {
    return !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext !== false);
  }
  function tipoGravacao() {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
    for (var i = 0; i < TIPOS.length; i++) if (MediaRecorder.isTypeSupported(TIPOS[i])) return TIPOS[i];
    return "";
  }
  function semParametros(t) { return String(t || "").split(";")[0].trim().toLowerCase(); }
  function mmss(s) { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function textoErro(e) {
    var n = e && e.name;
    if (n === "NotAllowedError" || n === "SecurityError") return "O microfone está bloqueado. Libere o microfone para este site nas configurações do navegador e tente de novo.";
    if (n === "NotFoundError" || n === "OverconstrainedError") return "Nenhum microfone encontrado neste aparelho.";
    if (n === "NotReadableError") return "O microfone está em uso por outro app. Feche a ligação ou o outro app e tente de novo.";
    return (e && e.message) || "Não foi possível gravar o áudio.";
  }

  /* ---------- Gravação ---------- */
  async function gravar() {
    if (!suportado()) throw new Error("Este navegador não grava áudio. Atualize o navegador ou use o Chrome/Safari.");
    var stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    var tipo = tipoGravacao(), rec;
    try { rec = tipo ? new MediaRecorder(stream, { mimeType: tipo, audioBitsPerSecond: 48000 }) : new MediaRecorder(stream); }
    catch (e) { rec = new MediaRecorder(stream); }
    var partes = [], inicio = Date.now(), fim = null, ctx = null, an = null, buf = null;
    rec.ondataavailable = function (e) { if (e.data && e.data.size) partes.push(e.data); };
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) { ctx = new AC(); an = ctx.createAnalyser(); an.fftSize = 256; buf = new Uint8Array(an.fftSize); ctx.createMediaStreamSource(stream).connect(an); }
    } catch (e) { ctx = null; an = null; }
    rec.start(250);
    function soltar() {
      stream.getTracks().forEach(function (t) { t.stop(); });
      if (ctx && ctx.close) ctx.close().catch(function () {});
    }
    return {
      ms: function () { return (fim || Date.now()) - inicio; },
      nivel: function () {
        if (!an) return 0.3 + 0.2 * Math.sin(Date.now() / 120);
        an.getByteTimeDomainData(buf);
        var s = 0; for (var i = 0; i < buf.length; i++) { var v = (buf[i] - 128) / 128; s += v * v; }
        return Math.min(1, Math.sqrt(s / buf.length) * 4);
      },
      parar: function () {
        return new Promise(function (ok) {
          fim = Date.now();
          rec.onstop = function () {
            soltar();
            var mime = semParametros(rec.mimeType || tipo || (partes[0] && partes[0].type)) || "audio/webm";
            var blob = new Blob(partes, { type: mime });
            var nome = "audio-" + new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "") + "." + (EXT[mime] || "webm");
            var arq;
            try { arq = new File([blob], nome, { type: mime }); } catch (e) { arq = blob; arq.name = nome; }
            ok({ arquivo: arq, mime: mime, segundos: Math.max(1, Math.round((fim - inicio) / 1000)) });
          };
          if (rec.state !== "inactive") { try { rec.requestData(); } catch (e) { /* ok */ } rec.stop(); } else rec.onstop();
        });
      },
      cancelar: function () { fim = Date.now(); rec.onstop = soltar; if (rec.state !== "inactive") rec.stop(); else soltar(); }
    };
  }

  /* ---------- Barra de gravação (ocupa a linha do compositor; o microfone fica, para o dedo não perder o toque) ---------- */
  var ativos = 0;
  function estilo() {
    if (document.getElementById("voz-css")) return;
    var s = document.createElement("style"); s.id = "voz-css";
    s.textContent =
      ".voz-ativa>*:not(.voz-barra):not(.voz-mic){display:none!important}" +
      ".voz-ativa.voz-travada>.voz-mic{display:none!important}" +
      ".voz-ativa:not(.voz-travada)>.voz-mic{background:#D93025!important;color:#fff!important;transform:scale(1.18);box-shadow:0 0 0 6px rgba(217,48,37,.18)}" +
      ".voz-mic svg{display:block;pointer-events:none}" +
      ".voz-mic{touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;transition:transform .15s}" +
      ".voz-barra{flex:1;min-width:0;display:flex;align-items:center;gap:8px;min-height:46px;padding:0 6px 0 4px;border-radius:23px;background:var(--card2,#F0F4FA);border:1px solid var(--borda,#D9E2EC);overflow:hidden;-webkit-user-select:none;user-select:none}" +
      ".voz-barra button{flex:0 0 auto;border:0;background:none;font:inherit;cursor:pointer;color:inherit}" +
      ".voz-lixo{width:38px;height:38px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;opacity:.75}.voz-lixo:hover{background:rgba(217,48,37,.12)}" +
      ".voz-ponto{flex:0 0 auto;width:10px;height:10px;border-radius:50%;background:#D93025;animation:vozPisca 1s infinite}" +
      "@keyframes vozPisca{50%{opacity:.25}}" +
      ".voz-tempo{flex:0 0 auto;font-variant-numeric:tabular-nums;font-weight:700;min-width:38px}" +
      ".voz-onda{flex:1;min-width:0;display:flex;align-items:center;justify-content:flex-end;gap:2px;height:26px;overflow:hidden}" +
      ".voz-onda i{flex:0 0 3px;border-radius:2px;background:currentColor;opacity:.55}" +
      ".voz-dica{flex:0 0 auto;font-size:12.5px;opacity:.7;white-space:nowrap;transition:transform .05s}" +
      ".voz-travada .voz-dica,.voz-barra.enviando .voz-onda{display:none}" +
      ".voz-barra .voz-enviar{display:none;width:40px;height:40px;border-radius:50%;background:#3F8C00!important;color:#fff!important;font-size:17px;align-items:center;justify-content:center}" +
      ".voz-travada .voz-barra .voz-enviar{display:inline-flex}" +
      ".voz{display:flex;align-items:center;gap:8px;min-width:210px;max-width:280px;margin:2px 0 4px;white-space:normal}" +
      ".voz-play{flex:0 0 auto;width:38px;height:38px;border-radius:50%;border:0;background:#003D7C;color:#fff;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}" +
      ".voz-trilha{flex:1;min-width:0;display:flex;align-items:center;gap:2px;height:30px;cursor:pointer}" +
      ".voz-trilha i{flex:1 1 0;max-width:4px;min-width:2px;border-radius:2px;background:currentColor;opacity:.3}" +
      ".voz-trilha i.ok{opacity:1;background:#1A8CFF}" +
      ".voz-dur{flex:0 0 auto;font-size:12px;font-variant-numeric:tabular-nums;opacity:.75;min-width:32px;text-align:right}" +
      ".voz-vel{flex:0 0 auto;border:0;border-radius:10px;background:rgba(0,0,0,.08);color:inherit;font:inherit;font-size:11.5px;font-weight:700;padding:3px 7px;min-height:32px;min-width:38px;cursor:pointer}" +
      ".voz.falhou .voz-trilha::after{content:'Áudio indisponível';font-size:12px;opacity:.75;white-space:nowrap}.voz.falhou .voz-trilha i{display:none}" +
      "@media (prefers-reduced-motion:reduce){.voz-ponto{animation:none}.voz-mic{transition:none}}";
    document.head.appendChild(s);
  }
  function ligarBotao(botao, o) {
    if (!botao || botao._voz) return; botao._voz = true;
    if (!suportado()) { botao.hidden = true; return; }
    var g = null, barra = null, estado = "", x0 = 0, t0 = 0, soltou = false, timer = 0, ondas = [];
    botao.classList.add("voz-mic");
    function linha() { return o.linha || botao.parentNode; }
    estilo();

    function montarBarra() {
      barra = document.createElement("div");
      barra.className = "voz-barra";
      barra.setAttribute("role", "group"); barra.setAttribute("aria-label", "Gravando áudio");
      barra.innerHTML = '<button type="button" class="voz-lixo" aria-label="Cancelar áudio" title="Cancelar">' + icone("lixo", 22) + '</button>' +
        '<span class="voz-ponto" aria-hidden="true"></span><span class="voz-tempo" aria-live="off">0:00</span>' +
        '<span class="voz-onda" aria-hidden="true"></span><span class="voz-dica">◀ deslize para cancelar</span>' +
        '<button type="button" class="voz-enviar" aria-label="Enviar áudio" title="Enviar áudio">' + icone("enviar", 20) + '</button>';
      linha().classList.add("voz-ativa"); linha().insertBefore(barra, botao); ativos++;
      barra.querySelector(".voz-lixo").addEventListener("click", function () { terminar(false); });
      barra.querySelector(".voz-enviar").addEventListener("click", function () { terminar(true); });
      ondas = [];
    }
    function desmontar() {
      clearInterval(timer); timer = 0;
      if (barra) { if (barra.parentNode) barra.parentNode.removeChild(barra); ativos--; }
      barra = null;
      linha().classList.remove("voz-ativa", "voz-travada");
      estado = ""; g = null;
    }
    function tique() {
      if (!g || !barra) return;
      if (!barra.isConnected) { g.cancelar(); g = null; desmontar(); return; } // a tela foi redesenhada
      var s = g.ms() / 1000;
      barra.querySelector(".voz-tempo").textContent = mmss(Math.floor(s));
      ondas.push(g.nivel()); if (ondas.length > 40) ondas.shift();
      barra.querySelector(".voz-onda").innerHTML = ondas.map(function (v) { return '<i style="height:' + Math.round(3 + v * 21) + 'px"></i>'; }).join("");
      if (s >= MAX_SEG) terminar(true);
    }
    function travar() {
      estado = "travado";
      linha().classList.add("voz-travada");
      if (barra) barra.querySelector(".voz-dica").textContent = "";
    }
    async function comecar() {
      if (estado) return;
      estado = "iniciando"; soltou = false; montarBarra();
      try { g = await gravar(); }
      catch (e) { desmontar(); if (o.erro) o.erro(textoErro(e)); return; }
      if (estado !== "iniciando") { g.cancelar(); g = null; return; }
      estado = "gravando"; timer = setInterval(tique, 100); tique();
      if (navigator.vibrate) try { navigator.vibrate(30); } catch (e) { /* ok */ }
      if (soltou) travar(); // o pedido de permissão tirou o dedo da tela: segue gravando com Cancelar/Enviar
    }
    async function terminar(enviar) {
      if (!g) { if (estado === "iniciando") estado = "cancelado"; desmontar(); return; }
      var gg = g; g = null; clearInterval(timer);
      if (!enviar) { gg.cancelar(); desmontar(); return; }
      if (gg.ms() < MIN_MS) { gg.cancelar(); desmontar(); if (o.erro) o.erro("Áudio curto demais. Segure o microfone enquanto fala."); return; }
      if (barra) { barra.classList.add("enviando"); barra.querySelector(".voz-dica").textContent = "Enviando…"; }
      var r = await gg.parar();
      desmontar();
      try { await o.enviar(r.arquivo, r.segundos); } catch (e) { if (o.erro) o.erro((e && e.message) || "Não foi possível enviar o áudio."); }
    }

    botao.addEventListener("pointerdown", function (e) {
      if (e.button > 0 || estado) return;
      e.preventDefault();
      x0 = e.clientX; t0 = Date.now();
      try { botao.setPointerCapture(e.pointerId); } catch (er) { /* ok */ }
      comecar();
    });
    botao.addEventListener("pointermove", function (e) {
      if (estado !== "gravando" && estado !== "iniciando") return;
      var dx = e.clientX - x0;
      if (barra) barra.querySelector(".voz-dica").style.transform = "translateX(" + Math.min(0, dx) + "px)";
      if (dx < -CANCELAR_PX) terminar(false);
    });
    function aoSoltar() {
      soltou = true;
      if (estado === "gravando") { if (Date.now() - t0 >= SEGURAR_MS) terminar(true); else travar(); }
    }
    botao.addEventListener("pointerup", aoSoltar);
    botao.addEventListener("pointercancel", function () { if (estado === "gravando") travar(); soltou = true; });
    botao.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    botao.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.key === " ") && !estado) { e.preventDefault(); soltou = true; comecar(); } });
    document.addEventListener("visibilitychange", function () { if (document.hidden && estado === "gravando") travar(); });
  }

  /* ---------- Tocador na bolha ---------- */
  function gravando() { return ativos > 0; }
  function ehAudio(m) { return !!(m && m.anexo_path && /^audio\//.test(m.anexo_mime || "")); }
  function barras(path) {
    var h = 0, s = "";
    for (var i = 0; i < path.length; i++) h = (h * 31 + path.charCodeAt(i)) >>> 0;
    for (var k = 0; k < 32; k++) { h = (h * 1103515245 + 12345) >>> 0; var v = 4 + ((h >>> 16) % 17); s += '<i style="height:' + v + 'px"></i>'; }
    return s;
  }
  function html(m) {
    if (!ehAudio(m)) return "";
    var seg = Number(m.segundos) || 0;
    return '<div class="voz" data-voz="' + esc(m.anexo_path) + '" data-seg="' + seg + '">' +
      '<button type="button" class="voz-play" aria-label="Ouvir áudio">' + icone("play", 22) + '</button>' +
      '<span class="voz-trilha" role="slider" aria-label="Posição do áudio" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0">' + barras(m.anexo_path) + "</span>" +
      '<span class="voz-dur">' + (seg ? mmss(seg) : "0:00") + "</span>" +
      '<button type="button" class="voz-vel" aria-label="Velocidade">1×</button></div>';
  }
  var urls = {}, player = null, atual = null, vel = 1;
  function audioEl() {
    if (player) return player;
    player = new Audio(); player.preload = "auto";
    player.addEventListener("timeupdate", desenhar);
    player.addEventListener("ended", function () { player.currentTime = 0; desenhar(); marcar(false); atual = null; });
    player.addEventListener("pause", function () { marcar(false); });
    player.addEventListener("play", function () { marcar(true); });
    player.addEventListener("error", function () { if (atual) { atual.classList.add("falhou"); marcar(false); } });
    return player;
  }
  function duracao(el) { var d = player && isFinite(player.duration) && player.duration > 0 ? player.duration : 0; return d || Number(el.getAttribute("data-seg")) || 0; }
  function marcar(tocando) {
    if (!atual) return;
    var b = atual.querySelector(".voz-play"); b.innerHTML = icone(tocando ? "pausa" : "play", 22); b.setAttribute("aria-label", tocando ? "Pausar áudio" : "Ouvir áudio");
    atual.classList.toggle("tocando", !!tocando);
  }
  function desenhar() {
    if (!atual || !atual.isConnected) { var p = atual && document.querySelector('.voz[data-voz="' + cssEsc(atual.getAttribute("data-voz")) + '"]'); if (p) { atual = p; marcar(!player.paused); } else return; }
    var d = duracao(atual), t = player.currentTime || 0, f = d ? Math.min(1, t / d) : 0;
    var is = atual.querySelectorAll(".voz-trilha i"), n = Math.round(f * is.length);
    for (var i = 0; i < is.length; i++) is[i].classList.toggle("ok", i < n);
    atual.querySelector(".voz-trilha").setAttribute("aria-valuenow", String(Math.round(f * 100)));
    atual.querySelector(".voz-dur").textContent = mmss(t > 0 ? t : d);
  }
  function cssEsc(s) { return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, "\\$&"); }
  function prepararLinks(cont, link) {
    if (!cont || !link) return;
    cont.querySelectorAll(".voz[data-voz]").forEach(function (el) {
      var p = el.getAttribute("data-voz");
      if (atual && atual.getAttribute("data-voz") === p && atual !== el) { atual = el; marcar(player && !player.paused); desenhar(); }
      if (urls[p]) return;
      urls[p] = "…";
      link(p).then(function (u) { urls[p] = u; }).catch(function () { delete urls[p]; });
    });
  }
  function ligarTocadores(cont, link, aoErro) {
    if (!cont || cont._voz) return; cont._voz = true; estilo();
    cont.addEventListener("click", async function (e) {
      var el = e.target.closest(".voz"); if (!el) return;
      e.stopPropagation();
      var p = el.getAttribute("data-voz"), a = audioEl();
      if (e.target.closest(".voz-vel")) {
        vel = vel === 1 ? 1.5 : vel === 1.5 ? 2 : 1; a.playbackRate = vel;
        cont.ownerDocument.querySelectorAll(".voz-vel").forEach(function (b) { b.textContent = String(vel).replace(".", ",") + "×"; });
        return;
      }
      var trilha = e.target.closest(".voz-trilha");
      if (trilha && atual === el) { var r = trilha.getBoundingClientRect(), d = duracao(el); if (d) { a.currentTime = Math.max(0, Math.min(d - 0.1, (e.clientX - r.left) / r.width * d)); desenhar(); } return; }
      if (!e.target.closest(".voz-play") && !trilha) return;
      if (atual === el && !a.paused) { a.pause(); return; }
      if (atual !== el) {
        if (atual) { marcar(false); a.pause(); }
        atual = el; el.classList.remove("falhou");
        var u = urls[p] && urls[p] !== "…" ? urls[p] : null;
        if (!u) {
          try { u = await link(p); urls[p] = u; }
          catch (er) { el.classList.add("falhou"); if (aoErro) aoErro("Não foi possível abrir o áudio."); return; }
        }
        a.src = u; a.playbackRate = vel;
      }
      var pr = a.play(); a.playbackRate = vel;
      if (pr && pr.catch) pr.catch(function (er) {
        if (er && er.name === "NotSupportedError") { el.classList.add("falhou"); if (aoErro) aoErro("Este aparelho não toca este formato de áudio. Atualize o sistema ou ouça no computador."); }
      });
    });
  }

  window.VozCA = { suportado: suportado, gravando: gravando, icone: icone, ligarBotao: ligarBotao, html: html, ehAudio: ehAudio, ligarTocadores: ligarTocadores,
    prepararLinks: prepararLinks, mmss: mmss, _tipoGravacao: tipoGravacao, _semParametros: semParametros };
})();
