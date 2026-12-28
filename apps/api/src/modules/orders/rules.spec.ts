import { buildBill, financialYear } from './bill';
import { cancelFee } from './fees';
import { tidyContext } from './leads.service';
import { computeTotals, splitFor } from './totals';
import { resolveCommission, RuleRow } from '../pricing/commission';
import { assertBalanced, UnbalancedJournalError } from '../ledger/ledger.service';
import { signed } from './earnings.service';
import { maskDeep } from '../../core/masking.interceptor';

const item = (qty: number, unit: number, pct = 20, extra = false, approved = true, removed = false) => ({
  qty,
  unitPricePaise: unit,
  commissionPct: pct,
  isExtra: extra,
  approved,
  removed,
});

describe('order totals', () => {
  it('counts extra items only after approval', () => {
    const t = computeTotals([item(2, 229_00), item(1, 149_00, 20, true, false)], 0, 'ORG');
    expect(t.totalPaise).toBe(458_00);
    const t2 = computeTotals([item(2, 229_00), item(1, 149_00, 20, true, true)], 0, 'ORG');
    expect(t2.totalPaise).toBe(607_00);
    expect(t2.commissionPaise).toBe(121_40);
  });

  it('charges a discount to whoever funds it', () => {
    const lines = [item(1, 1000_00)];
    const org = computeTotals(lines, 100_00, 'ORG');
    expect(org).toMatchObject({ totalPaise: 900_00, commissionPaise: 100_00, vendorPaise: 800_00 }); // vendor untouched
    const vendor = computeTotals(lines, 100_00, 'VENDOR');
    expect(vendor).toMatchObject({ totalPaise: 900_00, commissionPaise: 200_00, vendorPaise: 700_00 });
    const shared = computeTotals(lines, 100_00, 'SHARED');
    expect(shared).toMatchObject({ commissionPaise: 150_00, vendorPaise: 750_00 });
  });

  it('splits revenue per agreement', () => {
    expect(splitFor({ totalPaise: 1000_00, commissionPaise: 200_00 }, 'COMMISSION_SHARE', 30)).toEqual({ total: 1000_00, commission: 200_00, vendor: 800_00, hq: 60_00 });
  });
});

describe('commission resolution', () => {
  const org = 'org-chn';
  const t = { orgId: org, variantId: 'v1', serviceId: 's1', subcategoryId: 'sub1', categoryId: 'c1' };
  const r = (p: Partial<RuleRow>): RuleRow => ({ orgId: null, scopeType: 'DEFAULT', scopeId: null, type: 'PERCENT', value: '20', minPaise: null, maxPaise: null, ...p });

  it('falls back to the HQ default', () => {
    expect(resolveCommission([r({})], t)).toMatchObject({ value: 20, source: 'DEFAULT:hq' });
  });
  it('prefers the most specific rule, and an org rule over an HQ rule at the same level', () => {
    const rules = [r({}), r({ scopeType: 'CATEGORY', scopeId: 'c1', value: '18' }), r({ orgId: org, scopeType: 'CATEGORY', scopeId: 'c1', value: '17' }), r({ scopeType: 'SERVICE', scopeId: 's1', value: '16' })];
    expect(resolveCommission(rules, t)).toMatchObject({ value: 16, source: 'SERVICE:hq' });
    expect(resolveCommission(rules.slice(0, 3), t)).toMatchObject({ value: 17, source: 'CATEGORY:org' });
  });
  it('vendor-specific rules beat everything, tiers beat the default', () => {
    const rules = [r({}), r({ scopeType: 'TIER', scopeId: 'GOLD', value: '15' }), r({ orgId: org, scopeType: 'MEMBERSHIP', scopeId: 'm1', value: '12' })];
    expect(resolveCommission(rules, { ...t, tier: 'GOLD' })).toMatchObject({ value: 15 });
    expect(resolveCommission(rules, { ...t, tier: 'GOLD', membershipId: 'm1' })).toMatchObject({ value: 12 });
  });
  it('ignores another org’s rules', () => {
    expect(resolveCommission([r({}), r({ orgId: 'org-tpt', scopeType: 'DEFAULT', value: '5' })], t)).toMatchObject({ value: 20 });
  });
});

describe('ledger', () => {
  it('refuses unbalanced journals', () => {
    expect(() => assertBalanced([{ account: 'A', debit: 100 }, { account: 'B', credit: 99 }])).toThrow(UnbalancedJournalError);
    expect(() => assertBalanced([{ account: 'A', debit: 100 }, { account: 'B', credit: 100 }])).not.toThrow();
  });
  it('turns signed amounts into debit or credit', () => {
    expect(signed('X', 50)).toEqual({ account: 'X', credit: 50 });
    expect(signed('X', -50)).toEqual({ account: 'X', debit: 50 });
  });
});

describe('response masking', () => {
  it('masks nested phone numbers and emails', () => {
    const out = maskDeep({ customer: { mobile: '9800000001', email: 'a@b.com' }, list: [{ phone: '9100000001' }] }) as any;
    expect(out.customer.mobile).toBe('98XXX XX001');
    expect(out.customer.email).toBe('a***@b.com');
    expect(out.list[0].phone).toBe('91XXX XX001');
  });
});

describe('call-me-back context', () => {
  it('keeps only known fields, whatever a stranger sends', () => {
    expect(tidyContext({ cart: 'x', voiceMode: 'yes', evil: 'a'.repeat(9999) })).toEqual({ voiceMode: false, cart: [] });
    expect(tidyContext({ cart: [null, { code: 'fan', qty: -1 }, { code: 'fan', qty: 2, extra: 1 }], voiceMode: true })).toEqual({ voiceMode: true, cart: [{ code: 'fan', qty: 2 }] });
  });
});

describe('cancellation fee', () => {
  const c = { graceMinutes: 10, lateHours: 2, latePaise: 5000, onTheWayPaise: 10000, vendorCompensationPaise: 6000 };
  const at = (h: number) => new Date(Date.UTC(2026, 0, 1, 0, h * 60));
  const o = { status: 'ASSIGNED', createdAt: at(0), slotStart: at(10), slotEnd: at(12), totalPaise: 20000 };
  it.each([
    ['early', 'ASSIGNED', 7, 0, 0],
    ['late', 'ASSIGNED', 8.5, 5000, 0],
    ['nobody came at the time', 'ASSIGNED', 10, 0, 0],
    ['no vendor yet', 'BOOKED', 9, 0, 0],
    ['vendor on the way', 'ON_THE_WAY', 9.5, 10000, 6000],
    ['vendor hours late', 'ON_THE_WAY', 12, 0, 0],
  ])('%s', (_n, status, h, feePaise, vendorPaise) => expect(cancelFee({ ...o, status }, c, at(h))).toEqual({ feePaise, vendorPaise }));
  it('a wrong tap is free, and the fee is never more than the job', () => {
    expect(cancelFee({ ...o, createdAt: at(9) }, c, at(9.1)).feePaise).toBe(0);
    expect(cancelFee({ ...o, status: 'ON_THE_WAY', totalPaise: 4000 }, c, at(9))).toEqual({ feePaise: 4000, vendorPaise: 4000 });
  });
});

describe('bill', () => {
  const item = (rate: number, qty: number, unitPaise: number) => ({ names: { en: 'x' }, sac: '998719', rate, qty, unitPaise });
  it('adds up to the paisa with a discount and two tax rates', () => {
    const b = buildBill([item(18, 3, 3333), item(5, 1, 9999), item(18, 1, 1)], 777, true);
    expect(b.totalPaise).toBe(3 * 3333 + 9999 + 1 - 777);
    expect(b.discountPaise).toBe(777);
    expect(b.taxablePaise + b.taxPaise).toBe(b.totalPaise);
    for (const l of b.lines) expect([l.taxablePaise + l.taxPaise, l.totalPaise >= 0]).toEqual([l.totalPaise, true]);
  });
  it('charges no tax without a GSTIN', () => expect(buildBill([item(18, 1, 11800)], 0, false)).toMatchObject({ taxPaise: 0, taxablePaise: 11800, totalPaise: 11800 }));
  it('knows the financial year', () => expect(['2026-03-31', '2026-04-01', '2026-12-22'].map(financialYear)).toEqual(['2526', '2627', '2627']));
});
