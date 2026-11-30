// Carrossel "5 ideias de prêmio", Stories (1080x1920), capas de destaques e anúncios (1:1, 9:16 e 1200x628), na identidade nova.
// Uso: CHROMIUM_PATH=... node marketing/instagram/build4.mjs
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
const HERE = path.dirname(new URL(import.meta.url).pathname);
const dir = (n) => { const d = path.join(HERE, n); fs.mkdirSync(d, { recursive: true }); return d; };

const FOREST = '#12241C', ACAO = '#1E5B43', OURO = '#E9C46A', PAPEL = '#F5F3EC', SAGE = '#CFE0D6', DEEP = '#D4A94A';
const THEMES = {
  forest: { bg: FOREST, fg: '#fff', mut: '#B9C8BF', acc: OURO, chip: 'rgba(233,196,106,.16)', card: 'rgba(255,255,255,.08)', logo: OURO, deco: 'rgba(30,91,67,.55)' },
  ouro:   { bg: OURO,   fg: FOREST, mut: '#4A3F1C', acc: ACAO, chip: 'rgba(18,36,28,.10)', card: 'rgba(18,36,28,.08)', logo: FOREST, deco: 'rgba(18,36,28,.10)' },
  acao:   { bg: ACAO,   fg: '#fff', mut: '#CFE3D8', acc: OURO, chip: 'rgba(255,255,255,.16)', card: 'rgba(255,255,255,.12)', logo: OURO, deco: 'rgba(18,36,28,.28)' },
  papel:  { bg: PAPEL,  fg: FOREST, mut: '#5E6B63', acc: ACAO, chip: 'rgba(30,91,67,.10)', card: '#fff', logo: ACAO, deco: 'rgba(233,196,106,.45)' },
  sage:   { bg: SAGE,   fg: FOREST, mut: '#2F4A3B', acc: ACAO, chip: 'rgba(18,36,28,.10)', card: '#fff', logo: ACAO, deco: 'rgba(30,91,67,.12)' },
};
const F = (fill, h = 36) => `<svg viewBox="17 11 32 42" style="height:${h}px;width:auto" class="fg"><rect x="18" y="12" width="10" height="40" rx="5" fill="${fill}"/><rect x="18" y="12" width="30" height="10" rx="5" fill="${fill}"/><rect x="18" y="27" width="21" height="10" rx="5" fill="${fill}"/></svg>`;
const css = `*{box-sizing:border-box;margin:0}
body{font-family:Inter,'Inter Variable',system-ui,sans-serif;overflow:hidden}
.s{position:relative;overflow:hidden;display:flex;flex-direction:column}
.brand{display:flex;align-items:baseline;font-weight:800;letter-spacing:-2px}.brand .fg{margin-right:-1px}
h1{font-weight:700;letter-spacing:-3px;line-height:1.02}
p{line-height:1.35;font-weight:500}
.deco{position:absolute;border-radius:50%}
.pill{display:inline-flex;align-items:center;border-radius:999px;font-weight:700}
.dots{display:flex;gap:10px}.dots i{width:14px;height:14px;border-radius:50%;opacity:.3;background:currentColor}.dots i.on{opacity:1;width:38px;border-radius:8px}
.card{border-radius:36px}
`;
const blob = (c, s, x, y) => `<div class="deco" style="width:${s}px;height:${s}px;background:${c};left:${x}px;top:${y}px"></div>`;
const em = (T, t) => `<span style="color:${T.acc}">${t}</span>`;
const doc = (w, h, T, inner) => `<!doctype html><html><head><meta charset="utf-8"><style>${css}body{width:${w}px;height:${h}px}.s{width:${w}px;height:${h}px;background:${T.bg};color:${T.fg}}</style></head><body>${inner}</body></html>`;

const pieces = []; // { out, w, h, html }
const add = (out, w, h, html) => pieces.push({ out, w, h, html });

/* ---------- 1) Carrossel "5 ideias de prêmio" — 1080x1350 ---------- */
const OUT_C = 'png-carrossel-premios';
const feed = (T, idx, total, content, extra = '') => `<div class="s" style="padding:84px 84px 72px">${extra}
  <div style="display:flex;justify-content:space-between;align-items:center;position:relative;z-index:3"><div class="brand" style="font-size:46px">${F(T.logo, 36)}<span>idelize</span></div></div>
  <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:36px;position:relative;z-index:2">${content}</div>
  <div style="display:flex;justify-content:space-between;align-items:center;font-size:26px;font-weight:550;position:relative;z-index:3"><span style="color:${T.mut}">@fidelize.app</span><div class="dots" style="color:${T.fg}">${Array.from({ length: total }, (_, i) => `<i class="${i === idx ? 'on' : ''}"></i>`).join('')}</div></div></div>`;
const ideas = [
  ['🍰', 'Um item da casa', 'Café, doce, bebida ou adicional. Fácil de entregar e o cliente sente que ganhou.'],
  ['🏷️', 'Desconto na próxima compra', 'Um motivo concreto para voltar logo.'],
  ['💈', 'Serviço extra', 'Hidratação, barba, massagem rápida: o que o seu negócio faz bem.'],
  ['🛍️', 'Brinde de marca', 'Caneca, sacola, ecobag. O cliente leva e ainda divulga você.'],
  ['⭐', 'Algo só de cliente fiel', 'Um combo ou um horário que ninguém mais tem.'],
];
const total = ideas.length + 2;
{
  const T = THEMES.forest;
  add(`${OUT_C}/01-capa`, 1080, 1350, doc(1080, 1350, T, feed(T, 0, total, `
    <h1 style="font-size:100px">5 ideias de prêmio que o cliente ${em(T, 'adora')}</h1>
    <p style="font-size:38px;color:${T.mut}">Para o seu programa de pontos dar vontade de voltar.</p>
    <div><span class="pill" style="background:${T.acc};color:${FOREST};font-size:32px;padding:18px 36px">Deslize →</span></div>`, blob(T.deco, 760, 520, 760))));
  ideas.forEach(([ico, t, d], i) => {
    const TT = THEMES[['papel', 'ouro', 'papel', 'sage', 'papel'][i]];
    add(`${OUT_C}/0${i + 2}-ideia-${i + 1}`, 1080, 1350, doc(1080, 1350, TT, feed(TT, i + 1, total, `
      <div style="display:flex;align-items:center;gap:22px"><span style="font-size:44px;font-weight:800;color:${TT.acc};letter-spacing:-1px">${i + 1}/5</span></div>
      <div style="font-size:190px;line-height:1">${ico}</div>
      <h1 style="font-size:92px">${t}</h1>
      <p style="font-size:40px;color:${TT.mut}">${d}</p>`, blob(TT.deco, 640, 600, 840))));
  });
  const T2 = THEMES.acao;
  add(`${OUT_C}/07-fechamento`, 1080, 1350, doc(1080, 1350, T2, feed(T2, total - 1, total, `
    <h1 style="font-size:92px">No Fidelize, quem escolhe o prêmio é ${em(T2, 'você.')}</h1>
    <p style="font-size:38px;color:${T2.mut}">Você define o que vale e quantos pontos custa. O saldo de cada cliente fica guardado no celular dele.</p>
    <div><span class="pill" style="background:${T2.acc};color:${FOREST};font-size:34px;padding:20px 40px">Link na bio ↑</span></div>`, blob(T2.deco, 700, 520, 780))));
}

/* ---------- 2) Stories — 1080x1920 (zona segura: 250 px em cima, 340 embaixo) ---------- */
const OUT_S = 'png-stories';
const story = (T, content, { deco = '', tag = '' } = {}) => `<div class="s" style="padding:250px 84px 340px">${deco}
  <div style="display:flex;justify-content:space-between;align-items:center;position:relative;z-index:3;margin-bottom:60px"><div class="brand" style="font-size:52px">${F(T.logo, 42)}<span>idelize</span></div>${tag ? `<span class="pill" style="background:${T.chip};color:${T.fg};font-size:24px;letter-spacing:2px;text-transform:uppercase;padding:12px 22px">${tag}</span>` : ''}</div>
  <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:44px;position:relative;z-index:2">${content}</div></div>`;
const H = (s, t) => `<h1 style="font-size:${s}px">${t}</h1>`;
const L = (T, t, s = 42) => `<p style="font-size:${s}px;color:${T.mut}">${t}</p>`;
const stories = [
  ['A-apresentacao/1-cliente-bom-volta', 'forest', (T) => `${H(120, `Cliente bom é o que ${em(T, 'volta.')}`)}${L(T, 'Cada compra vira ponto. Cada ponto vira um motivo para voltar.')}`, { tag: 'Programa de fidelidade' }],
  ['A-apresentacao/2-sem-baixar-app', 'acao', (T) => `${H(112, `Seu cliente não precisa ${em(T, 'baixar app.')}`)}${L(T, 'A carteira abre direto no celular. Ele pode adicionar à tela inicial se quiser.')}`, { tag: 'Sem app' }],
  ['A-apresentacao/3-lance-pontos', 'papel', (T) => `${H(112, `Lance pontos em ${em(T, 'segundos.')}`)}<div style="display:flex;flex-direction:column;gap:22px">${['Digite o CPF no caixa', 'Ou mostre o QR Code'].map((t, i) => `<div class="card" style="background:#fff;border:2px solid #E4E1D6;padding:36px 40px;font-size:42px;font-weight:650;display:flex;gap:24px;align-items:center"><b style="width:70px;height:70px;border-radius:50%;background:${ACAO};color:#fff;display:flex;align-items:center;justify-content:center;font-size:36px">${i + 1}</b>${t}</div>`).join('')}</div>${L(T, 'Sem planilha e sem equipamento especial.', 38)}`, { tag: 'Caixa' }],
  ['A-apresentacao/4-voce-escolhe-o-premio', 'ouro', (T) => `${H(112, `Você escolhe o ${em(T, 'prêmio.')}`)}${L(T, 'Um café, um desconto, um serviço grátis, um combo. O Fidelize guarda o saldo e avisa quando o prêmio está liberado.')}`, { tag: 'Prêmios' }],
  ['B-enquete/1-enquete-premio', 'sage', (T) => `<span class="pill" style="background:${FOREST};color:${OURO};font-size:30px;padding:14px 28px;align-self:flex-start">ENQUETE</span>${H(104, 'Seu cliente fiel ganha qual prêmio?')}<div style="display:flex;gap:24px"><div class="card" style="flex:1;background:#fff;padding:44px 24px;text-align:center;font-size:40px;font-weight:700">☕<br>Um café grátis</div><div class="card" style="flex:1;background:${FOREST};color:#fff;padding:44px 24px;text-align:center;font-size:40px;font-weight:700">🏷️<br>10% de desconto</div></div>${L(T, 'Coloque a figurinha de enquete do Instagram aqui. Responda com a opção A ou B.', 34)}`, { tag: 'Enquete' }],
  ['C-oferta/1-pontos-em-dobro', 'forest', (T) => `${H(112, `Pontos em dobro na ${em(T, 'terça?')}`)}${L(T, 'Dia fraco? Crie uma campanha de pontos com prazo e faça o cliente voltar quando você mais precisa.')}`, { tag: 'Campanhas' }],
  ['C-oferta/2-preco', 'forest', (T) => `<div style="font-size:30px;font-weight:700;letter-spacing:3px;color:${T.acc}">UM PLANO, TUDO INCLUSO</div><div style="font-size:196px;white-space:nowrap;font-weight:800;letter-spacing:-8px;line-height:.95;color:${T.acc}">R$ 39,90</div><div style="font-size:46px;font-weight:600">no primeiro mês</div>${L(T, 'Depois, R$ 69,90 por mês. Sem taxa de adesão e sem fidelidade.', 38)}`, { tag: 'Preço' }],
  ['C-oferta/3-link-na-bio', 'acao', (T) => `${H(112, `Pronto para fazer seu cliente ${em(T, 'voltar?')}`)}${L(T, 'Peça sua conta pelo link da bio e comece a dar pontos ainda hoje.')}<div><span class="pill" style="background:${OURO};color:${FOREST};font-size:42px;padding:26px 52px">Link na bio ↑</span></div>`, { tag: 'Fidelize' }],
];
for (const [name, th, body, o] of stories) { const T = THEMES[th]; add(`${OUT_S}/${name}`, 1080, 1920, doc(1080, 1920, T, story(T, body(T), { deco: blob(T.deco, 900, 400, 1200) + blob(T.deco, 520, -200, 150), ...o }))); }

/* ---------- 3) Capas dos destaques — 1080x1920, ícone dentro do círculo central ---------- */
const OUT_H = 'png-destaques';
const st = (x) => `fill="none" stroke="${OURO}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"${x || ''}`;
const ICONS = {
  'como-funciona': `<circle cx="100" cy="100" r="78" ${st()}/><path d="M70 102 L92 124 L134 78" ${st()}/>`,
  'premios': `<rect x="36" y="82" width="128" height="86" rx="10" ${st()}/><rect x="26" y="56" width="148" height="28" rx="8" ${st()}/><path d="M100 56 V168" ${st()}/><path d="M100 56 C72 56 62 24 84 22 C102 20 100 46 100 56 C100 46 98 20 116 22 C138 24 128 56 100 56" ${st()}/>`,
  'agenda': `<rect x="26" y="40" width="148" height="132" rx="16" ${st()}/><path d="M26 82 H174" ${st()}/><path d="M66 24 V54 M134 24 V54" ${st()}/><circle cx="70" cy="120" r="7" fill="${OURO}"/><circle cx="100" cy="120" r="7" fill="${OURO}"/><circle cx="130" cy="120" r="7" fill="${OURO}"/><circle cx="70" cy="148" r="7" fill="${OURO}"/><circle cx="100" cy="148" r="7" fill="${OURO}"/>`,
  'preco': `<path d="M30 30 H104 L172 98 L104 166 L30 98 Z" ${st()} transform="translate(0 4) rotate(0)"/><circle cx="66" cy="66" r="9" fill="${OURO}"/><text x="98" y="118" font-size="46" font-weight="800" fill="${OURO}" font-family="Inter,sans-serif" text-anchor="middle">R$</text>`,
  'duvidas': `<circle cx="100" cy="100" r="78" ${st()}/><path d="M72 80 C72 56 128 56 128 82 C128 104 100 106 100 126" ${st()}/><circle cx="100" cy="152" r="7" fill="${OURO}"/>`,
};
for (const [id, svg] of Object.entries(ICONS)) {
  const T = THEMES.forest;
  add(`${OUT_H}/${id}`, 1080, 1920, `<!doctype html><html><head><meta charset="utf-8"><style>${css}body{width:1080px;height:1920px;background:${FOREST}}</style></head><body><div class="s" style="width:1080px;height:1920px;background:${FOREST};align-items:center;justify-content:center"><div style="width:620px;height:620px;border-radius:50%;background:${ACAO};display:flex;align-items:center;justify-content:center"><svg viewBox="0 0 200 200" width="360" height="360">${svg}</svg></div></div></body></html>`);
}

/* ---------- 4) Anúncios: 1:1 (1080x1080), 9:16 (1080x1920) e link (1200x628) ---------- */
const OUT_A = 'png-ads';
const ADS = [
  { id: 'a-cliente-volta', th: 'forest', head: (T) => `Cliente bom é o que ${em(T, 'volta.')}`, sub: 'Pontos e prêmios que fazem o cliente voltar ao seu negócio.' },
  { id: 'b-primeiro-mes', th: 'forest', big: 'R$ 39,90', head: (T) => `no primeiro mês`, sub: 'Depois, R$ 69,90 por mês. Sem taxa de adesão e sem fidelidade.' },
  { id: 'c-sem-app', th: 'acao', head: (T) => `Seu cliente não precisa ${em(T, 'baixar app.')}`, sub: 'Pontos pelo CPF ou QR Code. A carteira abre direto no celular.' },
];
const adDoc = (a, w, h) => {
  const T = THEMES[a.th];
  const sq = w === h, wide = w > h, tall = h > w;
  const pad = wide ? 64 : tall ? 84 : 76;
  const hs = a.big ? (wide ? 70 : 78) : (wide ? 64 : sq ? 92 : 112);
  const bigS = wide ? 140 : sq ? 190 : 196;
  const bs = wide ? 34 : 44, ss = wide ? 26 : sq ? 34 : 40;
  const padding = tall ? '250px 84px 340px' : `${pad}px`;
  return doc(w, h, T, `<div class="s" style="padding:${padding}">${blob(T.deco, wide ? 520 : 760, w - (wide ? 300 : 420), h - (wide ? 300 : 420))}
    <div class="brand" style="font-size:${bs}px;position:relative;z-index:3">${F(T.logo, bs * .78)}<span>idelize</span></div>
    <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:${wide ? 18 : 34}px;position:relative;z-index:2">
      ${a.big ? `<div style="font-size:${bigS}px;white-space:nowrap;font-weight:800;letter-spacing:-7px;line-height:.95;color:${T.acc}">${a.big}</div>` : ''}
      <h1 style="font-size:${hs}px;${a.big ? 'font-weight:650;letter-spacing:-2px' : ''}">${a.head(T)}</h1>
      <p style="font-size:${ss}px;color:${T.mut};max-width:${wide ? 720 : 900}px">${a.sub}</p>
    </div></div>`);
};
for (const a of ADS) {
  add(`${OUT_A}/${a.id}-feed-1x1`, 1080, 1080, adDoc(a, 1080, 1080));
  add(`${OUT_A}/${a.id}-stories-9x16`, 1080, 1920, adDoc(a, 1080, 1920));
  add(`${OUT_A}/${a.id}-link-1200x628`, 1200, 628, adDoc(a, 1200, 628));
}

/* ---------- render ---------- */
const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
for (const p of pieces) {
  const file = path.join(HERE, p.out + '.png'); fs.mkdirSync(path.dirname(file), { recursive: true });
  const pg = await b.newPage({ viewport: { width: p.w, height: p.h } });
  await pg.setContent(p.html); await pg.waitForTimeout(120);
  await pg.screenshot({ path: file }); await pg.close(); console.log('ok', p.out);
}
await b.close();
