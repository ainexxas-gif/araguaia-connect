// Teste do "Instalar no celular" (PWA). O Chromium de teste não dispara o beforeinstallprompt
// sozinho, então o teste cria um evento igual ao do Chrome do Android e confere o caminho todo.
// Uso: (cd public && python3 -m http.server 8765) & node tests/teste_instalar.js [url]
const { chromium, devices } = require('playwright');
const URL = process.argv[2] || 'http://localhost:8765/';
const SHOTS = __dirname + '/../shots/';
let ok = 0; const falhas = [];
function check(nome, cond) { if (cond) ok++; else falhas.push(nome); console.log((cond ? 'OK     ' : 'FALHOU ') + nome); }
const FAKE = () => {
  window.__promptChamado = 0;
  window.__dispararInstalar = (resposta) => {
    const ev = new Event('beforeinstallprompt', { cancelable: true });
    ev.prompt = () => { window.__promptChamado++; return Promise.resolve(); };
    ev.userChoice = Promise.resolve({ outcome: resposta || 'accepted', platform: 'web' });
    window.dispatchEvent(ev);
  };
};
(async () => {
  const b = await chromium.launch();
  const erros = [];
  // Android com o aviso do Chrome
  let ctx = await b.newContext({ ...devices['Pixel 7'] });
  let p = await ctx.newPage(); p.on('pageerror', e => erros.push(e.message));
  await p.addInitScript(FAKE);
  await p.goto(URL); await p.waitForTimeout(300);
  check('android: nada antes do aviso do navegador', await p.locator('#inst-login').isHidden());
  await p.evaluate(() => window.__dispararInstalar('accepted'));
  check('android login: cartão aparece', await p.locator('#inst-login').isVisible());
  check('android login: botão Instalar', await p.locator('#btn-instalar-login').isVisible());
  await p.screenshot({ path: SHOTS + 'instalar_login_android.png' });
  await p.click('#btn-instalar-login'); await p.waitForTimeout(200);
  check('android: chamou o prompt do navegador', (await p.evaluate(() => window.__promptChamado)) === 1);
  check('android: cartão some depois de instalar', await p.locator('#inst-login').isHidden());
  check('android: aviso de pronto', /tela inicial/.test(await p.locator('#toast').innerText()));
  await p.waitForTimeout(4200);
  check('android: depois de instalado não mostra a dica do menu', await p.locator('#inst-login').isHidden());
  await ctx.close();

  // Android já dentro do app: lista com o cartão + "Agora não"
  ctx = await b.newContext({ ...devices['Pixel 7'] });
  p = await ctx.newPage(); p.on('pageerror', e => erros.push(e.message));
  await p.addInitScript(FAKE);
  await p.goto(URL); await p.click('#btn-ms'); await p.waitForTimeout(600);
  if (await p.locator('#form-mat').isVisible()) {
    await p.fill('#in-matricula', '104523'); await p.click('[data-cargo="CONSULTOR"]');
    await p.waitForTimeout(300); await p.selectOption('#in-unidade', { index: 1 }); await p.click('#btn-mat'); await p.waitForTimeout(800);
  }
  await p.evaluate(() => window.__dispararInstalar('dismissed'));
  check('lista: cartão de instalar aparece', await p.locator('#inst-lista').isVisible());
  const larg = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  check('lista: sem rolagem horizontal', larg);
  await p.screenshot({ path: SHOTS + 'instalar_lista_android.png' });
  await p.click('#inst-lista [data-inst="adiar"]');
  check('lista: "Agora não" esconde', await p.locator('#inst-lista').isHidden());
  await ctx.close();

  // Android sem aviso (ex.: Samsung Internet ou já recusado): dica pelo menu depois de 4 s
  ctx = await b.newContext({ ...devices['Pixel 7'] });
  p = await ctx.newPage(); await p.goto(URL); await p.waitForTimeout(4300);
  check('android sem aviso: dica do menu ⋮', /Instalar app/.test(await p.locator('#inst-login').innerText()));
  await ctx.close();

  // Navegador de dentro do WhatsApp (webview)
  ctx = await b.newContext({ ...devices['Pixel 7'], userAgent: devices['Pixel 7'].userAgent.replace('Pixel 7)', 'Pixel 7; wv)') });
  p = await ctx.newPage(); await p.goto(URL); await p.waitForTimeout(300);
  check('webview: oferece abrir no Chrome', await p.locator('#inst-login [data-inst="chrome"]').isVisible());
  await ctx.close();

  // iPhone: dica do Compartilhar
  ctx = await b.newContext({ ...devices['iPhone 13'] });
  p = await ctx.newPage(); await p.goto(URL); await p.waitForTimeout(300);
  check('iphone: dica Adicionar à Tela de Início', /Adicionar à Tela de Início/.test(await p.locator('#inst-login').innerText()));
  await p.screenshot({ path: SHOTS + 'instalar_login_iphone.png' });
  await ctx.close();

  // Computador: nada aparece
  ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  p = await ctx.newPage(); await p.goto(URL); await p.waitForTimeout(4300);
  check('computador: sem cartão', await p.locator('#inst-login').isHidden());
  await ctx.close();

  // Já instalado (aberto pela tela inicial): nada aparece
  ctx = await b.newContext({ ...devices['Pixel 7'] });
  p = await ctx.newPage();
  await p.addInitScript(() => { const mm = window.matchMedia.bind(window); window.matchMedia = q => /display-mode: standalone/.test(q) ? { matches: true, addEventListener() {}, removeEventListener() {} } : mm(q); });
  await p.addInitScript(FAKE);
  await p.goto(URL); await p.evaluate(() => window.__dispararInstalar()); await p.waitForTimeout(4300);
  check('instalado: sem cartão', await p.locator('#inst-login').isHidden());
  await ctx.close();

  check('sem erro de JS ' + erros.join(' | '), erros.length === 0);
  await b.close();
  console.log(`\n${ok} OK, ${falhas.length} falha(s)`); if (falhas.length) { console.log(falhas.join('\n')); process.exit(1); }
})();
