import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lte, or, gte } from 'drizzle-orm';
import { hqShareFor, ShareModel } from '@hs/shared';
import { Tx } from '../../db/db.service';
import { orgAgreements as orderAgreementsTable, orders, payments } from '../../db/schema';
import { Acc, LedgerLine, LedgerService } from '../ledger/ledger.service';
import { OrderStateService } from './order-state.service';
import { Fee } from './fees';
import { InvoicesService } from './invoices.service';
import { Split, splitFor, workDue } from './totals';

type OrderRow = typeof orders.$inferSelect;

/** Signed amount to a ledger line: positive = credit, negative = debit. */
export const signed = (account: string, amount: number): LedgerLine =>
  amount >= 0 ? { account, credit: amount } : { account, debit: -amount };

/**
 * Money for an order: payments in, earnings recognised when the job is done and paid, HQ share accrued.
 */
@Injectable()
export class EarningsService {
  constructor(
    private readonly ledger: LedgerService,
    private readonly state: OrderStateService,
    private readonly invoices: InvoicesService,
  ) {}

  async agreement(tx: Tx, orgId: string, at = new Date()): Promise<{ model: ShareModel; pct: number }> {
    const [a] = await tx
      .select()
      .from(orderAgreementsTable)
      .where(
        and(
          eq(orderAgreementsTable.orgId, orgId),
          lte(orderAgreementsTable.validFrom, at),
          or(isNull(orderAgreementsTable.validTo), gte(orderAgreementsTable.validTo, at)),
        ),
      )
      .orderBy(desc(orderAgreementsTable.validFrom))
      .limit(1);
    if (!a) return { model: 'COMMISSION_SHARE', pct: 0 };
    return { model: a.shareModel as ShareModel, pct: Number(a.sharePct) };
  }

  async split(tx: Tx, order: Pick<OrderRow, 'orgId' | 'totalPaise' | 'commissionPaise'>): Promise<Split> {
    const a = await this.agreement(tx, order.orgId);
    return splitFor(order, a.model, a.pct);
  }

  /**
   * Record a payment. Online: money is in the org's gateway. Cash/UPI to vendor: the vendor holds it for the org.
   * Returns true when a prepaid order just became BOOKED (caller then starts assignment after commit).
   */
  async recordPayment(
    tx: Tx,
    order: OrderRow,
    p: { method: 'ONLINE' | 'CASH' | 'UPI_TO_VENDOR'; amountPaise: number; gatewayPaymentId?: string; recordedBy?: string | null },
  ): Promise<{ becameBooked: boolean }> {
    // The newest state of the order, held until this is written: two payments at one moment must see each other
    Object.assign(order, (await tx.select().from(orders).where(eq(orders.id, order.id)).for('update'))[0]);
    await tx.insert(payments).values({
      orgId: order.orgId,
      orderId: order.id,
      gatewayPaymentId: p.gatewayPaymentId ?? null,
      method: p.method,
      amountPaise: p.amountPaise,
      status: 'CAPTURED',
      recordedBy: p.recordedBy ?? null,
    });
    const debitAccount = p.method === 'ONLINE' ? Acc.gateway() : Acc.vendorCash(order.vendorMembershipId!);
    order.paidPaise += p.amountPaise;
    await tx.update(orders).set({ paidPaise: order.paidPaise }).where(eq(orders.id, order.id));

    if (order.status === 'CANCELLED' || order.status === 'NO_SHOW' || order.earningsPostedAt) {
      // Pays an open fee or a raised price first; anything more arrived too late and is owed back.
      const fee = Math.min(p.amountPaise, Math.max(0, await this.ledger.balance(tx, order.orgId, Acc.receivable(order.id))));
      await this.ledger.post(tx, order.orgId, 'PAYMENT', order.id, [
        { account: debitAccount, debit: p.amountPaise },
        { account: Acc.receivable(order.id), credit: fee },
        { account: Acc.refundDue(order.id), credit: p.amountPaise - fee },
      ], `${p.method} payment`);
      await this.syncFee(tx, order);
      return { becameBooked: false };
    }
    await this.ledger.post(tx, order.orgId, 'PAYMENT', order.id, [
      { account: debitAccount, debit: p.amountPaise },
      { account: Acc.advance(order.id), credit: p.amountPaise },
    ], `${p.method} payment`);
    if (order.status === 'PENDING_PAYMENT' && workDue(order) === 0) {
      await this.state.transition(tx, order, 'BOOKED', { kind: 'SYSTEM' }, 'Payment received');
      return { becameBooked: true };
    }
    if (order.status === 'COMPLETED' && order.paidPaise >= order.totalPaise) {
      await this.recognise(tx, order);
    }
    return { becameBooked: false };
  }

  /**
   * Job done and fully paid: move the advance into vendor earnings and org commission, accrue HQ's share,
   * and mark any overpayment as a refund due. Then the order becomes PAID.
   */
  async recognise(tx: Tx, order: OrderRow): Promise<void> {
    if (order.earningsPostedAt) return;
    const s = await this.split(tx, order);
    const over = order.paidPaise - order.totalPaise;
    const lines: LedgerLine[] = [
      { account: Acc.advance(order.id), debit: order.totalPaise },
      signed(Acc.vendorPayable(order.vendorMembershipId!), s.vendor),
      signed(Acc.commission(), s.commission),
    ];
    if (over > 0) lines.push({ account: Acc.advance(order.id), debit: over }, { account: Acc.refundDue(order.id), credit: over });
    await this.ledger.post(tx, order.orgId, 'ORDER_EARNINGS', order.id, lines, 'Job completed and paid');
    if (s.hq) {
      await this.ledger.post(tx, order.orgId, 'HQ_SHARE', order.id, [signed(Acc.commission(), -s.hq), signed(Acc.hqPayable(), s.hq)], 'HQ revenue share');
    }
    const now = new Date();
    order.earningsPostedAt = now;
    await this.state.transition(tx, order, 'PAID', { kind: 'SYSTEM' }, undefined, { earningsPostedAt: now });
    await this.invoices.issue(tx, order);
  }

  /** After an amount change on an order whose earnings are already posted: post only the differences. */
  async adjust(tx: Tx, order: OrderRow, before: Split, after: Split, refId: string): Promise<void> {
    const dt = after.total - before.total;
    await this.ledger.post(tx, order.orgId, 'ORDER_ADJUSTMENT', refId, [
      signed(Acc.vendorPayable(order.vendorMembershipId!), after.vendor - before.vendor),
      signed(Acc.commission(), after.commission - before.commission - (after.hq - before.hq)),
      signed(Acc.hqPayable(), after.hq - before.hq),
      dt < 0 ? { account: Acc.refundDue(order.id), credit: -dt } : { account: Acc.receivable(order.id), debit: dt },
    ], 'Order amount override');
    await this.invoices.adjust(tx, order);
  }

  /**
   * The visit did not happen: whatever was paid covers the fee first, the rest is owed back, and what is missing the
   * customer owes. The fee becomes income (and the vendor gets their part) only when the customer has paid it.
   */
  async closeWithFee(tx: Tx, order: OrderRow, fee: Fee): Promise<void> {
    if (order.earningsPostedAt) return;
    const covered = Math.min(order.paidPaise, fee.feePaise);
    await this.ledger.post(tx, order.orgId, 'ORDER_CLOSED', order.id, [
      { account: Acc.advance(order.id), debit: order.paidPaise },
      { account: Acc.refundDue(order.id), credit: order.paidPaise - covered },
      { account: Acc.feePending(order.id), credit: fee.feePaise },
      { account: Acc.receivable(order.id), debit: fee.feePaise - covered },
    ], order.status);
    if (!fee.feePaise) return;
    await this.setFee(tx, order, { feePaise: fee.feePaise, feeVendorPaise: fee.vendorPaise, feeStatus: 'DUE' });
    await this.syncFee(tx, order);
  }

  private async setFee(tx: Tx, order: OrderRow, set: Partial<Pick<OrderRow, 'feePaise' | 'feeVendorPaise' | 'feeHqPaise' | 'feeStatus' | 'feePaidAt'>>): Promise<void> {
    await tx.update(orders).set(set).where(eq(orders.id, order.id));
    Object.assign(order, set);
  }

  private feeLines(o: OrderRow, sign: 1 | -1): LedgerLine[] {
    return [
      signed(Acc.feePending(o.id), -sign * o.feePaise),
      signed(Acc.vendorPayable(o.vendorMembershipId ?? ''), sign * o.feeVendorPaise),
      signed(Acc.commission(), sign * (o.feePaise - o.feeVendorPaise - o.feeHqPaise)),
      signed(Acc.hqPayable(), sign * o.feeHqPaise),
    ];
  }

  /** After any money moved on a closed order: earn the fee once it is fully paid, take it back if the payment was undone. */
  async syncFee(tx: Tx, order: OrderRow): Promise<void> {
    if (order.feeStatus !== 'DUE' && order.feeStatus !== 'PAID') return;
    const open = await this.ledger.balance(tx, order.orgId, Acc.receivable(order.id));
    if (order.feeStatus === 'DUE' && open <= 0) {
      const a = await this.agreement(tx, order.orgId);
      const feeHqPaise = hqShareFor(a.model, a.pct, order.feePaise, order.feePaise - order.feeVendorPaise);
      await this.setFee(tx, order, { feeHqPaise, feeStatus: 'PAID', feePaidAt: new Date() });
      await this.ledger.post(tx, order.orgId, 'ORDER_FEE', order.id, this.feeLines(order, 1), 'Fee paid');
      await this.invoices.issueFee(tx, order);
    } else if (order.feeStatus === 'PAID' && open > 0) {
      await this.ledger.post(tx, order.orgId, 'ORDER_FEE', order.id, this.feeLines(order, -1), 'Fee payment undone');
      await this.setFee(tx, order, { feeHqPaise: 0, feeStatus: 'DUE', feePaidAt: null });
      await this.invoices.cancel(tx, order);
    }
  }

  /** Lets the customer off. The branch bears it: a vendor who already got their part keeps it. */
  async waiveFee(tx: Tx, order: OrderRow): Promise<void> {
    if (order.feeStatus === 'DUE') {
      const open = await this.ledger.balance(tx, order.orgId, Acc.receivable(order.id));
      await this.ledger.post(tx, order.orgId, 'FEE_WAIVED', order.id, [
        { account: Acc.feePending(order.id), debit: order.feePaise },
        { account: Acc.receivable(order.id), credit: open },
        { account: Acc.refundDue(order.id), credit: order.feePaise - open },
      ]);
    } else {
      await this.ledger.post(tx, order.orgId, 'FEE_WAIVED', order.id, [
        signed(Acc.refundDue(order.id), order.feePaise),
        signed(Acc.commission(), order.feeHqPaise - order.feePaise),
        signed(Acc.hqPayable(), -order.feeHqPaise),
      ]);
      await this.invoices.cancel(tx, order);
    }
    await this.setFee(tx, order, { feeStatus: 'WAIVED' });
  }

  /** A finished and paid job whose price was raised afterwards. */
  async stillOwed(tx: Tx, order: Pick<OrderRow, 'id' | 'orgId'>): Promise<number> {
    return Math.max(0, (await this.ledger.balance(tx, order.orgId, Acc.receivable(order.id))) + (await this.ledger.balance(tx, order.orgId, Acc.refundDue(order.id))));
  }

  /** What is still open on a fee. */
  async feeDue(tx: Tx, order: OrderRow): Promise<number> {
    return order.feeStatus === 'DUE' ? Math.max(0, await this.ledger.balance(tx, order.orgId, Acc.receivable(order.id))) : 0;
  }
}
