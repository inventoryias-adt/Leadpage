'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { ensureDefaultService } from '@/lib/booking-db';
import { appUrl } from '@/lib/payments';
import { requireActiveRestaurant, requirePaidRestaurant } from '@/lib/session';
import { MAX_BILL_CENTS, CLAIM_TTL_HOURS, calculatePoints, formatBRL, parseMoneyToCents } from '@/lib/points';
import { newClaimToken } from '@/lib/tokens';
import { parseSchedule, scheduleSchema } from '@/lib/hours';
import { isCategory } from '@/lib/categories';
import { validCoords } from '@/lib/geo';
import { UFS, cepDigits, composeAddress } from '@/lib/address';
import { BusinessError, creditClaimWith } from '@/lib/claims';
import { parsePerkConfig } from '@/lib/birthday-perk';
import { saveBirthdayPerk } from '@/lib/birthday-perk-db';
import { looksLikeAccountCode, normalizeAccountCode } from '@/lib/account-code';
import { APPROVALS } from '@/lib/interaction-approval';
import { decideInteraction } from '@/lib/interaction-claims';
import { isValidCpf, onlyDigits, shortName } from '@/lib/br';
import { TOO_MANY, allow } from '@/lib/rate-limit';
import { CHECKIN_RADIUS_OPTIONS } from '@/lib/geo';
import { saveImageFromDataUrl } from '@/lib/images';
import { imageField, photoFromForm } from '@/lib/form-photo';
import { describeChallenge } from '@/lib/challenges';
import { applyPromos, endOfDayBR, promoBadge, startOfDayBR, parseTime } from '@/lib/promos';
import { fail, type FormState } from '@/lib/form';
import { BRAND_ABOUT_MAX, BRAND_TAGLINE_MAX, isBrandKey, isColorKey } from '@/lib/palette';
import { cookies } from 'next/headers';
import { UNIT_COOKIE, currentUnit } from '@/lib/units';

const firstIssue = (e: z.ZodError) => e.issues[0].message;

// ---------------------------------------------------------------- Onboarding / configurações

const basicsSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do estabelecimento.').max(80),
});

export async function saveBasics(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const parsed = basicsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error), formData);

  await prisma.restaurant.update({ where: { id: restaurant.id }, data: parsed.data });
  revalidatePath('/dashboard', 'layout');
  return { ok: 'Dados salvos.' };
}

// ---------------------------------------------------------------- Unidades

const unitSchema = z.object({
  name: z.string().trim().min(2, 'Dê um nome à unidade (ex.: Centro, Shopping Norte).').max(60),
  cep: z.string().trim().default(''),
  street: z.string().trim().min(3, 'Informe a rua ou avenida.').max(120),
  number: z.string().trim().min(1, 'Informe o número (ou S/N).').max(15),
  complement: z.string().trim().max(60).default(''),
  district: z.string().trim().max(80).default(''),
  city: z.string().trim().min(2, 'Informe a cidade.').max(80),
  state: z.string().trim().refine((v) => (UFS as readonly string[]).includes(v), 'Escolha o estado (UF).'),
  googleReviewUrl: z.string().trim().default(''),
  latitude: z.string().trim().default(''),
  longitude: z.string().trim().default(''),
});

/** Cria ou atualiza uma unidade. O formulário envia os horários como JSON em `schedule`. */
export async function saveUnit(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const id = String(formData.get('id') ?? '');

  const parsed = unitSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error), formData);

  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get('schedule') ?? ''));
  } catch {
    return fail('Horários inválidos. Recarregue a página e tente de novo.', formData);
  }
  const schedule = scheduleSchema.safeParse(raw);
  if (!schedule.success) return fail(firstIssue(schedule.error), formData);

  const cep = cepDigits(parsed.data.cep);
  if (parsed.data.cep && cep.length !== 8) return fail('CEP inválido. Use 8 números (ex.: 04204-000).', formData);

  const review = normalizeGoogleReview(parsed.data.googleReviewUrl);
  if (review === 'invalid') {
    return fail('Link do Google inválido. Cole o link de avaliação do Google Meu Negócio (ou o Place ID).', formData);
  }

  let latitude: number | null = null;
  let longitude: number | null = null;
  if (parsed.data.latitude || parsed.data.longitude) {
    latitude = Number(parsed.data.latitude.replace(',', '.'));
    longitude = Number(parsed.data.longitude.replace(',', '.'));
    if (!validCoords(latitude, longitude)) return fail('Localização inválida. Use o botão "Usar minha localização atual".', formData);
  }

  const data = {
    name: parsed.data.name,
    address: composeAddress(parsed.data),
    cep: cep || null,
    street: parsed.data.street,
    number: parsed.data.number,
    complement: parsed.data.complement || null,
    district: parsed.data.district || null,
    city: parsed.data.city,
    state: parsed.data.state,
    openingSchedule: schedule.data,
    googleReviewUrl: review,
    latitude,
    longitude,
    active: formData.get('active') === 'on' || !id, // unidade nova já nasce ativa
  };

  if (id) {
    const unit = await prisma.unit.findFirst({ where: { id, restaurantId: restaurant.id } });
    if (!unit) return { error: 'Unidade não encontrada.' };
    if (!data.active && unit.active && (await prisma.unit.count({ where: { restaurantId: restaurant.id, active: true } })) <= 1) {
      return fail('A marca precisa ter pelo menos uma unidade ativa.', formData);
    }
    await prisma.unit.update({ where: { id }, data });
  } else {
    if ((await prisma.unit.count({ where: { restaurantId: restaurant.id } })) >= 30) return fail('Limite de 30 unidades atingido.', formData);
    await prisma.unit.create({ data: { ...data, restaurantId: restaurant.id } });
  }
  revalidatePath('/dashboard', 'layout');
  return { ok: id ? 'Unidade salva.' : 'Unidade adicionada.' };
}

/** Remove a unidade; se ela já tem histórico (lançamentos, check-ins ou entregas), apenas a desativa. */
export async function removeUnit(formData: FormData) {
  const restaurant = await requirePaidRestaurant();
  const id = String(formData.get('id') ?? '');
  const unit = await prisma.unit.findFirst({ where: { id, restaurantId: restaurant.id } });
  if (!unit) return;
  const activeCount = await prisma.unit.count({ where: { restaurantId: restaurant.id, active: true } });
  if (unit.active && activeCount <= 1) return; // nunca fica sem unidade ativa

  const [claims, checkIns, deliveries] = await Promise.all([
    prisma.claim.count({ where: { unitId: id } }),
    prisma.checkIn.count({ where: { unitId: id } }),
    prisma.redemption.count({ where: { usedUnitId: id } }),
  ]);
  if (claims + checkIns + deliveries > 0) await prisma.unit.update({ where: { id }, data: { active: false } });
  else await prisma.unit.delete({ where: { id } });
  revalidatePath('/dashboard', 'layout');
}

/** Escolhe em qual unidade este aparelho (caixa) está operando. */
export async function setCurrentUnitAction(formData: FormData) {
  const restaurant = await requireActiveRestaurant();
  const id = String(formData.get('unitId') ?? '');
  const unit = await prisma.unit.findFirst({ where: { id, restaurantId: restaurant.id, active: true }, select: { id: true } });
  if (!unit) return;
  (await cookies()).set(UNIT_COOKIE, unit.id, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 365, secure: process.env.NODE_ENV === 'production' });
  revalidatePath('/dashboard', 'layout');
}

const rulesSchema = z.object({
  pointsPerReal: z.coerce.number().int('Use um número inteiro.').min(1, 'Mínimo de 1 ponto por real.').max(1000),
  maxRedeemsPerMonth: z.coerce.number().int('Use um número inteiro.').min(1, 'Mínimo de 1 resgate.').max(100),
});

export async function saveRules(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const parsed = rulesSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error), formData);

  await prisma.restaurant.update({ where: { id: restaurant.id }, data: parsed.data });
  revalidatePath('/dashboard', 'layout');
  return { ok: 'Regras salvas.' };
}

const interactionSchema = z.object({
  label: z.string().trim().min(2, 'Descreva a interação.').max(80),
  points: z.coerce.number().int('Use um número inteiro.').min(1, 'Mínimo de 1 ponto.').max(100_000),
  approval: z.enum(APPROVALS).catch('COUNTER'),
});

/** O dono aprova (creditando os pontos) ou recusa um pedido "Já fiz" de um cliente. */
export async function decideInteractionAction(formData: FormData) {
  const restaurant = await requireActiveRestaurant();
  try {
    await decideInteraction(String(formData.get('id') ?? ''), restaurant.id, formData.get('op') === 'approve', 'OWNER');
  } catch (e) {
    if (!(e instanceof BusinessError)) throw e;
  }
  revalidatePath('/dashboard', 'layout');
}

export async function addInteraction(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const parsed = interactionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error), formData);
  if ((await prisma.interactionRule.count({ where: { restaurantId: restaurant.id } })) >= 20) {
    return fail('Limite de 20 interações atingido.', formData);
  }

  await prisma.interactionRule.create({ data: { ...parsed.data, restaurantId: restaurant.id } });
  revalidatePath('/dashboard', 'layout');
  return { ok: 'Interação adicionada.' };
}

/** Edita a descrição e os pontos de uma interação já cadastrada, sem apagar. Lançamentos antigos mantêm os pontos da época. */
export async function updateInteraction(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const id = String(formData.get('id') ?? '');
  const parsed = interactionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error), formData);
  const done = await prisma.interactionRule.updateMany({ where: { id, restaurantId: restaurant.id }, data: parsed.data });
  if (done.count !== 1) return { error: 'Interação não encontrada.' };
  revalidatePath('/dashboard', 'layout');
  revalidatePath('/lugar', 'layout');
  return { ok: 'Interação atualizada.' };
}

export async function removeInteraction(formData: FormData) {
  const restaurant = await requirePaidRestaurant();
  await prisma.interactionRule.deleteMany({
    where: { id: String(formData.get('id')), restaurantId: restaurant.id },
  });
  revalidatePath('/dashboard', 'layout');
}

const rewardSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do produto.').max(80),
  description: z.string().trim().max(160).optional().default(''),
  pointsCost: z.coerce.number().int('Use um número inteiro.').min(1, 'Mínimo de 1 ponto.').max(10_000_000),
  cashValue: z.string().trim().max(20).optional().default(''), // R$ cobrado no balcão junto com os pontos (opcional)
});

/** Valor em reais digitado ("8,00") → centavos. Vazio = 0 (só pontos). */
function cashCentsFrom(input: string): number | 'invalid' {
  if (!input) return 0;
  const cents = parseMoneyToCents(input);
  return cents == null || cents > MAX_BILL_CENTS ? 'invalid' : cents;
}

export async function addReward(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const parsed = rewardSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error), formData);
  if ((await prisma.reward.count({ where: { restaurantId: restaurant.id } })) >= 100) {
    return fail('Limite de 100 produtos atingido.', formData);
  }

  const cash = cashCentsFrom(parsed.data.cashValue);
  if (cash === 'invalid') return fail('Valor em R$ inválido. Use algo como 8,00.', formData);

  try {
    const photo = await photoFromForm(formData);
    const imageId = photo ? await saveImageFromDataUrl(restaurant.id, photo) : null;
    await prisma.reward.create({
      data: { name: parsed.data.name, description: parsed.data.description || null, pointsCost: parsed.data.pointsCost, cashCents: cash, imageId, restaurantId: restaurant.id },
    });
  } catch (e) {
    if (e instanceof BusinessError) return fail(e.message, formData);
    throw e;
  }
  revalidatePath('/dashboard', 'layout');
  return { ok: 'Produto adicionado.' };
}

/** Edita nome, pontos, valor em R$ e descrição de um produto já cadastrado. Resgates antigos mantêm o preço da época. */
export async function updateReward(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const id = String(formData.get('id') ?? '');
  const parsed = rewardSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error), formData);
  const cash = cashCentsFrom(parsed.data.cashValue);
  if (cash === 'invalid') return fail('Valor em R$ inválido. Use algo como 8,00.', formData);
  const reward = await prisma.reward.findFirst({ where: { id, restaurantId: restaurant.id, active: true } });
  if (!reward) return { error: 'Produto não encontrado.' };
  await prisma.reward.update({
    where: { id },
    data: { name: parsed.data.name, description: parsed.data.description || null, pointsCost: parsed.data.pointsCost, cashCents: cash },
  });
  revalidatePath('/dashboard', 'layout');
  revalidatePath('/', 'layout');
  return { ok: 'Produto atualizado.' };
}

/** Troca a foto de um prêmio já cadastrado. */
export async function setRewardImage(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const id = String(formData.get('id') ?? '');
  const reward = await prisma.reward.findFirst({ where: { id, restaurantId: restaurant.id } });
  if (!reward) return { error: 'Produto não encontrado.' };
  try {
    const photo = await photoFromForm(formData);
    if (!photo) return { error: 'Escolha uma foto.' };
    const imageId = await saveImageFromDataUrl(restaurant.id, photo, reward.imageId);
    await prisma.reward.update({ where: { id }, data: { imageId } });
  } catch (e) {
    if (e instanceof BusinessError) return { error: e.message };
    throw e;
  }
  revalidatePath('/dashboard', 'layout');
  return { ok: 'Foto atualizada.' };
}

/** Prêmios já resgatados não podem ser apagados (histórico) — apenas desativados. */
export async function removeReward(formData: FormData) {
  const restaurant = await requirePaidRestaurant();
  const id = String(formData.get('id'));
  const where = { id, restaurantId: restaurant.id };
  if (await prisma.redemption.count({ where: { rewardId: id } })) {
    await prisma.reward.updateMany({ where, data: { active: false } });
  } else {
    await prisma.reward.deleteMany({ where });
  }
  revalidatePath('/dashboard', 'layout');
}

export async function finishOnboarding(_: FormState, __: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const units = await prisma.unit.findMany({ where: { restaurantId: restaurant.id, active: true } });
  if (units.length === 0) return { error: 'Cadastre ao menos uma unidade.' };
  if (!units.some((u) => u.address && parseSchedule(u.openingSchedule))) {
    return { error: 'Preencha e salve o endereço e os horários de funcionamento da unidade.' };
  }
  if (!(await prisma.reward.count({ where: { restaurantId: restaurant.id, active: true, birthdayOnly: false } }))) {
    return { error: 'Cadastre pelo menos um produto resgatável para seus clientes.' };
  }
  await prisma.restaurant.update({ where: { id: restaurant.id }, data: { onboardedAt: new Date() } });
  redirect('/dashboard/caixa');
}

// ---------------------------------------------------------------- Identidade, localização e vitrine

const identitySchema = z.object({
  category: z.string().trim().default(''),
  categoryOther: z.string().trim().max(60, 'Descreva o tipo de negócio em até 60 caracteres.').default(''),
  instagram: z.string().trim().default(''),
  brandColor: z.string().trim().default(''),
  tagline: z.string().trim().max(BRAND_TAGLINE_MAX, `O slogan pode ter até ${BRAND_TAGLINE_MAX} letras.`).default(''),
  about: z.string().trim().max(BRAND_ABOUT_MAX, `O "Sobre nós" pode ter até ${BRAND_ABOUT_MAX} letras.`).default(''),
});

/** Aceita o link de avaliação do Google ou só o Place ID (ChIJ…), e devolve o link final. */
function normalizeGoogleReview(input: string): string | null | 'invalid' {
  if (!input) return null;
  if (/^ChIJ[\w-]{10,}$/.test(input)) return `https://search.google.com/local/writereview?placeid=${input}`;
  try {
    const url = new URL(input);
    const host = url.hostname;
    const ok = url.protocol === 'https:' && (/(^|\.)google\.[a-z.]+$/.test(host) || host === 'g.page' || host === 'goo.gl' || host === 'maps.app.goo.gl' || host === 'g.co');
    return ok ? url.toString() : 'invalid';
  } catch {
    return 'invalid';
  }
}

export async function saveIdentity(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const parsedId = identitySchema.safeParse(Object.fromEntries(formData));
  if (!parsedId.success) return fail(firstIssue(parsedId.error), formData);
  const parsed = parsedId.data;

  if (parsed.category && !isCategory(parsed.category)) return fail('Categoria inválida.', formData);
  if (parsed.brandColor && !isBrandKey(parsed.brandColor)) return fail('Escolha uma das cores da lista.', formData);

  const instagram = parsed.instagram.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/$/, '');
  if (instagram && !/^[A-Za-z0-9._]{1,30}$/.test(instagram)) return fail('Instagram inválido. Use só o @ do perfil (ex.: burgerdoze).', formData);

  try {
    const logo = imageField(formData, 'logoData');
    const cover = imageField(formData, 'coverData');
    const logoImageId = logo ? await saveImageFromDataUrl(restaurant.id, logo, restaurant.logoImageId) : restaurant.logoImageId;
    const coverImageId = cover ? await saveImageFromDataUrl(restaurant.id, cover, restaurant.coverImageId) : restaurant.coverImageId;

    await prisma.restaurant.update({
      where: { id: restaurant.id },
      data: {
        category: parsed.category || null,
        categoryOther: parsed.category === 'outros' && parsed.categoryOther ? parsed.categoryOther : null,
        instagram: instagram || null,
        brandColor: parsed.brandColor && parsed.brandColor !== 'floresta' ? parsed.brandColor : null,
        tagline: parsed.tagline.replace(/\s+/g, ' ') || null,
        about: parsed.about.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n') || null, // o navegador manda quebra de linha como \r\n
        listed: formData.get('listed') === 'on',
        logoImageId,
        coverImageId,
      },
    });
  } catch (e) {
    if (e instanceof BusinessError) return fail(e.message, formData);
    throw e;
  }
  revalidatePath('/dashboard', 'layout');
  await ensureDefaultService({ ...restaurant, category: parsed.category || null });
  return { ok: 'Identidade da marca salva.' };
}

/** Salva só a categoria (e o texto de "Outros"), na hora em que o dono escolhe, sem esperar o botão do formulário. */
export async function saveCategory(category: string, categoryOther: string): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const cat = String(category ?? '').trim();
  const other = String(categoryOther ?? '').trim();
  if (cat && !isCategory(cat)) return { error: 'Categoria inválida.' };
  if (other.length > 60) return { error: 'Descreva o tipo de negócio em até 60 caracteres.' };
  await prisma.restaurant.update({
    where: { id: restaurant.id },
    data: { category: cat || null, categoryOther: cat === 'outros' && other ? other : null },
  });
  revalidatePath('/dashboard', 'layout');
  revalidatePath('/lugares');
  // Escolheu uma categoria que atende com hora marcada e ainda não tem serviço: já deixa o serviço padrão para o cliente agendar.
  await ensureDefaultService({ ...restaurant, category: cat || null });
  return { ok: 'Categoria salva.' };
}

const engagementSchema = z.object({
  checkInPoints: z.coerce.number().int('Use um número inteiro.').min(0).max(10_000),
  checkInRadiusM: z.coerce.number().int().refine((v) => CHECKIN_RADIUS_OPTIONS.some((o) => o.value === v), 'Escolha uma das distâncias da lista.'),
  referralPoints: z.coerce.number().int('Use um número inteiro.').min(0).max(100_000),
  birthdayPoints: z.coerce.number().int('Use um número inteiro.').min(0).max(100_000),
});

export async function saveEngagement(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const parsed = engagementSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error), formData);
  await prisma.restaurant.update({ where: { id: restaurant.id }, data: parsed.data });
  revalidatePath('/dashboard', 'layout');
  return { ok: 'Salvo.' };
}

/** Presente do aniversariante (item ou benefício do lugar): liga/desliga, o que é e como o cliente ganha. */
export async function saveBirthdayPerkAction(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const parsed = parsePerkConfig({ on: formData.get('on'), title: formData.get('title'), mode: formData.get('mode'), points: formData.get('points'), min: formData.get('min') });
  if (!parsed.ok) return fail(parsed.error, formData);
  await saveBirthdayPerk(restaurant.id, parsed.value);
  revalidatePath('/dashboard', 'layout');
  revalidatePath('/lugares');
  revalidatePath(`/lugar/${restaurant.id}`);
  return { ok: parsed.value.on ? 'Presente de aniversário salvo.' : 'Presente de aniversário desligado.' };
}

// ---------------------------------------------------------------- Pontos compartilhados

/** Os dois interruptores do ecossistema: pontos daqui valem em outros lugares / aceita pontos de outros lugares. */
export async function saveSharing(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const pointsShareOut = formData.get('pointsShareOut') === 'on';
  const pointsAcceptIn = formData.get('pointsAcceptIn') === 'on';
  await prisma.restaurant.update({ where: { id: restaurant.id }, data: { pointsShareOut, pointsAcceptIn } });
  revalidatePath('/dashboard', 'layout');
  revalidatePath('/perfil');
  return { ok: 'Salvo.' };
}

// ---------------------------------------------------------------- Desafios

const challengeSchema = z.object({
  kind: z.enum(['PURCHASES', 'CHECKINS']),
  period: z.enum(['WEEK', 'MONTH']),
  target: z.coerce.number().int('Use um número inteiro.').min(1, 'A meta mínima é 1.').max(60),
  minAmount: z.string().default(''),
  bonusPoints: z.coerce.number().int('Use um número inteiro.').min(1, 'Informe os pontos de bônus.').max(100_000),
});

/** Lê e valida o formulário de desafio (criar e editar usam o mesmo). */
function readChallenge(formData: FormData): { error: string } | { data: { kind: 'PURCHASES' | 'CHECKINS'; period: 'WEEK' | 'MONTH'; target: number; bonusPoints: number; minAmountCents: number; title: string } } {
  const parsed = challengeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { kind, period, target, bonusPoints } = parsed.data;
  let minAmountCents = 0;
  if (kind === 'PURCHASES' && parsed.data.minAmount.trim()) {
    const cents = parseMoneyToCents(parsed.data.minAmount);
    if (cents === null || cents > MAX_BILL_CENTS) return { error: 'Valor mínimo inválido. Exemplo: 42,00' };
    minAmountCents = cents;
  }
  return { data: { kind, period, target, bonusPoints, minAmountCents, title: describeChallenge({ kind, target, minAmountCents, period }) } };
}

export async function addChallenge(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const read = readChallenge(formData);
  if ('error' in read) return fail(read.error, formData);
  if ((await prisma.challenge.count({ where: { restaurantId: restaurant.id } })) >= 10) {
    return fail('Limite de 10 desafios atingido.', formData);
  }
  await prisma.challenge.create({ data: { restaurantId: restaurant.id, ...read.data } });
  revalidatePath('/dashboard', 'layout');
  return { ok: 'Desafio criado.' };
}

/** Edita um desafio no lugar: vale daqui para frente; quem já concluiu o período atual não ganha de novo. */
export async function updateChallenge(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const read = readChallenge(formData);
  if ('error' in read) return fail(read.error, formData);
  const done = await prisma.challenge.updateMany({ where: { id: String(formData.get('id')), restaurantId: restaurant.id }, data: read.data });
  if (done.count === 0) return fail('Desafio não encontrado.', formData);
  revalidatePath('/dashboard', 'layout');
  revalidatePath('/lugares');
  return { ok: 'Desafio atualizado.' };
}

/** Pausa ou retoma um desafio (pausado, ele some para o cliente e não premia). */
export async function toggleChallenge(formData: FormData) {
  const restaurant = await requirePaidRestaurant();
  const c = await prisma.challenge.findFirst({ where: { id: String(formData.get('id')), restaurantId: restaurant.id } });
  if (!c) return;
  await prisma.challenge.update({ where: { id: c.id }, data: { active: !c.active } });
  revalidatePath('/dashboard', 'layout');
  revalidatePath('/lugares');
}

export async function removeChallenge(formData: FormData) {
  const restaurant = await requirePaidRestaurant();
  await prisma.challenge.deleteMany({ where: { id: String(formData.get('id')), restaurantId: restaurant.id } });
  revalidatePath('/dashboard', 'layout');
}

// ---------------------------------------------------------------- Campanhas de pontos

const promoSchema = z.object({
  title: z.string().trim().min(3, 'Dê um nome à campanha (ex.: Terça em dobro).').max(60),
  kind: z.enum(['MULTIPLIER', 'BONUS']),
  audience: z.enum(['ALL', 'NEW', 'INACTIVE']).default('ALL'),
  inactiveDays: z.string().default(''),
  multiplier: z.string().default(''),
  bonusPoints: z.string().default(''),
  minAmount: z.string().default(''),
  startDate: z.string().default(''),
  endDate: z.string().default(''),
  startTime: z.string().default(''),
  endTime: z.string().default(''),
});

type PromoData = {
  title: string;
  kind: 'MULTIPLIER' | 'BONUS';
  audience: 'ALL' | 'NEW' | 'INACTIVE';
  inactiveDays: number | null;
  multiplier: number | null;
  bonusPoints: number | null;
  minAmountCents: number;
  startsAt: Date | null;
  endsAt: Date | null;
  weekdays: number[];
  startTime: string | null;
  endTime: string | null;
  color: string | null;
};

/** Lê e valida o formulário de campanha (criar e editar usam o mesmo). */
function readPromo(formData: FormData): { error: string } | { data: PromoData } {
  const parsed = promoSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const d = parsed.data;

  let multiplier: number | null = null;
  let bonusPoints: number | null = null;
  if (d.kind === 'MULTIPLIER') {
    multiplier = Number(d.multiplier.replace(',', '.'));
    if (!Number.isFinite(multiplier) || multiplier < 1.1 || multiplier > 10) return { error: 'O multiplicador deve ficar entre 1,1x e 10x.' };
    multiplier = Math.round(multiplier * 100) / 100;
  } else {
    bonusPoints = Number(d.bonusPoints);
    if (!Number.isInteger(bonusPoints) || bonusPoints < 1 || bonusPoints > 100_000) return { error: 'Informe os pontos extras (número inteiro, a partir de 1).' };
  }

  let inactiveDays: number | null = null;
  if (d.audience === 'INACTIVE') {
    inactiveDays = Number(d.inactiveDays);
    if (!Number.isInteger(inactiveDays) || inactiveDays < 7 || inactiveDays > 365) return { error: 'Informe há quantos dias o cliente não compra (de 7 a 365).' };
  }

  let minAmountCents = 0;
  if (d.minAmount.trim()) {
    const cents = parseMoneyToCents(d.minAmount);
    if (cents === null || cents > MAX_BILL_CENTS) return { error: 'Valor mínimo inválido. Exemplo: 40,00' };
    minAmountCents = cents;
  }

  const startsAt = d.startDate ? startOfDayBR(d.startDate) : null;
  const endsAt = d.endDate ? endOfDayBR(d.endDate) : null;
  if ((d.startDate && !startsAt) || (d.endDate && !endsAt)) return { error: 'Data inválida.' };
  if (startsAt && endsAt && endsAt <= startsAt) return { error: 'A data final precisa ser igual ou depois da inicial.' };
  if (endsAt && endsAt.getTime() <= Date.now()) return { error: 'A data final já passou.' };

  if ((d.startTime && parseTime(d.startTime) == null) || (d.endTime && parseTime(d.endTime) == null)) return { error: 'Horário inválido.' };
  if (d.startTime && d.endTime && d.startTime === d.endTime) return { error: 'O horário inicial e o final não podem ser iguais.' };

  const weekdays = [...new Set(formData.getAll('weekdays').map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort();

  return {
    data: {
      title: d.title,
      kind: d.kind,
      audience: d.audience,
      inactiveDays,
      multiplier,
      bonusPoints,
      minAmountCents,
      startsAt,
      endsAt,
      weekdays: weekdays.length === 7 ? [] : weekdays,
      startTime: d.startTime || null,
      endTime: d.endTime || null,
      color: isColorKey(formData.get('color')) ? String(formData.get('color')) : null,
    },
  };
}

export async function addPromotion(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const read = readPromo(formData);
  if ('error' in read) return fail(read.error, formData);
  if ((await prisma.promotion.count({ where: { restaurantId: restaurant.id } })) >= 20) return fail('Limite de 20 campanhas atingido. Remova alguma antiga.', formData);
  await prisma.promotion.create({ data: { restaurantId: restaurant.id, ...read.data } });
  revalidatePath('/dashboard', 'layout');
  return { ok: 'Campanha criada.' };
}

/** Edita uma campanha própria no lugar (as do app só podem ser pausadas ou removidas). */
export async function updatePromotion(_: FormState, formData: FormData): Promise<FormState> {
  const restaurant = await requirePaidRestaurant();
  const promo = await prisma.promotion.findFirst({ where: { id: String(formData.get('id')), restaurantId: restaurant.id } });
  if (!promo) return fail('Campanha não encontrada.', formData);
  if (promo.appCampaignId) return fail('As campanhas do app são definidas pelo Fidelize. Você pode pausar ou sair da campanha.', formData);
  const read = readPromo(formData);
  if ('error' in read) return fail(read.error, formData);
  await prisma.promotion.update({ where: { id: promo.id }, data: { ...read.data, color: read.data.color ?? promo.color } });
  revalidatePath('/dashboard', 'layout');
  revalidatePath('/lugares');
  return { ok: 'Campanha atualizada.' };
}

export async function removePromotion(formData: FormData) {
  const restaurant = await requirePaidRestaurant();
  await prisma.promotion.deleteMany({ where: { id: String(formData.get('id')), restaurantId: restaurant.id } });
  revalidatePath('/dashboard', 'layout');
}

/** Troca a cor de uma campanha (bolinhas da lista). */
export async function setPromotionColor(formData: FormData) {
  const restaurant = await requirePaidRestaurant();
  const color = formData.get('color');
  if (!isColorKey(color)) return;
  await prisma.promotion.updateMany({ where: { id: String(formData.get('id')), restaurantId: restaurant.id }, data: { color } });
  revalidatePath('/dashboard', 'layout');
  revalidatePath('/lugares');
}

export async function togglePromotion(formData: FormData) {
  const restaurant = await requirePaidRestaurant();
  const promo = await prisma.promotion.findFirst({ where: { id: String(formData.get('id')), restaurantId: restaurant.id } });
  if (!promo) return;
  await prisma.promotion.update({ where: { id: promo.id }, data: { active: !promo.active } });
  revalidatePath('/dashboard', 'layout');
}

// ---------------------------------------------------------------- Guia inicial

/** Dispensa (ou conclui) o passo a passo inicial: ele para de abrir sozinho. */
export async function finishGuide() {
  const restaurant = await requirePaidRestaurant();
  await prisma.restaurant.update({ where: { id: restaurant.id }, data: { guideDoneAt: new Date() } });
  revalidatePath('/dashboard', 'layout');
}

// ---------------------------------------------------------------- Caixa

export type CaixaState = {
  error?: string;
  claim?: { url: string; points: number; amountCents: number; description: string; createdAt: string; expiresAt: string; phone?: string };
  /** Pontos lançados direto na conta do cliente (pelo CPF). */
  credited?: { name: string; points: number; balance: number; description: string };
};

const caixaSchema = z.object({
  amount: z.string().default(''),
  phone: z.string().default(''),
});

export type CpfLookup = { status: 'invalid' } | { status: 'new' } | { status: 'found'; name: string } | { status: 'limit' } | { status: 'noid' };

/** Quem o caixa digitou: um CPF (só números) ou o ID da conta (FZ-XXXXXX). */
function customerKey(raw: string): { cpf: string } | { accountCode: string } | null {
  if (looksLikeAccountCode(raw)) {
    const accountCode = normalizeAccountCode(raw);
    return accountCode ? { accountCode } : null;
  }
  const cpf = onlyDigits(raw);
  return isValidCpf(cpf) ? { cpf } : null;
}

/** O caixa digitou um CPF: o cliente já tem conta? (nome abreviado; limite de consultas para não virar listagem de CPFs) */
export async function lookupCpf(cpfRaw: string): Promise<CpfLookup> {
  const restaurant = await requireActiveRestaurant();
  const key = customerKey(cpfRaw);
  if (!key) return { status: 'invalid' };
  // Dois limites: rajada e total do dia, para o caixa não virar consulta de "de quem é este CPF".
  if (!(await allow(`cpflookup:${restaurant.id}`, 30, 600)) || !(await allow(`cpflookup-day:${restaurant.id}`, 300, 24 * 3600))) return { status: 'limit' };
  const customer = await prisma.customer.findUnique({ where: key, select: { name: true } });
  if (customer) return { status: 'found', name: shortName(customer.name) };
  return 'accountCode' in key ? { status: 'noid' } : { status: 'new' };
}

/** Conta do lançamento: pontos, descrição e unidade, com as regras gravadas no banco (nada vem do navegador). */
async function buildLaunch(restaurant: { id: string; pointsPerReal: number }, formData: FormData) {
  const parsed = caixaSchema.parse({
    amount: formData.get('amount') ?? '',
    phone: formData.get('phone') ?? '',
  });

  const amountCents = parsed.amount.trim() ? parseMoneyToCents(parsed.amount) : 0;
  if (amountCents === null) return { error: 'Valor inválido. Exemplo: 150,00' } as const;
  if (amountCents > MAX_BILL_CENTS) return { error: 'Valor acima do limite permitido por lançamento.' } as const;

  const ids = formData.getAll('interaction').map(String);
  const interactions = ids.length
    ? await prisma.interactionRule.findMany({
        where: { id: { in: ids }, restaurantId: restaurant.id, active: true },
        orderBy: { createdAt: 'asc' },
      })
    : [];

  // Campanhas valendo agora (multiplicador / pontos extras) incidem só sobre a parte da conta, não sobre as interações.
  // Campanhas para um público específico (primeira compra, quem sumiu) são aplicadas quando o cliente é identificado
  // (ver creditClaimWith), seja pelo QR ou direto pelo CPF.
  const promos = await prisma.promotion.findMany({ where: { restaurantId: restaurant.id, active: true, audience: 'ALL' } });
  const billPoints = calculatePoints(amountCents, restaurant.pointsPerReal);
  const promoResult = applyPromos(billPoints, amountCents, promos);
  const points = promoResult.points + interactions.reduce((n, i) => n + i.points, 0);
  if (points <= 0) return { error: 'Informe o valor da conta ou marque ao menos uma interação.' } as const;

  const promoNote = promoResult.applied.length ? ` (${promoResult.applied.map((p) => `${promoBadge(p)} · ${p.title}`).join(' + ')})` : '';
  const parts = [amountCents > 0 ? `Compra de ${formatBRL(amountCents)}${promoNote}` : null, ...interactions.map((i) => i.label)];
  const description = parts.filter(Boolean).join(' + ');
  const { unit } = await currentUnit(restaurant.id);
  return { amountCents, points, billPoints, description, unitId: unit?.id ?? null, phone: parsed.phone } as const;
}

/** Lança os pontos direto na conta do cliente, pelo CPF, sem QR Code. Campanhas, indicação e desafios valem igual. */
export async function creditByCpf(_: CaixaState, formData: FormData): Promise<CaixaState> {
  const restaurant = await requireActiveRestaurant();
  const rawKey = String(formData.get('cpf') ?? '');
  const key = customerKey(rawKey);
  if (!key) return { error: looksLikeAccountCode(rawKey) ? 'ID da conta inválido. Confira o código (ex.: FZ-7K3Q9X).' : 'CPF inválido. Confira os números.' };
  const launch = await buildLaunch(restaurant, formData);
  if ('error' in launch) return { error: launch.error };

  const customer = await prisma.customer.findUnique({ where: key, select: { id: true, name: true } });
  if (!customer) return { error: 'accountCode' in key ? 'Nenhuma conta com este ID. Confira o código com o cliente.' : 'Este CPF ainda não tem conta. Gere o QR Code e envie por WhatsApp para ele criar a conta.' };
  if (!(await allow(`cpfcredit:${restaurant.id}`, 120, 600))) return { error: TOO_MANY };
  // Lançar por CPF num cliente que ainda não é deste lugar passa a mostrar o nome e o telefone dele no painel:
  // o limite diário impede montar uma lista de contatos digitando CPFs.
  const known = await prisma.wallet.findUnique({ where: { customerId_restaurantId: { customerId: customer.id, restaurantId: restaurant.id } }, select: { id: true } });
  if (!known && !(await allow(`cpfnew:${restaurant.id}`, 40, 24 * 3600))) {
    return { error: 'Muitos clientes novos pelo CPF hoje. Para os próximos, gere o QR Code.' };
  }
  // Segurança contra clique duplo: o mesmo lançamento (mesmo cliente e mesmos pontos) não repete em 20 segundos.
  if (!(await allow(`cpfdup:${restaurant.id}:${customer.id}:${launch.points}:${launch.amountCents}`, 1, 20))) {
    return { error: 'Este mesmo lançamento acabou de ser feito. Confira em "Últimos lançamentos" antes de repetir.' };
  }

  const token = newClaimToken();
  const expiresAt = new Date(Date.now() + CLAIM_TTL_HOURS * 60 * 60 * 1000);
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.claim.create({
        data: { token, restaurantId: restaurant.id, unitId: launch.unitId, amountCents: launch.amountCents, points: launch.points, billPoints: launch.billPoints, description: launch.description, expiresAt },
      });
      const credited = await creditClaimWith(tx, token, customer.id);
      const wallet = await tx.wallet.findUniqueOrThrow({ where: { customerId_restaurantId: { customerId: customer.id, restaurantId: restaurant.id } } });
      return { points: credited.points, balance: wallet.balance, bonuses: credited.bonuses };
    });
    revalidatePath('/dashboard', 'layout');
    return { credited: { name: shortName(customer.name), points: result.points, balance: result.balance, description: launch.description } };
  } catch (e) {
    if (!(e instanceof BusinessError)) throw e;
    return { error: e.message };
  }
}

export async function createClaim(_: CaixaState, formData: FormData): Promise<CaixaState> {
  const restaurant = await requireActiveRestaurant();
  const launch = await buildLaunch(restaurant, formData);
  if ('error' in launch) return { error: launch.error };

  const expiresAt = new Date(Date.now() + CLAIM_TTL_HOURS * 60 * 60 * 1000);
  const token = newClaimToken();
  await prisma.claim.create({
    data: { token, restaurantId: restaurant.id, unitId: launch.unitId, amountCents: launch.amountCents, points: launch.points, billPoints: launch.billPoints, description: launch.description, expiresAt },
  });
  // Sem revalidatePath aqui: o QR Code aparece na hora e a lista de lançamentos atualiza em segundo plano (router.refresh no cliente).
  return {
    claim: {
      url: `${appUrl()}/r/${token}`,
      points: launch.points,
      amountCents: launch.amountCents,
      description: launch.description,
      createdAt: new Date().toISOString(),
      expiresAt: expiresAt.toISOString(),
      phone: launch.phone || undefined,
    },
  };
}

// ---------------------------------------------------------------- Validação de resgates no balcão

export async function markRedemptionUsed(formData: FormData) {
  const restaurant = await requireActiveRestaurant();
  const { unit } = await currentUnit(restaurant.id);
  await prisma.redemption.updateMany({
    where: { id: String(formData.get('id')), restaurantId: restaurant.id, status: 'PENDING' },
    data: { status: 'USED', usedAt: new Date(), usedUnitId: unit?.id ?? null },
  });
  revalidatePath('/dashboard/resgates');
  revalidatePath('/dashboard');
}

/** Escolhe qual perfil do Google é desta unidade (vazio = o lugar confere as avaliações à mão). */
export async function saveUnitGoogleLocation(formData: FormData) {
  const restaurant = await requirePaidRestaurant();
  const unitId = String(formData.get('unitId') ?? '');
  const location = String(formData.get('location') ?? '').trim();
  const unit = await prisma.unit.findFirst({ where: { id: unitId, restaurantId: restaurant.id }, select: { id: true } });
  if (!unit) return;
  if (location) {
    const conn = await prisma.googleConnection.findUnique({ where: { restaurantId: restaurant.id }, select: { locations: true } });
    const known = Array.isArray(conn?.locations) && (conn!.locations as { name?: string }[]).some((l) => l.name === location);
    if (!known) return; // só perfis a que o dono realmente tem acesso
  }
  await prisma.unit.update({ where: { id: unit.id }, data: { googleLocation: location || null } });
  revalidatePath('/dashboard/configuracoes');
}

/** Desliga o Google: some o token guardado e as unidades voltam a ser conferidas à mão. */
export async function disconnectGoogle() {
  const restaurant = await requirePaidRestaurant();
  await prisma.$transaction([
    prisma.unit.updateMany({ where: { restaurantId: restaurant.id }, data: { googleLocation: null } }),
    prisma.googleConnection.deleteMany({ where: { restaurantId: restaurant.id } }),
  ]);
  revalidatePath('/dashboard/configuracoes');
}
