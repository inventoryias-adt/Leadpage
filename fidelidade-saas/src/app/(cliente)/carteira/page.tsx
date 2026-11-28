import Link from 'next/link';
import { BirthdayBanner } from '@/components/BirthdayBanner';
import { Brand } from '@/components/Brand';
import { Icon } from '@/components/Icons';
import { Reveal } from '@/components/Reveal';
import { IntroSlides } from '@/components/IntroSlides';
import { NextBookingCard } from '@/components/NextBookingCard';
import { PlaceAvatar } from '@/components/Visual';
import { isBirthdayToday } from '@/lib/birthday-perk';
import { perkPlaces } from '@/lib/birthday-perk-db';
import { prisma } from '@/lib/db';
import { affordableRewards, pendingVouchers } from '@/lib/customer-rewards';
import { imageUrl } from '@/lib/images';
import { categoryLabel } from '@/lib/categories';
import { isOpenNow, parseSchedule } from '@/lib/hours';
import { agoText } from '@/lib/interaction-approval';
import { formatPoints, startOfMonthBR } from '@/lib/points';
import { requireCustomer } from '@/lib/session';

export const metadata = { title: 'Meus pontos' };
export const dynamic = 'force-dynamic';

export default async function CarteiraPage() {
  const customer = await requireCustomer('/carteira');

  const birthday = isBirthdayToday(customer);
  const perks = birthday ? await perkPlaces() : [];
  const [wallets, vouchers, affordable, nextBooking, openOrders] = await Promise.all([
    prisma.wallet.findMany({
      where: { customerId: customer.id },
      include: { restaurant: { select: { id: true, name: true, logoImageId: true, subscriptionStatus: true, category: true, categoryOther: true, units: { where: { active: true }, select: { openingSchedule: true } } } } },
      orderBy: { balance: 'desc' },
    }),
    pendingVouchers(customer.id),
    affordableRewards(customer.id, { perPlace: 1 }),
    prisma.booking.findFirst({
      where: { customerId: customer.id, status: { in: ['PENDING', 'CONFIRMED'] }, endsAt: { gt: new Date() } },
      orderBy: { startsAt: 'asc' },
      include: { restaurant: { select: { name: true } }, resource: { select: { name: true } } },
    }),
    prisma.order.count({ where: { customerId: customer.id, status: { in: ['RECEIVED', 'PREPARING', 'READY'] } } }),
  ]);
  // Próximo prêmio de cada lugar: o mais barato que ainda não dá para resgatar (para mostrar "faltam N pontos").
  const rewardRows = wallets.length
    ? await prisma.reward.findMany({ where: { restaurantId: { in: wallets.map((w) => w.restaurantId) }, active: true, birthdayOnly: false }, select: { restaurantId: true, name: true, pointsCost: true }, orderBy: { pointsCost: 'asc' } })
    : [];
  const nextGoal = (restaurantId: string, balance: number) => rewardRows.find((r) => r.restaurantId === restaurantId && r.pointsCost > balance) ?? null;
  const total = wallets.reduce((n, w) => n + w.balance, 0);
  // Números do cartão de resumo e a atividade recente (últimas movimentações em todos os lugares).
  const [earnedMonth, recent] = wallets.length
    ? await Promise.all([
        prisma.transaction.aggregate({ where: { walletId: { in: wallets.map((w) => w.id) }, type: 'EARN', createdAt: { gte: startOfMonthBR() } }, _sum: { points: true } }),
        prisma.transaction.findMany({ where: { walletId: { in: wallets.map((w) => w.id) }, type: { in: ['EARN', 'REDEEM'] } }, orderBy: { createdAt: 'desc' }, take: 4, select: { id: true, type: true, points: true, description: true, createdAt: true, wallet: { select: { restaurant: { select: { name: true } } } } } }),
      ])
    : [null, []];
  const placeStatus = (w: (typeof wallets)[number]) => {
    const schedules = w.restaurant.units.map((u) => parseSchedule(u.openingSchedule)).filter((x): x is NonNullable<typeof x> => !!x);
    if (schedules.length === 0) return null;
    return schedules.some((sc) => isOpenNow(sc)) ? 'Aberto agora' : 'Fechado agora';
  };
  // O que está esperando em cada lugar: códigos para retirar e prêmios que já dá para resgatar.
  const toPickUp = new Map<string, number>();
  for (const v of vouchers) toPickUp.set(v.restaurant.id, (toPickUp.get(v.restaurant.id) ?? 0) + 1);
  const canRedeem = new Set(affordable.map((r) => r.place.id));

  return (
    <main className="space-y-7 p-4 sm:p-6 md:pt-8">
      <IntroSlides />

      <Reveal as="header" from="top">
        <div className="md:hidden"><Brand href="/carteira" /></div>
        <h1 className="mt-5 text-2xl font-extrabold md:mt-0 md:text-3xl tracking-tight text-primary">Olá, {customer.name.split(' ')[0]}</h1>
        {wallets.length > 0 && (
          <p className="text-sm text-slate-600">
            <span className="mark-ouro font-bold text-primary">{formatPoints(total)} pontos</span> em {wallets.length} {wallets.length === 1 ? 'lugar' : 'lugares'}
          </p>
        )}
      </Reveal>

      {birthday && <Reveal from="zoom"><BirthdayBanner name={customer.name.split(' ')[0]} places={perks} showList /></Reveal>}

      {wallets.length > 0 && (
        <Reveal from="zoom">
          <section aria-label="Resumo" className="grid grid-cols-2 gap-3" data-testid="home-summary">
            <Link href="/perfil/pontos" className="card-link col-span-2 flex items-center gap-4 rounded-[22px] bg-[#12241C] p-4 text-white shadow-[0_10px_26px_rgba(18, 36, 28,.25)]">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-ouro text-primary"><Icon name="star" size={24} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-bold uppercase tracking-[0.16em] text-white/70">Saldo total</span>
                <span className="block text-3xl font-extrabold leading-tight text-ouro">{formatPoints(total)} <span className="text-sm font-semibold text-white/70">pontos</span></span>
              </span>
              <span className="chip-ouro shrink-0">+{formatPoints(earnedMonth?._sum.points ?? 0)} no mês</span>
            </Link>
          </section>
          {(affordable.length > 0 || vouchers.length > 0 || openOrders > 0) && (
            <ul className="glass-panel mt-3 divide-y divide-slate-100 !rounded-[20px]" aria-label="O que está esperando por você" data-testid="home-todo">
              {[
                { href: '/perfil/premios?aba=disponiveis', icon: 'gift' as const, n: affordable.length, one: 'prêmio ao seu alcance', many: 'prêmios ao seu alcance' },
                { href: '/perfil/premios?aba=retirar', icon: 'receipt' as const, n: vouchers.length, one: 'cupom para retirar', many: 'cupons para retirar' },
                { href: '/perfil/pedidos', icon: 'bag' as const, n: openOrders, one: 'pedido em andamento', many: 'pedidos em andamento' },
              ].filter((t) => t.n > 0).map((t) => (
                <li key={t.href}>
                  <Link href={t.href} className="card-link flex items-center gap-3 px-4 py-3">
                    <span className="icon-tile"><Icon name={t.icon} size={20} /></span>
                    <span className="min-w-0 flex-1 text-sm font-semibold text-slate-800">{t.n} {t.n === 1 ? t.one : t.many}</span>
                    <Icon name="chevron" size={18} className="text-slate-400" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Reveal>
      )}

      <Reveal from="bottom" delay={60}>
      <section aria-labelledby="carteiras">
        <h2 id="carteiras" className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">Suas carteiras</h2>
        {wallets.length === 0 ? (
          <div className="flex flex-col items-center px-2 py-8 text-center" data-testid="carteira-vazia">
            <h3 className="text-[2rem] font-extrabold leading-[1.05] tracking-[-0.035em] text-primary">Sua primeira carteira<span className="text-[#9bc70a]">.</span></h3>
            <p className="sub mb-6 mt-3 max-w-xs">
              Depois de pagar, informe o seu CPF no caixa ou leia o QR Code. A carteira de cada lugar aparece aqui sozinha.
            </p>
            <Link href="/lugares" className="glass-button !w-auto px-7"><Icon name="compass" size={18} /> Explorar lugares <Icon name="chevron" size={16} /></Link>
          </div>
        ) : (
          <ul className="divide-y divide-[#e6e8ec] border-y border-[#e6e8ec]" aria-label="Suas carteiras">
            {wallets.map((w) => {
              const pick = toPickUp.get(w.restaurantId) ?? 0;
              const can = canRedeem.has(w.restaurantId);
              const goal = nextGoal(w.restaurantId, w.balance);
              const cat = categoryLabel(w.restaurant.category, w.restaurant.categoryOther);
              return (
                <li key={w.id}>
                  <Link href={`/carteira/${w.restaurantId}`} className="flex items-center gap-4 py-3.5" aria-label={`${w.restaurant.name}: ${formatPoints(w.balance)} pontos${pick ? `, ${pick} para retirar` : ''}${can ? ', já dá para resgatar' : ''}`}>
                    <PlaceAvatar name={w.restaurant.name} src={imageUrl(w.restaurant.logoImageId)} size={56} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[17px] font-semibold text-primary">{w.restaurant.name}</span>
                      <span className="block truncate text-sm italic text-slate-500">
                        {goal ? <>Faltam <b className="font-semibold not-italic text-slate-700">{formatPoints(goal.pointsCost - w.balance)}</b> para {goal.name}</> : [cat, placeStatus(w)?.toLowerCase()].filter(Boolean).join(' · ')}
                      </span>
                      {(pick > 0 || can) && (
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {pick > 0 && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">{pick} para retirar</span>}
                          {can && <span className="rounded-full bg-ouro px-2.5 py-0.5 text-[11px] font-bold text-primary">Pode resgatar</span>}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-2xl font-extrabold leading-none tracking-tight text-primary">{formatPoints(w.balance)}</span>
                      <span className="text-[11px] font-semibold text-slate-500">pontos</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      </Reveal>

      {nextBooking && <Reveal from="left"><NextBookingCard booking={nextBooking} /></Reveal>}

      {recent.length > 0 && (
        <Reveal from="bottom">
          <section aria-labelledby="atividade-recente">
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 id="atividade-recente" className="text-xs font-bold uppercase tracking-wider text-slate-500">Atividade recente</h2>
              <Link href="/perfil/pontos" className="text-xs font-bold text-acao-600">Ver histórico</Link>
            </div>
            <ul className="glass-panel divide-y divide-slate-100 !rounded-[20px]">
              {recent.map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={t.type === 'EARN' ? { background: '#E6EDE8', color: '#1E5B43' } : { background: '#F6EBC8', color: '#8A6A12' }}>
                    <Icon name={t.type === 'EARN' ? 'star' : 'gift'} size={20} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-slate-800">{t.description}</span>
                    <span className="block truncate text-xs text-slate-500">{t.wallet.restaurant.name} · {agoText(t.createdAt)}</span>
                  </span>
                  <span className={`shrink-0 text-sm font-extrabold ${t.type === 'EARN' ? 'text-acao-600' : 'text-[#8A6A12]'}`}>{t.type === 'EARN' ? '+' : '−'}{formatPoints(t.points)}</span>
                </li>
              ))}
            </ul>
          </section>
        </Reveal>
      )}

    </main>
  );
}
