import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { Actor, canTransition, OrderStatus } from '@hs/shared';
import { Tx } from '../../db/db.service';
import { orders, orderStatusHistory } from '../../db/schema';
import { conflict } from '../../core/errors';

export interface StatefulOrder {
  id: string;
  orgId: string;
  status: string;
}

/** The only place an order's status changes. Uses a compare-and-set so two parallel changes cannot both win. */
@Injectable()
export class OrderStateService {
  async transition(tx: Tx, order: StatefulOrder, to: OrderStatus, actor: { kind: Actor; id?: string | null }, note?: string, extra: Partial<typeof orders.$inferInsert> = {}): Promise<void> {
    const from = order.status as OrderStatus;
    if (!canTransition(from, to, actor.kind)) {
      throw conflict('INVALID_TRANSITION', `Order cannot move from ${from} to ${to}`, { from, to });
    }
    const updated = await tx
      .update(orders)
      .set({ ...extra, status: to, updatedAt: new Date() })
      .where(and(eq(orders.id, order.id), eq(orders.status, from)))
      .returning({ id: orders.id });
    if (!updated.length) throw conflict('ORDER_CHANGED', 'The order was just changed. Refresh and try again.');
    await tx.insert(orderStatusHistory).values({
      orgId: order.orgId,
      orderId: order.id,
      fromStatus: from,
      toStatus: to,
      actorId: actor.id ?? null,
      actorKind: actor.kind,
      note: note ?? null,
    });
    order.status = to;
  }
}
