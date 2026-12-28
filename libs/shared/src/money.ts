/**
 * Money helpers. All amounts are integers in paise. Never use floats for money.
 */

/** Round half away from zero to a whole paisa. */
export function roundPaise(value: number): number {
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

/** Percentage of an amount, rounded to the paisa. pct is e.g. 20 for 20%. */
export function pctOf(amountPaise: number, pct: number): number {
  return roundPaise((amountPaise * pct) / 100);
}

/**
 * Split a GST-inclusive price into taxable value and tax.
 * taxable = price × 100 / (100 + rate)
 */
export function splitInclusiveGst(pricePaise: number, gstRatePct: number): { taxable: number; tax: number } {
  const taxable = roundPaise((pricePaise * 100) / (100 + gstRatePct));
  return { taxable, tax: pricePaise - taxable };
}

export interface CommissionRule {
  type: 'PERCENT' | 'FLAT';
  value: number; // percent (e.g. 20) or paise per unit for FLAT
  minPaise?: number | null;
  maxPaise?: number | null;
}

/** Commission on a line, with optional min/max caps. */
export function commissionFor(linePaise: number, qty: number, rule: CommissionRule): number {
  let c = rule.type === 'PERCENT' ? pctOf(linePaise, rule.value) : roundPaise(rule.value * qty);
  if (rule.minPaise != null) c = Math.max(c, rule.minPaise);
  if (rule.maxPaise != null) c = Math.min(c, rule.maxPaise);
  return Math.min(c, linePaise);
}

export type ShareModel = 'COMMISSION_SHARE' | 'GMV_SHARE' | 'HQ_OWNED';

/** HQ's share of a completed order. HQ-owned orgs keep 100% of the commission and settle nothing. */
export function hqShareFor(model: ShareModel, sharePct: number, orderTotalPaise: number, commissionPaise: number): number {
  if (model === 'HQ_OWNED') return 0; // whole commission already belongs to HQ; no org-to-HQ payable
  if (model === 'GMV_SHARE') return pctOf(orderTotalPaise, sharePct);
  return pctOf(Math.max(commissionPaise, 0), sharePct);
}

export function formatInr(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}₹${(abs / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
