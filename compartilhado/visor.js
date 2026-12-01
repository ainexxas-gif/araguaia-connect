/* Araguaia Connect · Visor de fotos na própria tela (sem abrir nova aba), igual no app do consultor e no painel.
   Fonte única: compartilhado/visor.js. Os dois montar.py copiam este arquivo; não editar a cópia.

   VisorCA.abrir(fotos, indice, link)
     fotos: [{ path, nome }] (todas as fotos da conversa, para passar com ← →)
     link(path) -> Promise da URL assinada
   Fecha no X, no Esc, tocando fora da foto ou no "voltar" do celular. Toque na foto amplia; arrastar para o lado troca.
*/
(function () {
  "use strict";
  var IC = {
    fechar: "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
    ant: "M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z",
    prox: "M8.59 16.59 10 18l6-6-6-6-1.41 1.41L13.17 12z",
    baixar: "M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"
  };
  function ic(n) { return '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true" focusable="false"><path d="' + IC[n] + '"/></svg>'; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var el = null, fotos = [], i = 0, link = null, empurrou = false, foco = null, x0 = null, urlAtual = "";

  function estilo() {
    if (document.getElementById("visor-css")) return;
    var s = document.createElement("style"); s.id = "visor-css";
    s.textContent =
      ".visor{position:fixed;inset:0;z-index:9999;background:rgba(8,14,22,.94);display:flex;flex-direction:column;color:#fff;animation:visorEntra .15s ease-out}" +
      "@keyframes visorEntra{from{opacity:0}to{opacity:1}}" +
      ".visor-topo{display:flex;align-items:center;gap:8px;padding:10px 12px;padding-top:max(10px,env(safe-area-inset-top))}" +
      ".visor-nome{flex:1;min-width:0;font-size:15px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
      ".visor-cont{font-size:13px;opacity:.75;flex:0 0 auto}" +
      ".visor button,.visor a.visor-bt{flex:0 0 auto;width:44px;height:44px;border:0;border-radius:50%;background:rgba(255,255,255,.12);color:#fff;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;text-decoration:none}" +
      ".visor button:hover,.visor a.visor-bt:hover{background:rgba(255,255,255,.24)}" +
      ".visor button:focus-visible,.visor a.visor-bt:focus-visible{outline:2px solid #fff;outline-offset:2px}" +
      ".visor-palco{flex:1;min-height:0;position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:pan-y pinch-zoom}" +
      ".visor-palco img{max-width:calc(100% - 24px);max-height:calc(100% - 24px);object-fit:contain;border-radius:4px;cursor:zoom-in;box-shadow:0 8px 40px rgba(0,0,0,.5);-webkit-user-select:none;user-select:none}" +
      ".visor-palco.zoom{overflow:auto;display:block;touch-action:auto}.visor-palco.zoom img{max-width:none;max-height:none;cursor:zoom-out;margin:auto;display:block}" +
      ".visor-palco .visor-ant,.visor-palco .visor-prox{position:absolute;top:50%;transform:translateY(-50%);width:48px;height:48px}" +
      ".visor-palco .visor-ant{left:12px}.visor-palco .visor-prox{right:12px}" +
      ".visor-palco.zoom .visor-ant,.visor-palco.zoom .visor-prox{display:none}" +
      ".visor-msg{font-size:15px;opacity:.85;padding:24px;text-align:center}" +
      "@media (pointer:coarse){.visor-palco .visor-ant,.visor-palco .visor-prox{display:none}}" +
      "@media (prefers-reduced-motion:reduce){.visor{animation:none}}";
    document.head.appendChild(s);
  }

  function montar() {
    estilo();
    el = document.createElement("div");
    el.className = "visor"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Foto");
    el.innerHTML = '<div class="visor-topo"><span class="visor-nome"></span><span class="visor-cont"></span>' +
      '<a class="visor-bt visor-baixar" aria-label="Baixar foto" title="Baixar" rel="noopener">' + ic("baixar") + "</a>" +
      '<button type="button" class="visor-fechar" aria-label="Fechar" title="Fechar (Esc)">' + ic("fechar") + "</button></div>" +
      '<div class="visor-palco"><button type="button" class="visor-ant" aria-label="Foto anterior">' + ic("ant") + "</button>" +
      '<img alt=""><button type="button" class="visor-prox" aria-label="Próxima foto">' + ic("prox") + "</button></div>";
    document.body.appendChild(el);
    var palco = el.querySelector(".visor-palco"), img = palco.querySelector("img");
    el.querySelector(".visor-fechar").addEventListener("click", fechar);
    el.querySelector(".visor-ant").addEventListener("click", function (e) { e.stopPropagation(); ir(-1); });
    el.querySelector(".visor-prox").addEventListener("click", function (e) { e.stopPropagation(); ir(1); });
    el.querySelector(".visor-baixar").addEventListener("click", baixar);
    palco.addEventListener("click", function (e) {
      if (e.target === img) { palco.classList.toggle("zoom"); return; }
      if (e.target === palco && !palco.classList.contains("zoom")) fechar();
    });
    palco.addEventListener("pointerdown", function (e) { if (!palco.classList.contains("zoom") && e.isPrimary) x0 = e.clientX; });
    palco.addEventListener("pointerup", function (e) {
      if (x0 == null) return; var dx = e.clientX - x0; x0 = null;
      if (Math.abs(dx) > 60) ir(dx < 0 ? 1 : -1);
    });
    img.addEventListener("error", function () { if (img.getAttribute("src")) mensagem("Não foi possível abrir a foto."); });
  }
  function mensagem(t) {
    var palco = el.querySelector(".visor-palco"), m = palco.querySelector(".visor-msg");
    palco.querySelector("img").hidden = true;
    if (!m) { m = document.createElement("div"); m.className = "visor-msg"; palco.appendChild(m); }
    m.textContent = t;
  }
  function mostrar() {
    var f = fotos[i], palco = el.querySelector(".visor-palco"), img = palco.querySelector("img"), m = palco.querySelector(".visor-msg");
    if (m) m.remove();
    palco.classList.remove("zoom");
    img.hidden = false; img.removeAttribute("src"); img.alt = f.nome || "Foto";
    el.querySelector(".visor-nome").textContent = f.nome || "Foto";
    el.querySelector(".visor-cont").textContent = fotos.length > 1 ? (i + 1) + " de " + fotos.length : "";
    el.querySelector(".visor-ant").hidden = fotos.length < 2 || i === 0;
    el.querySelector(".visor-prox").hidden = fotos.length < 2 || i === fotos.length - 1;
    var bx = el.querySelector(".visor-baixar"); bx.removeAttribute("href"); urlAtual = "";
    var alvo = i;
    link(f.path).then(function (u) {
      if (alvo !== i || !el) return;
      urlAtual = u; img.src = u; bx.href = u;
    }).catch(function () { if (alvo === i && el) mensagem("Não foi possível abrir a foto."); });
  }
  function ir(d) { var n = i + d; if (n < 0 || n >= fotos.length) return; i = n; mostrar(); }
  async function baixar(e) {
    if (!urlAtual) { e.preventDefault(); return; }
    e.preventDefault();
    var nome = (fotos[i] && fotos[i].nome) || "foto";
    try {
      var r = await fetch(urlAtual), b = await r.blob(), u = URL.createObjectURL(b), a = document.createElement("a");
      a.href = u; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
    } catch (er) { window.open(urlAtual, "_blank", "noopener"); }
  }
  function tecla(e) {
    if (!el) return;
    if (e.key === "Escape") { e.preventDefault(); fechar(); }
    else if (e.key === "ArrowLeft") ir(-1);
    else if (e.key === "ArrowRight") ir(1);
    else if (e.key === "Tab") {
      var bs = Array.prototype.filter.call(el.querySelectorAll("button,a"), function (b) { return !b.hidden && b.offsetParent; });
      if (!bs.length) return;
      var p = bs.indexOf(document.activeElement);
      if (e.shiftKey && p <= 0) { e.preventDefault(); bs[bs.length - 1].focus(); }
      else if (!e.shiftKey && p === bs.length - 1) { e.preventDefault(); bs[0].focus(); }
    }
  }
  function aoVoltar() { if (el) { empurrou = false; fechar(); } }
  function abrir(lista, indice, fnLink) {
    if (!lista || !lista.length) return;
    fotos = lista; i = Math.max(0, Math.min(lista.length - 1, indice || 0)); link = fnLink;
    foco = document.activeElement;
    if (!el) {
      montar();
      document.addEventListener("keydown", tecla, true);
      try { history.pushState({ visorCA: 1 }, ""); empurrou = true; window.addEventListener("popstate", aoVoltar); } catch (e) { empurrou = false; }
      document.documentElement.style.overflow = "hidden";
    }
    mostrar();
    el.querySelector(".visor-fechar").focus({ preventScroll: true });
  }
  function fechar() {
    if (!el) return;
    el.remove(); el = null;
    document.removeEventListener("keydown", tecla, true);
    window.removeEventListener("popstate", aoVoltar);
    document.documentElement.style.overflow = "";
    if (empurrou) { empurrou = false; try { history.back(); } catch (e) { /* ok */ } }
    if (foco && foco.focus && foco.isConnected) foco.focus({ preventScroll: true });
  }
  window.VisorCA = { abrir: abrir, fechar: fechar, aberto: function () { return !!el; } };
})();
