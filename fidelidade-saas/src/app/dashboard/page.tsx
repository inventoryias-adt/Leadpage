import Link from 'next/link';
import { EmptyState } from '@/components/EmptyState';
import { Icon, type IconName } from '@/components/Icons';
import { prisma } from '@/lib/db';
import { loadOwnerNav } from '@/lib/owner-nav';
import { compactNumber, formatBRL, formatPoints, startOfDayBR } from '@/lib/points';
import { requireActiveRestaurant } from '@/lib/session';

export const metadata = { title: 'Hoje' };
export const dynamic = 'force-dynamic';

type Need = { href: string; icon: IconName; n: number; one: string; many: string };

/**
 * "Hoje": a tela de abertura do dono. Uma pergunta, "o que preciso fazer agora?": o botão de lançar pontos (o que ele mais faz),
 * a lista do que espera por ele (some quando está tudo resolvido) e três números do dia. Os resultados completos ficam em "Resultados".
 */
export default async function DashboardToday() {
  const restaurant = await requireActiveRestaurant();
  const rid = restaurant.id;
  const since = startOfDayBR();
  const nav = await loadOwnerNav(restaurant);
  const [today, newCustomers, walletCount, newReviews, newPosts] = await Promise.all([
    prisma.claim.aggregate({ where: { restaurantId: rid, redeemedAt: { gte: since }, amountCents: { gt: 0 } }, _sum: { amountCents: true, points: true }, _count: true }),
    prisma.wallet.count({ where: { restaurantId: rid, createdAt: { gte: since } } }),
    prisma.wallet.count({ where: { restaurantId: rid } }),
    prisma.review.count({ where: { restaurantId: rid, hiddenAt: null, createdAt: { gt: restaurant.reviewsSeenAt } } }),
    prisma.post.count({ where: { restaurantId: rid, hiddenAt: null, createdAt: { gt: restaurant.postsSeenAt } } }),
  ]);

  const all: Need[] = [
    { href: '/dashboard/resgates', icon: 'gift', n: nav.pendingRedemptions, one: 'prêmio para entregar', many: 'prêmios para entregar' },
    { href: '/dashboard/caixa', icon: 'check', n: nav.pendingInteractions, one: 'ação para aprovar', many: 'ações para aprovar' },
    { href: '/dashboard/agenda', icon: 'clock', n: nav.pendingBookings, one: 'agendamento aguardando', many: 'agendamentos aguardando' },
    { href: '/dashboard/pedidos', icon: 'bag', n: nav.newOrders, one: 'pedido novo', many: 'pedidos novos' },
    { href: '/dashboard/mensagens', icon: 'chat', n: nav.unreadChats, one: 'mensagem nova', many: 'mensagens novas' },
    { href: '/dashboard/avaliacoes', icon: 'star', n: newReviews, one: 'avaliação nova', many: 'avaliações novas' },
    { href: '/dashboard/indicacoes', icon: 'camera', n: newPosts, one: 'foto nova de cliente', many: 'fotos novas de clientes' },
    { href: '/dashboard/clube', icon: 'gift', n: nav.clubDue, one: 'pagamento do clube a receber', many: 'pagamentos do clube a receber' },
  ];
  const needs = all.filter((x) => x.n > 0);

  const revenue = today._sum.amountCents ?? 0;
  const points = today._sum.points ?? 0;
  const date = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-primary">Hoje</h1>
        <p className="text-sm capitalize text-slate-600">{date}</p>
      </div>

      <Link href="/dashboard/caixa" className="glass-button flex w-full items-center justify-center gap-2 !py-4 text-base" data-testid="launch-points">
        <Icon name="receipt" size={22} /> Lançar pontos
      </Link>

      {walletCount === 0 ? (
        <EmptyState
          variant="coin"
          title="O primeiro ponto está a um QR Code de distância"
          text="Quando o cliente pagar a conta, lance o valor no caixa e mostre o QR Code. A carteira dele é criada na hora."
          action={{ href: '/dashboard/caixa', label: 'Lançar a primeira compra' }}
        />
      ) : (
        <section aria-labelledby="precisa" data-testid="needs">
          <h2 id="precisa" className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Precisa de você</h2>
          {needs.length === 0 ? (
            <p className="glass-panel flex items-center gap-3 !rounded-[20px] px-4 py-4 text-sm font-semibold text-slate-700" data-testid="needs-empty">
              <span className="icon-tile !h-9 !w-9"><Icon name="check" size={18} /></span> Tudo em dia por aqui.
            </p>
          ) : (
            <ul className="glass-panel divide-y divide-slate-100 !rounded-[20px]">
              {needs.map((x) => (
                <li key={x.href}>
                  <Link href={x.href} className="flex items-center gap-3 px-4 py-3.5" data-testid={`need-${x.href.split('/').pop()}`}>
                    <span className="icon-tile !h-9 !w-9"><Icon name={x.icon} size={18} /></span>
                    <span className="min-w-0 flex-1 text-sm font-semibold text-slate-800">{x.n} {x.n === 1 ? x.one : x.many}</span>
                    <span className="chip-ouro">{x.n}</span>
                    <Icon name="chevron" size={18} className="text-slate-400" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-labelledby="no-balcao" data-testid="today-numbers">
        <h2 id="no-balcao" className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Hoje no balcão</h2>
        <div className="grid grid-cols-3 gap-2.5">
          <div className="glass-panel !rounded-[18px] p-3.5" title={formatBRL(revenue)}>
            <p className="text-xs font-bold text-slate-500">Vendas</p>
            <p className="mt-1 whitespace-nowrap text-xl font-extrabold tabular-nums text-primary">{formatBRL(revenue)}</p>
            <p className="text-[11px] text-slate-500">{today._count} {today._count === 1 ? 'compra' : 'compras'}</p>
          </div>
          <div className="glass-panel !rounded-[18px] p-3.5">
            <p className="text-xs font-bold text-slate-500">Clientes novos</p>
            <p className="mt-1 text-xl font-extrabold tabular-nums text-primary">{compactNumber(newCustomers)}</p>
          </div>
          <div className="glass-panel !rounded-[18px] p-3.5" title={formatPoints(points)}>
            <p className="text-xs font-bold text-slate-500">Pontos dados</p>
            <p className="mt-1 text-xl font-extrabold tabular-nums text-primary">{compactNumber(points)}</p>
          </div>
        </div>
        <Link href="/dashboard/resultados" className="link-inline mt-3 inline-flex items-center gap-1 text-sm" data-testid="see-results">Ver resultados completos <Icon name="chevron" size={14} /></Link>
      </section>
    </div>
  );
}
