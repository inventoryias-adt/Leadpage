// Segurança das contas: CPF + telefone não trocam senha; trocar a senha derruba as sessões dos outros aparelhos.
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const BASE = 'http://localhost:3000';
const DB = 'postgresql://postgres:postgres@localhost:5432/fidelidade';
const sql = (q) => execFileSync('psql', [DB, '-At', '-c', q]).toString().trim();
sql('truncate "RateLimit"');
const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
const fresh = async () => { const c = await b.newContext({ viewport: { width: 420, height: 900 } }); await c.addInitScript(() => localStorage.setItem('fz_intro_v1', '1')); return c.newPage(); };
const CPF = '52998224725';
sql(`delete from "Customer" where cpf='${CPF}' or email in ('seguranca@teste.com','invasor@teste.com')`);

// cliente novo, com senha
const a = await fresh();
await a.goto(BASE + '/entrar'); await a.waitForTimeout(1500);
await a.click('[role=tab]:has-text("Criar conta")');
await a.fill('#s-name', 'Teste Segurança'); await a.fill('#s-cpf', CPF); await a.fill('#s-phone', '11977776666'); await a.fill('#s-email', 'seguranca@teste.com'); await a.fill('#s-password', 'senha-original-1');
await a.click('button[type=submit]:visible'); await a.waitForURL('**/carteira**');
const hash = () => sql(`select "passwordHash" from "Customer" where cpf='${CPF}'`);
const original = hash();

// 1. quem sabe o CPF e o telefone não toma a conta
const x = await fresh();
await x.goto(BASE + '/entrar'); await x.waitForTimeout(1500);
await x.click('text=Crie seu e-mail e senha'); await x.waitForSelector('#r-cpf');
await x.fill('#r-cpf', CPF); await x.fill('#r-phone', '11977776666'); await x.fill('#r-email', 'invasor@teste.com'); await x.fill('#r-password', 'senha-do-invasor-1');
await x.click('button[type=submit]:has-text("Criar acesso e entrar")'); await x.waitForSelector('text=já tem senha');
assert.equal(hash(), original, 'a senha não mudou');
assert.equal(sql(`select email from "Customer" where cpf='${CPF}'`), 'seguranca@teste.com');
console.log('1. CPF + telefone não trocam a senha nem o e-mail de uma conta com senha OK');

// 2. duas sessões; a senha é trocada em uma: a outra cai, a que trocou continua
const other = await fresh();
await other.goto(BASE + '/entrar'); await other.waitForTimeout(1500);
await other.fill('#c-email', 'seguranca@teste.com'); await other.fill('#c-password', 'senha-original-1'); await other.click('button[type=submit]:has-text("Entrar")'); await other.waitForURL('**/carteira**');
await a.goto(BASE + '/perfil/dados/senha'); await a.waitForTimeout(1500);
await a.fill('input[name=password]', 'senha-original-1'); await a.fill('input[name=next]', 'senha-trocada-22'); await a.fill('input[name=confirm]', 'senha-trocada-22');
await a.click('main button[type=submit]'); await a.waitForSelector('text=Senha alterada');
await a.goto(BASE + '/perfil'); assert.match(a.url(), /\/perfil$/, 'quem trocou continua dentro');
await other.goto(BASE + '/perfil'); await other.waitForURL('**/entrar**');
console.log('2. trocar a senha derruba a sessão do outro aparelho e mantém a atual OK');

sql(`delete from "Customer" where cpf='${CPF}'`);
await b.close();
