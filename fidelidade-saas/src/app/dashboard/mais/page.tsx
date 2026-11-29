import Link from 'next/link';
import { Icon, type IconName } from '@/components/Icons';
import { prisma } from '@/lib/db';
import { loadOwnerNav } from '@/lib/owner-nav';
import { topicHref } from '@/lib/regras-hub';
import { formatAvg, summarize } from '@/lib/reviews';
import { requireActiveRestaurant } from '@/lib/session';

export const metadata = { title: 'Mais' };
export const dynamic = 'force-dynamic';

const Row = ({ href, icon, label, hint, badge }: { href: string; icon: IconName; label: string; hint?: string; badge?: number }) => (
  <Link href={href} className="flex items-center gap-3 px-4 py-3.5">
    <span className="icon-tile !h-9 !w-9"><Icon name={icon} size={18} /></span>
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-semibold text-slate-800">{label}</span>
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </span>
    {!!badge && <span className="chip-ouro">{badge}</span>}
    <Icon name="chevron" size={18} className="text-slate-400" />
  </Link>
);

/**
 * "Mais": o que o dono usa de vez em quando, em grupos com nome claro. No celular é a quarta aba da barra de baixo;
 * no computador os mesmos itens estão no menu "Mais" do topo.
 */
export default async function DashboardMore() {
  const restaurant = await requireActiveRestaurant();
  const rid = restaurant.id;
  const nav = await loadOwnerNav(restaurant);
  const [postStats, newPosts, reviewRows] = await Promise.all([
    prisma.post.aggregate({ where: { restaurantId: rid, hiddenAt: null }, _count: true }),
    prisma.post.count({ where: { restaurantId: rid, hiddenAt: null, createdAt: { gt: restaurant.postsSeenAt } } }),
    prisma.review.findMany({ where: { restaurantId: rid, hiddenAt: null }, select: { placeRating: true, createdAt: true } }),
  ]);
  const postCount = postStats._count;
  const reviewSummary = summarize(reviewRows.map((r) => r.placeRating));
  const newReviews = reviewRows.filter((r) => r.createdAt > restaurant.reviewsSeenAt).length;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-extrabold tracking-tight text-primary">Mais</h1>

      <section aria-label="Falar com os clientes">
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Falar com os clientes</h2>
        <div className="grid grid-cols-3 gap-2.5 sm:gap-3" data-testid="inbox-hub">
          <Link href="/dashboard/mensagens" className="glass-panel-sm card-link flex flex-col gap-1 !rounded-[22px] p-3 sm:p-4" data-testid="chats-shortcut">
            <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-[#E6EDE8] text-acao-600">
              <Icon name="chat" size={18} />
              {nav.unreadChats > 0 && <span className="absolute -right-1.5 -top-1.5 rounded-full bg-rose-500 px-1.5 text-[11px] font-bold leading-[18px] text-white" data-testid="chats-badge">{nav.unreadChats}</span>}
            </span>
            <b className="text-[13px] text-primary sm:text-sm">Mensagens</b>
            <span className="text-xs leading-snug text-slate-600">{nav.unreadChats > 0 ? <b className="text-rose-600">{nav.unreadChats} {nav.unreadChats === 1 ? 'nova' : 'novas'} · responder</b> : 'Fale com seus clientes'}</span>
          </Link>
          <Link href="/dashboard/avaliacoes" className="glass-panel-sm card-link flex flex-col gap-1 !rounded-[22px] p-3 sm:p-4" data-testid="reviews-shortcut">
            <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-[#E6EDE8] text-acao-600">
              <Icon name="star" size={18} />
              {newReviews > 0 && <span className="absolute -right-1.5 -top-1.5 rounded-full bg-rose-500 px-1.5 text-[11px] font-bold leading-[18px] text-white">{newReviews}</span>}
            </span>
            <b className="text-[13px] text-primary sm:text-sm">Avaliações</b>
            <span className="text-xs leading-snug text-slate-600">{reviewSummary.count === 0 ? 'Ainda sem avaliações' : <><b className="text-slate-900">★ {formatAvg(reviewSummary.avg ?? 0)}</b> · {reviewSummary.count}{newReviews > 0 && <> · <b className="text-rose-600">{newReviews} {newReviews === 1 ? 'nova' : 'novas'}</b></>}</>}</span>
          </Link>
          <Link href="/dashboard/indicacoes" className="glass-panel-sm card-link flex flex-col gap-1 !rounded-[22px] p-3 sm:p-4" data-testid="posts-shortcut">
            <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-[#E6EDE8] text-acao-600">
              <Icon name="camera" size={18} />
              {newPosts > 0 && <span className="absolute -right-1.5 -top-1.5 rounded-full bg-rose-500 px-1.5 text-[11px] font-bold leading-[18px] text-white">{newPosts}</span>}
            </span>
            <b className="text-[13px] text-primary sm:text-sm">Fotos</b>
            <span className="text-xs leading-snug text-slate-600">{postCount === 0 ? 'Ainda sem fotos' : <><b className="text-slate-900">{postCount}</b> {postCount === 1 ? 'foto' : 'fotos'}{newPosts > 0 && <> · <b className="text-rose-600">{newPosts} {newPosts === 1 ? 'nova' : 'novas'}</b></>}</>}</span>
          </Link>
        </div>
      </section>

      <section aria-label="Resultados e dinheiro">
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Resultados e dinheiro</h2>
        <div className="glass-panel divide-y divide-slate-100 !rounded-[20px]">
          <Row href="/dashboard/resultados" icon="chart" label="Vendas, clientes e horários de pico" hint="Os números completos do seu negócio" />
          <Link href="/dashboard/financeiro" className="flex items-center gap-3 px-4 py-3.5" data-testid="finance-shortcut">
            <span className="icon-tile !h-9 !w-9"><Icon name="chart" size={18} /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-800">Financeiro</span><span className="block text-xs text-slate-500">Entradas, despesas e comissões</span></span>
            <Icon name="chevron" size={18} className="text-slate-400" />
          </Link>
        </div>
      </section>

      <section aria-label="Configurações do meu negócio" data-testid="settings-section">
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Configurações do meu negócio</h2>
        <div className="glass-panel divide-y divide-slate-100 !rounded-[20px]">
          <Row href={topicHref('marca')} icon="user" label="Dados e marca" hint="Nome, logo, capa, cor e texto sobre você" />
          <Row href={topicHref('unidades')} icon="pin" label="Endereço e horários" hint="Onde fica, quando abre e o mapa" />
          <Row href={topicHref('pontos')} icon="star" label="Como os clientes ganham pontos" hint="Pontos por compra, campanhas e desafios" />
          <Row href={topicHref('premios')} icon="gift" label="Prêmios" hint="O que o cliente troca por pontos" />
          <Row href={topicHref('conta')} icon="lock" label="Minha conta e senha" hint="Senha de acesso e assinatura" />
          <Row href="/dashboard/configuracoes" icon="cog" label="Todas as configurações" hint="Agenda, pedidos, pontos compartilhados e o resto" />
        </div>
      </section>

      <section aria-label="Resgates e clube">
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Resgates e clube</h2>
        <div className="glass-panel divide-y divide-slate-100 !rounded-[20px]">
          <Row href="/dashboard/resgates" icon="gift" label="Resgates" hint="Prêmios que os clientes pediram" badge={nav.pendingRedemptions} />
          <Link href="/dashboard/clube" className="flex items-center gap-3 px-4 py-3.5" data-testid="club-shortcut">
            <span className="icon-tile !h-9 !w-9"><Icon name="gift" size={18} /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-800">Clube de assinatura</span><span className="block text-xs text-slate-500">{nav.clubDue > 0 ? <b className="text-amber-700">{nav.clubDue} {nav.clubDue === 1 ? 'pagamento a receber' : 'pagamentos a receber'}</b> : 'Planos mensais para clientes fiéis'}</span></span>
            <Icon name="chevron" size={18} className="text-slate-400" />
          </Link>
        </div>
      </section>

      {(nav.agenda || nav.orders) && (
        <section aria-label="Meu lugar">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Meu lugar</h2>
          <div className="glass-panel divide-y divide-slate-100 !rounded-[20px]">
            {nav.agenda && <Row href="/dashboard/agenda" icon="clock" label="Agenda" hint="Agendamentos e horários" badge={nav.pendingBookings} />}
            {nav.orders && <Row href="/dashboard/pedidos" icon="bag" label="Pedidos" hint="Pedidos feitos pelo app" badge={nav.newOrders} />}
          </div>
        </section>
      )}
    </div>
  );
}
