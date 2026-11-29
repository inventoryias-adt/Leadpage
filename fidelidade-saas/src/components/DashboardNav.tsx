'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from './Icons';

/**
 * Menu do dono: 3 áreas do dia a dia (Hoje, Caixa, Clientes) e "Mais", que guarda o resto.
 * No computador "Mais" é um menu suspenso com tudo; no celular é uma tela (/dashboard/mais) com os mesmos itens agrupados.
 */
const items: { href: string; label: string; icon: IconName; main?: boolean }[] = [
  { href: '/dashboard', label: 'Hoje', icon: 'home', main: true },
  { href: '/dashboard/caixa', label: 'Caixa', icon: 'receipt', main: true },
  { href: '/dashboard/clientes', label: 'Clientes', icon: 'users', main: true },
  { href: '/dashboard/resultados', label: 'Resultados', icon: 'chart' },
  { href: '/dashboard/resgates', label: 'Resgates', icon: 'gift' },
  { href: '/dashboard/agenda', label: 'Agenda', icon: 'clock' },
  { href: '/dashboard/pedidos', label: 'Pedidos', icon: 'bag' },
  { href: '/dashboard/mensagens', label: 'Mensagens', icon: 'chat' },
  { href: '/dashboard/avaliacoes', label: 'Avaliações', icon: 'star' },
  { href: '/dashboard/clube', label: 'Clube', icon: 'gift' },
  { href: '/dashboard/financeiro', label: 'Financeiro', icon: 'chart' },
  { href: '/dashboard/configuracoes', label: 'Configurações', icon: 'cog' },
];

export function DashboardNav({ variant, agenda = false, pending: pendingBookings = 0, orders = false, newOrders = 0, caixa = 0, chats = 0, club = 0, resgates = 0 }: { variant: 'top' | 'bottom'; agenda?: boolean; pending?: number; orders?: boolean; newOrders?: number; caixa?: number; chats?: number; club?: number; resgates?: number }) {
  const pathname = usePathname();
  // Destaca a aba no mesmo instante do toque (antes da página nova chegar), para a interface responder na hora.
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => setPending(null), [pathname]);
  // Menu "Mais" (no computador): fecha ao trocar de tela, ao clicar fora e com Esc.
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => setMenu(false), [pathname]);
  useEffect(() => {
    if (!menu) return;
    const out = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('mousedown', out);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc); };
  }, [menu]);
  const current = pending ?? pathname;
  const visible = items.filter((i) => (agenda || i.href !== '/dashboard/agenda') && (orders || i.href !== '/dashboard/pedidos')); // Agenda e Pedidos só aparecem para quem usa
  const count = (href: string) => (href === '/dashboard/agenda' ? pendingBookings : href === '/dashboard/pedidos' ? newOrders : href === '/dashboard/caixa' ? caixa : href === '/dashboard/mensagens' ? chats : href === '/dashboard/clube' ? club : href === '/dashboard/resgates' ? resgates : 0);
  const badge = (href: string) => count(href) > 0 && <span className="ml-1 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold leading-4 text-white" aria-label={`${count(href)} aguardando`}>{count(href)}</span>;
  const active = (href: string) => (href === '/dashboard' ? current === href : current.startsWith(href) || (href === '/dashboard/avaliacoes' && current.startsWith('/dashboard/indicacoes')));
  const more = visible.filter((i) => !i.main);
  const moreBadge = more.reduce((n, i) => n + count(i.href), 0);
  const moreActive = current.startsWith('/dashboard/mais') || more.some((i) => active(i.href));

  if (variant === 'top') {
    const main = visible.filter((i) => i.main);
    return (
      <nav className="hidden items-center gap-1 md:flex">
        {main.map((i) => (
          <Link
            key={i.href}
            href={i.href}
            onClick={() => setPending(i.href)}
            className={`nav-tab inline-flex items-center gap-1.5 ${active(i.href) ? 'nav-tab-active' : ''}`}
          >
            <Icon name={i.icon} size={15} />
            {i.label}
            {badge(i.href)}
          </Link>
        ))}
        {more.length > 0 && (
          <div className="relative" ref={menuRef}>
            <button type="button" onClick={() => setMenu((o) => !o)} aria-expanded={menu} aria-haspopup="menu" className={`nav-tab inline-flex items-center gap-1.5 ${moreActive ? 'nav-tab-active' : ''}`} data-testid="nav-more">
              Mais <Icon name="down" size={13} />
              {moreBadge > 0 && <span className="ml-0.5 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold leading-4 text-white" aria-label={`${moreBadge} aguardando`}>{moreBadge}</span>}
            </button>
            {menu && (
              <div role="menu" className="glass-panel absolute right-0 top-full z-30 mt-2 w-56 space-y-0.5 !rounded-2xl p-1.5 shadow-lg" data-testid="nav-more-menu">
                {more.map((i) => (
                  <Link key={i.href} href={i.href} role="menuitem" onClick={() => { setPending(i.href); setMenu(false); }} className={`nav-tab flex items-center gap-2 !rounded-xl ${active(i.href) ? 'nav-tab-active' : ''}`}>
                    <Icon name={i.icon} size={15} />
                    <span className="flex-1">{i.label}</span>
                    {badge(i.href)}
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}
      </nav>
    );
  }

  const bottom = visible.filter((i) => i.main);
  return (
    <nav className="nav-float-gestor grid grid-cols-4">
      {bottom.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          onClick={() => setPending(i.href)}
          className={`nav-tab flex flex-col items-center gap-0.5 !rounded-full !px-1 !py-2 !text-[10.5px] ${active(i.href) ? 'nav-tab-active nav-tab-grad' : ''}`}
        >
          <span className="relative">
            <Icon name={i.icon} size={20} />
            {count(i.href) > 0 && <span className="absolute -right-2 -top-1.5 rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-4 text-white">{count(i.href)}</span>}
          </span>
          {i.label}
        </Link>
      ))}
      <Link
        href="/dashboard/mais"
        onClick={() => setPending('/dashboard/mais')}
        className={`nav-tab flex flex-col items-center gap-0.5 !rounded-full !px-1 !py-2 !text-[10.5px] ${moreActive ? 'nav-tab-active nav-tab-grad' : ''}`}
        data-testid="nav-mais"
      >
        <span className="relative">
          <Icon name="list" size={20} />
          {moreBadge > 0 && <span className="absolute -right-2 -top-1.5 rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-4 text-white">{moreBadge}</span>}
        </span>
        Mais
      </Link>
    </nav>
  );
}
