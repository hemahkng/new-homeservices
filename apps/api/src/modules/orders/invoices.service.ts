import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { AddressSnapshot } from '@hs/shared';
import { notFound } from '../../core/errors';
import { istParts } from '../../core/geo';
import { RequestContext } from '../../core/request-context';
import { DbService, Tx } from '../../db/db.service';
import { invoiceCounters, invoices, orderItems, orders, orgs, users, variants } from '../../db/schema';
import { Bill, BillItem, BillLine, buildBill, byRate, financialYear } from './bill';
import { renderInvoice } from './invoice-pdf';

type OrderRow = typeof orders.$inferSelect;
export type InvoiceKind = 'INVOICE' | 'RECEIPT' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
export interface InvoiceSnapshot extends Bill {
  seller: { name: string; address: string | null; gstin: string | null };
  buyer: { name: string | null; address: string };
  lang: string;
  orderNo: string;
  workDate: string;
  issuedOn: string;
  /** For notes: the bill they correct. */
  against?: { number: string; issuedOn: string };
}
const LETTER: Record<InvoiceKind, string> = { INVOICE: '', RECEIPT: 'R', CREDIT_NOTE: 'C', DEBIT_NOTE: 'D' };

/** Bills. Issued inside the transaction that earns the money, numbered without gaps per branch and financial year. */
@Injectable()
export class InvoicesService {
  constructor(private readonly db: DbService) {}

  /** The bill for a finished, paid job. */
  async issue(tx: Tx, o: OrderRow): Promise<void> {
    if (o.totalPaise > 0) await this.write(tx, o, await this.items(tx, o), o.discountPaise);
  }

  /** The bill for a paid cancellation or nobody-at-home fee: same SAC and rate as the main work. */
  async issueFee(tx: Tx, o: OrderRow): Promise<void> {
    const main = (await this.items(tx, o)).sort((a, b) => b.qty * b.unitPaise - a.qty * a.unitPaise)[0];
    const en = o.status === 'NO_SHOW' ? 'Visit fee (nobody at home)' : 'Cancellation fee';
    await this.write(tx, o, [{ names: { en }, sac: main?.sac ?? '998719', rate: main?.rate ?? 18, qty: 1, unitPaise: o.feePaise }], 0);
  }

  /** The amount changed after the bill: a credit note for what went down, a debit note for what went up. */
  async adjust(tx: Tx, o: OrderRow): Promise<void> {
    await this.correct(tx, o, async (taxed) => buildBill(await this.items(tx, o), o.discountPaise, taxed).lines);
  }

  /** Takes back everything billed so far (a waived or undone fee). */
  async cancel(tx: Tx, o: OrderRow): Promise<void> {
    await this.correct(tx, o, async () => []);
  }

  private async correct(tx: Tx, o: OrderRow, target: (taxed: boolean) => Promise<BillLine[]>): Promise<void> {
    const docs = await tx.select().from(invoices).where(eq(invoices.orderId, o.id)).orderBy(asc(invoices.createdAt));
    const first = [...docs].reverse().find((d) => d.kind === 'INVOICE' || d.kind === 'RECEIPT');
    if (!first) return;
    const base = first.snapshot as InvoiceSnapshot;
    const diff = byRate(await target(!!base.seller.gstin));
    for (const d of docs) byRate((d.snapshot as InvoiceSnapshot).lines, d.kind === 'CREDIT_NOTE' ? 1 : -1, diff);
    for (const [kind, sign] of [['CREDIT_NOTE', -1], ['DEBIT_NOTE', 1]] as const) {
      const lines: BillLine[] = [...diff.values()]
        .filter((r) => r.totalPaise * sign > 0)
        .map((r) => ({
          names: { en: kind === 'CREDIT_NOTE' ? 'Amount reduced' : 'Amount increased' }, sac: r.sac, rate: r.rate, qty: 1, discountPaise: 0,
          unitPaise: r.totalPaise * sign, grossPaise: r.totalPaise * sign, taxablePaise: r.taxablePaise * sign, taxPaise: r.taxPaise * sign, totalPaise: r.totalPaise * sign,
        }));
      if (!lines.length) continue;
      const add = (k: 'taxablePaise' | 'taxPaise' | 'totalPaise') => lines.reduce((a, l) => a + l[k], 0);
      await this.insert(tx, o, kind, { ...base, lines, discountPaise: 0, taxablePaise: add('taxablePaise'), taxPaise: add('taxPaise'), totalPaise: add('totalPaise'), issuedOn: istParts(new Date()).ymd, against: { number: first.number, issuedOn: base.issuedOn } });
    }
  }

  private async items(tx: Tx, o: OrderRow): Promise<BillItem[]> {
    const rows = await tx.select({ i: orderItems, sac: variants.sacCode }).from(orderItems).innerJoin(variants, eq(variants.id, orderItems.variantId)).where(eq(orderItems.orderId, o.id)).orderBy(asc(orderItems.isExtra));
    return rows
      .filter(({ i }) => !i.removed && (!i.isExtra || i.approvedAt))
      .map(({ i, sac }) => ({ names: i.nameSnapshot, sac, rate: Number(i.gstRate), qty: i.qty, unitPaise: i.unitPricePaise }));
  }

  private async write(tx: Tx, o: OrderRow, items: BillItem[], discount: number): Promise<void> {
    const [org] = await tx.select().from(orgs).where(eq(orgs.id, o.orgId));
    const [buyer] = await tx.select({ name: users.name }).from(users).where(eq(users.id, o.customerId));
    const a = o.addressSnapshot as AddressSnapshot;
    await this.insert(tx, o, org.gstin ? 'INVOICE' : 'RECEIPT', {
      ...buildBill(items, discount, !!org.gstin),
      seller: { name: org.legalName ?? org.name, address: org.billingAddress, gstin: org.gstin },
      buyer: { name: buyer?.name ?? null, address: [a.line1, a.line2, a.area, `${a.city} ${a.pincode}`].filter(Boolean).join(', ') },
      lang: o.customerLang,
      orderNo: o.orderNo,
      workDate: istParts(o.slotStart).ymd,
      issuedOn: istParts(new Date()).ymd,
    });
  }

  private async insert(tx: Tx, o: OrderRow, kind: InvoiceKind, snapshot: InvoiceSnapshot): Promise<void> {
    const series = `${o.orderNo.split('-')[0]}${financialYear(snapshot.issuedOn)}${LETTER[kind]}`;
    const [c] = await tx
      .insert(invoiceCounters)
      .values({ orgId: o.orgId, series, seq: 1 })
      .onConflictDoUpdate({ target: [invoiceCounters.orgId, invoiceCounters.series], set: { seq: sql`${invoiceCounters.seq} + 1` } })
      .returning();
    // GST allows at most 16 characters: VLRXX2627C-00001
    await tx.insert(invoices).values({ orgId: o.orgId, orderId: o.id, kind, number: `${series}-${String(c.seq).padStart(5, '0')}`, totalPaise: snapshot.totalPaise, snapshot });
  }

  /* ───────────── reading ───────────── */

  async forOrder(tx: Tx, orderId: string) {
    const rows = await tx.select().from(invoices).where(eq(invoices.orderId, orderId)).orderBy(asc(invoices.createdAt));
    return rows.map((r) => ({ id: r.id, kind: r.kind, number: r.number, totalPaise: r.totalPaise, issuedOn: (r.snapshot as InvoiceSnapshot).issuedOn }));
  }

  async pdf(id: string): Promise<{ data: Buffer; name: string }> {
    const ctx = RequestContext.current();
    const row = await this.db.tx(async (tx) => {
      const [r] = await tx.select({ v: invoices, customerId: orders.customerId }).from(invoices).innerJoin(orders, eq(orders.id, invoices.orderId)).where(and(eq(invoices.id, id)));
      if (!r) throw notFound('Bill');
      if (ctx.kind === 'CUSTOMER') {
        if (r.customerId !== ctx.userId) throw notFound('Bill');
      } else ctx.assertPerm('order.view', r.v.orgId);
      return r.v;
    });
    return { data: await renderInvoice(row.kind as InvoiceKind, row.number, row.snapshot as InvoiceSnapshot), name: `${row.number}.pdf` };
  }
}
