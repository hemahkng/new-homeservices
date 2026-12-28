import type { OrderStatus } from '@hs/shared';

export interface StatusLook { icon: string; tone: 'wait' | 'go' | 'work' | 'done' | 'bad' }

/** Same meaning everywhere: yellow = waiting, green = coming, blue = working, tick = done. */
export function look(s: OrderStatus): StatusLook {
  switch (s) {
    case 'ASSIGNED': return { icon: 'user', tone: 'go' };
    case 'ON_THE_WAY': return { icon: 'truck', tone: 'go' };
    case 'ARRIVED': return { icon: 'home', tone: 'go' };
    case 'IN_PROGRESS': return { icon: 'tool', tone: 'work' };
    case 'COMPLETED': case 'PAID': case 'CLOSED': return { icon: 'check', tone: 'done' };
    case 'CANCELLED': case 'NO_SHOW': return { icon: 'cross', tone: 'bad' };
    default: return { icon: 'clock', tone: 'wait' };
  }
}

/** Customers never see internal states: an order waiting for an executive is still "finding a vendor". */
export const statusKey = (s: OrderStatus) => `status.${s === 'ESCALATED' ? 'BOOKED' : s === 'CLOSED' ? 'PAID' : s}`;
export const isOver = (s: OrderStatus) => ['PAID', 'CLOSED', 'CANCELLED', 'NO_SHOW'].includes(s);
