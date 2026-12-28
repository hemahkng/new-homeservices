import { Injectable, UnauthorizedException } from '@nestjs/common';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import { DbService } from '../../db/db.service';
import { orders, orgs, paymentAttempts, paymentClaims, payments } from '../../db/schema';
import { hmacSha256Hex, safeEqual } from '../../core/crypto';
import { conflict, notFound } from '../../core/errors';
import { NotificationsService } from '../../core/notifications.service';
import { RequestContext } from '../../core/request-context';
import { env } from '../../config';
import { ProviderError } from '../../providers/http';
import { Razorpay, RzpPayment } from '../../providers/razorpay';
import { MoneyService } from '../admin/money.service';
import { OrdersService } from './orders.service';
import { EarningsService } from './earnings.service';
import { AssignmentService } from './assignment.service';
import { workDue } from './totals';
import { PaymentsGateway } from './payments.gateway';

type OrderRow = typeof orders.$inferSelect;
interface PaidWord { paymentId: string; gatewayOrderId: string; signature: string }
interface RazorpayEvent {
  event: string;
  payload: { payment?: { entity: RzpPayment }; refund?: { entity: { id: string; notes?: { transfer_id?: string } } } };
}

/**
 * Money that comes in through Razorpay. Three ways lead to the same place, so a lost one does no harm: the webhook of
 * the org (/payments/webhook/:orgCode, signed with its own secret), the app right after paying, and a look before a new payment.
 * The gateway payment id is unique, so the same payment is counted once.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: DbService,
    private readonly orders: OrdersService,
    private readonly earnings: EarningsService,
    private readonly assignment: AssignmentService,
    private readonly razorpay: Razorpay,
    private readonly gateway: PaymentsGateway,
    private readonly money: MoneyService,
    private readonly notify: NotificationsService,
  ) {}

  async webhook(orgCode: string, rawBody: Buffer, signature: string | undefined) {
    const [org] = await this.db.system((tx) => tx.select().from(orgs).where(eq(orgs.code, orgCode)));
    if (!org) throw notFound('Org');
    const acc = await this.razorpay.account(org.id);
    const expected = acc ? hmacSha256Hex(acc.webhookSecret, rawBody) : '';
    if (!signature || !acc || !safeEqual(expected, signature)) {
      throw new UnauthorizedException({ code: 'BAD_SIGNATURE', message: 'Invalid webhook signature', messageKey: 'errors.generic' });
    }
    const evt = JSON.parse(rawBody.toString('utf8')) as RazorpayEvent;
    const refund = evt.payload.refund?.entity;
    if (refund?.notes?.transfer_id && ['refund.processed', 'refund.failed'].includes(evt.event)) {
      await this.money.refundReport(org.id, refund.notes.transfer_id, refund.id, evt.event === 'refund.processed');
      return { ok: true };
    }
    const p = evt.payload.payment?.entity;
    if (!p || !['payment.captured', 'payment.authorized'].includes(evt.event)) return { ignored: true };
    return (await this.accept(org.id, p)) ?? { ignored: true };
  }

  /** The app says the customer has paid. Believed only after the signature fits and Razorpay itself confirms the payment. */
  async verify(orderId: string, v: PaidWord) {
    return this.check(await this.mine(orderId), v);
  }

  private async check(order: OrderRow, v: PaidWord) {
    const acc = await this.razorpay.account(order.orgId);
    const [attempt] = await this.attempts(order);
    if (!acc || !attempt || !safeEqual(hmacSha256Hex(acc.secret, Buffer.from(`${v.gatewayOrderId}|${v.paymentId}`)), v.signature)) {
      throw new UnauthorizedException({ code: 'BAD_SIGNATURE', message: 'Invalid payment signature', messageKey: 'errors.generic' });
    }
    try {
      await this.accept(order.orgId, await this.razorpay.payment(order.orgId, v.paymentId));
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      await this.notify.note('RAZORPAY', e); // the webhook will still bring it
    }
    return { ok: true };
  }

  /** Starts a payment, after making sure an earlier one did not already go through unseen. */
  async pay(orderId: string) {
    return this.open(await this.mine(orderId));
  }

  private async open(order: OrderRow) {
    if (!env.testPayments) {
      for (const a of await this.attempts(order)) {
        const paid = await this.razorpay.paymentsOf(order.orgId, a.gatewayOrderId).catch(async (e) => (await this.notify.note('RAZORPAY', e), []));
        for (const p of paid) await this.accept(order.orgId, p);
      }
      order = await this.db.tx((tx) => this.orders.load(tx, order.id), [order.orgId]);
    }
    const due = await this.orders.dueNow(order);
    if (due <= 0) throw conflict('NOTHING_TO_PAY', 'There is nothing to pay on this order now');
    return this.gateway.createOrder(order, due);
  }

  /* ───────────── paying by link ───────────── */

  /** Whoever has the link can only see the amount and pay it, so it needs no login. It cannot be made up without our key. */
  private token(orderId: string): string {
    const id = Buffer.from(orderId.replace(/-/g, ''), 'hex').toString('base64url');
    return `${id}.${hmacSha256Hex(env.jwtSecret, Buffer.from(`pay:${orderId}`)).slice(0, 24)}`;
  }

  private async byToken(token: string): Promise<OrderRow> {
    const h = Buffer.from(token.split('.')[0], 'base64url').toString('hex');
    const id = h.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    if (h.length !== 32 || !safeEqual(this.token(id), token)) throw notFound('Payment');
    return this.db.system((tx) => this.orders.load(tx, id));
  }

  async link(orderId: string) {
    const o = await this.db.tx((tx) => this.orders.load(tx, orderId));
    if (!(await this.gateway.available(o.orgId))) throw conflict('PAYMENT_UNAVAILABLE', 'Online payment is not possible here');
    const amountPaise = await this.orders.dueNow(o);
    if (amountPaise <= 0) throw conflict('NOTHING_TO_PAY', 'There is nothing to pay on this order now');
    return { url: `${env.customerUrl}/pay/${this.token(o.id)}`, amountPaise };
  }

  async staffLink(orderId: string, send: boolean) {
    const o = await this.db.tx((tx) => this.orders.load(tx, orderId));
    RequestContext.current().assertPerm('order.create', o.orgId);
    const l = await this.link(orderId);
    if (send) await this.notify.send({ to: o.customerId, key: 'order.pay_link', lang: o.customerLang, channels: ['PUSH', 'SMS'], data: { orderId: o.id, orderNo: o.orderNo, amountPaise: l.amountPaise, link: l.url } });
    return l;
  }

  async linkInfo(token: string) {
    const o = await this.byToken(token);
    const [org] = await this.db.system((tx) => tx.select({ name: orgs.name }).from(orgs).where(eq(orgs.id, o.orgId)));
    return { orderNo: o.orderNo, branch: org.name, amountPaise: await this.orders.dueNow(o), paidPaise: o.paidPaise };
  }

  async linkPay(token: string) {
    return this.open(await this.byToken(token));
  }

  async linkVerify(token: string, v: PaidWord) {
    return this.check(await this.byToken(token), v);
  }

  async linkTestPay(token: string) {
    return this.test(await this.byToken(token));
  }

  private async mine(orderId: string) {
    const order = await this.db.tx((tx) => this.orders.load(tx, orderId));
    if (order.customerId !== RequestContext.current().requireUser()) throw notFound('Order');
    return order;
  }

  private attempts(order: { id: string; orgId: string; groupId: string | null }) {
    return this.db.tx((tx) => tx.select().from(paymentAttempts).where(order.groupId ? or(eq(paymentAttempts.orderId, order.id), eq(paymentAttempts.groupId, order.groupId)) : eq(paymentAttempts.orderId, order.id)).orderBy(desc(paymentAttempts.createdAt)).limit(5), [order.orgId]);
  }

  /** Counts a payment for the booking it was opened for. A payment only held by the bank is captured first. */
  private async accept(orgId: string, p: RzpPayment) {
    const [a] = p.order_id ? await this.db.tx((tx) => tx.select().from(paymentAttempts).where(eq(paymentAttempts.gatewayOrderId, p.order_id!)), [orgId]) : [];
    const orderId = a?.orderId ?? p.notes?.order_id;
    if (!orderId) return null;
    if (p.status === 'authorized') {
      try {
        p = await this.razorpay.capture(orgId, p.id, p.amount);
      } catch (e) {
        await this.notify.note('RAZORPAY', e); // often: already captured; then payment.captured follows
        return null;
      }
    }
    if (p.status !== 'captured') return null;
    return this.capture(orgId, orderId, p.id, p.amount, a?.groupId);
  }

  /** Development only: behaves exactly like a successful gateway payment for the amount due. */
  async testPay(orderId: string, wholeCart = false) {
    if (!env.testPayments) throw notFound('Route');
    const order = await this.mine(orderId);
    if (wholeCart && order.groupId) {
      const all = await this.db.tx((tx) => tx.select().from(orders).where(eq(orders.groupId, order.groupId!)));
      return this.capture(order.orgId, orderId, `pay_dev_cart_${order.groupId}`, all.reduce((a, o) => a + workDue(o), 0), order.groupId);
    }
    return this.test(order);
  }

  private async test(order: OrderRow) {
    if (!env.testPayments) throw notFound('Route');
    const due = await this.orders.dueNow(order);
    if (due <= 0) throw conflict('NOTHING_TO_PAY', 'There is nothing to pay on this order now');
    return this.capture(order.orgId, order.id, `pay_dev_${order.id}_${order.paidPaise}`, due);
  }

  private async capture(orgId: string, orderId: string, gatewayPaymentId: string, amountPaise: number, groupId?: string | null) {
    const result = await this.db.tx(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${gatewayPaymentId}))`); // webhook and app may arrive together
      const [dup] = await tx.select().from(payments).where(eq(payments.gatewayPaymentId, gatewayPaymentId));
      if (dup) return { duplicate: true, booked: [] as string[] };
      // Locked in one order, so that two payments for the same cart wait for each other instead of blocking each other
      const all = await tx.select().from(orders).where(groupId ? or(eq(orders.id, orderId), eq(orders.groupId, groupId)) : eq(orders.id, orderId)).orderBy(orders.orderNo).for('update');
      const list = [...all.filter((o) => o.id === orderId), ...all.filter((o) => o.id !== orderId)];
      if (!list.length) throw notFound('Order');
      // Each order gets what is due on it; anything left over stays on the first, where it shows as money to give back
      const share = list.map((o) => Math.min(workDue(o), o.id === orderId ? amountPaise : Infinity));
      let left = amountPaise;
      for (let n = 0; n < list.length; n++) left -= share[n] = Math.min(share[n], left);
      share[0] += left;
      const booked: string[] = [];
      for (const [n, o] of list.entries()) {
        if (share[n] && (await this.earnings.recordPayment(tx, o, { method: 'ONLINE', amountPaise: share[n], gatewayPaymentId })).becameBooked) booked.push(o.id);
        // Paid online while the vendor's "got cash" was still waiting for the customer: that question is over
        if (share[n] && !workDue(o)) await tx.update(paymentClaims).set({ status: 'REPLACED', decidedKind: 'SYSTEM', decidedAt: new Date() }).where(and(eq(paymentClaims.orderId, o.id), eq(paymentClaims.status, 'WAITING')));
      }
      return { duplicate: false, booked };
    }, [orgId]);

    for (const id of result.booked) await this.assignment.start(id);
    return { ok: true, duplicate: result.duplicate };
  }
}
