/* Teste de tela da aba Histórico sobre a prévia (dados simulados).
   Uso: python3 montar.py --previa && (cd previa && python3 -m http.server 8765) &  node tests/historico_tela.js */
const { chromium } = require('playwright');
const SHOTS = process.argv[2] || require('os').tmpdir() + '/historico_shots';
const BASE = 'http://localhost:8765/';
const fs = require('fs'); fs.mkdirSync(SHOTS, { recursive: true });
let falhas = 0, oks = 0;
function ok(c, m) { if (c) { oks++; } else { falhas++; console.log('FALHOU:', m); } }

async function entrar(ctx, perfil, hash) {
  const p = await ctx.newPage();
  const erros = [];
  p.on('pageerror', e => erros.push(String(e)));
  p.on('request', r => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith('data:') && !u.startsWith('blob:')) erros.push('externo ' + u); });
  await p.goto(BASE + '?perfil=' + perfil);
  await p.click('#btMs');
  await p.waitForSelector('#app:not([hidden])');
  if (hash) { await p.evaluate(h => { location.hash = h; }, hash); await p.reload(); await p.waitForSelector('#app:not([hidden])'); }
  p._erros = erros;
  return p;
}
async function semRolagem(p, nome) {
  const r = await p.evaluate(() => {
    const W = document.documentElement.clientWidth;
    const fora = [...document.querySelectorAll('body *')].filter(e => { const b = e.getBoundingClientRect(); return b.width && b.right > W + 1 && !e.closest('.hi-itens,.cl-lista,#abas,.chips,.per,.rapidas,.filasAgora'); }).slice(0, 5).map(e => e.className || e.tagName);
    return { sw: document.documentElement.scrollWidth, W, fora };
  });
  ok(r.sw <= r.W && !r.fora.length, nome + ' rolagem horizontal ' + JSON.stringify(r));
}
async function fontes(p, nome) {
  const r = await p.evaluate(() => {
    const pequenos = [];
    document.querySelectorAll('#pane-historico *').forEach(e => {
      if (!e.offsetParent && getComputedStyle(e).position !== 'fixed') return;
      const t = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
      if (!t) return; const fs = parseFloat(getComputedStyle(e).fontSize);
      if (fs < 11.5) pequenos.push(e.className + ':' + fs);
    });
    const campos = [...document.querySelectorAll('#pane-historico input,#pane-historico select')].filter(e => e.offsetParent).map(e => parseFloat(getComputedStyle(e).fontSize)).filter(f => f < 16);
    return { pequenos: pequenos.slice(0, 5), campos };
  });
  ok(!r.pequenos.length && !r.campos.length, nome + ' fontes ' + JSON.stringify(r));
}
async function alvos(p, nome) {
  const r = await p.evaluate(() => [...document.querySelectorAll('#pane-historico button,#pane-historico select,#pane-historico input')].filter(e => e.offsetParent)
    .map(e => ({ c: e.className || e.id || e.tagName, h: e.getBoundingClientRect().height })).filter(x => x.h < 32));
  ok(!r.length, nome + ' alvos < 32px ' + JSON.stringify(r.slice(0, 5)));
}
async function textoLimpo(p, nome) {
  const t = await p.evaluate(() => document.querySelector('#pane-historico').innerText);
  ok(!/undefined|NaN|null|\[object|Infinity|Ã§|Ã£|Ã©/.test(t), nome + ' texto sujo');
}

(async () => {
  const b = await chromium.launch({ args: ['--lang=pt-BR'] });
  // ---------- Desktop 1280, analista (só OC) ----------
  let ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  let p = await entrar(ctx, 'analista');
  ok(await p.isVisible('#abas [data-aba="historico"]'), 'analista vê aba Histórico');
  ok(!(await p.isVisible('#abas [data-aba="indicadores"]')), 'analista não vê Indicadores');
  await p.click('#abas [data-aba="historico"]');
  await p.waitForSelector('.hi-it');
  const acesso = await p.textContent('#hiAcesso');
  ok(/Operações Comerciais/.test(acesso) && !/Planejamento/.test(acesso), 'aviso de acesso só OC: ' + acesso);
  const areasLista = await p.$$eval('.hi-it .l2', els => [...new Set(els.map(e => e.textContent.split(' · ')[1]))]);
  ok(areasLista.length === 1 && /Operações/.test(areasLista[0]), 'lista só OC ' + areasLista);
  ok(!(await p.$('#hiArea')), 'sem select de área quando só uma');
  const conta1 = await p.textContent('#hiConta');
  await p.screenshot({ path: SHOTS + '/01_lista_1280_claro.png' });
  await semRolagem(p, '1280 lista'); await textoLimpo(p, '1280 lista');
  // abrir atendimento
  await p.click('.hi-it >> nth=0');
  await p.waitForSelector('#hiMsgs .msg');
  ok(/#historico\//.test(await p.evaluate(() => location.hash)), 'hash com id');
  ok(await p.isVisible('.hi-ficha'), 'ficha visível');
  await p.screenshot({ path: SHOTS + '/02_leitura_1280_claro.png' });
  await semRolagem(p, '1280 leitura'); await textoLimpo(p, '1280 leitura');
  // F5 mantém o atendimento aberto
  const prot = await p.textContent('#hiLeitura .quem .id');
  await p.reload(); await p.waitForSelector('#hiMsgs .msg');
  ok((await p.textContent('#hiLeitura .quem .id')) === prot, 'F5 reabre o mesmo atendimento');
  // filtros: situação desistência
  await p.selectOption('#hiSit', 'desistiu');
  await p.waitForFunction(() => [...document.querySelectorAll('.hi-it')].length && [...document.querySelectorAll('.hi-it .tag')].every(t => /Desist/.test(t.textContent)));
  ok(await p.isVisible('#hiTags .tag'), 'etiqueta de filtro ativo');
  // busca por protocolo
  await p.click('#hiTags .tag'); await p.waitForTimeout(300);
  await p.fill('#hiBusca', prot.slice(-5));
  await p.waitForFunction(pr => document.querySelectorAll('.hi-it').length === 1 && document.querySelector('.hi-it .id').textContent === pr, prot);
  ok(true, 'busca por protocolo');
  ok(await p.evaluate(() => document.activeElement.id === 'hiBusca'), 'busca mantém foco');
  await p.fill('#hiBusca', 'zzzzqqq'); await p.waitForSelector('#hiLista .vazio');
  ok(/Nenhum atendimento/.test(await p.textContent('#hiLista')), 'estado vazio');
  await p.click('#hiLista [data-a="limpar"]'); await p.waitForSelector('.hi-it');
  ok((await p.inputValue('#hiBusca')) === '', 'limpar zera a busca');
  // carregar mais
  if (await p.$('[data-a="mais"]')) { const n0 = await p.$$eval('.hi-it', e => e.length); await p.click('[data-a="mais"]'); await p.waitForFunction(n => document.querySelectorAll('.hi-it').length > n, n0); ok(true, 'carregar mais'); }
  // período 90 dias
  await p.click('#hiPer [data-p="90"]'); await p.waitForTimeout(400);
  ok(await p.$eval('#hiPer [data-p="90"]', e => e.classList.contains('ativa')), 'período 90 ativo');
  // excel
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#hiCsv')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  const linhas = csv.split('\r\n');
  ok(linhas[0].includes('Histórico de atendimentos') && linhas[4].startsWith('Protocolo;Aberto em') && !/Planejamento Integrado/.test(csv), 'Excel com cabeçalho e só OC');
  // tema escuro
  await p.click('.hi-it >> nth=0'); await p.waitForSelector('#hiMsgs .msg');
  await p.click('#btTema'); await p.waitForTimeout(200);
  await p.screenshot({ path: SHOTS + '/03_leitura_1280_escuro.png' });
  await p.click('#btTema');
  ok(!p._erros.length, 'console analista ' + p._erros.join(' | '));
  await ctx.close();

  // ---------- Atendente sem acesso ----------
  ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, locale: 'pt-BR' });
  p = await entrar(ctx, 'atendente');
  ok(!(await p.isVisible('#abas [data-aba="historico"]')), 'atendente sem acesso não vê a aba');
  await p.evaluate(() => { location.hash = 'historico'; }); await p.reload(); await p.waitForSelector('#app:not([hidden])');
  ok(await p.evaluate(() => location.hash.indexOf('console') === 1 || !location.hash.includes('historico')), 'hash #historico cai no console');
  ok(!p._erros.length, 'console atendente ' + p._erros.join(' | '));
  await ctx.close();

  // ---------- Admin: todas as áreas + cadastro ----------
  ctx = await b.newContext({ viewport: { width: 1366, height: 860 }, locale: 'pt-BR' });
  p = await entrar(ctx, 'admin');
  await p.click('#abas [data-aba="historico"]'); await p.waitForSelector('.hi-it');
  ok(/todas as áreas/.test(await p.textContent('#hiAcesso')), 'admin vê todas');
  ok(!!(await p.$('#hiArea')), 'admin tem filtro de área');
  await p.click('#hiQuem'); await p.waitForSelector('.hi-quem');
  const quem = await p.$$eval('.hi-quem', e => e.map(x => x.innerText));
  ok(quem.some(t => /Operações Comerciais/.test(t) && /Renata Alves/.test(t)), 'quem vê: Renata em OC ' + quem.join(' / '));
  await p.screenshot({ path: SHOTS + '/04_quem_ve_1366.png' });
  await p.click('#hiIrCad'); await p.waitForSelector('#pane-cadastros:not([hidden]) table, #pane-cadastros:not([hidden]) .tb');
  await p.waitForTimeout(500);
  const linha = await p.locator('#pane-cadastros tr', { hasText: 'Júlia Prado' }).first();
  ok(/Nenhuma/.test(await linha.innerText()), 'coluna Vê no histórico: Júlia nenhuma');
  await linha.click();
  await p.waitForSelector('#cdHist');
  await p.screenshot({ path: SHOTS + '/05_cadastro_atendente.png' });
  await p.check('#cdHist input[name=ha] >> nth=0');
  await p.click('#cdSalvar'); await p.waitForTimeout(800);
  const linha2 = await p.locator('#pane-cadastros tr', { hasText: 'Júlia Prado' }).first();
  ok(/Planejamento/.test(await linha2.innerText()), 'Júlia passou a ver Planejamento: ' + (await linha2.innerText()).replace(/\s+/g, ' '));
  ok(!p._erros.length, 'console admin ' + p._erros.join(' | '));
  await ctx.close();

  // ---------- Celular 390 ----------
  for (const tema of ['claro', 'escuro']) {
    ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-BR', isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    p = await entrar(ctx, 'supervisor');
    if (tema === 'escuro') await p.click('#btTema');
    await p.click('#abas [data-aba="historico"]'); await p.waitForSelector('.hi-it');
    ok(!(await p.isVisible('#hiExtra')), '390 filtros extras recolhidos');
    await semRolagem(p, '390 lista ' + tema); await fontes(p, '390 lista ' + tema); await alvos(p, '390 lista ' + tema);
    await p.screenshot({ path: SHOTS + '/06_lista_390_' + tema + '.png' });
    await p.click('#hiMais'); await p.waitForTimeout(150);
    ok(await p.isVisible('#hiExtra'), '390 mais filtros abre');
    await semRolagem(p, '390 filtros ' + tema); await fontes(p, '390 filtros ' + tema); await alvos(p, '390 filtros ' + tema);
    await p.screenshot({ path: SHOTS + '/07_filtros_390_' + tema + '.png' });
    await p.click('#hiMais');
    await p.click('.hi-it >> nth=1'); await p.waitForSelector('#hiMsgs .msg');
    ok(!(await p.isVisible('.hi-lista')), '390 lista some ao abrir');
    await semRolagem(p, '390 leitura ' + tema); await fontes(p, '390 leitura ' + tema); await alvos(p, '390 leitura ' + tema);
    await p.screenshot({ path: SHOTS + '/08_leitura_390_' + tema + '.png', fullPage: true });
    await p.click('#hiLeitura [data-a="voltar"]');
    ok(await p.isVisible('.hi-lista'), '390 voltar mostra lista');
    ok(!p._erros.length, 'console 390 ' + p._erros.join(' | '));
    await ctx.close();
  }
  // larguras
  ctx = await b.newContext({ locale: 'pt-BR' });
  p = await entrar(ctx, 'admin');
  await p.click('#abas [data-aba="historico"]'); await p.waitForSelector('.hi-it');
  await p.click('.hi-it >> nth=0'); await p.waitForSelector('#hiMsgs .msg');
  for (const w of [360, 430, 640, 768, 900, 1024, 1440, 1920]) {
    await p.setViewportSize({ width: w, height: 800 }); await p.waitForTimeout(150);
    await semRolagem(p, 'largura ' + w);
  }
  await p.setViewportSize({ width: 1024, height: 800 });
  await p.screenshot({ path: SHOTS + '/09_leitura_1024.png' });
  await ctx.close();
  await b.close();
  console.log(`\n${oks} ok · ${falhas} falharam`);
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
