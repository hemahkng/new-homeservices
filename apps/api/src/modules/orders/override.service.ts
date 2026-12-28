import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { DbService, Tx } from '../../db/db.service';
import { orderItems, orderOverrides, orders, users } from '../../db/schema';
import { RequestContext } from '../../core/request-context';
import { FeaturesService } from '../../core/features.service';
import { AuditService } from '../../core/audit.service';
import { NotificationsService } from '../../core/notifications.service';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import { OrdersService } from './orders.service';
import { EarningsService } from './earnings.service';
import { computeTotals, Funder } from './totals';

export type OverrideChange =
  | { action: 'SET_PRICE'; itemId: string; unitPricePaise: number }
  | { action: 'SET_QTY'; itemId: string; qty: number }
  | { action: 'REMOVE_ITEM'; itemId: string }
  | { action: 'ORDER_DISCOUNT'; discountPaise: number }
  | { action: 'SET_COMMISSION'; itemId: string; commissionPct: number };

export interface OverrideRequest {
  changes: OverrideChange[];
  reasonCode: 'PRICE_CORRECTION' | 'GOODWILL' | 'EXTRA_WORK_AGREED' | 'DISPUTE_SETTLEMENT' | 'FEE_WAIVER' | 'OTHER';
  note: string;
  fundedBy: Funder;
}

interface OverrideLimits {
  maxPctPerOrder?: number;
  maxPaisePerOrder?: number;
  maxPaisePerMonth?: number;
}

type ItemRow = typeof orderItems.$inferSelect;
type OrderRow = typeof orders.$inferSelect;

/**
 * Order amount override. HQ: any order, any amount. Org admin: within HQ's limits for the org, otherwise HQ approves.
 * Executives can only request; the org admin approves. Every override keeps before/after snapshots and is audited.
 */
@Injectable()
export class OverrideService {
  constructor(
    private readonly db: DbService,
    private readonly orders: OrdersService,
    private readonly earnings: EarningsService,
    private readonly features: FeaturesService,
    private readonly audit: AuditService,
    private readonly notify: NotificationsService,
  ) {}

  async request(orderId: string, req: OverrideRequest) {
    const ctx = RequestContext.current();
    if (!req.note?.trim()) throw badRequest('NOTE_REQUIRED', 'Write a note explaining the change');
    return this.db.tx(async (tx) => {
      const order = await this.orders.load(tx, orderId, true);
      if (['CANCELLED', 'NO_SHOW'].includes(order.status)) throw conflict('CANNOT_OVERRIDE', 'Cancelled orders cannot be changed');
      const feature = await this.features.get<OverrideLimits>('ORDER_OVERRIDE', order.orgId);
      const isHq = ctx.hasHqPerm('order.override');
      if (!isHq && !feature.enabled) throw forbidden('FEATURE_OFF', 'Order override is switched off for this branch');
      if (req.changes.some((c) => c.action === 'SET_COMMISSION') && !ctx.hasHqPerm('order.override.commission')) {
        throw forbidden('HQ_ONLY', 'Only HQ can change the commission of an order');
      }

      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
      const before = this.snapshot(order, items);
      const preview = this.applyChanges(order, items, req.changes, req.fundedBy);

      let status: 'APPLIED' | 'PENDING_APPROVAL';
      if (isHq) status = 'APPLIED';
      else if (ctx.hasPerm('order.override', order.orgId)) {
        status = (await this.withinLimits(tx, order, before.totalPaise, preview.totals.totalPaise, feature.config)) ? 'APPLIED' : 'PENDING_APPROVAL';
      } else if (ctx.hasPerm('order.override.request', order.orgId)) status = 'PENDING_APPROVAL';
      else throw forbidden('FORBIDDEN', 'You cannot change order amounts');

      const [ov] = await tx
        .insert(orderOverrides)
        .values({
          orgId: order.orgId,
          orderId,
          status,
          changes: req.changes,
          before,
          after: status === 'APPLIED' ? { totalPaise: preview.totals.totalPaise } : null,
          reasonCode: req.reasonCode,
          note: req.note,
          fundedBy: req.fundedBy,
          requestedBy: ctx.userId!,
          approvedBy: status === 'APPLIED' ? ctx.userId : null,
          decidedAt: status === 'APPLIED' ? new Date() : null,
        })
        .returning();
      if (status === 'APPLIED') await this.apply(tx, order, items, ov.id, req);
      return { overrideId: ov.id, status, oldTotalPaise: before.totalPaise, newTotalPaise: preview.totals.totalPaise };
    });
  }

  /** Org admin approves an executive's request (within limits); HQ approves anything. */
  async decide(overrideId: string, approve: boolean, note?: string) {
    const ctx = RequestContext.current();
    return this.db.tx(async (tx) => {
      const [ov] = await tx.select().from(orderOverrides).where(eq(orderOverrides.id, overrideId));
      if (!ov) throw notFound('Override request');
      if (ov.status !== 'PENDING_APPROVAL') throw conflict('ALREADY_DECIDED', 'This request was already decided');
      const order = await this.orders.load(tx, ov.orderId, true);
      const isHq = ctx.hasHqPerm('order.override.approve');
      if (!isHq) ctx.assertPerm('order.override.approve', order.orgId);
      if (!approve) {
        await tx.update(orderOverrides).set({ status: 'REJECTED', approvedBy: ctx.userId, decidedAt: new Date() }).where(eq(orderOverrides.id, ov.id));
        await this.audit.write(tx, { orgId: order.orgId, action: 'ORDER_OVERRIDE_REJECTED', entity: 'order', entityId: order.id, reason: note ?? null });
        return { overrideId, status: 'REJECTED' };
      }
      const req: OverrideRequest = { changes: ov.changes as OverrideChange[], reasonCode: ov.reasonCode as OverrideRequest['reasonCode'], note: ov.note, fundedBy: ov.fundedBy as Funder };
      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
      const preview = this.applyChanges(order, items, req.changes, req.fundedBy);
      if (!isHq) {
        const feature = await this.features.get<OverrideLimits>('ORDER_OVERRIDE', order.orgId);
        if (!(await this.withinLimits(tx, order, order.totalPaise, preview.totals.totalPaise, feature.config))) {
          throw forbidden('NEEDS_HQ', 'This change is above your limit; HQ must approve it');
        }
      }
      await tx
        .update(orderOverrides)
        .set({ status: 'APPLIED', approvedBy: ctx.userId, decidedAt: new Date(), after: { totalPaise: preview.totals.totalPaise } })
        .where(eq(orderOverrides.id, ov.id));
      await this.apply(tx, order, items, ov.id, req);
      return { overrideId, status: 'APPLIED', newTotalPaise: preview.totals.totalPaise };
    });
  }

  /** Requests and past changes, with what the order would cost if a waiting request were approved. */
  async list(status?: string, orderId?: string) {
    return this.db.tx(async (tx) => {
      const rows = await tx
        .select({ ov: orderOverrides, o: orders, who: users.name })
        .from(orderOverrides)
        .innerJoin(orders, eq(orders.id, orderOverrides.orderId))
        .leftJoin(users, eq(users.id, orderOverrides.requestedBy))
        .where(and(status ? eq(orderOverrides.status, status) : undefined, orderId ? eq(orderOverrides.orderId, orderId) : undefined))
        .orderBy(desc(orderOverrides.createdAt))
        .limit(100);
      return Promise.all(
        rows.map(async ({ ov, o, who }) => {
          const waiting = ov.status === 'PENDING_APPROVAL';
          const items = waiting ? await tx.select().from(orderItems).where(eq(orderItems.orderId, o.id)) : [];
          return {
            id: ov.id,
            orderId: o.id,
            orderNo: o.orderNo,
            orgId: o.orgId,
            status: ov.status,
            oldTotalPaise: waiting ? o.totalPaise : (ov.before as { totalPaise: number }).totalPaise,
            newTotalPaise: waiting ? this.applyChanges(o, items, ov.changes as OverrideChange[], ov.fundedBy as Funder).totals.totalPaise : ((ov.after as { totalPaise: number } | null)?.totalPaise ?? null),
            reasonCode: ov.reasonCode,
            note: ov.note,
            fundedBy: ov.fundedBy,
            requestedBy: who,
            createdAt: ov.createdAt,
          };
        }),
      );
    });
  }

  private snapshot(order: OrderRow, items: ItemRow[]) {
    return {
      totalPaise: order.totalPaise,
      commissionPaise: order.commissionPaise,
      discountPaise: order.discountPaise,
      items: items.map((i) => ({ id: i.id, qty: i.qty, unitPricePaise: i.unitPricePaise, commissionPct: i.commissionPct, removed: i.removed })),
    };
  }

  /** Pure: what the order looks like after the changes. */
  applyChanges(order: OrderRow, items: ItemRow[], changes: OverrideChange[], fundedBy: Funder) {
    const next = items.map((i) => ({ ...i }));
    let discount = order.discountPaise;
    for (const c of changes) {
      if (c.action === 'ORDER_DISCOUNT') {
        if (!Number.isInteger(c.discountPaise) || c.discountPaise < 0) throw badRequest('INVALID_AMOUNT', 'Discount must be zero or more');
        discount = c.discountPaise;
        continue;
      }
      const it = next.find((i) => i.id === c.itemId);
      if (!it) throw badRequest('ITEM_NOT_IN_ORDER', 'Item is not part of this order');
      if (c.action === 'SET_PRICE') {
        if (!Number.isInteger(c.unitPricePaise) || c.unitPricePaise < 0) throw badRequest('INVALID_AMOUNT', 'Price must be zero or more');
        it.unitPricePaise = c.unitPricePaise;
      } else if (c.action === 'SET_QTY') {
        if (!Number.isInteger(c.qty) || c.qty < 1) throw badRequest('INVALID_QTY', 'Quantity must be at least 1');
        it.qty = c.qty;
      } else if (c.action === 'REMOVE_ITEM') it.removed = true;
      else if (c.action === 'SET_COMMISSION') {
        if (c.commissionPct < 0 || c.commissionPct > 100) throw badRequest('INVALID_PCT', 'Commission must be 0–100%');
        it.commissionPct = String(c.commissionPct);
      }
    }
    const totals = computeTotals(
      next.map((i) => ({ qty: i.qty, unitPricePaise: i.unitPricePaise, commissionPct: Number(i.commissionPct), isExtra: i.isExtra, approved: !!i.approvedAt, removed: i.removed })),
      discount,
      fundedBy,
      order.visitPayPaise,
    );
    return { items: next, totals, discount };
  }

  private async withinLimits(tx: Tx, order: OrderRow, oldTotal: number, newTotal: number, limits: OverrideLimits): Promise<boolean> {
    // Earlier changes of the branch on this order count too: many small ones are one big one
    const [past] = await tx
      .select({ moved: sql<string>`coalesce(sum(abs((${orderOverrides.after}->>'totalPaise')::int - (${orderOverrides.before}->>'totalPaise')::int)), 0)` })
      .from(orderOverrides)
      .where(and(eq(orderOverrides.orderId, order.id), eq(orderOverrides.status, 'APPLIED')));
    const now = Math.abs(newTotal - oldTotal);
    const delta = now + Number(past.moved);
    if (limits.maxPaisePerOrder !== undefined && delta > limits.maxPaisePerOrder) return false;
    if (limits.maxPctPerOrder !== undefined && oldTotal > 0 && (delta / oldTotal) * 100 > limits.maxPctPerOrder) return false;
    if (limits.maxPaisePerMonth !== undefined) {
      const monthStart = new Date();
      monthStart.setUTCDate(1);
      monthStart.setUTCHours(0, 0, 0, 0);
      const [r] = await tx
        .select({ used: sql<string>`coalesce(sum(abs((${orderOverrides.after}->>'totalPaise')::int - (${orderOverrides.before}->>'totalPaise')::int)), 0)` })
        .from(orderOverrides)
        .where(and(eq(orderOverrides.approvedBy, RequestContext.current().userId!), eq(orderOverrides.status, 'APPLIED'), gte(orderOverrides.decidedAt, monthStart)));
      if (Number(r.used) + now > limits.maxPaisePerMonth) return false;
    }
    return true;
  }

  private async apply(tx: Tx, order: OrderRow, items: ItemRow[], overrideId: string, req: OverrideRequest): Promise<void> {
    const beforeSplit = await this.earnings.split(tx, order);
    const preview = this.applyChanges(order, items, req.changes, req.fundedBy);
    for (const it of preview.items) {
      const old = items.find((i) => i.id === it.id)!;
      if (old.qty !== it.qty || old.unitPricePaise !== it.unitPricePaise || old.removed !== it.removed || old.commissionPct !== it.commissionPct) {
        await tx.update(orderItems).set({ qty: it.qty, unitPricePaise: it.unitPricePaise, removed: it.removed, commissionPct: it.commissionPct }).where(eq(orderItems.id, it.id));
      }
    }
    const t = preview.totals;
    await tx
      .update(orders)
      .set({ subtotalPaise: t.subtotalPaise, discountPaise: t.discountPaise, discountFundedBy: req.fundedBy, totalPaise: t.totalPaise, commissionPaise: t.commissionPaise, updatedAt: new Date() })
      .where(eq(orders.id, order.id));
    const beforeOrder = { ...order };
    Object.assign(order, { subtotalPaise: t.subtotalPaise, discountPaise: t.discountPaise, discountFundedBy: req.fundedBy, totalPaise: t.totalPaise, commissionPaise: t.commissionPaise });

    if (order.earningsPostedAt) {
      // Earnings already in the ledger: post only the differences (refund due or customer receivable).
      await this.earnings.adjust(tx, order, beforeSplit, await this.earnings.split(tx, order), overrideId);
    } else if (order.status === 'COMPLETED' && order.paidPaise >= order.totalPaise) {
      // Amount lowered to what was already collected: the job is now fully paid.
      await this.earnings.recognise(tx, order);
    }

    await this.audit.write(tx, {
      orgId: order.orgId,
      action: 'ORDER_OVERRIDDEN',
      entity: 'order',
      entityId: order.id,
      before: { totalPaise: beforeOrder.totalPaise, commissionPaise: beforeOrder.commissionPaise },
      after: { totalPaise: t.totalPaise, commissionPaise: t.commissionPaise, changes: req.changes, fundedBy: req.fundedBy },
      reason: `${req.reasonCode}: ${req.note}`,
    });
    await this.notify.send({
      to: order.customerId,
      key: 'order.amount_changed',
      lang: order.customerLang,
      channels: ['PUSH', 'SMS'],
      data: { orderId: order.id, orderNo: order.orderNo, amountPaise: t.totalPaise },
    });
  }
}
