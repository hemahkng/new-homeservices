import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { env } from '../config';
import { decrypt } from '../core/crypto';
import { DbService } from '../db/db.service';
import { orgPaymentAccounts } from '../db/schema';
import { callProvider } from './http';

export interface RzpPayment {
  id: string;
  order_id: string | null;
  amount: number;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  notes?: { order_id?: string };
}

/** Razorpay on the branch's own account: customers pay the branch, refunds leave the branch. */
@Injectable()
export class Razorpay {
  constructor(private readonly db: DbService) {}

  async account(orgId: string) {
    const [acc] = await this.db.tx((tx) => tx.select().from(orgPaymentAccounts).where(eq(orgPaymentAccounts.orgId, orgId)), [orgId]);
    return acc ? { keyId: acc.keyId, secret: decrypt(acc.keySecretEnc), webhookSecret: decrypt(acc.webhookSecretEnc) } : null;
  }

  createOrder(orgId: string, amountPaise: number, receipt: string, notes: Record<string, string>): Promise<{ id: string }> {
    return this.call(orgId, 'POST', 'orders', { amount: amountPaise, currency: 'INR', receipt, notes });
  }
  payment(orgId: string, id: string): Promise<RzpPayment> {
    return this.call(orgId, 'GET', `payments/${encodeURIComponent(id)}`);
  }
  async paymentsOf(orgId: string, gatewayOrderId: string): Promise<RzpPayment[]> {
    return (await this.call(orgId, 'GET', `orders/${encodeURIComponent(gatewayOrderId)}/payments`)).items ?? [];
  }
  capture(orgId: string, id: string, amountPaise: number): Promise<RzpPayment> {
    return this.call(orgId, 'POST', `payments/${encodeURIComponent(id)}/capture`, { amount: amountPaise, currency: 'INR' });
  }
  /** The transfer id is the idempotency key: asking again after a lost answer never refunds twice. */
  refund(orgId: string, paymentId: string, amountPaise: number, transferId: string): Promise<{ id: string; status: string }> {
    return this.call(orgId, 'POST', `payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, notes: { transfer_id: transferId } }, { 'X-Refund-Idempotency': transferId });
  }

  private async call(orgId: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
    const acc = await this.account(orgId);
    if (!acc) throw new Error(`Org ${orgId} has no payment account`);
    return callProvider('RAZORPAY', `${env.providers.razorpayUrl}/v1/${path}`, {
      method,
      headers: { authorization: `Basic ${Buffer.from(`${acc.keyId}:${acc.secret}`).toString('base64')}`, 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, 15000);
  }
}
