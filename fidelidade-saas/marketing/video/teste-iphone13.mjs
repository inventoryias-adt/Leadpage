// Teste guiado no tamanho do iPhone 13 (390x844, toque, tela 2x): percorre as telas principais do cliente e do dono,
// confere o que deve aparecer e grava um vídeo de cada percurso em out/teste-iphone13-<cliente|dono>.mp4.
// Uso (app no ar, com os dados de seed.mjs): BASE=http://localhost:3001 DB=postgresql://... CHROMIUM_PATH=... node marketing/video/teste-iphone13.mjs
import fs from 'node:fs';
import { devices } from 'playwright-core';
import { BASE, sql, launchPhone, phoneContext, record, tapT as tap, scroll, wait } from './lib.mjs';
const OUT = 'marketing/video/out';
fs.mkdirSync(OUT, { recursive: true });
const iphone = devices['iPhone 13'];
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(['OK', name]); console.log('OK     ', name); }
  catch (e) { results.push(['FALHOU', name, String(e.message).split('\n')[0]]); console.log('FALHOU ', name, '-', String(e.message).split('\n')[0]); }
};
const b = await launchPhone();
const ctxOpts = { userAgent: iphone.userAgent, isMobile: true, hasTouch: true };
const login = async (p, url, user, pass, sel) => {
  await p.goto(BASE + url); await p.fill(sel.email, user); await p.fill(sel.pass, pass);
  await p.click(sel.btn); await p.waitForLoadState('networkidle');
};

// ---------- percurso do cliente ----------
sql('delete from "RateLimit"; delete from "Redemption"; update "Wallet" set balance=1240');
const cctx = await phoneContext(b, ctxOpts); const c = await cctx.newPage();
await login(c, '/entrar', 'marina@demo.com', 'senha-cliente-1', { email: 'input[name=email]', pass: 'input[name=password]', btn: 'button:has-text("Entrar") >> nth=-1' });
await c.waitForURL('**/carteira'); await c.waitForLoadState('networkidle');
for (const u of ['/lugares', '/perfil']) { await c.goto(BASE + u); await c.waitForLoadState('networkidle'); } // aquece as telas
await c.goto(BASE + '/carteira'); await c.waitForLoadState('networkidle'); await wait(c, 800);
const sc = await record(c, `${OUT}/teste-iphone13-cliente.mp4`);
await check('Cliente: "Meus pontos" mostra o saldo', async () => { await c.waitForSelector('text=Saldo total', { timeout: 15000 }); await wait(c, 1800); });
await check('Cliente: barra de baixo tem 3 abas com nome', async () => { for (const t of ['Meus pontos', 'Lugares', 'Perfil']) if (!(await c.locator(`nav:visible >> text=${t}`).first().isVisible())) throw new Error('falta aba ' + t); });
await check('Cliente: aba Lugares abre', async () => { await tap(c, 'nav a[href="/lugares"]:visible', { pause: 600 }); await c.waitForURL('**/lugares'); await c.waitForLoadState('networkidle'); await wait(c, 1500); });
await check('Cliente: abre o Café da Esquina', async () => { await tap(c, 'a[href^="/lugar/"]:has-text("Café da Esquina")', { pause: 600 }); await c.waitForURL('**/lugar/*'); await c.waitForSelector('text=Ações para ganhar pontos'); await wait(c, 1600); });
await check('Cliente: resgata um prêmio na carteira do lugar', async () => {
  await tap(c, 'nav a[href="/carteira"]:visible', { pause: 600 }); await c.waitForURL('**/carteira'); await c.waitForLoadState('networkidle'); await wait(c, 900);
  await tap(c, 'a:has-text("Café da Esquina")', { pause: 700 }); await c.waitForLoadState('networkidle'); await wait(c, 1200);
  await scroll(c, 520, 900); await wait(c, 700);
  await tap(c, 'button[aria-label="Resgatar Café grátis"]', { pause: 800 });
  await tap(c, 'text=Confirmar', { pause: 600 }); await c.waitForSelector('text=Resgate feito!', { timeout: 20000 }); await wait(c, 2200);
});
await check('Cliente: aba Perfil abre', async () => { await c.goto(BASE + '/perfil'); await c.waitForLoadState('networkidle'); await wait(c, 1500); });
await sc(); await cctx.close();

// ---------- percurso do dono ----------
sql('delete from "RateLimit"');
const octx = await phoneContext(b, ctxOpts); const o = await octx.newPage();
await login(o, '/login', 'cafe@demo.com', 'senha-segura-1', { email: '#email', pass: '#password', btn: 'button[type=submit]' });
await o.waitForURL('**/dashboard'); await o.waitForLoadState('networkidle');
for (const u of ['/dashboard/mais', '/dashboard/configuracoes?etapa=negocio&topico=marca', '/dashboard/caixa']) { await o.goto(BASE + u); await o.waitForLoadState('networkidle'); }
await o.goto(BASE + '/dashboard'); await o.waitForLoadState('networkidle'); await wait(o, 800);
const so = await record(o, `${OUT}/teste-iphone13-dono.mp4`);
await check('Dono: "Hoje" abre com o botão de lançar pontos', async () => { await o.waitForSelector('[data-testid=launch-points]', { timeout: 15000 }); await wait(o, 1800); });
await check('Dono: barra de baixo tem Hoje, Caixa, Clientes e Mais', async () => { for (const t of ['Hoje', 'Caixa', 'Clientes', 'Mais']) if (!(await o.locator(`nav:visible >> text=${t}`).first().isVisible())) throw new Error('falta aba ' + t); });
await check('Dono: "Mais" tem a seção Configurações do meu negócio', async () => { await tap(o, 'nav a[href="/dashboard/mais"]:visible', { pause: 600 }); await o.waitForURL('**/dashboard/mais'); await o.waitForSelector('[data-testid=settings-section]'); await scroll(o, 380, 800); await wait(o, 1800); });
await check('Dono: "Dados e marca" abre as configurações', async () => { await tap(o, '[data-testid=settings-section] >> text=Dados e marca', { pause: 600 }); await o.waitForURL('**topico=marca**'); await o.waitForLoadState('networkidle'); await wait(o, 2200); });
await check('Dono: lança pontos no Caixa pelo CPF', async () => {
  await o.goto(BASE + '/dashboard/caixa'); await o.waitForLoadState('networkidle'); await wait(o, 600);
  await tap(o, '#amount', { pause: 300 }); await o.keyboard.type('25,00', { delay: 80 });
  await tap(o, '#cpf', { pause: 300 }); await o.keyboard.type('52998224725', { delay: 70 }); await o.waitForSelector('text=Conta encontrada', { timeout: 20000 }); await wait(o, 900);
  const submit = o.locator('button[type=submit]:visible').filter({ hasNotText: /Buscar|Aplicar|Sair/ }).first();
  await tap(o, submit, { pause: 500 }); await o.waitForSelector('text=pontos lançados para Marina', { timeout: 20000 }); await wait(o, 2200);
});
await so(); await b.close();

const falhas = results.filter((r) => r[0] !== 'OK');
console.log(`\n${results.length - falhas.length} de ${results.length} passos ok`);
fs.writeFileSync(`${OUT}/teste-iphone13-resultado.json`, JSON.stringify(results, null, 1));
