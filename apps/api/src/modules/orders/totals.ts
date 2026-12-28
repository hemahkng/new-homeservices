import { hqShareFor, pctOf, ShareModel } from '@hs/shared';

export interface TotalsItem {
  qty: number;
  unitPricePaise: number;
  commissionPct: number;
  isExtra: boolean;
  approved: boolean;
  removed: boolean;
}

export type Funder = 'ORG' | 'VENDOR' | 'SHARED';

export interface OrderTotals {
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  commissionPaise: number;
  vendorPaise: number;
}

/**
 * Order totals from its lines. Extra items count only after the customer approves them.
 * A discount is paid by whoever funds it: ORG (from commission), VENDOR (from earnings) or SHARED (half each).
 */
export function computeTotals(items: TotalsItem[], discountPaise: number, fundedBy: Funder, visitPayPaise = 0): OrderTotals {
  const live = items.filter((i) => !i.removed && (!i.isExtra || i.approved));
  const subtotal = live.reduce((s, i) => s + i.qty * i.unitPricePaise, 0);
  const commissionLines = live.reduce((s, i) => s + pctOf(i.qty * i.unitPricePaise, i.commissionPct), 0);
  const d = Math.max(0, Math.min(discountPaise, subtotal));
  const orgPart = fundedBy === 'ORG' ? d : fundedBy === 'SHARED' ? Math.round(d / 2) : 0;
  const total = subtotal - d;
  const commission = commissionLines - orgPart - visitPayPaise; // a free visit costs the branch, not the customer
  return { subtotalPaise: subtotal, discountPaise: d, totalPaise: total, commissionPaise: commission, vendorPaise: total - commission };
}

export interface Split {
  total: number;
  commission: number;
  vendor: number;
  hq: number;
}

export function splitFor(t: { totalPaise: number; commissionPaise: number }, model: ShareModel, sharePct: number): Split {
  return {
    total: t.totalPaise,
    commission: t.commissionPaise,
    vendor: t.totalPaise - t.commissionPaise,
    hq: hqShareFor(model, sharePct, t.totalPaise, t.commissionPaise),
  };
}

/** What has to be paid by the end of stage n (1 = at booking). The last stage is always the whole amount. */
export function stageTotal(o: { totalPaise: number; stages: number[] | null }, n: number): number {
  if (!o.stages || n >= o.stages.length) return o.totalPaise;
  return Math.round((o.totalPaise * o.stages.slice(0, n).reduce((a, b) => a + b, 0)) / 100);
}

/** What the customer should pay now for the work itself (an open fee is separate). */
export function workDue(o: { status: string; totalPaise: number; paidPaise: number; stages: number[] | null; stageReached: number }): number {
  const upTo = o.status === 'COMPLETED' ? o.totalPaise : o.stages && ['PENDING_PAYMENT', 'BOOKED', 'ESCALATED', 'ASSIGNED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'].includes(o.status) ? stageTotal(o, o.stageReached) : o.status === 'PENDING_PAYMENT' ? o.totalPaise : 0;
  return Math.max(0, upTo - o.paidPaise);
}
