import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import { badRequest, notFound } from '../../core/errors';
import { FeaturesService } from '../../core/features.service';
import { istParts, istToUtc } from '../../core/geo';
import { RequestContext } from '../../core/request-context';
import { DbService, Tx } from '../../db/db.service';
import { invoices, ledgerEntries, moneyTransfers, orders, orgs, users, vendorMemberships, vendors } from '../../db/schema';
import { Acc } from '../ledger/ledger.service';
import type { InvoiceSnapshot } from '../orders/invoices.service';
import { TRANSFER_REF } from './money.service';
import { renderReport } from './report-pdf';

const rs = (p: number) => `${p < 0 ? '−' : ''}₹${(Math.abs(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plain = (p: number) => (p / 100).toFixed(2);

/** Cells that a spreadsheet would run as a formula are made harmless; names come from customers. */
export function csv(rows: (string | number)[][]): Buffer {
  const cell = (v: string | number) => {
    const t = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
    return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t;
  };
  return Buffer.from('\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n', 'utf8');
}

/** Papers for the accountant: GST bills of a month, the settlement with head office, and tax on vendors' sales. */
@Injectable()
export class ReportsService {
  constructor(
    private readonly db: DbService,
    private readonly features: FeaturesService,
  ) {}

  private may(orgId: string): void {
    RequestContext.current().assertPerm('finance.view', orgId);
  }

  private month(m: string): { from: Date; to: Date; next: string } {
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(m)) throw badRequest('BAD_DATES', 'Choose a month');
    const [y, n] = m.split('-').map(Number);
    const next = n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}`;
    return { from: istToUtc(`${m}-01`, 0), to: istToUtc(`${next}-01`, 0), next };
  }

  private async org(tx: Tx, orgId: string) {
    const [o] = await tx.select().from(orgs).where(eq(orgs.id, orgId));
    if (!o) throw notFound('Branch');
    return o;
  }

  /** Every bill and note of the month. Credit notes count negative. Receipts carry no tax and are listed apart. */
  async gst(orgId: string, month: string) {
    this.may(orgId);
    const { from, to } = this.month(month);
    return this.db.tx(async (tx) => {
      const org = await this.org(tx, orgId);
      const rows = await tx.select().from(invoices).where(and(eq(invoices.orgId, orgId), gte(invoices.createdAt, from), lt(invoices.createdAt, to))).orderBy(asc(invoices.createdAt), asc(invoices.number));
      const docs = rows.map((r) => {
        const s = r.snapshot as InvoiceSnapshot;
        const sign = r.kind === 'CREDIT_NOTE' ? -1 : 1;
        return {
          id: r.id, kind: r.kind, number: r.number, date: s.issuedOn, orderNo: s.orderNo, buyer: s.buyer.name, taxed: !!s.seller.gstin, against: s.against?.number ?? null,
          taxablePaise: sign * s.taxablePaise, taxPaise: sign * s.taxPaise, totalPaise: sign * s.totalPaise,
          lines: s.lines.map((l) => ({ sac: l.sac, rate: l.rate, taxablePaise: sign * l.taxablePaise, taxPaise: sign * l.taxPaise, totalPaise: sign * l.totalPaise })),
        };
      });
      const rates = new Map<string, { sac: string; rate: number; taxablePaise: number; taxPaise: number; totalPaise: number }>();
      for (const d of docs) {
        if (!d.taxed) continue;
        for (const l of d.lines) {
          const k = `${l.sac}:${l.rate}`;
          const r = rates.get(k) ?? { sac: l.sac, rate: l.rate, taxablePaise: 0, taxPaise: 0, totalPaise: 0 };
          for (const f of ['taxablePaise', 'taxPaise', 'totalPaise'] as const) r[f] += l[f];
          rates.set(k, r);
        }
      }
      const add = (f: 'taxablePaise' | 'taxPaise' | 'totalPaise', taxed: boolean) => docs.filter((d) => d.taxed === taxed).reduce((a, d) => a + d[f], 0);
      return {
        org: org.name, gstin: org.gstin, month, docs: docs.map(({ lines: _, ...d }) => d), rates: [...rates.values()].sort((a, b) => a.rate - b.rate || a.sac.localeCompare(b.sac)),
        taxablePaise: add('taxablePaise', true), taxPaise: add('taxPaise', true), totalPaise: add('totalPaise', true), untaxedPaise: add('totalPaise', false),
        _lines: docs,
      };
    }, [orgId]);
  }

  async gstCsv(orgId: string, month: string): Promise<Buffer> {
    const r = await this.gst(orgId, month);
    return csv([
      ['Kind', 'Number', 'Date', 'Against', 'Booking', 'Customer', 'SAC', 'GST rate %', 'Taxable value', 'CGST', 'SGST', 'Total'],
      ...r._lines.flatMap((d) => d.lines.map((l) => [d.kind, d.number, d.date, d.against ?? '', d.orderNo, d.buyer ?? '', d.taxed ? l.sac : '', d.taxed ? l.rate : '', plain(l.taxablePaise), d.taxed ? plain(l.taxPaise / 2) : '', d.taxed ? plain(l.taxPaise / 2) : '', plain(l.totalPaise)])),
    ]);
  }

  /** What the branch owed head office at the start, what came on top, what it paid, and what is left. From the ledger. */
  async settlement(orgId: string, month: string) {
    this.may(orgId);
    const { from, to } = this.month(month);
    return this.db.tx(async (tx) => {
      const org = await this.org(tx, orgId);
      const moved = sql<string>`coalesce(sum(${ledgerEntries.creditPaise} - ${ledgerEntries.debitPaise}), 0)`;
      const mine = and(eq(ledgerEntries.orgId, orgId), eq(ledgerEntries.account, Acc.hqPayable()));
      const [before] = await tx.select({ p: moved }).from(ledgerEntries).where(and(mine, lt(ledgerEntries.createdAt, from)));
      const inside = and(mine, gte(ledgerEntries.createdAt, from), lt(ledgerEntries.createdAt, to));
      const perOrder = await tx
        .select({ orderNo: orders.orderNo, slot: orders.slotStart, total: orders.totalPaise, commission: orders.commissionPaise, fee: orders.feePaise, feeStatus: orders.feeStatus, status: orders.status, share: moved })
        .from(ledgerEntries)
        .innerJoin(orders, eq(orders.id, ledgerEntries.refId))
        .where(inside)
        .groupBy(orders.id)
        .orderBy(asc(orders.orderNo));
      const [all] = await tx.select({ p: moved }).from(ledgerEntries).where(and(inside, sql`${ledgerEntries.refType} <> ${TRANSFER_REF}`));
      const paid = await tx
        .select({ t: moneyTransfers, p: moved })
        .from(ledgerEntries)
        .innerJoin(moneyTransfers, eq(moneyTransfers.id, ledgerEntries.refId))
        .where(inside)
        .groupBy(moneyTransfers.id)
        .orderBy(asc(moneyTransfers.createdAt));
      const paidPaise = -paid.reduce((a, x) => a + Number(x.p), 0);
      const sharePaise = Number(all.p);
      const listed = perOrder.reduce((a, o) => a + Number(o.share), 0);
      const openPaise = Number(before.p);
      return {
        org: org.name, code: org.code, legalName: org.legalName, month, openPaise, sharePaise, paidPaise, closePaise: openPaise + sharePaise - paidPaise,
        /** Later changes of an amount are booked under their own number, not the order's. */
        otherPaise: sharePaise - listed,
        orders: perOrder.map((o) => {
          const stopped = ['CANCELLED', 'NO_SHOW'].includes(o.status);
          return { orderNo: o.orderNo, date: istParts(o.slot).ymd, basePaise: stopped ? o.fee : o.total, commissionPaise: stopped ? 0 : o.commission, sharePaise: Number(o.share), fee: stopped };
        }),
        payments: paid.filter((x) => Number(x.p) !== 0).map((x) => ({ paidOn: x.t.paidOn, method: x.t.method, reference: x.t.reference, amountPaise: -Number(x.p) })),
      };
    }, [orgId]);
  }

  async settlementPdf(orgId: string, month: string): Promise<{ data: Buffer; name: string }> {
    const s = await this.settlement(orgId, month);
    const label = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
    const data = await renderReport({
      title: 'Settlement with head office',
      lines: [['Branch', `${s.legalName ?? s.org} (${s.code})`], ['Month', label], ['Made on', istParts(new Date()).ymd]],
      sums: [
        { label: 'Open at the start of the month', value: rs(s.openPaise) },
        { label: 'Head office share of this month', value: rs(s.sharePaise) },
        { label: 'Paid by the branch', value: rs(-s.paidPaise) },
        { label: 'Open at the end of the month', value: rs(s.closePaise), strong: true },
      ],
      tables: [
        {
          title: 'Share per booking',
          cols: [{ head: 'Booking', w: 130 }, { head: 'Work date', w: 80 }, { head: 'Amount', w: 100, right: true }, { head: 'Commission', w: 97, right: true }, { head: 'Head office share', w: 100, right: true }],
          rows: [...s.orders.map((o) => [o.orderNo, o.date, rs(o.basePaise) + (o.fee ? ' (fee)' : ''), o.fee ? '–' : rs(o.commissionPaise), rs(o.sharePaise)]), ...(s.otherPaise ? [['Later changes of amounts', '', '', '', rs(s.otherPaise)]] : [])],
          foot: ['Together', '', '', '', rs(s.sharePaise)],
        },
        {
          title: 'Payments to head office',
          cols: [{ head: 'Paid on', w: 90 }, { head: 'How', w: 90 }, { head: 'Reference', w: 207 }, { head: 'Amount', w: 120, right: true }],
          rows: s.payments.map((p) => [p.paidOn, p.method, p.reference ?? '', rs(p.amountPaise)]),
        },
      ],
      note: 'Made from the ledger. The share counts when a job is done and paid. Payments count when head office has confirmed them. Amounts and commission are shown as they are today.',
    });
    return { data, name: `settlement-${s.code}-${month}.pdf` };
  }

  /**
   * Income tax on what each vendor sold through the branch in a tax year (April to March). Only a calculation: whether it
   * applies, and from which rupee, is for the accountant. Nothing is kept back from the vendor here.
   */
  async tds(orgId: string, year: number) {
    this.may(orgId);
    if (!Number.isInteger(year) || year < 2020 || year > 2100) throw badRequest('BAD_DATES', 'Choose a year');
    const f = await this.features.get<{ ratePct?: number; freePaise?: number }>('TDS', orgId);
    const [ratePct, freePaise] = [f.config.ratePct ?? 0, f.config.freePaise ?? 0];
    const [from, to] = [istToUtc(`${year}-04-01`, 0), istToUtc(`${year + 1}-04-01`, 0)];
    return this.db.tx(async (tx) => {
      const rows = await tx
        .select({ id: vendorMemberships.id, name: users.name, jobs: sql<number>`count(*)::int`, gross: sql<string>`coalesce(sum(${orders.totalPaise}), 0)`, earned: sql<string>`coalesce(sum(${orders.totalPaise} - ${orders.commissionPaise}), 0)` })
        .from(orders)
        .innerJoin(vendorMemberships, eq(vendorMemberships.id, orders.vendorMembershipId))
        .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
        .innerJoin(users, eq(users.id, vendors.userId))
        .where(and(eq(orders.orgId, orgId), gte(orders.earningsPostedAt, from), lt(orders.earningsPostedAt, to)))
        .groupBy(vendorMemberships.id, users.name)
        .orderBy(sql`sum(${orders.totalPaise}) desc`);
      return {
        year, ratePct, freePaise,
        vendors: rows.map((r) => {
          const grossPaise = Number(r.gross);
          return { membershipId: r.id, name: r.name, jobs: r.jobs, grossPaise, earnedPaise: Number(r.earned), over: grossPaise > freePaise, taxPaise: grossPaise > freePaise ? Math.round((grossPaise * ratePct) / 100) : 0 };
        }),
      };
    }, [orgId]);
  }

  async tdsCsv(orgId: string, year: number): Promise<Buffer> {
    const r = await this.tds(orgId, year);
    return csv([['Vendor', 'Jobs', 'Gross sales', 'Vendor earned', `Over ${plain(r.freePaise)}`, `Tax at ${r.ratePct}%`], ...r.vendors.map((v) => [v.name ?? '', v.jobs, plain(v.grossPaise), plain(v.earnedPaise), v.over ? 'yes' : 'no', plain(v.taxPaise)])]);
  }
}
