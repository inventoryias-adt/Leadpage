'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from './Icons';

/** Telas do painel que não estão na barra de baixo e não têm botão de voltar próprio: para onde cada uma volta. */
const BACK: Record<string, [string, string]> = {
  '/dashboard/mensagens': ['/dashboard/mais', 'Mais'],
  '/dashboard/avaliacoes': ['/dashboard/mais', 'Mais'],
  '/dashboard/indicacoes': ['/dashboard/mais', 'Mais'],
  '/dashboard/clube': ['/dashboard/mais', 'Mais'],
  '/dashboard/financeiro': ['/dashboard/mais', 'Mais'],
  '/dashboard/horarios': ['/dashboard/mais', 'Mais'],
  '/dashboard/resultados': ['/dashboard', 'Hoje'],
  '/dashboard/pontos': ['/dashboard/resultados', 'Resultados'],
  '/dashboard/vendas': ['/dashboard/resultados', 'Resultados'],
  '/dashboard/cardapio': ['/dashboard/pedidos', 'Pedidos'],
};

/** "‹ Mais" (ou "‹ Hoje") no alto das telas internas do painel, para o gestor saber que dá para voltar. */
export function OwnerBackBar() {
  const to = BACK[usePathname().replace(/\/$/, '')];
  if (!to) return null;
  return (
    <div className="mb-3">
      <Link href={to[0]} className="glass-button-ghost btn-sm shrink-0 !gap-1" data-testid="owner-back" aria-label={`Voltar para ${to[1]}`}>
        <Icon name="back" size={16} /> {to[1]}
      </Link>
    </div>
  );
}
