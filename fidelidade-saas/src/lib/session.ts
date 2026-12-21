import 'server-only';
import { createHash } from 'node:crypto';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SignJWT, jwtVerify } from 'jose';
import { prisma } from './db';

type Kind = 'restaurant' | 'customer' | 'admin';

const COOKIE: Record<Kind, string> = { restaurant: 'rs_session', customer: 'cs_session', admin: 'ad_session' };
const MAX_AGE_S: Record<Kind, number> = { restaurant: 60 * 60 * 24 * 7, customer: 60 * 60 * 24 * 90, admin: 60 * 60 * 12 };

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) {
    throw new Error('SESSION_SECRET ausente ou curto demais (mínimo 16 caracteres).');
  }
  return new TextEncoder().encode(s);
}

/**
 * Marca da senha atual, guardada no token. Quando a senha muda (troca, link do e-mail ou senha temporária da administração),
 * a marca deixa de bater e todas as sessões antigas caem — inclusive a de um celular perdido ou de um invasor.
 */
const passwordMark = (hash: string | null | undefined) => createHash('sha256').update(hash ?? '').digest('base64url').slice(0, 16);

async function currentHash(kind: Kind, id: string) {
  const select = { passwordHash: true } as const;
  const row =
    kind === 'restaurant' ? await prisma.restaurant.findUnique({ where: { id }, select })
    : kind === 'customer' ? await prisma.customer.findUnique({ where: { id }, select })
    : await prisma.adminUser.findUnique({ where: { id }, select });
  return row?.passwordHash;
}

async function create(kind: Kind, id: string, maxAge = MAX_AGE_S[kind]) {
  const token = await new SignJWT({ kind, pm: passwordMark(await currentHash(kind, id)) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(id)
    .setIssuedAt()
    .setExpirationTime(`${maxAge}s`)
    .sign(secret());

  (await cookies()).set(COOKIE[kind], token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge,
  });
}

async function read(kind: Kind): Promise<{ id: string; mark: unknown } | null> {
  const token = (await cookies()).get(COOKIE[kind])?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ['HS256'] });
    return payload.kind === kind && payload.sub ? { id: payload.sub, mark: payload.pm } : null;
  } catch {
    return null;
  }
}

/** A linha do banco só vale se a senha não mudou desde que a sessão foi criada. */
const stillValid = <T extends { passwordHash: string | null }>(row: T | null, mark: unknown): T | null => (row && passwordMark(row.passwordHash) === mark ? row : null);

async function destroy(kind: Kind) {
  (await cookies()).delete(COOKIE[kind]);
}

export const startRestaurantSession = (id: string) => create('restaurant', id);
export const startCustomerSession = (id: string) => create('customer', id);
export const endRestaurantSession = () => destroy('restaurant');
export const endCustomerSession = () => destroy('customer');
export const startAdminSession = (id: string) => create('admin', id);
export const endAdminSession = () => destroy('admin');
/** Suporte: a administração entra como o estabelecimento por no máximo 2 horas. */
export const startImpersonation = (restaurantId: string) => create('restaurant', restaurantId, 60 * 60 * 2);

// cache(): layout e página pedem a mesma sessão na mesma requisição — uma única ida ao banco.
export const getRestaurant = cache(async () => {
  const s = await read('restaurant');
  return s ? stillValid(await prisma.restaurant.findUnique({ where: { id: s.id } }), s.mark) : null;
});

/** Administrador logado e ativo (a sessão é conferida no banco a cada requisição, então desativar corta o acesso na hora). */
export const getAdmin = cache(async () => {
  const s = await read('admin');
  if (!s) return null;
  const admin = stillValid(await prisma.adminUser.findUnique({ where: { id: s.id } }), s.mark);
  return admin && admin.active && admin.passwordHash ? admin : null;
});

export async function requireAdmin() {
  const admin = await getAdmin();
  if (!admin) redirect('/admin/entrar');
  return admin;
}

export const getCustomer = cache(async () => {
  const s = await read('customer');
  return s ? stillValid(await prisma.customer.findUnique({ where: { id: s.id } }), s.mark) : null;
});

/** Garante restaurante logado; senão manda para o login. */
export async function requireRestaurant() {
  const restaurant = await getRestaurant();
  if (!restaurant) redirect('/login');
  return restaurant;
}

/** Restaurante logado com assinatura ativa (tela de configuração/onboarding). */
export async function requirePaidRestaurant() {
  const restaurant = await requireRestaurant();
  if (restaurant.subscriptionStatus !== 'ACTIVE') redirect('/pagamento');
  return restaurant;
}

/** Assinatura ativa + onboarding concluído (telas operacionais do dia a dia). */
export async function requireActiveRestaurant() {
  const restaurant = await requirePaidRestaurant();
  if (!restaurant.onboardedAt) redirect('/dashboard/configuracoes');
  return restaurant;
}

export async function requireCustomer(next?: string) {
  const customer = await getCustomer();
  if (!customer) redirect(next ? `/entrar?next=${encodeURIComponent(next)}` : '/entrar');
  return customer;
}
