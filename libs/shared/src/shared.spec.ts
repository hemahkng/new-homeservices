import { canTransition, commissionFor, hqShareFor, maskMobile, chatTextAllowed, pctOf, splitInclusiveGst, maskEmail, settle } from './index';

describe('money', () => {
  it('splits a GST-inclusive price', () => {
    expect(splitInclusiveGst(118_00, 18)).toEqual({ taxable: 100_00, tax: 18_00 });
    const { taxable, tax } = splitInclusiveGst(249_00, 18);
    expect(taxable + tax).toBe(249_00);
  });

  it('applies commission caps', () => {
    expect(commissionFor(1000_00, 1, { type: 'PERCENT', value: 20 })).toBe(200_00);
    expect(commissionFor(1000_00, 1, { type: 'PERCENT', value: 20, maxPaise: 150_00 })).toBe(150_00);
    expect(commissionFor(100_00, 1, { type: 'PERCENT', value: 20, minPaise: 50_00 })).toBe(50_00);
    expect(commissionFor(100_00, 2, { type: 'FLAT', value: 30_00 })).toBe(60_00);
    expect(commissionFor(10_00, 1, { type: 'FLAT', value: 30_00 })).toBe(10_00); // never more than the line
  });

  it('computes HQ share for each agreement model (plan worked example: ₹1,000, 20%, 30%)', () => {
    const commission = pctOf(1000_00, 20);
    expect(hqShareFor('COMMISSION_SHARE', 30, 1000_00, commission)).toBe(60_00);
    expect(hqShareFor('GMV_SHARE', 4, 1000_00, commission)).toBe(40_00);
    expect(hqShareFor('HQ_OWNED', 0, 1000_00, commission)).toBe(0);
  });
});

describe('order state machine', () => {
  it('allows the main path', () => {
    expect(canTransition('BOOKED', 'ASSIGNED', 'VENDOR')).toBe(true);
    expect(canTransition('ARRIVED', 'IN_PROGRESS', 'VENDOR')).toBe(true);
    expect(canTransition('COMPLETED', 'PAID', 'SYSTEM')).toBe(true);
  });
  it('refuses jumps and wrong actors', () => {
    expect(canTransition('BOOKED', 'COMPLETED', 'VENDOR')).toBe(false);
    expect(canTransition('ARRIVED', 'IN_PROGRESS', 'CUSTOMER')).toBe(false);
    expect(canTransition('IN_PROGRESS', 'CANCELLED', 'CUSTOMER')).toBe(false);
  });
});

describe('masking', () => {
  it('masks phone numbers and emails', () => {
    expect(maskMobile('9800012345')).toBe('98XXX XX345');
    expect(maskMobile('+91 98000 12345')).toBe('98XXX XX345');
    expect(maskEmail('lakshmi@example.com')).toBe('l***@example.com');
  });
  it('blocks numbers, UPI ids and links in chat', () => {
    expect(chatTextAllowed('I will reach in 10 minutes')).toBe(true);
    expect(chatTextAllowed('call me 98000 12345')).toBe(false);
    expect(chatTextAllowed('pay to murugan@okaxis')).toBe(false);
    expect(chatTextAllowed('see www.example.com')).toBe(false);
  });
});

describe('settle', () => {
  const run = (owed: number, held: number, amount: number) => {
    const r = settle(owed, held, amount);
    return [owed - r.owedDown, held - r.heldDown];
  };
  it('clears earnings against cash first, then the payment', () => {
    expect(run(27840, 34800, -6960)).toEqual([0, 0]); // the vendor hands in the commission
    expect(run(50000, 20000, 30000)).toEqual([0, 0]); // the office pays the rest
    expect(run(50000, 20000, 10000)).toEqual([20000, 0]); // part payment
    expect(run(27840, 34800, -1000)).toEqual([0, 5960]);
    expect(run(-500, 0, -500)).toEqual([0, 0]); // a cut after payout, paid back
  });
  it('always changes the balance by exactly the amount', () => {
    for (const o of [-300, 0, 100, 700]) for (const h of [-200, 0, 250, 900]) for (const a of [-400, -1, 0, 5, 600]) {
      const [o2, h2] = run(o, h, a);
      expect(o2 - h2).toBe(o - h - a);
    }
  });
});
