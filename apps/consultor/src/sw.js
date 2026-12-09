/* Service worker: guarda a casca do app para abrir rápido e sem rede.
   Dados (Supabase) nunca são guardados em cache. */
var CACHE = "ld-__VERSAO__";
var CASCA = ["./", "index.html", "styles.css?v=__VERSAO__", "config.js?v=__VERSAO__", "motor.js?v=__VERSAO__", "api-mock.js?v=__VERSAO__",
  "api-supabase.js?v=__VERSAO__", "voz.js?v=__VERSAO__", "visor.js?v=__VERSAO__", "app.js?v=__VERSAO__", "fluxos-previa.js?v=__VERSAO__", "icone.svg", "icone-32.png", "icone-192.png", "icone-512.png", "icone-512-maskable.png", "icone-180-ios.png", "icone-selo-96.png", "manifest.webmanifest"];
self.addEventListener("install", function (e) { e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(CASCA); }).then(function () { return self.skipWaiting(); })); });
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin) return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).catch(function () { return caches.match("index.html"); }));
    return;
  }
  e.respondWith(caches.match(e.request).then(function (r) { return r || fetch(e.request); }));
});

/* Notificação (Web Push, igual WhatsApp): chega mesmo com o app fechado.
   O servidor (Edge Function ca-push) manda {titulo, corpo, url, tag, badge}. Mesma conversa = mesma tag:
   a nova substitui a anterior e toca de novo. Tocar abre a conversa. */
self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { corpo: e.data ? e.data.text() : "" }; }
  var tarefas = [self.registration.showNotification(d.titulo || "Araguaia Connect", {
    body: d.corpo || "Você tem uma mensagem nova.",
    icon: "icone-192.png",
    badge: "icone-selo-96.png",
    tag: d.tag || undefined,
    renotify: !!d.tag,
    vibrate: [180, 80, 180],
    timestamp: Date.now(),
    data: { url: d.url || "./" }
  })];
  if (d.badge && self.navigator && self.navigator.setAppBadge) tarefas.push(self.navigator.setAppBadge(d.badge).catch(function () {}));
  e.waitUntil(Promise.all(tarefas));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var alvo = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope).href;
  var hash = alvo.indexOf("#") >= 0 ? alvo.slice(alvo.indexOf("#")) : "#/";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (cs) {
    var c = cs.filter(function (x) { return x.url.indexOf(self.registration.scope) === 0; })[0];
    if (c) { c.postMessage({ abrir: hash }); return c.focus(); }
    return self.clients.openWindow(alvo);
  }));
});
// O navegador trocou a inscrição sozinho: avisa o app aberto para gravar a nova no servidor.
self.addEventListener("pushsubscriptionchange", function (e) {
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (cs) {
    cs.forEach(function (c) { c.postMessage({ pushTrocou: true }); });
  }));
});
