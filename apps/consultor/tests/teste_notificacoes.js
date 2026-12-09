// Teste da notificação no celular (Web Push). O Chromium de teste não tem serviço de push,
// então o teste troca Notification, PushManager e o service worker por versões falsas e confere
// o caminho todo do app; o sw.js é testado à parte, num ambiente de service worker simulado.
// Uso: (cd public && python3 -m http.server 8765) & node tests/teste_notificacoes.js [url]
const { chromium, devices } = require('playwright');
const fs = require('fs'), vm = require('vm');
const URL = process.argv[2] || 'http://localhost:8765/';
const SHOTS = __dirname + '/../shots/';
let ok = 0; const falhas = [];
function check(nome, cond) { if (cond) ok++; else falhas.push(nome); console.log((cond ? 'OK     ' : 'FALHOU ') + nome); }

const FAKE = ([perm, resposta]) => {
  localStorage.setItem('ld_mock_push', '1');
  window.__log = [];
  let sub = null;
  const ouvintes = [];
  const reg = {
    pushManager: {
      getSubscription: async () => sub,
      subscribe: async (o) => {
        window.__log.push('subscribe:' + (o.applicationServerKey instanceof Uint8Array) + ':' + o.userVisibleOnly);
        sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', options: {},
          toJSON: () => ({ endpoint: sub.endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }),
          unsubscribe: async () => { window.__log.push('unsubscribe'); sub = null; return true; } };
        return sub;
      }
    },
    getNotifications: async (f) => { window.__log.push('fechar:' + f.tag); return []; }
  };
  window.PushManager = function () {};
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
    ready: Promise.resolve(reg), register: async () => reg, getRegistration: async () => reg,
    addEventListener: (t, f) => { if (t === 'message') ouvintes.push(f); }
  } });
  window.__swMensagem = (data) => ouvintes.forEach(f => f({ data }));
  window.Notification = function () {};
  window.Notification.permission = perm;
  window.Notification.requestPermission = async () => { window.__log.push('pediu'); window.Notification.permission = resposta; return resposta; };
};

async function entrar(p) {
  await p.goto(URL); await p.click('#btn-ms'); await p.waitForTimeout(600);
  if (await p.locator('#form-mat').isVisible()) {
    await p.fill('#in-matricula', '104523'); await p.click('[data-cargo="CONSULTOR"]');
    await p.waitForTimeout(300); await p.selectOption('#in-unidade', { index: 1 }); await p.click('#btn-mat'); await p.waitForTimeout(800);
  }
}

(async () => {
  const b = await chromium.launch();
  const erros = [];
  // 1. Android, permissão ainda não pedida: cartão "Ativar"; um toque pede e inscreve
  let ctx = await b.newContext({ ...devices['Pixel 7'] });
  let p = await ctx.newPage(); p.on('pageerror', e => erros.push(e.message));
  await p.addInitScript(FAKE, ['default', 'granted']);
  await entrar(p);
  check('pedir: cartão aparece na lista', await p.locator('#notif-lista').isVisible());
  check('pedir: botão Ativar', await p.locator('#btn-notif-ativar').isVisible());
  check('pedir: não pediu sem toque', !(await p.evaluate(() => window.__log.includes('pediu'))));
  check('pedir: sem rolagem horizontal', await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await p.screenshot({ path: SHOTS + 'notificacao_ativar_android.png' });
  await p.click('#btn-notif-ativar'); await p.waitForTimeout(300);
  let log = await p.evaluate(() => window.__log);
  check('ativar: pediu permissão e inscreveu com a chave', log.includes('pediu') && log.includes('subscribe:true:true'));
  check('ativar: cartão some', await p.locator('#notif-lista').isHidden());
  check('ativar: aviso de pronto', /avisar quando responderem/.test(await p.locator('#toast').innerText()));
  // 2. Tocar na notificação com o app aberto: o service worker manda abrir a conversa
  const cid = await p.evaluate(() => window.__app.S.lista[0].id);
  await p.evaluate((id) => window.__swMensagem({ abrir: '#/c/' + id }), cid);
  await p.waitForTimeout(500);
  check('tocar: abre a conversa', (await p.evaluate(() => location.hash)) === '#/c/' + cid && await p.locator('#view-conv').isVisible());
  log = await p.evaluate(() => window.__log);
  check('abrir conversa: fecha os avisos dela', log.includes('fechar:c-' + cid));
  await p.evaluate(() => window.__swMensagem({ abrir: 'javascript:alert(1)' }));
  check('tocar: ignora destino estranho', (await p.evaluate(() => location.hash)) === '#/c/' + cid);
  // 3. Sair: o aparelho deixa de receber
  await p.evaluate(() => { location.hash = '#/'; }); await p.waitForTimeout(200);
  await p.click('#btn-sair'); await p.waitForTimeout(400);
  check('sair: cancela a inscrição', (await p.evaluate(() => window.__log)).includes('unsubscribe'));
  await ctx.close();

  // 4. Permissão já dada: inscreve sozinho, sem cartão
  ctx = await b.newContext({ ...devices['Pixel 7'] });
  p = await ctx.newPage(); p.on('pageerror', e => erros.push(e.message));
  await p.addInitScript(FAKE, ['granted', 'granted']);
  await entrar(p); await p.waitForTimeout(300);
  check('já permitido: sem cartão', await p.locator('#notif-lista').isHidden());
  check('já permitido: inscreve sozinho', (await p.evaluate(() => window.__log)).includes('subscribe:true:true'));
  await ctx.close();

  // 5. Bloqueado: explica como liberar; "Agora não" esconde
  ctx = await b.newContext({ ...devices['Pixel 7'] });
  p = await ctx.newPage(); p.on('pageerror', e => erros.push(e.message));
  await p.addInitScript(FAKE, ['denied', 'denied']);
  await entrar(p);
  check('bloqueado: explica', /bloqueadas/.test(await p.locator('#notif-lista').innerText()));
  await p.screenshot({ path: SHOTS + 'notificacao_bloqueada_android.png' });
  await p.click('#notif-lista [data-notif="adiar"]');
  check('bloqueado: "Agora não" esconde', await p.locator('#notif-lista').isHidden());
  await ctx.close();

  // 6. Prévia sem servidor de push: nada aparece
  ctx = await b.newContext({ ...devices['Pixel 7'] });
  p = await ctx.newPage(); p.on('pageerror', e => erros.push(e.message));
  await entrar(p);
  check('sem servidor de push: sem cartão', await p.locator('#notif-lista').isHidden());
  await ctx.close();
  await b.close();
  check('sem erro de JavaScript na página', erros.length === 0);
  if (erros.length) console.log(erros);

  // 7. sw.js: push vira notificação; toque foca o app aberto ou abre a conversa
  const fonte = fs.readFileSync(__dirname + '/../public/sw.js', 'utf8');
  const h = {}; const mostradas = []; const msgs = []; const abertas = []; let selo = 0;
  const cliente = { url: 'https://app.test/', postMessage: (m) => msgs.push(m), focus: async () => cliente };
  let clientes = [cliente];
  const self = {
    location: { origin: 'https://app.test' },
    addEventListener: (t, f) => { h[t] = f; },
    registration: { scope: 'https://app.test/', showNotification: async (t, o) => { mostradas.push([t, o]); } },
    clients: { matchAll: async () => clientes, openWindow: async (u) => { abertas.push(u); }, claim: async () => {} },
    navigator: { setAppBadge: async (n) => { selo = n; } },
    skipWaiting: () => {}
  };
  vm.runInNewContext(fonte, { self, caches: {}, fetch: () => {}, URL: globalThis.URL, Promise });
  let ev = { data: { json: () => ({ titulo: 'Fabrizzio Monteiro · Produto e preço', corpo: 'Boaaa', url: './#/c/123e4567-e89b-12d3-a456-426614174000', tag: 'c-1', badge: 3 }) } };
  let prom; ev.waitUntil = (x) => { prom = x; }; h.push(ev); await prom;
  check('sw push: mostra título e texto', mostradas[0][0] === 'Fabrizzio Monteiro · Produto e preço' && mostradas[0][1].body === 'Boaaa');
  check('sw push: ícone, selo e tag da conversa', mostradas[0][1].icon === 'icone-192.png' && mostradas[0][1].badge === 'icone-selo-96.png' && mostradas[0][1].tag === 'c-1' && mostradas[0][1].renotify);
  check('sw push: número no ícone do app', selo === 3);
  ev = { data: null }; ev.waitUntil = (x) => { prom = x; }; h.push(ev); await prom;
  check('sw push sem dados: aviso genérico', mostradas[1][0] === 'Araguaia Connect');
  let fechou = false;
  ev = { notification: { close: () => { fechou = true; }, data: { url: './#/c/123e4567-e89b-12d3-a456-426614174000' } } };
  ev.waitUntil = (x) => { prom = x; }; h.notificationclick(ev); await prom;
  check('sw toque com app aberto: foca e manda abrir a conversa', fechou && msgs[0] && msgs[0].abrir === '#/c/123e4567-e89b-12d3-a456-426614174000');
  clientes = [];
  ev.waitUntil = (x) => { prom = x; }; h.notificationclick(ev); await prom;
  check('sw toque com app fechado: abre direto na conversa', abertas[0] === 'https://app.test/#/c/123e4567-e89b-12d3-a456-426614174000');

  console.log(`\n${ok} OK, ${falhas.length} falha(s)`);
  if (falhas.length) { console.log(falhas); process.exit(1); }
})();
