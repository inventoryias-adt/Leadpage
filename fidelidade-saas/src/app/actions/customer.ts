'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { parseImageDataUrl } from '@/lib/images';
import { isValidCpf, normalizePhone, onlyDigits } from '@/lib/br';
import { validBirthday } from '@/lib/birthday';
import { BusinessError, creditClaim, performCheckIn, redeemItems, redeemReward, type BagItem } from '@/lib/claims';
import { TERMS_REQUIRED_MESSAGE, termsAccepted, termsRecord } from '@/lib/legal';
import { emailConfigured } from '@/lib/mailer';
import { dummyHash, hashPassword, verifyPassword } from '@/lib/password';
import { uniqueAccountCode } from '@/lib/account-code-db';
import { confirmGoogleReview, googleReviewState, requestInteraction, startGoogleReview } from '@/lib/interaction-claims';
import { newReferralCode } from '@/lib/tokens';
import { endCustomerSession, getCustomer, startCustomerSession } from '@/lib/session';
import { fail, safeNext, type BagState, type FormState } from '@/lib/form';
import { TOO_MANY, allow, clientIp } from '@/lib/rate-limit';

const emailField = z.string().trim().toLowerCase().email('E-mail inválido.').max(120);
const passwordField = z.string().min(8, 'A senha precisa ter pelo menos 8 caracteres.').max(72, 'A senha pode ter no máximo 72 caracteres.');
const cpfField = z.string().refine(isValidCpf, 'CPF inválido.');
const phoneField = z.string().refine((v) => normalizePhone(v) !== null, 'Telefone inválido. Use DDD + número.');

const loginSchema = z.object({ email: emailField, password: z.string().min(1, 'Informe a senha.') });
const signupSchema = z.object({ name: z.string().trim().min(2, 'Informe seu nome.').max(80), cpf: cpfField, phone: phoneField, email: emailField, password: passwordField });
const recoverSchema = z.object({ cpf: cpfField, phone: phoneField, email: emailField, password: passwordField });

const BAD_LOGIN = 'E-mail ou senha incorretos.';

/**
 * Depois de autenticar: com `token` já credita o QR Code; com convite leva ao lugar; senão vai para `next`.
 * (redirect() lança — o catch só trata erros de negócio.)
 */
async function finishLogin(customerId: string, formData: FormData): Promise<FormState> {
  await startCustomerSession(customerId);
  const token = String(formData.get('token') ?? '');
  if (token) {
    try {
      const { restaurantId } = await creditClaim(token, customerId);
      redirect(`/carteira/${restaurantId}?credited=1`);
    } catch (e) {
      if (!(e instanceof BusinessError)) throw e;
      return fail(e.message, formData);
    }
  }
  const inviteRestaurant = String(formData.get('inviteRestaurant') ?? '');
  if (/^[0-9a-f-]{36}$/.test(inviteRestaurant)) redirect(`/lugar/${inviteRestaurant}?bemvindo=1`);
  redirect(safeNext(formData.get('next'), '/carteira'));
}

/** Entrada de quem já tem acesso: só e-mail e senha. */
export async function customerLogin(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse({ email: formData.get('email') ?? '', password: formData.get('password') ?? '' });
  if (!parsed.success) return fail(parsed.error.issues[0].message, formData);
  const { email, password } = parsed.data;

  const ip = await clientIp();
  const [okIp, okEmail] = await Promise.all([allow(`cust:ip:${ip}`, 30, 900), allow(`cust:email:${email}`, 8, 900)]);
  if (!okIp || !okEmail) return fail(TOO_MANY, formData);

  const customer = await prisma.customer.findUnique({ where: { email } });
  const ok = await verifyPassword(password, customer?.passwordHash ?? (await dummyHash()));
  if (!customer || !customer.passwordHash || !ok) return fail(BAD_LOGIN, formData);
  return finishLogin(customer.id, formData);
}

/** Conta nova: nome, CPF, telefone, e-mail e senha. O CPF segue sendo a identidade (limite de resgates por mês). */
export async function customerSignup(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = signupSchema.safeParse({
    name: formData.get('name') ?? '',
    cpf: formData.get('cpf') ?? '',
    phone: formData.get('phone') ?? '',
    email: formData.get('email') ?? '',
    password: formData.get('password') ?? '',
  });
  if (!parsed.success) return fail(parsed.error.issues[0].message, formData);
  const { name, email, password } = parsed.data;
  const cpf = onlyDigits(parsed.data.cpf);
  const phone = normalizePhone(parsed.data.phone)!;
  if (!termsAccepted(formData)) return fail(TERMS_REQUIRED_MESSAGE, formData);

  const ip = await clientIp();
  const [okIp, okCpf] = await Promise.all([allow(`cust:ip:${ip}`, 30, 900), allow(`cust:cpf:${cpf}`, 8, 900)]);
  if (!okIp || !okCpf) return fail(TOO_MANY, formData);

  const [byCpf, byEmail] = await Promise.all([prisma.customer.findUnique({ where: { cpf }, select: { id: true } }), prisma.customer.findUnique({ where: { email }, select: { id: true } })]);
  if (byCpf) return fail('Este CPF já tem cadastro. Use “Já tenho cadastro” para criar seu acesso com e-mail e senha.', formData);
  if (byEmail) return fail('Este e-mail já está em uso. Entre com ele ou use outro.', formData);

  const customer = await prisma.customer
    .create({ data: { cpf, phone, name, email, passwordHash: await hashPassword(password), referralCode: newReferralCode(), accountCode: await uniqueAccountCode(), ...termsRecord() } })
    .catch((e: { code?: string }) => (e.code === 'P2002' ? null : Promise.reject(e))); // corrida: outro cadastro igual no mesmo instante
  if (!customer) return fail('Este CPF ou e-mail já tem cadastro. Tente entrar.', formData);
  // Cadastro feito pelo link "Indique amigos": registra quem indicou (o prêmio sai na primeira compra).
  await registerReferral(customer.id, String(formData.get('inviteRestaurant') ?? ''), String(formData.get('inviteCode') ?? ''));
  return finishLogin(customer.id, formData);
}

/**
 * Quem já tinha cadastro (CPF + telefone) cria o acesso com e-mail e senha — e também serve para redefinir
 * uma senha esquecida. A prova de identidade é a mesma de antes (CPF + telefone cadastrados).
 */
export async function customerRecover(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = recoverSchema.safeParse({
    cpf: formData.get('cpf') ?? '',
    phone: formData.get('phone') ?? '',
    email: formData.get('email') ?? '',
    password: formData.get('password') ?? '',
  });
  if (!parsed.success) return fail(parsed.error.issues[0].message, formData);
  const { email, password } = parsed.data;
  const cpf = onlyDigits(parsed.data.cpf);
  const phone = normalizePhone(parsed.data.phone)!;
  if (!termsAccepted(formData)) return fail(TERMS_REQUIRED_MESSAGE, formData);

  const ip = await clientIp();
  const [okIp, okCpf] = await Promise.all([allow(`cust:ip:${ip}`, 30, 900), allow(`cust:cpf:${cpf}`, 8, 900)]);
  if (!okIp || !okCpf) return fail(TOO_MANY, formData);

  const customer = await prisma.customer.findUnique({ where: { cpf } });
  if (!customer) return fail('Não encontramos cadastro com este CPF. Use “Criar conta”.', formData);
  // CPF + telefone NUNCA trocam uma senha que já existe (são dados que vazam com facilidade): só o link por e-mail troca.
  // Este caminho vale apenas para o cadastro antigo, que ainda não tem senha nenhuma.
  if (customer.passwordHash) {
    return fail(emailConfigured() ? 'Esta conta já tem senha. Use “Esqueci minha senha” para receber um link por e-mail.' : 'Esta conta já tem senha. Fale com o suporte para recuperar o acesso.', formData);
  }
  if (customer.phone !== phone) return fail('O telefone não confere com o cadastrado para este CPF.', formData);
  const taken = await prisma.customer.findUnique({ where: { email }, select: { id: true } });
  if (taken && taken.id !== customer.id) return fail('Este e-mail já está em uso por outra conta.', formData);

  const created = await prisma.customer.updateMany({ where: { id: customer.id, passwordHash: null }, data: { email, passwordHash: await hashPassword(password), ...termsRecord() } });
  if (created.count !== 1) return fail('Esta conta já tem senha. Use “Esqueci minha senha”.', formData);
  return finishLogin(customer.id, formData);
}

/** Liga o cliente novo a quem o indicou. Ignora silenciosamente convites inválidos. */
async function registerReferral(referredId: string, restaurantId: string, code: string) {
  if (!/^[0-9a-f-]{36}$/.test(restaurantId) || !/^[A-Z0-9]{8}$/.test(code)) return;
  const [referrer, restaurant] = await Promise.all([
    prisma.customer.findUnique({ where: { referralCode: code }, select: { id: true } }),
    prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { subscriptionStatus: true, referralPoints: true } }),
  ]);
  if (!referrer || referrer.id === referredId || !restaurant || restaurant.subscriptionStatus !== 'ACTIVE' || restaurant.referralPoints <= 0) return;
  await prisma.referral.createMany({
    data: [{ restaurantId, referrerId: referrer.id, referredId }],
    skipDuplicates: true,
  });
}

/** Cliente já logado confirma o crédito dos pontos (POST explícito: pré-visualizadores de link não creditam). */
export async function claimPoints(_: FormState, formData: FormData): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Sua sessão expirou. Entre novamente.' };
  try {
    const { restaurantId } = await creditClaim(String(formData.get('token') ?? ''), customer.id);
    redirect(`/carteira/${restaurantId}?credited=1`);
  } catch (e) {
    if (!(e instanceof BusinessError)) throw e;
    return { error: e.message };
  }
}

export async function redeemRewardAction(_: FormState, formData: FormData): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Sua sessão expirou. Entre novamente.' };
  try {
    const redemption = await redeemReward(customer.id, String(formData.get('rewardId') ?? ''));
    revalidatePath(`/carteira/${redemption.restaurantId}`);
    return { ok: `Resgate feito! Mostre o código ${redemption.code} no balcão.` };
  } catch (e) {
    if (!(e instanceof BusinessError)) throw e;
    return { error: e.message };
  }
}

export async function customerLogout() {
  await endCustomerSession();
  redirect('/entrar');
}

/** Check-in por proximidade: o navegador manda a localização e o servidor confere a distância. */
export async function checkInAction(_: FormState, formData: FormData): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Entre na sua conta para fazer check-in.' };
  const restaurantId = String(formData.get('restaurantId') ?? '');
  try {
    const rawAcc = formData.get('accuracy');
    const accuracy = rawAcc == null || rawAcc === '' ? undefined : Number(rawAcc);
    const { points, bonuses } = await performCheckIn(customer.id, restaurantId, Number(formData.get('lat')), Number(formData.get('lng')), accuracy);
    revalidatePath(`/lugar/${restaurantId}`);
    revalidatePath('/carteira');
    const bonus = bonuses.length ? ` + bônus do desafio (${bonuses.map((b) => `+${b.points}`).join(', ')})` : '';
    return { ok: `Check-in feito! +${points} ${points === 1 ? 'ponto' : 'pontos'}${bonus}` };
  } catch (e) {
    if (!(e instanceof BusinessError)) throw e;
    return { error: e.message };
  }
}

/** "Já fiz": o cliente pede os pontos de uma interação (Google, Instagram…) e o lugar aprova, recusa ou deixa entrar sozinho. */
export async function requestInteractionAction(_: FormState, formData: FormData): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Entre na sua conta para pedir os pontos.' };
  const restaurantId = String(formData.get('restaurantId') ?? '');
  try {
    const claim = await requestInteraction(customer.id, String(formData.get('ruleId') ?? ''));
    revalidatePath(`/lugar/${restaurantId}`);
    return { ok: claim.autoAt ? 'Pedido enviado! Os pontos entram sozinhos em até 24 h.' : 'Pedido enviado! O lugar vai conferir e liberar seus pontos.' };
  } catch (e) {
    if (!(e instanceof BusinessError)) throw e;
    return { error: e.message };
  }
}

export type GoogleFlowState =
  | { step: 'checking'; auto: boolean; autoAt: string | null }
  | { step: 'approved'; points: number; by: string | null }
  | { step: 'rejected' }
  | { error: string };

const flowOf = (st: Awaited<ReturnType<typeof googleReviewState>>): GoogleFlowState => {
  if (!st) return { error: 'Pedido não encontrado.' };
  if (st.status === 'APPROVED') return { step: 'approved', points: st.points, by: st.by };
  if (st.status === 'REJECTED') return { step: 'rejected' };
  return { step: 'checking', auto: st.verifying, autoAt: st.autoAt ? st.autoAt.toISOString() : null };
};

/** Tela 2 do fluxo de avaliação: o cliente abriu o Google (guarda a hora). Não bloqueia: se falhar, o pedido segue sem conferência automática. */
export async function startGoogleReviewAction(ruleId: string, unitId: string | null): Promise<{ ok: boolean }> {
  const customer = await getCustomer();
  if (!customer) return { ok: false };
  try {
    await startGoogleReview(customer.id, ruleId, unitId);
    return { ok: true };
  } catch (e) {
    if (!(e instanceof BusinessError)) throw e;
    return { ok: false };
  }
}

/** "Já avaliei": cria o pedido de pontos e devolve o estado da conferência (tela 3). */
export async function confirmGoogleReviewAction(ruleId: string, restaurantId: string): Promise<GoogleFlowState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Entre na sua conta para pedir os pontos.' };
  try {
    await confirmGoogleReview(customer.id, ruleId);
    revalidatePath(`/lugar/${restaurantId}`);
    return flowOf(await googleReviewState(customer.id, ruleId));
  } catch (e) {
    if (!(e instanceof BusinessError)) throw e;
    return { error: e.message };
  }
}

/** Tela 3: procura de novo a avaliação no Google (no máximo uma consulta por minuto) e devolve o estado do pedido. */
export async function checkGoogleReviewAction(ruleId: string, restaurantId: string): Promise<GoogleFlowState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Sua sessão expirou. Entre novamente.' };
  const state = flowOf(await googleReviewState(customer.id, ruleId, { check: true }));
  if ('step' in state && state.step !== 'checking') revalidatePath(`/lugar/${restaurantId}`);
  return state;
}

/** Resgata a sacola inteira (vários prêmios de um mesmo lugar). */
export async function redeemBagAction(_: BagState, formData: FormData): Promise<BagState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Sua sessão expirou. Entre novamente.' };
  const restaurantId = String(formData.get('restaurantId') ?? '');

  let items: BagItem[];
  try {
    const raw = JSON.parse(String(formData.get('items') ?? '[]'));
    items = Array.isArray(raw) ? raw.map((i) => ({ rewardId: String(i.rewardId), qty: Number(i.qty) })) : [];
  } catch {
    return { error: 'Sacola inválida. Atualize a página.' };
  }

  try {
    const redemptions = await redeemItems(customer.id, restaurantId, items, { useShared: formData.get('useShared') === '1' });
    revalidatePath('/perfil');
    revalidatePath(`/lugar/${restaurantId}`, 'layout');
    revalidatePath(`/carteira/${restaurantId}`);
    revalidatePath('/carteira');
    return { ok: 'Resgate realizado!', codes: redemptions.map((r) => ({ name: r.rewardName, code: r.code })) };
  } catch (e) {
    if (!(e instanceof BusinessError)) throw e;
    return { error: e.message };
  }
}

/** Troca a foto de perfil do cliente logado (a foto já chega reduzida pelo navegador). */
export async function saveProfilePhoto(_: FormState, formData: FormData): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Entre na sua conta para trocar a foto.' };
  if (!(await allow(`photo:${customer.id}`, 20, 3600))) return { error: TOO_MANY };
  try {
    const { mime, data } = parseImageDataUrl(String(formData.get('photoData') ?? ''));
    await prisma.customerPhoto.upsert({
      where: { customerId: customer.id },
      create: { customerId: customer.id, mime, data },
      update: { mime, data },
    });
  } catch (e) {
    if (e instanceof BusinessError) return { error: e.message };
    throw e;
  }
  revalidatePath('/perfil');
  return { ok: 'Foto atualizada.' };
}

export async function removeProfilePhoto(): Promise<void> {
  const customer = await getCustomer();
  if (!customer) return;
  await prisma.customerPhoto.deleteMany({ where: { customerId: customer.id } });
  revalidatePath('/perfil');
}

/** Aniversário do cliente (só dia e mês). Opcional: serve para lembrar do dia e para o lugar dar um presente de pontos. */
export async function saveBirthday(_: FormState, formData: FormData): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Sua sessão expirou. Entre novamente.' };
  const day = Number(formData.get('birthDay'));
  const month = Number(formData.get('birthMonth'));
  if (!validBirthday(day, month)) return { error: 'Escolha um dia e um mês válidos.' };
  // Antifraude: o aniversário rende presente, então não pode ser trocado à vontade.
  if ((day !== customer.birthDay || month !== customer.birthMonth) && !(await allow(`bday:${customer.id}`, 3, 365 * 24 * 3600))) {
    return { error: 'O aniversário já foi alterado algumas vezes. Fale com o suporte para corrigir.' };
  }
  await prisma.customer.update({ where: { id: customer.id }, data: { birthDay: day, birthMonth: month } });
  revalidatePath('/perfil');
  revalidatePath('/lugar', 'layout');
  return { ok: 'Aniversário salvo.' };
}

export async function removeBirthday(): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Sua sessão expirou. Entre novamente.' };
  await prisma.customer.update({ where: { id: customer.id }, data: { birthDay: null, birthMonth: null } });
  revalidatePath('/perfil');
  revalidatePath('/lugar', 'layout');
  return { ok: 'Aniversário removido.' };
}

// ---------------------------------------------------------------- Meus dados (perfil do cliente)

const nameSchema = z.string().trim().min(2, 'Informe seu nome.').max(80, 'O nome pode ter no máximo 80 letras.');

/** Quem tem senha confirma com ela antes de mudar telefone, e-mail ou CPF; conta antiga sem senha segue só pela sessão. */
async function confirmedByPassword(customer: { passwordHash: string | null }, formData: FormData): Promise<string | null> {
  if (!customer.passwordHash) return null;
  const typed = String(formData.get('password') ?? '');
  if (!typed) return 'Digite a sua senha atual para confirmar a mudança.';
  return (await verifyPassword(typed, customer.passwordHash)) ? null : 'A senha atual está incorreta.';
}

/** Troca o nome do cliente logado. */
export async function saveCustomerName(_: FormState, formData: FormData): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Sua sessão expirou. Entre novamente.' };
  const parsed = nameSchema.safeParse(formData.get('name') ?? '');
  if (!parsed.success) return fail(parsed.error.issues[0].message, formData);
  if (!(await allow(`cust:name:${customer.id}`, 20, 3600))) return fail(TOO_MANY, formData);
  await prisma.customer.update({ where: { id: customer.id }, data: { name: parsed.data.replace(/\s+/g, ' ') } });
  revalidatePath('/', 'layout');
  return { ok: 'Nome atualizado.' };
}

/** Troca telefone e e-mail de acesso (com a senha atual). */
export async function saveCustomerContact(_: FormState, formData: FormData): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Sua sessão expirou. Entre novamente.' };
  const phone = normalizePhone(String(formData.get('phone') ?? ''));
  if (!phone) return fail('Telefone inválido. Use DDD + número.', formData);
  let email: string | null = customer.email;
  if (customer.email) {
    const parsed = emailField.safeParse(formData.get('email') ?? '');
    if (!parsed.success) return fail(parsed.error.issues[0].message, formData);
    email = parsed.data;
  }
  if (phone === customer.phone && email === customer.email) return fail('Nada mudou: altere o telefone ou o e-mail para salvar.', formData);
  if (!(await allow(`cust:contact:${customer.id}`, 10, 3600))) return fail(TOO_MANY, formData);
  const bad = await confirmedByPassword(customer, formData);
  if (bad) return fail(bad, formData);
  if (email && email !== customer.email) {
    const taken = await prisma.customer.findUnique({ where: { email }, select: { id: true } });
    if (taken) return fail('Este e-mail já está em uso por outra conta.', formData);
  }
  try {
    await prisma.customer.update({ where: { id: customer.id }, data: { phone, ...(email ? { email } : {}) } });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return fail('Este e-mail já está em uso por outra conta.', formData);
    throw e;
  }
  revalidatePath('/', 'layout');
  return { ok: 'Dados de contato atualizados.' };
}

/** Corrige o CPF da conta (com a senha atual). O CPF é único e é o que o caixa usa no lugar do ID da conta. */
export async function saveCustomerCpf(_: FormState, formData: FormData): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Sua sessão expirou. Entre novamente.' };
  const raw = String(formData.get('cpf') ?? '');
  if (!isValidCpf(raw)) return fail('CPF inválido.', formData);
  const cpf = onlyDigits(raw);
  if (cpf === customer.cpf) return fail('Esse já é o CPF da sua conta.', formData);
  if (!(await allow(`cust:cpfchange:${customer.id}`, 3, 30 * 24 * 3600))) return fail('Você já corrigiu o CPF algumas vezes neste mês. Fale com o suporte se precisar de ajuda.', formData);
  const bad = await confirmedByPassword(customer, formData);
  if (bad) return fail(bad, formData);
  const taken = await prisma.customer.findUnique({ where: { cpf }, select: { id: true } });
  if (taken) return fail('Este CPF já tem cadastro em outra conta.', formData);
  try {
    await prisma.customer.update({ where: { id: customer.id }, data: { cpf } });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return fail('Este CPF já tem cadastro em outra conta.', formData);
    throw e;
  }
  revalidatePath('/', 'layout');
  return { ok: 'CPF atualizado.' };
}

/** Troca a senha de acesso do cliente. */
export async function changeCustomerPassword(_: FormState, formData: FormData): Promise<FormState> {
  const customer = await getCustomer();
  if (!customer) return { error: 'Sua sessão expirou. Entre novamente.' };
  if (!customer.passwordHash) return fail('Sua conta ainda não tem senha. Saia e use “Já tenho cadastro” para criar seu acesso.', formData);
  const next = passwordField.safeParse(formData.get('next') ?? '');
  if (!next.success) return fail(next.error.issues[0].message, formData);
  if (next.data !== String(formData.get('confirm') ?? '')) return fail('As senhas novas não são iguais.', formData);
  if (!(await allow(`cust:pwchange:${customer.id}`, 6, 900))) return fail(TOO_MANY, formData);
  const bad = await confirmedByPassword(customer, formData);
  if (bad) return fail(bad, formData);
  if (await verifyPassword(next.data, customer.passwordHash)) return fail('A nova senha precisa ser diferente da atual.', formData);
  await prisma.customer.update({ where: { id: customer.id }, data: { passwordHash: await hashPassword(next.data) } });
  await startCustomerSession(customer.id); // este aparelho continua; os outros saem
  return { ok: 'Senha alterada.' };
}
