import { Injectable } from '@nestjs/common';
import { env } from '../../config';
import { conflict } from '../../core/errors';
import { NotificationsService } from '../../core/notifications.service';
import { DbService } from '../../db/db.service';
import { orders, paymentAttempts } from '../../db/schema';
import { workDue } from './totals';
import { Razorpay } from '../../providers/razorpay';

export interface GatewayOrder {
  provider: 'RAZORPAY';
  keyId: string;
  gatewayOrderId: string;
  amountPaise: number;
  currency: 'INR';
  receipt: string;
  notes: { order_id: string };
  /** Pays several orders of one cart. */
  group: boolean;
  /** True only in development: the app shows a test-payment button instead of opening Razorpay. */
  test: boolean;
}

/**
 * Opens a payment on the org's own Razorpay account (money goes to the org, not HQ) and remembers it, because
 * Razorpay does not copy our notes from the order to the payment. PAYMENTS_MODE=live calls Razorpay, also with test keys.
 */
@Injectable()
export class PaymentsGateway {
  constructor(
    private readonly db: DbService,
    private readonly razorpay: Razorpay,
    private readonly notify: NotificationsService,
  ) {}

  /** Has this branch connected its Razorpay account? */
  async available(orgId: string): Promise<boolean> {
    return !!(await this.razorpay.account(orgId));
  }

  async createOrder(order: typeof orders.$inferSelect, amountPaise = workDue(order), groupId: string | null = null): Promise<GatewayOrder> {
    const acc = await this.razorpay.account(order.orgId);
    if (!acc) throw conflict('PAYMENT_UNAVAILABLE', 'Online payment is not possible here');
    const notes = { order_id: order.id };
    const base = { provider: 'RAZORPAY' as const, keyId: acc.keyId, amountPaise, currency: 'INR' as const, receipt: order.orderNo, notes, group: !!groupId };
    if (env.testPayments) return { ...base, gatewayOrderId: `order_test_${order.orderNo}`, test: true };
    let gatewayOrderId: string;
    try {
      gatewayOrderId = (await this.razorpay.createOrder(order.orgId, amountPaise, order.orderNo, notes)).id;
    } catch (e) {
      await this.notify.note('RAZORPAY', e);
      throw conflict('PAYMENT_UNAVAILABLE', 'The payment could not be started. Try again.');
    }
    await this.db.tx((tx) => tx.insert(paymentAttempts).values({ gatewayOrderId, orgId: order.orgId, orderId: order.id, amountPaise, groupId }), [order.orgId]);
    return { ...base, gatewayOrderId, test: false };
  }
}
