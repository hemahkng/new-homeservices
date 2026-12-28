/**
 * Order state machine — single source of truth shared by the API and all apps.
 * The API refuses any transition that is not listed here.
 */
export const ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'BOOKED',
  'ESCALATED',
  'ASSIGNED',
  'ON_THE_WAY',
  'ARRIVED',
  'IN_PROGRESS',
  'COMPLETED',
  'PAID',
  'CLOSED',
  'CANCELLED',
  'NO_SHOW',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Who may trigger a transition. */
export type Actor = 'CUSTOMER' | 'VENDOR' | 'STAFF' | 'SYSTEM';

export interface Transition {
  from: OrderStatus;
  to: OrderStatus;
  by: Actor[];
}

export const TRANSITIONS: Transition[] = [
  { from: 'PENDING_PAYMENT', to: 'BOOKED', by: ['SYSTEM'] },
  { from: 'PENDING_PAYMENT', to: 'CANCELLED', by: ['SYSTEM', 'CUSTOMER', 'STAFF'] },
  { from: 'BOOKED', to: 'ASSIGNED', by: ['VENDOR', 'STAFF', 'SYSTEM'] },
  { from: 'BOOKED', to: 'ESCALATED', by: ['SYSTEM', 'STAFF'] },
  { from: 'ESCALATED', to: 'ASSIGNED', by: ['STAFF', 'VENDOR'] },
  { from: 'ASSIGNED', to: 'ASSIGNED', by: ['STAFF', 'SYSTEM'] }, // reassignment
  { from: 'ASSIGNED', to: 'BOOKED', by: ['SYSTEM', 'STAFF'] }, // vendor dropped, back to the engine
  { from: 'ASSIGNED', to: 'ON_THE_WAY', by: ['VENDOR'] },
  { from: 'ON_THE_WAY', to: 'ARRIVED', by: ['VENDOR', 'STAFF'] },
  { from: 'ARRIVED', to: 'IN_PROGRESS', by: ['VENDOR'] },
  { from: 'ARRIVED', to: 'NO_SHOW', by: ['VENDOR', 'STAFF'] },
  { from: 'IN_PROGRESS', to: 'IN_PROGRESS', by: ['VENDOR', 'CUSTOMER', 'STAFF'] }, // extra items
  { from: 'IN_PROGRESS', to: 'COMPLETED', by: ['VENDOR', 'STAFF'] },
  { from: 'COMPLETED', to: 'PAID', by: ['SYSTEM', 'VENDOR', 'STAFF'] },
  { from: 'PAID', to: 'CLOSED', by: ['SYSTEM', 'STAFF'] },
  { from: 'BOOKED', to: 'CANCELLED', by: ['CUSTOMER', 'STAFF', 'SYSTEM'] },
  { from: 'ESCALATED', to: 'CANCELLED', by: ['CUSTOMER', 'STAFF', 'SYSTEM'] },
  { from: 'ASSIGNED', to: 'CANCELLED', by: ['CUSTOMER', 'STAFF', 'SYSTEM'] },
  { from: 'ON_THE_WAY', to: 'CANCELLED', by: ['CUSTOMER', 'STAFF'] },
];

export function canTransition(from: OrderStatus, to: OrderStatus, by: Actor): boolean {
  return TRANSITIONS.some((t) => t.from === from && t.to === to && t.by.includes(by));
}

/** Statuses in which a vendor is actively holding the job (call window open, full address visible). */
export const ACTIVE_JOB_STATUSES: OrderStatus[] = ['ASSIGNED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'];

/** Statuses that block the vendor's time in the calendar. */
export const BLOCKING_STATUSES: OrderStatus[] = [
  'BOOKED',
  'ESCALATED',
  'ASSIGNED',
  'ON_THE_WAY',
  'ARRIVED',
  'IN_PROGRESS',
];
