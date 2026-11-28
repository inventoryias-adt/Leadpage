import { cache } from 'react';
import { unreadConversations } from '@/lib/chat-db';
import { pendingSubscribers } from '@/lib/club-db';
import { prisma } from '@/lib/db';
import { suggestsBooking } from '@/lib/categories';
import type { requireRestaurant } from '@/lib/session';

type Owner = Awaited<ReturnType<typeof requireRestaurant>>;

/**
 * O que o app do dono precisa saber para montar o menu e a tela "Hoje": quais áreas existem (Agenda e Pedidos só aparecem para quem usa)
 * e quantos itens esperam por ele em cada uma. Uma consulta só por visita (cache), usada pelo layout, por "Hoje" e por "Mais".
 */
export const loadOwnerNav = cache(async (restaurant: Owner) => {
  const rid = restaurant.id;
  const [serviceCount, pendingBookings, newOrders, anyOrders, pendingInteractions, pendingRedemptions, unreadChats, clubDue] = await Promise.all([
    prisma.service.count({ where: { restaurantId: rid } }),
    prisma.booking.count({ where: { restaurantId: rid, status: 'PENDING', endsAt: { gt: new Date() } } }),
    prisma.order.count({ where: { restaurantId: rid, status: 'RECEIVED' } }),
    restaurant.ordersEnabled ? 1 : prisma.order.count({ where: { restaurantId: rid } }),
    prisma.interactionClaim.count({ where: { restaurantId: rid, status: 'PENDING' } }),
    prisma.redemption.count({ where: { restaurantId: rid, status: 'PENDING' } }),
    unreadConversations('RESTAURANT', rid),
    pendingSubscribers(rid),
  ]);
  return {
    agenda: serviceCount > 0 || suggestsBooking(restaurant.category), // a Agenda aparece para quem cadastrou serviços ou tem categoria com hora marcada
    orders: restaurant.ordersEnabled || anyOrders > 0, // os Pedidos aparecem para quem liga os pedidos ou já recebeu algum
    pendingBookings,
    newOrders,
    pendingInteractions,
    pendingRedemptions,
    unreadChats,
    clubDue,
  };
});

export const EMPTY_OWNER_NAV = { agenda: false, orders: false, pendingBookings: 0, newOrders: 0, pendingInteractions: 0, pendingRedemptions: 0, unreadChats: 0, clubDue: 0 };
