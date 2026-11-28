'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Brand } from './Brand';
import { Icon, type IconName } from './Icons';

const tabs: { href: string; label: string; icon: IconName; match: (p: string) => boolean }[] = [
  { href: '/carteira', label: 'Meus pontos', icon: 'home', match: (p) => p.startsWith('/carteira') },
  { href: '/lugares', label: 'Lugares', icon: 'compass', match: (p) => p.startsWith('/lugares') || p.startsWith('/lugar/') },
  { href: '/perfil', label: 'Perfil', icon: 'user', match: (p) => p.startsWith('/perfil') },
];

function Badge({ n, floating }: { n: number; floating?: boolean }) {
  return (
    <span
      className={`${floating ? 'absolute -right-2 -top-1.5' : ''} flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white`}
      aria-label={`${n} ${n === 1 ? 'aviso novo' : 'avisos novos'}`}
    >
      {n > 9 ? '9+' : n}
    </span>
  );
}

function MobileTab({ t, current, onPick }: { t: (typeof tabs)[number]; current: string; onPick: (href: string) => void }) {
  const active = t.match(current);
  return (
    <Link
      href={t.href}
      onClick={() => onPick(t.href)}
      aria-current={active ? 'page' : undefined}
      className="nav-float-item"
    >
      <Icon name={t.icon} size={22} strokeWidth={active ? 2.2 : 1.8} />
      <span className="text-[10.5px] font-semibold leading-none">{t.label}</span>
    </Link>
  );
}

/** O sino dos avisos: no canto de cima (no celular fica fixo e não atrapalha a página). */
function Bell({ unread, current, onPick, className }: { unread: number; current: string; onPick: (href: string) => void; className?: string }) {
  const active = current.startsWith('/avisos');
  return (
    <Link
      href="/avisos"
      onClick={() => onPick('/avisos')}
      aria-current={active ? 'page' : undefined}
      aria-label="Avisos"
      title="Avisos"
      data-testid="bell"
      className={`relative flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 ${active ? '!border-acao-500 !text-acao-600' : ''} ${className ?? ''}`}
    >
      <Icon name="bell" size={20} />
      {unread > 0 && <Badge n={unread} floating />}
    </Link>
  );
}

/** Barra de abas flutuante do app do cliente. A aba é destacada no toque, antes da tela nova chegar. */
export function CustomerNav({ unread = 0 }: { unread?: number }) {
  const pathname = usePathname();
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => setPending(null), [pathname]);
  const current = pending ?? pathname;

  return (
    <>
    {/* Computador: barra no topo */}
    <header className="sticky top-0 z-30 hidden px-6 pt-4 md:block">
      <div className="glass-panel-sm mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-2.5">
        <Brand href="/carteira" />
        <nav aria-label="Navegação principal" className="flex gap-1">
          {tabs.map((t) => {
            const active = t.match(current);
            return (
              <Link
                key={t.href}
                href={t.href}
                onClick={() => setPending(t.href)}
                aria-current={active ? 'page' : undefined}
                className={`nav-tab flex items-center gap-2 ${active ? 'nav-tab-active nav-tab-grad' : ''}`}
              >
                <Icon name={t.icon} size={18} />
                {t.label}
              </Link>
            );
          })}
          <Bell unread={unread} current={current} onPick={setPending} className="ml-1" />
        </nav>
      </div>
    </header>

    {/* Celular: sino dos avisos no canto de cima e pílula flutuante embaixo, com as 3 abas e o nome de cada uma */}
    <nav aria-label="Avisos" className="pointer-events-none fixed inset-x-0 top-0 z-30 flex justify-end px-4 pt-3 md:hidden">
      <Bell unread={unread} current={current} onPick={setPending} className="pointer-events-auto shadow-sm" />
    </nav>

    <nav aria-label="Navegação principal" className="pointer-events-none md:hidden fixed inset-x-0 bottom-0 z-30 flex justify-center px-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="nav-float pointer-events-auto">
        {tabs.map((t) => <MobileTab key={t.href} t={t} current={current} onPick={setPending} />)}
      </div>
    </nav>
    </>
  );
}
