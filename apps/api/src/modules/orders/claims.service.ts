import { Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, lt } from 'drizzle-orm';
import { AuditService } from '../../core/audit.service';
import { conflict, notFound } from '../../core/errors';
import { FeaturesService } from '../../core/features.service';
import { RequestContext } from '../../core/request-context';
import { DbService, Tx } from '../../db/db.service';
import { orders, orderStatusHistory, paymentClaims } from '../../db/schema';
import { EarningsService } from './earnings.service';
import { OrdersService } from './orders.service';

type Claim = typeof paymentClaims.$inferSelect;
type By = { kind: 'CUSTOMER' | 'STAFF' | 'SYSTEM'; id: string | null };

/**
 * A vendor says "I got the money". That alone pays nothing: the customer says yes in their app, or the office after asking them.
 * No answer for a day counts as yes, because a vendor who says it owes the branch that money.
 */
@Injectable()
export class ClaimsService {
  private readonly log = new Logger('Claims');
  constructor(
    private readonly db: DbService,
    private readonly orders: OrdersService,
    private readonly earnings: EarningsService,
    private readonly features: FeaturesService,
    private readonly audit: AuditService,
  ) {}

  async byCustomer(orderId: string, yes: boolean) {
    const userId = RequestContext.current().requireUser();
    return this.db.tx(async (tx) => {
      const o = await this.orders.load(tx, orderId, true);
      if (o.customerId !== userId) throw notFound('Order');
      await this.decide(tx, o, yes, { kind: 'CUSTOMER', id: userId });
      return this.orders.view(tx, orderId, 'CUSTOMER');
    });
  }

  /** The office, after talking to the customer. */
  async byStaff(orderId: string, yes: boolean, reason: string) {
    const ctx = RequestContext.current();
    return this.db.tx(async (tx) => {
      const o = await this.orders.load(tx, orderId, true);
      ctx.assertPerm('order.create', o.orgId);
      const c = await this.decide(tx, o, yes, { kind: 'STAFF', id: ctx.requireUser() });
      await this.audit.write(tx, { orgId: o.orgId, action: yes ? 'PAYMENT_CONFIRMED' : 'PAYMENT_DENIED', entity: 'order', entityId: o.id, after: { amountPaise: c.amountPaise, method: c.method }, reason });
      return this.orders.view(tx, orderId, 'STAFF');
    });
  }

  /** Every few minutes: the ones nobody answered in time. */
  async settleOld(): Promise<void> {
    const old = await this.db.system((tx) => tx.select().from(paymentClaims).where(and(eq(paymentClaims.status, 'WAITING'), lt(paymentClaims.createdAt, new Date(Date.now() - 3600000)))).orderBy(asc(paymentClaims.createdAt)).limit(200));
    for (const c of old) {
      const hours = (await this.features.get<{ confirmHours?: number }>('CASH_PAYMENT', c.orgId)).config.confirmHours ?? 24;
      if (Date.now() - c.createdAt.getTime() < hours * 3600000) continue;
      await this.db
        .system(async (tx) => this.decide(tx, await this.orders.load(tx, c.orderId, true), true, { kind: 'SYSTEM', id: null }))
        .catch((e) => this.log.error(`claim ${c.id}: ${e.message}`));
    }
  }

  private async decide(tx: Tx, o: typeof orders.$inferSelect, yes: boolean, by: By): Promise<Claim> {
    const [c] = await tx
      .update(paymentClaims)
      .set({ status: yes ? 'CONFIRMED' : 'DENIED', decidedBy: by.id, decidedKind: by.kind, decidedAt: new Date() })
      .where(and(eq(paymentClaims.orderId, o.id), eq(paymentClaims.status, 'WAITING')))
      .returning();
    if (!c) throw conflict('ALREADY_DECIDED', 'This was already answered');
    await tx.insert(orderStatusHistory).values({
      orgId: o.orgId, orderId: o.id, fromStatus: o.status, toStatus: o.status, actorId: by.id, actorKind: by.kind,
      note: yes ? (by.kind === 'SYSTEM' ? 'Payment to the vendor: no answer from the customer, counted as paid' : 'Payment to the vendor confirmed') : 'Customer says this was not paid to the vendor',
    });
    if (yes) await this.earnings.recordPayment(tx, o, { method: c.method as 'CASH' | 'UPI_TO_VENDOR', amountPaise: c.amountPaise, recordedBy: c.claimedBy });
    return c;
  }
}
