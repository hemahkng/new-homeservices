import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { settle } from '@hs/shared';
import { AuditService } from '../../core/audit.service';
import { decrypt } from '../../core/crypto';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import { istParts } from '../../core/geo';
import { NotificationsService } from '../../core/notifications.service';
import { RequestContext } from '../../core/request-context';
import { env } from '../../config';
import { ProviderError } from '../../providers/http';
import { Razorpay } from '../../providers/razorpay';
import { DbService, Tx } from '../../db/db.service';
import { ledgerEntries, moneyTransfers, orders, payments, orgAgreements, orgs, users, vendorMemberships, vendorPayoutAccounts, vendors } from '../../db/schema';
import { Acc, LedgerService } from '../ledger/ledger.service';
import { EarningsService, signed } from '../orders/earnings.service';

type Transfer = typeof moneyTransfers.$inferSelect;
export interface TransferInput {
  id: string;
  orgId: string;
  party: 'VENDOR' | 'CUSTOMER' | 'HQ';
  direction: 'OUT' | 'IN';
  membershipId?: string;
  orderId?: string;
  amountPaise: number;
  method: 'UPI' | 'BANK' | 'CASH';
  reference?: string;
  paidOn: string;
  note?: string;
}
export const TRANSFER_REF = 'MONEY_TRANSFER';

/**
 * Money that people move by bank, UPI or cash, recorded with its reference. The app itself sends no money.
 * Every record is one balanced journal, can never be more than the balance, and is corrected only by a reversal.
 */
@Injectable()
export class MoneyService {
  constructor(
    private readonly db: DbService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly notify: NotificationsService,
    private readonly earnings: EarningsService,
    private readonly razorpay: Razorpay,
  ) {}

  private get ctx() {
    return RequestContext.current();
  }

  /* ───────────── head office share ───────────── */

  /** What a branch owes HQ, what is past its due date, and what waits for HQ to confirm. */
  async hqDue(tx: Tx, orgId: string) {
    const [a] = await tx.select().from(orgAgreements).where(eq(orgAgreements.orgId, orgId)).orderBy(desc(orgAgreements.validFrom)).limit(1);
    const dueDays = a?.dueDays ?? 7;
    const moved = sql`${ledgerEntries.creditPaise} - ${ledgerEntries.debitPaise}`;
    const [l] = await tx
      .select({
        due: sql<string>`coalesce(sum(${moved}), 0)`,
        settled: sql<string>`coalesce(-sum(${moved}) filter (where ${ledgerEntries.refType} = ${TRANSFER_REF}), 0)`,
        old: sql<string>`coalesce(sum(${moved}) filter (where ${ledgerEntries.refType} <> ${TRANSFER_REF} and ${ledgerEntries.createdAt} < now() - make_interval(days => ${dueDays}::int)), 0)`,
      })
      .from(ledgerEntries)
      .where(and(eq(ledgerEntries.orgId, orgId), eq(ledgerEntries.account, Acc.hqPayable())));
    const [w] = await tx
      .select({ p: sql<string>`coalesce(sum(${moneyTransfers.amountPaise}), 0)` })
      .from(moneyTransfers)
      .where(and(eq(moneyTransfers.orgId, orgId), eq(moneyTransfers.party, 'HQ'), eq(moneyTransfers.status, 'WAITING')));
    return {
      duePaise: Number(l.due),
      // Payments clear the oldest share first
      overduePaise: Math.max(0, Number(l.old) - Number(l.settled)),
      waitingPaise: Number(w.p),
      dueDays,
      shareModel: a?.shareModel ?? null,
      sharePct: Number(a?.sharePct ?? 0),
    };
  }

  async settlement(orgId: string) {
    this.ctx.assertPerm('finance.view', orgId);
    return this.db.tx((tx) => this.hqDue(tx, orgId), [orgId]);
  }

  /** A new share from now on. Jobs whose money is already posted keep the old one. */
  async setAgreement(orgId: string, a: { shareModel: 'COMMISSION_SHARE' | 'GMV_SHARE'; sharePct: number; dueDays: number }) {
    if (!this.ctx.hasHqPerm('org.manage')) throw forbidden('HQ_ONLY', 'Only HQ can change the share');
    return this.db.system(async (tx) => {
      const [o] = await tx.select().from(orgs).where(eq(orgs.id, orgId));
      if (!o) throw notFound('Branch');
      if (o.type === 'HQ_OWNED') throw conflict('HQ_OWNED', 'All income of this branch is already ours');
      const before = await this.hqDue(tx, orgId);
      await tx.insert(orgAgreements).values({ orgId, shareModel: a.shareModel, sharePct: String(a.sharePct), dueDays: a.dueDays });
      await this.audit.write(tx, { orgId, action: 'SHARE_CHANGED', entity: 'org', entityId: orgId, before: { shareModel: before.shareModel, sharePct: before.sharePct, dueDays: before.dueDays }, after: { ...a } });
      return a;
    });
  }

  /* ───────────── lists ───────────── */

  /** Orders where a customer must get money back, or still owes some. */
  async ordersDue(orgId: string) {
    this.ctx.assertPerm('finance.view', orgId);
    return this.db.tx(async (tx) => {
      const all = await this.ledger.balances(tx, orgId, 'CUSTOMER_RE');
      const net = new Map<string, number>();
      for (const [account, b] of Object.entries(all)) {
        const id = account.split(':')[1];
        net.set(id, (net.get(id) ?? 0) - b);
      }
      const ids = [...net].filter(([, v]) => v !== 0).map(([id]) => id);
      if (!ids.length) return [];
      const rows = await tx.select({ o: orders, name: users.name }).from(orders).leftJoin(users, eq(users.id, orders.customerId)).where(inArray(orders.id, ids));
      const out = [];
      for (const r of rows) {
        const balancePaise = net.get(r.o.id)!;
        const wait = balancePaise > 0 ? await this.sending(tx, r.o.id) : 0;
        if (balancePaise > 0 && balancePaise <= wait) continue; // the whole refund is on its way
        const left = balancePaise > 0 ? Math.max(0, ...(await this.refundable(tx, r.o.id)).map((x) => x.left)) : 0;
        /** How much can go back through Razorpay in one step. */
        out.push({ orderId: r.o.id, orderNo: r.o.orderNo, status: r.o.status, customer: r.name, balancePaise: balancePaise - wait, onlinePaise: Math.min(left, balancePaise - wait) });
      }
      return out;
    }, [orgId]);
  }

  async list(orgId: string | null, status?: string) {
    this.ctx.assertPerm('finance.view', orgId);
    return this.db.tx(async (tx) => {
      const rows = await tx
        .select({ t: moneyTransfers, org: orgs.name, by: users.name, orderNo: orders.orderNo })
        .from(moneyTransfers)
        .innerJoin(orgs, eq(orgs.id, moneyTransfers.orgId))
        .leftJoin(users, eq(users.id, moneyTransfers.createdBy))
        .leftJoin(orders, eq(orders.id, moneyTransfers.orderId))
        .where(and(orgId ? eq(moneyTransfers.orgId, orgId) : undefined, status ? eq(moneyTransfers.status, status) : undefined))
        .orderBy(desc(moneyTransfers.createdAt))
        .limit(200);
      const ms = [...new Set(rows.map((r) => r.t.membershipId).filter((x): x is string => !!x))];
      const names = ms.length
        ? await tx.select({ id: vendorMemberships.id, name: users.name }).from(vendorMemberships).innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId)).innerJoin(users, eq(users.id, vendors.userId)).where(inArray(vendorMemberships.id, ms))
        : [];
      return rows.map(({ t, org, by, orderNo }) => ({
        id: t.id, orgId: t.orgId, org, party: t.party, direction: t.direction, amountPaise: t.amountPaise, method: t.method, reference: t.reference, paidOn: t.paidOn,
        note: t.note, status: t.status, reason: t.reason, by, createdAt: t.createdAt, orderId: t.orderId, orderNo,
        vendor: names.find((n) => n.id === t.membershipId)?.name ?? null,
      }));
    });
  }

  /* ───────────── record ───────────── */

  async record(p: TransferInput) {
    this.ctx.assertPerm('finance.manage', p.orgId);
    const reference = p.reference?.trim().toUpperCase() || null;
    if (p.method !== 'CASH' && !reference) throw badRequest('REFERENCE_REQUIRED', 'Enter the bank or UPI reference number');
    if (p.paidOn > istParts(new Date()).ymd) throw badRequest('BAD_DATES', 'The payment date is in the future');
    if (p.party === 'HQ' && p.direction !== 'OUT') throw badRequest('BAD_PARTY', 'A branch pays head office, not the other way');

    const { row, vendorUser } = await this.db.tx(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'money:' + p.orgId}))`);
      const [again] = await tx.select().from(moneyTransfers).where(eq(moneyTransfers.id, p.id));
      if (again) return { row: again, vendorUser: null };
      if (reference) {
        const [used] = await tx
          .select({ id: moneyTransfers.id })
          .from(moneyTransfers)
          .where(and(eq(moneyTransfers.orgId, p.orgId), eq(moneyTransfers.party, p.party), eq(moneyTransfers.reference, reference), inArray(moneyTransfers.status, ['WAITING', 'DONE'])));
        if (used) throw conflict('REFERENCE_USED', 'This reference number is already recorded');
      }

      let limit: number;
      let user: typeof users.$inferSelect | null = null;
      if (p.party === 'HQ') {
        const d = await this.hqDue(tx, p.orgId);
        limit = d.duePaise - d.waitingPaise;
      } else {
        if (p.party === 'VENDOR') {
          const [m] = await tx
            .select({ u: users })
            .from(vendorMemberships)
            .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
            .innerJoin(users, eq(users.id, vendors.userId))
            .where(and(eq(vendorMemberships.id, p.membershipId ?? randomUUID()), eq(vendorMemberships.orgId, p.orgId)));
          if (!m) throw notFound('Vendor');
          user = m.u;
        } else {
          const [o] = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.id, p.orderId ?? randomUUID()), eq(orders.orgId, p.orgId)));
          if (!o) throw notFound('Order');
        }
        const { owed, held } = await this.faceToFace(tx, p);
        limit = p.direction === 'OUT' ? owed - held - (p.party === 'CUSTOMER' ? await this.sending(tx, p.orderId!) : 0) : held - owed;
      }
      if (p.amountPaise > limit) throw conflict('MORE_THAN_DUE', 'This is more than the balance', { limitPaise: Math.max(0, limit) });

      // A branch only says it paid; the share is settled when HQ sees the money.
      const status = p.party === 'HQ' && !this.ctx.hasHqPerm('finance.settle') ? 'WAITING' : 'DONE';
      const [row] = await tx
        .insert(moneyTransfers)
        .values({
          id: p.id, orgId: p.orgId, party: p.party, direction: p.direction, amountPaise: p.amountPaise, method: p.method, reference, paidOn: p.paidOn, status,
          membershipId: p.party === 'VENDOR' ? p.membershipId : null,
          orderId: p.party === 'CUSTOMER' ? p.orderId : null,
          note: p.note?.trim() || null,
          createdBy: this.ctx.requireUser(),
        })
        .returning();
      if (status === 'DONE') await this.post(tx, row);
      await this.audit.write(tx, { orgId: p.orgId, action: 'MONEY_RECORDED', entity: 'transfer', entityId: row.id, after: { party: p.party, direction: p.direction, amountPaise: p.amountPaise, reference } });
      return { row, vendorUser: user };
    }, [p.orgId]);

    if (vendorUser) {
      await this.notify.send({ to: vendorUser.id, key: p.direction === 'OUT' ? 'vendor.paid' : 'vendor.cash_received', lang: vendorUser.lang, channels: ['PUSH', 'SMS'], data: { amountPaise: p.amountPaise, reference } });
    }
    return { id: row.id, status: row.status };
  }

  private async faceToFace(tx: Tx, t: Pick<Transfer, 'orgId' | 'party'> & { membershipId?: string | null; orderId?: string | null }) {
    const owedAcc = t.party === 'VENDOR' ? Acc.vendorPayable(t.membershipId!) : Acc.refundDue(t.orderId!);
    const heldAcc = t.party === 'VENDOR' ? Acc.vendorCash(t.membershipId!) : Acc.receivable(t.orderId!);
    return { owedAcc, heldAcc, owed: 0 - (await this.ledger.balance(tx, t.orgId, owedAcc)), held: await this.ledger.balance(tx, t.orgId, heldAcc) };
  }

  private async post(tx: Tx, t: Transfer): Promise<void> {
    const amount = t.direction === 'OUT' ? t.amountPaise : -t.amountPaise;
    let lines;
    if (t.party === 'HQ') lines = [signed(Acc.hqPayable(), -amount), signed(Acc.bank(), amount)];
    else {
      const { owedAcc, heldAcc, owed, held } = await this.faceToFace(tx, t);
      const { owedDown, heldDown } = settle(owed, held, amount);
      lines = [signed(owedAcc, -owedDown), signed(heldAcc, heldDown), signed(t.method === 'GATEWAY' ? Acc.gateway() : Acc.bank(), amount)];
    }
    const journalId = await this.ledger.post(tx, t.orgId, TRANSFER_REF, t.id, lines, t.reference ?? t.method);
    await tx.update(moneyTransfers).set({ journalId }).where(eq(moneyTransfers.id, t.id));
    if (t.orderId) await this.orderPaid(tx, t.orderId, -amount);
  }

  private async orderPaid(tx: Tx, orderId: string, change: number): Promise<void> {
    const [o] = await tx.update(orders).set({ paidPaise: sql`${orders.paidPaise} + ${change}` }).where(eq(orders.id, orderId)).returning();
    await this.earnings.syncFee(tx, o); // cash for a cancellation fee earns it
  }

  /* ───────────── confirm, reverse ───────────── */

  /** HQ saw (or did not see) the money a branch says it sent. */
  async decide(id: string, approve: boolean, reason?: string) {
    if (!this.ctx.hasHqPerm('finance.settle')) throw forbidden('HQ_ONLY', 'Only HQ can confirm this');
    if (!approve && !reason?.trim()) throw badRequest('REASON_REQUIRED', 'A reason is required');
    return this.db.system(async (tx) => {
      const t = await this.lock(tx, id);
      if (t.status !== 'WAITING') throw conflict('ALREADY_DECIDED', 'This is already decided');
      const status = approve ? 'DONE' : 'REJECTED';
      await tx.update(moneyTransfers).set({ status, decidedBy: this.ctx.userId, reason: reason?.trim() || null }).where(eq(moneyTransfers.id, id));
      if (approve) await this.post(tx, t);
      await this.audit.write(tx, { orgId: t.orgId, action: approve ? 'SETTLEMENT_CONFIRMED' : 'SETTLEMENT_REJECTED', entity: 'transfer', entityId: id, after: { party: t.party, direction: t.direction, amountPaise: t.amountPaise, reference: t.reference }, reason });
      return { id, status };
    });
  }

  /** A wrong entry: the opposite journal is posted; the first one stays in the books. */
  async reverse(id: string, reason: string) {
    return this.db.tx(async (tx) => {
      const t = await this.lock(tx, id);
      this.ctx.assertPerm('finance.manage', t.orgId);
      if (t.method === 'GATEWAY') throw conflict('ALREADY_SENT', 'Razorpay has sent this money; it cannot be undone here');
      if (!['DONE', 'WAITING'].includes(t.status)) throw conflict('ALREADY_DECIDED', 'This is already decided');
      if (t.party === 'HQ' && t.status === 'DONE' && !this.ctx.hasHqPerm('finance.settle')) throw forbidden('HQ_ONLY', 'HQ confirmed this; only HQ can reverse it');
      await this.unpost(tx, t);
      await tx.update(moneyTransfers).set({ status: 'REVERSED', decidedBy: this.ctx.userId, reason }).where(eq(moneyTransfers.id, id));
      await this.audit.write(tx, { orgId: t.orgId, action: 'MONEY_REVERSED', entity: 'transfer', entityId: id, after: { party: t.party, direction: t.direction, amountPaise: t.amountPaise, reference: t.reference }, reason });
      return { id, status: 'REVERSED' };
    });
  }

  private async unpost(tx: Tx, t: Transfer): Promise<void> {
    if (!t.journalId) return;
    const lines = await tx.select().from(ledgerEntries).where(eq(ledgerEntries.journalId, t.journalId));
    await this.ledger.post(tx, t.orgId, TRANSFER_REF, t.id, lines.map((l) => ({ account: l.account, debit: l.creditPaise, credit: l.debitPaise })), 'Reversed');
    const amount = t.direction === 'OUT' ? t.amountPaise : -t.amountPaise;
    if (t.orderId) await this.orderPaid(tx, t.orderId, amount);
  }

  /* ───────────── refunds through Razorpay ───────────── */

  /** Refunds asked for but not yet answered: this money is as good as gone. */
  private async sending(tx: Tx, orderId: string): Promise<number> {
    const [r] = await tx.select({ p: sql<string>`coalesce(sum(${moneyTransfers.amountPaise}), 0)` }).from(moneyTransfers).where(and(eq(moneyTransfers.orderId, orderId), eq(moneyTransfers.status, 'SENDING')));
    return Number(r.p);
  }

  /**
   * Sends money back the way it came. First written down, then sent, so a crash in between leaves a visible "sending"
   * entry; asking again uses the same key at Razorpay and can never refund twice.
   */
  async refund(p: { id: string; orgId: string; orderId: string; amountPaise: number }) {
    this.ctx.assertPerm('finance.manage', p.orgId);
    const row = await this.db.tx(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'money:' + p.orgId}))`);
      const [again] = await tx.select().from(moneyTransfers).where(eq(moneyTransfers.id, p.id));
      if (again) return again;
      const [o] = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.id, p.orderId), eq(orders.orgId, p.orgId)));
      if (!o) throw notFound('Order');
      const { owed, held } = await this.faceToFace(tx, { orgId: p.orgId, party: 'CUSTOMER', orderId: p.orderId });
      const limit = owed - held - (await this.sending(tx, p.orderId));
      if (p.amountPaise > limit) throw conflict('MORE_THAN_DUE', 'This is more than the balance', { limitPaise: Math.max(0, limit) });
      const best = (await this.refundable(tx, p.orderId)).sort((a, b) => b.left - a.left)[0];
      if (!best || best.left < p.amountPaise) throw conflict('NOT_PAID_ONLINE', 'Not enough of this was paid online. Pay it back another way.', { limitPaise: best?.left ?? 0 });
      const [made] = await tx
        .insert(moneyTransfers)
        .values({ id: p.id, orgId: p.orgId, orderId: p.orderId, party: 'CUSTOMER', direction: 'OUT', amountPaise: p.amountPaise, method: 'GATEWAY', gatewayPaymentId: best.id, paidOn: istParts(new Date()).ymd, status: 'SENDING', createdBy: this.ctx.requireUser() })
        .returning();
      await this.audit.write(tx, { orgId: p.orgId, action: 'MONEY_RECORDED', entity: 'transfer', entityId: made.id, after: { party: 'CUSTOMER', direction: 'OUT', amountPaise: p.amountPaise, reference: 'Razorpay' } });
      return made;
    }, [p.orgId]);
    return this.sendRefund(row);
  }

  /** Asks Razorpay again about a refund that got no answer. */
  async retryRefund(id: string) {
    const [t] = await this.db.tx((tx) => tx.select().from(moneyTransfers).where(eq(moneyTransfers.id, id)));
    if (!t) throw notFound('Payment');
    this.ctx.assertPerm('finance.manage', t.orgId);
    return this.sendRefund(t);
  }

  /** What was paid online for an order and has not been refunded. */
  private async refundable(tx: Tx, orderId: string): Promise<{ id: string; left: number }[]> {
    const paid = await tx.select().from(payments).where(and(eq(payments.orderId, orderId), eq(payments.method, 'ONLINE')));
    const back = await tx.select().from(moneyTransfers).where(and(eq(moneyTransfers.orderId, orderId), eq(moneyTransfers.method, 'GATEWAY'), inArray(moneyTransfers.status, ['SENDING', 'DONE'])));
    return paid.filter((x) => x.gatewayPaymentId).map((x) => ({ id: x.gatewayPaymentId!, left: x.amountPaise - back.filter((b) => b.gatewayPaymentId === x.gatewayPaymentId).reduce((a, b) => a + b.amountPaise, 0) }));
  }

  private async sendRefund(t: Transfer): Promise<{ id: string; status: string; reason?: string | null }> {
    if (t.status !== 'SENDING') return { id: t.id, status: t.status, reason: t.reason };
    try {
      const r = env.testPayments ? { id: `rfnd_test_${t.id.slice(0, 8)}`, status: 'processed' } : await this.razorpay.refund(t.orgId, t.gatewayPaymentId!, t.amountPaise, t.id);
      return await this.finishRefund(t.orgId, t.id, r.id, r.status !== 'failed');
    } catch (e) {
      const err = await this.notify.note('RAZORPAY', e);
      // No clear answer (or the first try is still running there): keep it as "sending", never guess
      if (!(e instanceof ProviderError) || err.retry || err.status === 409) return { id: t.id, status: 'SENDING' };
      return this.finishRefund(t.orgId, t.id, null, false, err.message);
    }
  }

  /** Razorpay's own report about a refund, also hours later. */
  async refundReport(orgId: string, transferId: string, refundId: string, ok: boolean): Promise<void> {
    if (/^[0-9a-f-]{36}$/i.test(transferId)) await this.finishRefund(orgId, transferId, refundId, ok, ok ? undefined : 'Razorpay could not send it to the customer');
  }

  private async finishRefund(orgId: string, id: string, refundId: string | null, ok: boolean, reason?: string) {
    const done = await this.db.tx(async (tx) => {
      const t = await this.lock(tx, id);
      if (t.method !== 'GATEWAY') return null;
      if (ok && t.status === 'SENDING') {
        await tx.update(moneyTransfers).set({ status: 'DONE', reference: refundId }).where(eq(moneyTransfers.id, id));
        await this.post(tx, { ...t, reference: refundId });
        const [o] = await tx.select().from(orders).where(eq(orders.id, t.orderId!));
        return { o, amountPaise: t.amountPaise };
      }
      if (!ok && ['SENDING', 'DONE'].includes(t.status)) {
        await this.unpost(tx, t); // the customer is owed this money again
        await tx.update(moneyTransfers).set({ status: 'REJECTED', reason: reason ?? 'Refused by Razorpay' }).where(eq(moneyTransfers.id, id));
      }
      return null;
    }, [orgId]);
    if (done) await this.notify.send({ to: done.o.customerId, key: 'order.refunded', channels: ['PUSH', 'SMS'], data: { orderId: done.o.id, orderNo: done.o.orderNo, amountPaise: done.amountPaise } });
    const [now] = await this.db.tx((tx) => tx.select().from(moneyTransfers).where(eq(moneyTransfers.id, id)), [orgId]);
    return { id, status: now.status, reason: now.reason };
  }

  private async lock(tx: Tx, id: string): Promise<Transfer> {
    const [seen] = await tx.select({ orgId: moneyTransfers.orgId }).from(moneyTransfers).where(eq(moneyTransfers.id, id));
    if (!seen) throw notFound('Payment');
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'money:' + seen.orgId}))`);
    const [t] = await tx.select().from(moneyTransfers).where(eq(moneyTransfers.id, id)).for('update');
    return t;
  }

  /** The full UPI ID or account number, to pay the vendor: only for people who may see personal data, and recorded. */
  async payoutAccount(membershipId: string) {
    const [mine] = await this.db.tx((tx) => tx.select({ orgId: vendorMemberships.orgId }).from(vendorMemberships).where(eq(vendorMemberships.id, membershipId)));
    if (!mine) throw notFound('Payout account');
    // The account belongs to the home branch; a branch where the vendor is a guest pays them too. The permission is for the paying branch.
    return this.db.system(async (tx) => {
      const [r] = await tx
        .select({ m: vendorMemberships, p: vendorPayoutAccounts })
        .from(vendorMemberships)
        .innerJoin(vendorPayoutAccounts, eq(vendorPayoutAccounts.vendorId, vendorMemberships.vendorId))
        .where(eq(vendorMemberships.id, membershipId));
      if (!r) throw notFound('Payout account');
      this.ctx.assertPerm('pii.view', r.m.orgId);
      await this.audit.write(tx, { orgId: r.m.orgId, action: 'PAYOUT_ACCOUNT_VIEWED', entity: 'membership', entityId: membershipId, after: { kind: r.p.kind, hint: r.p.hint } });
      return { kind: r.p.kind, holder: r.p.holder, account: decrypt(r.p.accountEnc), ifsc: r.p.ifsc };
    });
  }
}
