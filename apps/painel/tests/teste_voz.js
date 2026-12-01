// Teste de tela do console: áudio (gravar, enviar, ouvir) e colar print. Prévia com dados simulados.
// Uso: python3 montar.py --previa && (cd previa && python3 -m http.server 8000) ; node tests/teste_voz.js [url]
const { chromium } = require('playwright');
const URL = process.argv[2] || 'http://localhost:8000/';
let ok = 0; const falhas = [];
function check(nome, cond) { if (cond) ok++; else falhas.push(nome); console.log((cond ? 'OK     ' : 'FALHOU ') + nome); }
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: 1366, height: 820 }, locale: 'pt-BR' });
  await ctx.grantPermissions(['microphone']);
  const page = await ctx.newPage(), erros = [];
  page.on('pageerror', e => erros.push(e.message));
  page.on('console', m => { if (m.type() === 'error') erros.push(m.text()); });
  await page.goto(URL + '?perfil=atendente');
  await page.click('#btMs');
  await page.waitForSelector('#clLista .it');
  const ids = await page.$$eval('#clLista .it', l => l.map(e => e.getAttribute('data-id')));
  for (const id of ids) {
    await page.click(`#clLista .it[data-id="${id}"]`);
    await page.waitForSelector('#cvMsgs');
    if (await page.$('#btMic')) break;
    const assumir = await page.$('[data-a=assumir]');
    if (assumir) { await assumir.click(); await page.waitForSelector('#btMic', { timeout: 5000 }).catch(() => {}); if (await page.$('#btMic')) break; }
  }
  check('botão de microfone no console', !!(await page.$('#btMic')));
  const n = () => page.$$eval('#cvMsgs .voz', l => l.length);
  const n0 = await n();
  const bx = await (await page.$('#btMic')).boundingBox(), cx = bx.x + bx.width / 2, cy = bx.y + bx.height / 2;
  await page.mouse.move(cx, cy); await page.mouse.down();
  await page.waitForSelector('.voz-barra .voz-ponto'); await page.waitForTimeout(1500);
  await page.screenshot({ path: __dirname + '/../previa/voz_gravando.png' });
  await page.mouse.up();
  await page.waitForFunction(k => document.querySelectorAll('#cvMsgs .voz').length > k, n0, { timeout: 8000 }).catch(() => {});
  check('segurar e soltar envia o áudio', (await n()) === n0 + 1);
  await page.mouse.click(cx, cy);
  await page.waitForSelector('.voz-travada .voz-enviar'); await page.waitForTimeout(1100);
  await page.click('.voz-barra .voz-enviar');
  await page.waitForFunction(k => document.querySelectorAll('#cvMsgs .voz').length > k + 1, n0, { timeout: 8000 }).catch(() => {});
  check('clicar trava e Enviar manda', (await n()) === n0 + 2);
  await page.click('#cvMsgs .voz >> nth=-1 >> .voz-play');
  await page.waitForFunction(() => document.querySelector('.voz.tocando .voz-trilha i.ok'), null, { timeout: 6000 }).catch(() => {});
  check('áudio toca', !!(await page.$('#cvMsgs .voz .voz-trilha i.ok')));
  const nImg = await page.$$eval('#cvMsgs .anexo-img', l => l.length);
  await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 640; c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#e8eef5'; g.fillRect(0, 0, 640, 400); g.fillStyle = '#003D7C'; g.fillRect(0, 0, 640, 70); g.fillStyle = '#3F8C00'; g.fillRect(40, 120, 260, 200); g.fillStyle = '#1A1A1A'; g.font = '28px sans-serif'; g.fillText('Print de teste', 330, 220);
    const bin = atob(c.toDataURL('image/png').split(',')[1]), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const dt = new DataTransfer(); dt.items.add(new File([u], 'image.png', { type: 'image/png' }));
    document.querySelector('#txMsg').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(k => document.querySelectorAll('#cvMsgs .anexo-img').length > k, nImg, { timeout: 8000 }).catch(() => {});
  check('colar print envia a imagem', (await page.$$eval('#cvMsgs .anexo-img', l => l.length)) > nImg);
  check('nome do print colado', (await page.$$eval('#cvMsgs .anexo-img', l => l.map(e => e.title).join(' '))).includes('print-'));
  await page.screenshot({ path: __dirname + '/../previa/voz_console.png' });
  check('microfone desenhado no lugar de Enviar', !!(await page.$('#btMic svg')) && await page.isVisible('#btMic') && !(await page.isVisible('#btEnviar')));
  await page.fill('#txMsg', 'oi');
  check('com texto aparece Enviar', await page.isVisible('#btEnviar') && !(await page.isVisible('#btMic')));
  await page.fill('#txMsg', '');
  const abas = ctx.pages().length;
  await page.click('#cvMsgs .anexo-img >> nth=-1');
  await page.waitForSelector('.visor img[src]', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(400);
  await page.screenshot({ path: __dirname + '/../previa/visor_console.png' });
  check('foto abre no visor, sem nova aba', !!(await page.$('.visor img[src]')) && ctx.pages().length === abas);
  await page.click('.visor-fechar');
  check('X fecha o visor', !(await page.$('.visor')));
  check('sem erros no console ' + erros.slice(0, 2).join(' | '), erros.length === 0);
  await b.close();
  console.log(`\n${ok} OK · ${falhas.length} falhas`); process.exit(falhas.length ? 1 : 0);
})();
