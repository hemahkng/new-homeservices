import { splitInclusiveGst } from '@hs/shared';

export interface BillItem {
  names: Record<string, string>;
  sac: string;
  rate: number;
  qty: number;
  unitPaise: number;
}
export interface BillLine extends BillItem {
  grossPaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxPaise: number;
  totalPaise: number;
}
export interface Bill {
  lines: BillLine[];
  discountPaise: number;
  taxablePaise: number;
  taxPaise: number;
  totalPaise: number;
}

/**
 * Bill lines from GST-inclusive prices. The order discount is spread over the lines by value, so the tax of each
 * rate is right and the lines add up to the paisa. A branch without GSTIN charges no tax: the price is just the price.
 */
export function buildBill(items: BillItem[], discountPaise: number, taxed: boolean): Bill {
  const gross = items.map((i) => i.qty * i.unitPaise);
  const sum = gross.reduce((a, b) => a + b, 0);
  let left = Math.min(discountPaise, sum);
  let base = sum;
  const lines = items.map((i, n) => {
    const d = base > 0 ? Math.round((left * gross[n]) / base) : 0;
    left -= d;
    base -= gross[n];
    const totalPaise = gross[n] - d;
    // CGST and SGST are equal, so the tax of a line is always an even number of paise
    const tax = taxed ? 2 * Math.round(splitInclusiveGst(totalPaise, i.rate).tax / 2) : 0;
    return { ...i, rate: taxed ? i.rate : 0, grossPaise: gross[n], discountPaise: d, taxablePaise: totalPaise - tax, taxPaise: tax, totalPaise };
  });
  const add = (k: 'discountPaise' | 'taxablePaise' | 'taxPaise' | 'totalPaise') => lines.reduce((a, l) => a + l[k], 0);
  return { lines, discountPaise: add('discountPaise'), taxablePaise: add('taxablePaise'), taxPaise: add('taxPaise'), totalPaise: add('totalPaise') };
}

/** Amounts per GST rate and SAC, the way a note compares two bills. */
export function byRate(lines: Pick<BillLine, 'rate' | 'sac' | 'taxablePaise' | 'taxPaise' | 'totalPaise'>[], sign = 1, into = new Map<string, { rate: number; sac: string; taxablePaise: number; taxPaise: number; totalPaise: number }>()) {
  for (const l of lines) {
    const key = `${l.rate}|${l.sac}`;
    const r = into.get(key) ?? { rate: l.rate, sac: l.sac, taxablePaise: 0, taxPaise: 0, totalPaise: 0 };
    r.taxablePaise += sign * l.taxablePaise;
    r.taxPaise += sign * l.taxPaise;
    r.totalPaise += sign * l.totalPaise;
    into.set(key, r);
  }
  return into;
}

/** Indian financial year of a date: 22 Dec 2026 → "2627". */
export function financialYear(ymd: string): string {
  const y = Number(ymd.slice(0, 4)) - (Number(ymd.slice(5, 7)) < 4 ? 1 : 0);
  return `${String(y).slice(2)}${String(y + 1).slice(2)}`;
}
