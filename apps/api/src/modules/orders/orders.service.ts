import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, ilike, inArray, lt, ne, or, sql, isNull } from 'drizzle-orm';
import { ACTIVE_JOB_STATUSES, areaOnly, BLOCKING_STATUSES, AddressSnapshot, OrderStatus } from '@hs/shared';
import { alias } from 'drizzle-orm/pg-core';
import { DbService, Tx } from '../../db/db.service';
import {
  orderAssignments,
  addresses,
  orderItems,
  orderPhotos,
  orders,
  orderStatusHistory,
  orgCounters,
  orgs,
  quotes,
  QuoteLine,
  users,
  vendorDocuments,
  vendorMemberships,
  vendors,
} from '../../db/schema';
import { RequestContext } from '../../core/request-context';
import { FilesService } from '../../core/files.service';
import { RedisService } from '../../core/redis.service';
import { FeaturesService } from '../../core/features.service';
import { NotificationsService } from '../../core/notifications.service';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import { istParts, istToUtc } from '../../core/geo';
import { randomDigits } from '../../core/crypto';
import { env } from '../../config';
import { LocationsService } from '../locations/locations.service';
import { PriceItem, PricingService } from '../pricing/pricing.service';
import { AssignmentService } from './assignment.service';
import { OrderStateService } from './order-state.service';
import { AftercareService } from './aftercare.service';
import { CallsService } from './calls.service';
import { ChatService } from './chat.service';
import { claimOf } from './claim-view';
import { EarningsService } from './earnings.service';
import { cancelFee, CancelFeeConfig, Fee, NO_FEE } from './fees';
import { InvoicesService } from './invoices.service';
import { AuditService } from '../../core/audit.service';
import { CouponsService } from './coupons.service';
import { Part, PlannerService } from './planner.service';
import { computeTotals, Funder, stageTotal, workDue } from './totals';
import { PaymentsGateway } from './payments.gateway';

type OrderRow = typeof orders.$inferSelect;
export type Audience = 'CUSTOMER' | 'VENDOR' | 'STAFF';

export interface CreateOrderInput {
  orgId: string;
  customerId: string;
  address: typeof addresses.$inferSelect;
  lines: QuoteLine[];
  slotStart: Date;
  paymentMode: 'ONLINE_PREPAID' | 'PAY_AFTER';
  channel: 'APP' | 'PHONE' | 'MISSED_CALL' | 'WHATSAPP' | 'AGENT' | 'WARRANTY';
  createdBy?: string | null;
  customerLang: string;
  couponId?: string | null;
  discountPaise?: number;
}

const MOVABLE: OrderStatus[] = ['BOOKED', 'ESCALATED', 'ASSIGNED'];
const CANCELLABLE: OrderStatus[] = ['PENDING_PAYMENT', 'BOOKED', 'ESCALATED', 'ASSIGNED', 'ON_THE_WAY'];

@Injectable()
export class OrdersService {
  constructor(
    private readonly db: DbService,
    private readonly locations: LocationsService,
    private readonly pricing: PricingService,
    private readonly features: FeaturesService,
    private readonly assignment: AssignmentService,
    private readonly state: OrderStateService,
    private readonly earnings: EarningsService,
    private readonly notify: NotificationsService,
    private readonly gateway: PaymentsGateway,
    private readonly redis: RedisService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
    private readonly aftercare: AftercareService,
    private readonly calls: CallsService,
    private readonly chat: ChatService,
    private readonly planner: PlannerService,
    private readonly coupons: CouponsService,
  ) {}

  /* ───────────── quote and slots ───────────── */

  /** Server-side price for the cart at this address. Checkout must use the returned quoteId. */
  async quote(addressId: string, items: PriceItem[], slotStart?: string, couponCode?: string) {
    const userId = RequestContext.current().requireUser();
    const address = await this.db.system((tx) => this.locations.addressForUser(tx, addressId, userId));
    const where = await this.locations.resolve(address.lat, address.lng, address.pincode);
    if (!where.served || !where.orgId) throw conflict('NOT_SERVED', 'We do not serve this address yet');
    return this.db.tx(async (tx) => {
      const lines = await this.pricing.priceLines(tx, where.orgId!, items);
      const subtotal = lines.reduce((s, l) => s + l.linePaise, 0);
      const coupon = couponCode ? await this.coupons.check(tx, couponCode, { orgId: where.orgId!, userId, subtotalPaise: subtotal }) : null;
      const discount = coupon?.discountPaise ?? 0;
      const total = subtotal - discount;
      const parts = slotStart ? await this.planner.plan(tx, { orgId: where.orgId!, lines, slotStart: new Date(slotStart), lat: address.lat, lng: address.lng }) : [];
      const [q] = await tx
        .insert(quotes)
        .values({ orgId: where.orgId!, userId, lines, totalPaise: total, couponId: coupon?.couponId ?? null, discountPaise: discount, expiresAt: new Date(Date.now() + env.quoteTtlMinutes * 60000) })
        .returning();
      const offs = CouponsService.spread(discount, parts.map((p) => p.lines.reduce((a, l) => a + l.linePaise, 0)));
      return {
        quoteId: q.id,
        orgId: q.orgId,
        expiresAt: q.expiresAt,
        lines: lines.map((l) => ({ variantId: l.variantId, qty: l.qty, unitPricePaise: l.unitPricePaise, linePaise: l.linePaise, taxPaise: l.taxPaise, name: l.name })),
        subtotalPaise: subtotal,
        discountPaise: discount,
        coupon: coupon?.code ?? null,
        taxIncludedPaise: Math.round(lines.reduce((s, l) => s + l.taxPaise, 0) * (subtotal ? total / subtotal : 1)),
        totalPaise: total,
        /** How the work will be done at the chosen time: one entry per vendor. */
        parts: parts.map((p, n) => {
          const totalPaise = p.lines.reduce((a, l) => a + l.linePaise, 0) - offs[n];
          return { variantIds: p.lines.map((l) => l.variantId), slotStart: p.slotStart, slotEnd: p.slotEnd, days: p.days, totalPaise, stages: p.stages?.map((pct, n) => ({ pct, amountPaise: stageTotal({ totalPaise, stages: p.stages }, n + 1) - stageTotal({ totalPaise, stages: p.stages }, n) })) ?? null };
        }),
      };
    }, [where.orgId]);
  }

  /** Bookable times for a date: shown only if vendors for the whole cart are free. */
  async slots(addressId: string, q: { serviceIds?: string; items?: string }, ymd: string) {
    const userId = RequestContext.current().requireUser();
    const address = await this.db.system((tx) => this.locations.addressForUser(tx, addressId, userId));
    const where = await this.locations.resolve(address.lat, address.lng, address.pincode);
    if (!where.served || !where.orgId) throw conflict('NOT_SERVED', 'We do not serve this address yet');
    return this.db.tx((tx) => this.freeTimes(tx, where.orgId!, address, q, ymd), [where.orgId]).then((l) => l.map(({ vendors, ...x }) => ({ ...x, available: vendors > 0 })));
  }

  /** Shared by the customer app and the phone-booking screen. Without quantities every work counts as one visit. */
  async freeTimes(tx: Tx, orgId: string, at: { lat: number; lng: number }, q: { serviceIds?: string; items?: string }, ymd: string) {
    if (!q.items && !q.serviceIds) throw badRequest('VALIDATION', 'Choose the work first');
    const lines = q.items ? await this.planner.lines(tx, orgId, q.items) : null;
    const out: { start: Date; end: Date; vendors: number; days: number; parts: number }[] = [];
    for (let h = 8; h + env.slotHours <= 20; h += env.slotHours) {
      const start = istToUtc(ymd, h);
      let end = new Date(start.getTime() + env.slotHours * 3600000);
      let vendors = 0;
      let days = 0;
      let parts = 1;
      if (lines) {
        const plan = await this.planner.tryPlan(tx, { orgId, lines, slotStart: start, lat: at.lat, lng: at.lng });
        if (plan) {
          vendors = plan.reduce((a, p) => Math.min(a, p.candidates.length), Infinity);
          end = plan.reduce((a, p) => (p.slotEnd > a ? p.slotEnd : a), plan[0].slotEnd);
          days = Math.max(...plan.map((p) => p.days));
          parts = plan.length;
        }
      } else if (start.getTime() > Date.now() + 30 * 60000) {
        vendors = (await this.assignment.eligible(tx, { orgId, serviceIds: q.serviceIds!.split(','), slotStart: start, slotEnd: end, lat: at.lat, lng: at.lng })).length;
      }
      out.push({ start, end, vendors, days, parts });
    }
    return out;
  }

  /* ───────────── checkout ───────────── */

  async checkout(input: { quoteId: string; addressId: string; slotStart: string; paymentMode: 'ONLINE_PREPAID' | 'PAY_AFTER' }) {
    const ctx = RequestContext.current();
    const userId = ctx.requireUser();
    const address = await this.db.system((tx) => this.locations.addressForUser(tx, input.addressId, userId));
    const where = await this.locations.resolve(address.lat, address.lng, address.pincode);
    if (!where.served || !where.orgId) throw conflict('NOT_SERVED', 'We do not serve this address right now');

    const rules = await this.features.get<CancelFeeConfig>('CANCEL_FEE', where.orgId);
    const made = await this.db.tx(async (tx) => {
      if (rules.enabled && rules.config.blockUntilPaid) {
        const [owes] = await tx.select({ id: orders.id, orderNo: orders.orderNo }).from(orders).where(and(eq(orders.customerId, userId), eq(orders.orgId, where.orgId!), eq(orders.feeStatus, 'DUE'))).limit(1);
        if (owes) throw conflict('FEE_DUE', 'Please pay the fee of an earlier booking first', owes);
      }
      const [q] = await tx.select().from(quotes).where(and(eq(quotes.id, input.quoteId), eq(quotes.userId, userId)));
      if (!q) throw notFound('Quote');
      if (q.usedAt) throw conflict('QUOTE_USED', 'This price was already used. Please review the cart again.');
      if (q.expiresAt < new Date()) throw conflict('QUOTE_EXPIRED', 'Prices have expired. Please review the cart again.');
      if (q.orgId !== where.orgId) throw conflict('ADDRESS_CHANGED', 'The address is served by a different branch. Please review the cart again.');
      // Two taps at the same moment: only one of them finds the price unused
      const mine = await tx.update(quotes).set({ usedAt: new Date() }).where(and(eq(quotes.id, q.id), isNull(quotes.usedAt))).returning({ id: quotes.id });
      if (!mine.length) throw conflict('QUOTE_USED', 'This price was already used. Please review the cart again.');
      if (q.couponId) await this.coupons.recheck(tx, q.couponId, { orgId: q.orgId, userId, subtotalPaise: q.totalPaise + q.discountPaise });
      return this.createOrders(tx, {
        orgId: q.orgId,
        customerId: userId,
        address,
        lines: q.lines,
        slotStart: new Date(input.slotStart),
        paymentMode: input.paymentMode,
        channel: 'APP',
        customerLang: ctx.lang,
        couponId: q.couponId,
        discountPaise: q.discountPaise,
      });
    }, [where.orgId]);

    for (const o of made) if (o.status === 'BOOKED') await this.assignment.start(o.id);
    // One payment for everything that must be paid now, whoever does the work
    const open = made.filter((o) => o.status === 'PENDING_PAYMENT');
    const payment = open.length ? await this.gateway.createOrder(open[0], open.reduce((a, o) => a + workDue(o), 0), open.length > 1 ? open[0].groupId : null) : null;
    const views = await this.db.tx((tx) => Promise.all(made.map((o) => this.view(tx, o.id, 'CUSTOMER'))), [where.orgId]);
    return { order: views[made.indexOf(open[0] ?? made[0])], orders: views, payment };
  }

  /** Shared by app checkout and executive phone bookings: one order, or one per vendor. Runs inside the caller's transaction. */
  async createOrders(tx: Tx, i: CreateOrderInput, oneVendor = false): Promise<OrderRow[]> {
    if (i.paymentMode === 'PAY_AFTER' && !(await this.features.isOn('CASH_PAYMENT', i.orgId))) {
      throw badRequest('PAYMENT_MODE_UNAVAILABLE', 'Pay after service is not available here');
    }
    if (isNaN(i.slotStart.getTime()) || i.slotStart.getTime() < Date.now() + 30 * 60000) throw badRequest('SLOT_INVALID', 'Choose a slot at least 30 minutes from now');
    const parts = await this.planner.plan(tx, { orgId: i.orgId, lines: i.lines, slotStart: i.slotStart, lat: i.address.lat, lng: i.address.lng }, oneVendor);
    const groupId = parts.length > 1 ? randomUUID() : null;
    const out: OrderRow[] = [];
    const offs = CouponsService.spread(i.discountPaise ?? 0, parts.map((p) => p.lines.reduce((a, l) => a + l.linePaise, 0)));
    for (const [n, p] of parts.entries()) out.push(await this.createOrder(tx, { ...i, ...p, groupId, discountPaise: offs[n] }));
    return out;
  }

  private async createOrder(tx: Tx, i: CreateOrderInput & Pick<Part, 'slotEnd' | 'days' | 'stages'> & { groupId?: string | null; revisitOf?: string; visitPayPaise?: number }): Promise<OrderRow> {
    const [org] = await tx.select().from(orgs).where(eq(orgs.id, i.orgId));
    if (!org || !['LIVE', 'WARNED'].includes(org.status)) throw conflict('ORG_UNAVAILABLE', 'Bookings are paused in this area right now');
    const a = i.address;
    const year = new Date().getFullYear();
    const [c] = await tx
      .insert(orgCounters)
      .values({ orgId: i.orgId, year, seq: 1 })
      .onConflictDoUpdate({ target: [orgCounters.orgId, orgCounters.year], set: { seq: sql`${orgCounters.seq} + 1` } })
      .returning();
    const totals = computeTotals(
      i.lines.map((l) => ({ qty: l.qty, unitPricePaise: l.unitPricePaise, commissionPct: l.commissionPct, isExtra: false, approved: true, removed: false })),
      i.discountPaise ?? 0,
      'ORG',
      i.visitPayPaise,
    );
    const snapshot: AddressSnapshot = { line1: a.line1, line2: a.line2, landmark: a.landmark, area: a.area, city: a.city, pincode: a.pincode, lat: a.lat, lng: a.lng };
    // Long work starts with a payment in the app; on the phone the office arranges it
    const status: OrderStatus = !i.revisitOf && (i.paymentMode === 'ONLINE_PREPAID' || (i.stages && !i.createdBy)) ? 'PENDING_PAYMENT' : 'BOOKED';
    const [order] = await tx
      .insert(orders)
      .values({
        orgId: i.orgId,
        orderNo: `${org.code}-${year}-${String(c.seq).padStart(6, '0')}`,
        customerId: i.customerId,
        status,
        channel: i.channel,
        createdBy: i.createdBy ?? null,
        slotStart: i.slotStart,
        slotEnd: i.slotEnd,
        days: i.days,
        stages: i.stages,
        stageReached: i.stages ? 1 : 0,
        groupId: i.groupId ?? null,
        kind: i.revisitOf ? 'REVISIT' : 'JOB',
        parentOrderId: i.revisitOf ?? null,
        visitPayPaise: i.visitPayPaise ?? 0,
        addressSnapshot: snapshot,
        customerLang: i.customerLang,
        subtotalPaise: totals.subtotalPaise,
        discountPaise: totals.discountPaise,
        couponId: i.couponId ?? null,
        totalPaise: totals.totalPaise,
        commissionPaise: totals.commissionPaise,
        paymentMode: i.stages ? 'STAGES' : i.paymentMode,
        startOtp: randomDigits(4),
      })
      .returning();
    await tx.insert(orderItems).values(
      i.lines.map((l) => ({
        orgId: i.orgId,
        orderId: order.id,
        variantId: l.variantId,
        serviceId: l.serviceId,
        nameSnapshot: l.name,
        qty: l.qty,
        unitPricePaise: l.unitPricePaise,
        commissionPct: String(l.commissionPct),
        gstRate: String(l.gstRate),
      })),
    );
    await tx.insert(orderStatusHistory).values({ orgId: i.orgId, orderId: order.id, toStatus: status, actorId: i.createdBy ?? i.customerId, actorKind: i.createdBy ? 'STAFF' : 'CUSTOMER', note: `Booked via ${i.channel}` });
    await this.notify.send({ to: i.customerId, key: 'order.booked', lang: i.customerLang, channels: ['PUSH', 'SMS'], data: { orderId: order.id, orderNo: order.orderNo } });
    return order;
  }

  /**
   * The same work again, free, because it did not hold. The branch may pay the vendor for the visit: usually nothing when
   * the same person puts it right, something when another one goes.
   */
  async revisit(orderId: string, p: { slotStart: string; sameVendor: boolean; payPaise: number }) {
    const ctx = RequestContext.current();
    const { made, previous } = await this.db.tx(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
      if (!o) throw notFound('Order');
      ctx.assertPerm('order.create', o.orgId);
      ctx.assertPerm('complaint.manage', o.orgId);
      if (o.kind !== 'JOB' || !['COMPLETED', 'PAID', 'CLOSED'].includes(o.status)) throw conflict('NO_REVISIT', 'Only finished work can be done again');
      if (!(await this.aftercare.underWarranty(tx, o))) throw conflict('WARRANTY_OVER', 'The warranty for this work is over');
      const [open] = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.parentOrderId, o.id), inArray(orders.status, BLOCKING_STATUSES as string[])));
      if (open) throw conflict('REVISIT_OPEN', 'A free visit is already booked');
      const start = new Date(p.slotStart);
      if (isNaN(start.getTime()) || start.getTime() < Date.now() + 30 * 60000) throw badRequest('SLOT_INVALID', 'Choose a slot at least 30 minutes from now');
      const items = (await tx.select().from(orderItems).where(and(eq(orderItems.orderId, o.id), eq(orderItems.removed, false)))).filter((x) => !x.isExtra || x.approvedAt);
      const a = o.addressSnapshot as AddressSnapshot;
      const made = await this.createOrder(tx, {
        orgId: o.orgId, customerId: o.customerId, address: a as typeof addresses.$inferSelect, slotStart: start, slotEnd: new Date(start.getTime() + env.slotHours * 3600000), days: 0, stages: null,
        paymentMode: 'PAY_AFTER', channel: 'WARRANTY', createdBy: ctx.userId, customerLang: o.customerLang, revisitOf: o.id, visitPayPaise: p.payPaise,
        lines: items.map((x) => ({ variantId: x.variantId, serviceId: x.serviceId, qty: x.qty, unitPricePaise: 0, linePaise: 0, gstRate: Number(x.gstRate), taxablePaise: 0, taxPaise: 0, commissionPct: 0, commissionPaise: 0, durationMin: 0, name: x.nameSnapshot })),
      });
      await this.audit.write(tx, { orgId: o.orgId, action: 'REVISIT_BOOKED', entity: 'order', entityId: made.id, after: { of: o.orderNo, orderNo: made.orderNo, payPaise: p.payPaise } });
      return { made, previous: o.vendorMembershipId };
    });
    if (p.sameVendor && previous) {
      try {
        await this.assignment.manualAssign(made.id, previous, 'Puts own work right');
      } catch (e) {
        // Nobody was promised anything yet: take it back rather than leave a visit without its vendor
        await this.db.tx((tx) => this.state.transition(tx, made, 'CANCELLED', { kind: 'SYSTEM' }, 'Vendor not free'));
        throw e;
      }
    } else await this.assignment.start(made.id);
    return this.staffView(made.id);
  }

  /* ───────────── customer actions ───────────── */

  async myOrders() {
    const userId = RequestContext.current().requireUser();
    return this.db.tx(async (tx) => {
      const rows = await tx.select().from(orders).where(eq(orders.customerId, userId)).orderBy(desc(orders.createdAt)).limit(50);
      return rows.map((o) => ({ id: o.id, orderNo: o.orderNo, status: o.status, slotStart: o.slotStart, totalPaise: o.totalPaise, feeDue: o.feeStatus === 'DUE', payNow: workDue(o) > 0, kind: o.kind }));
    });
  }

  async myOrder(orderId: string) {
    const userId = RequestContext.current().requireUser();
    return this.db.tx(async (tx) => {
      const o = await this.load(tx, orderId);
      if (o.customerId !== userId) throw notFound('Order');
      return this.view(tx, orderId, 'CUSTOMER');
    });
  }

  /** What the customer can pay now: the booking, the balance after the work, or an open fee. */
  async dueNow(order: OrderRow): Promise<number> {
    const work = workDue(order);
    if (work > 0) return work;
    if (order.earningsPostedAt) return this.db.tx((tx) => this.earnings.stillOwed(tx, order), [order.orgId]);
    return this.db.tx((tx) => this.earnings.feeDue(tx, order), [order.orgId]);
  }

  private async feeNow(o: OrderRow): Promise<Fee> {
    if (o.kind === 'REVISIT') return NO_FEE; // it is our work that is put right
    const f = await this.features.get<CancelFeeConfig>('CANCEL_FEE', o.orgId);
    return f.enabled ? cancelFee(o, f.config) : NO_FEE;
  }

  /** Staff let a customer off a cancellation or visit fee. */
  async waiveFee(orderId: string, reason: string) {
    return this.db.tx(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
      if (!o) throw notFound('Order');
      RequestContext.current().assertPerm('order.override', o.orgId);
      if (o.feeStatus !== 'DUE' && o.feeStatus !== 'PAID') throw conflict('ALREADY_DECIDED', 'There is no fee to waive');
      const was = o.feeStatus;
      await this.earnings.waiveFee(tx, o);
      await this.audit.write(tx, { orgId: o.orgId, action: 'FEE_WAIVED', entity: 'order', entityId: o.id, before: { feeStatus: was }, after: { feePaise: o.feePaise, orderNo: o.orderNo }, reason });
      return this.view(tx, orderId, 'STAFF');
    });
  }

  async cancelByCustomer(orderId: string, reason?: string, seenFeePaise = 0) {
    const userId = RequestContext.current().requireUser();
    return this.cancel(orderId, { kind: 'CUSTOMER', id: userId }, reason, true, async (o, fee) => {
      if (o.customerId !== userId) throw notFound('Order');
      // The vendor may have set out while the customer was deciding: never charge a fee they have not seen
      if (fee.feePaise > seenFeePaise) throw conflict('FEE_CHANGED', 'Cancelling now has a fee', { feePaise: fee.feePaise });
    });
  }

  async cancel(orderId: string, actor: { kind: 'CUSTOMER' | 'STAFF'; id: string }, reason?: string, chargeFee = false, check?: (o: OrderRow, fee: Fee) => Promise<void>) {
    const { view, vendorUserId, orderNo } = await this.db.tx(async (tx) => {
      const o = await this.load(tx, orderId, true);
      const fee = chargeFee ? await this.feeNow(o) : NO_FEE;
      await check?.(o, fee);
      if (actor.kind === 'STAFF') RequestContext.current().assertPerm('order.cancel', o.orgId);
      if (!CANCELLABLE.includes(o.status as OrderStatus)) throw conflict('CANNOT_CANCEL', 'This order can no longer be cancelled');
      await this.state.transition(tx, o, 'CANCELLED', actor, reason ?? 'Cancelled');
      await this.earnings.closeWithFee(tx, o, fee);
      const [v] = o.vendorMembershipId ? await tx.select({ id: vendors.userId }).from(vendorMemberships).innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId)).where(eq(vendorMemberships.id, o.vendorMembershipId)) : [];
      return { view: await this.view(tx, orderId, actor.kind === 'CUSTOMER' ? 'CUSTOMER' : 'STAFF'), vendorUserId: v?.id, orderNo: o.orderNo };
    });
    if (vendorUserId) await this.notify.send({ to: vendorUserId, key: 'job.cancelled', channels: ['PUSH', 'SMS'], data: { orderId, orderNo } });
    return view;
  }

  /** Times this booking could be moved to. */
  async slotsFor(orderId: string, ymd: string) {
    return this.db.tx(async (tx) => {
      const o = await this.mayMove(tx, orderId);
      const items = (await tx.select().from(orderItems).where(and(eq(orderItems.orderId, o.id), eq(orderItems.removed, false)))).map((x) => `${x.variantId}:${x.qty}`).join(',');
      return (await this.freeTimes(tx, o.orgId, o.addressSnapshot as AddressSnapshot, { items }, ymd)).map(({ vendors, ...x }) => ({ ...x, available: vendors > 0 && x.days === 0 && x.parts === 1 }));
    });
  }

  private async mayMove(tx: Tx, orderId: string, lock = false): Promise<OrderRow> {
    const ctx = RequestContext.current();
    const o = await this.load(tx, orderId, lock);
    if (ctx.kind === 'STAFF') ctx.assertPerm('order.create', o.orgId);
    else if (o.customerId !== ctx.requireUser()) throw notFound('Order');
    if (!MOVABLE.includes(o.status as OrderStatus) || o.days) throw conflict('CANNOT_MOVE', 'The time of this booking cannot be changed any more');
    if (ctx.kind !== 'STAFF' && !(await this.earlyEnough(o))) throw conflict('TOO_LATE_TO_MOVE', 'The visit is too close. Call the office to change the time.');
    return o;
  }

  /** A customer can move a visit until shortly before it; after that somebody may already be setting out. */
  private async earlyEnough(o: OrderRow): Promise<boolean> {
    const hours = (await this.features.get<CancelFeeConfig>('CANCEL_FEE', o.orgId)).config.lateHours ?? 2;
    return o.status !== 'ASSIGNED' || o.slotStart.getTime() - Date.now() > hours * 3600000;
  }

  /** Another day or time. The same vendor keeps the job if free then; otherwise it is offered again. */
  async reschedule(orderId: string, to: string) {
    const ctx = RequestContext.current();
    const audience = ctx.kind === 'STAFF' ? 'STAFF' : 'CUSTOMER';
    const slotStart = new Date(to);
    if (isNaN(slotStart.getTime()) || slotStart.getTime() < Date.now() + 30 * 60000) throw badRequest('SLOT_INVALID', 'Choose a slot at least 30 minutes from now');
    const { o, keep, vendorUserId } = await this.db.tx(async (tx) => {
      const o = await this.mayMove(tx, orderId, true);
      const slotEnd = new Date(slotStart.getTime() + (o.slotEnd.getTime() - o.slotStart.getTime()));
      const [v] = o.vendorMembershipId ? await tx.select({ id: vendors.id, userId: vendors.userId }).from(vendorMemberships).innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId)).where(eq(vendorMemberships.id, o.vendorMembershipId)) : [];
      if (v) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${v.id}))`); // nobody gives them another job at that time meanwhile
      const keep = await this.assignment.stillFits(tx, o.id, slotStart, slotEnd);
      if (!keep) {
        const free = (await this.freeTimes(tx, o.orgId, o.addressSnapshot as AddressSnapshot, { serviceIds: (await tx.select({ s: orderItems.serviceId }).from(orderItems).where(and(eq(orderItems.orderId, o.id), eq(orderItems.removed, false)))).map((x) => x.s).join(',') }, istParts(slotStart).ymd)).find((x) => x.start.getTime() === slotStart.getTime());
        if (!free?.vendors) throw conflict('SLOT_TAKEN', 'Nobody is free at this time. Choose another one.');
        await tx.update(orderAssignments).set({ status: 'WITHDRAWN', respondedAt: new Date() }).where(eq(orderAssignments.orderId, o.id));
      }
      await tx.update(orders).set({ slotStart, slotEnd, updatedAt: new Date(), ...(!keep && { status: 'BOOKED', vendorMembershipId: null }) }).where(eq(orders.id, o.id));
      await tx.insert(orderStatusHistory).values({ orgId: o.orgId, orderId: o.id, fromStatus: o.status, toStatus: keep ? o.status : 'BOOKED', actorId: ctx.userId, actorKind: audience, note: 'Time changed' });
      return { o, keep, vendorUserId: v?.userId };
    });
    if (audience === 'STAFF') await this.notify.send({ to: o.customerId, key: 'order.moved', lang: o.customerLang, channels: ['PUSH', 'SMS'], data: { orderId, orderNo: o.orderNo } });
    if (vendorUserId) await this.notify.send({ to: vendorUserId, key: keep ? 'order.moved' : 'job.cancelled', channels: ['PUSH', 'SMS'], data: { orderId, orderNo: o.orderNo } });
    if (!keep) await this.assignment.start(orderId);
    return this.db.tx((tx) => this.view(tx, orderId, audience));
  }

  /** Customer approves or declines an extra item the vendor added on site. */
  async decideExtra(orderId: string, itemId: string, approve: boolean) {
    const userId = RequestContext.current().requireUser();
    return this.db.tx(async (tx) => {
      const o = await this.load(tx, orderId);
      if (o.customerId !== userId) throw notFound('Order');
      if (o.status !== 'IN_PROGRESS') throw conflict('INVALID_TRANSITION', 'Extra items can only be approved while work is in progress');
      const [item] = await tx.select().from(orderItems).where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)));
      if (!item || !item.isExtra || item.approvedAt || item.removed) throw notFound('Pending extra item');
      await tx.update(orderItems).set(approve ? { approvedAt: new Date() } : { removed: true }).where(eq(orderItems.id, itemId));
      await this.recomputeTotals(tx, o);
      await this.state.transition(tx, o, 'IN_PROGRESS', { kind: 'CUSTOMER', id: userId }, approve ? 'Extra item approved' : 'Extra item declined');
      return this.view(tx, orderId, 'CUSTOMER');
    });
  }

  /* ───────────── helpers ───────────── */

  /** With `lock` nobody else changes the order until this transaction ends: used wherever money is counted. */
  async load(tx: Tx, orderId: string, lock = false): Promise<OrderRow> {
    const q = tx.select().from(orders).where(eq(orders.id, orderId));
    const [o] = await (lock ? q.for('update') : q);
    if (!o) throw notFound('Order');
    return o;
  }

  async recomputeTotals(tx: Tx, o: OrderRow): Promise<void> {
    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, o.id));
    const t = computeTotals(
      items.map((i) => ({ qty: i.qty, unitPricePaise: i.unitPricePaise, commissionPct: Number(i.commissionPct), isExtra: i.isExtra, approved: !!i.approvedAt, removed: i.removed })),
      o.discountPaise,
      o.discountFundedBy as Funder,
      o.visitPayPaise,
    );
    await tx.update(orders).set({ subtotalPaise: t.subtotalPaise, discountPaise: t.discountPaise, totalPaise: t.totalPaise, commissionPaise: t.commissionPaise }).where(eq(orders.id, o.id));
    Object.assign(o, { subtotalPaise: t.subtotalPaise, discountPaise: t.discountPaise, totalPaise: t.totalPaise, commissionPaise: t.commissionPaise });
  }

  /**
   * One order as each audience may see it.
   * Customer: start OTP, vendor first name and rating. Vendor: full address only during an active job; never the OTP.
   * Staff: everything (phone numbers masked by the interceptor unless the caller holds pii.view).
   */
  async view(tx: Tx, orderId: string, audience: Audience) {
    const o = await this.load(tx, orderId);
    const lang = RequestContext.current().lang;
    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.isExtra));
    const history = await tx.select().from(orderStatusHistory).where(eq(orderStatusHistory.orderId, orderId)).orderBy(asc(orderStatusHistory.createdAt));
    const [customer] = await tx.select().from(users).where(eq(users.id, o.customerId));
    let vendor: { name: string | null; rating: number; mobile?: string; membershipId: string } | null = null;
    if (o.vendorMembershipId) {
      const [v] = await tx
        .select({ name: users.name, mobile: users.mobile, rating: vendors.ratingAvg })
        .from(vendorMemberships)
        .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
        .innerJoin(users, eq(users.id, vendors.userId))
        .where(eq(vendorMemberships.id, o.vendorMembershipId));
      if (v) vendor = { name: v.name, rating: Number(v.rating), mobile: v.mobile, membershipId: o.vendorMembershipId };
    }
    const addr = o.addressSnapshot as AddressSnapshot;
    const firstName = (n: string | null | undefined) => (n ? n.split(' ')[0] : null);
    const base = {
      id: o.id,
      orderNo: o.orderNo,
      orgId: o.orgId,
      status: o.status,
      channel: o.channel,
      slotStart: o.slotStart,
      slotEnd: o.slotEnd,
      paymentMode: o.paymentMode,
      subtotalPaise: o.subtotalPaise,
      discountPaise: o.discountPaise,
      totalPaise: o.totalPaise,
      paidPaise: o.paidPaise,
      kind: o.kind,
      days: o.days,
      payNowPaise: workDue(o) || (o.earningsPostedAt ? await this.earnings.stillOwed(tx, o) : 0),
      claim: workDue(o) ? await claimOf(tx, o.id) : null,
      canPayOnline: await this.gateway.available(o.orgId),
      stages: o.stages?.map((pct, n) => ({ pct, amountPaise: stageTotal(o, n + 1) - stageTotal(o, n), state: o.paidPaise >= stageTotal(o, n + 1) ? 'PAID' : n < o.stageReached || o.status === 'COMPLETED' ? 'DUE' : 'LATER' })) ?? null,
      canMove: MOVABLE.includes(o.status as OrderStatus) && !o.days && (audience !== 'CUSTOMER' || (await this.earlyEnough(o))),
      items: items.map((i) => ({
        id: i.id,
        variantId: i.variantId,
        name: i.nameSnapshot[lang] ?? i.nameSnapshot.en ?? Object.values(i.nameSnapshot)[0],
        qty: i.qty,
        unitPricePaise: i.unitPricePaise,
        linePaise: i.qty * i.unitPricePaise,
        isExtra: i.isExtra,
        state: i.removed ? 'DECLINED' : i.isExtra && !i.approvedAt ? 'WAITING_APPROVAL' : 'OK',
      })),
      fee: o.feeStatus ? { status: o.feeStatus, feePaise: o.feePaise, duePaise: await this.earnings.feeDue(tx, o) } : null,
      timeline: history.map((h) => ({ status: h.toStatus, at: h.createdAt, note: h.note })),
    };
    const near = await tx
      .select({ id: orders.id, orderNo: orders.orderNo, status: orders.status, parent: orders.parentOrderId, group: orders.groupId, slotStart: orders.slotStart })
      .from(orders)
      .where(and(eq(orders.orgId, o.orgId), or(eq(orders.parentOrderId, o.id), o.parentOrderId ? eq(orders.id, o.parentOrderId) : undefined, o.groupId ? and(eq(orders.groupId, o.groupId), ne(orders.id, o.id)) : undefined)));
    /** Orders that belong together: other vendors of the same cart, and free visits with the job they put right. */
    const related = near.map((x) => ({ id: x.id, orderNo: x.orderNo, status: x.status, slotStart: x.slotStart, how: x.parent === o.id ? 'REVISIT' : x.id === o.parentOrderId ? 'FIRST' : 'SAME_CART' }));
    if (audience === 'CUSTOMER') {
      const at = o.status === 'ON_THE_WAY' ? await this.redis.client.get(`vloc:${o.id}`) : null;
      const cancelFeePaise = CANCELLABLE.includes(o.status as OrderStatus) ? (await this.feeNow(o)).feePaise : 0;
      const shots = await tx.select({ id: orderPhotos.id, kind: orderPhotos.kind, takenAt: orderPhotos.takenAt }).from(orderPhotos).where(eq(orderPhotos.orderId, orderId)).orderBy(asc(orderPhotos.takenAt));
      return { ...base, related, photos: shots, cancelFeePaise, chat: await this.chat.state(tx, o, 'CUSTOMER'), canCall: await this.calls.possible(o.orgId, o.status), invoices: await this.invoices.forOrder(tx, orderId), ...(await this.aftercare.forCustomer(tx, o)), address: addr, startOtp: o.startOtp, vendorLocation: at ? JSON.parse(at) : null, vendor: vendor ? { name: firstName(vendor.name), rating: vendor.rating, hasPhoto: ACTIVE_JOB_STATUSES.includes(o.status as OrderStatus) && !!(await this.selfieOf(tx, o)) } : null };
    }
    if (audience === 'VENDOR') {
      const active = ACTIVE_JOB_STATUSES.includes(o.status as OrderStatus);
      const shots = await tx.select({ kind: orderPhotos.kind }).from(orderPhotos).where(eq(orderPhotos.orderId, orderId));
      return { ...base, chat: await this.chat.state(tx, o, 'VENDOR'), canCall: await this.calls.possible(o.orgId, o.status), photos: { BEFORE: shots.filter((p) => p.kind === 'BEFORE').length, PROGRESS: shots.filter((p) => p.kind === 'PROGRESS').length, AFTER: shots.filter((p) => p.kind === 'AFTER').length }, stageReached: o.stageReached, address: active ? addr : areaOnly(addr), customer: { name: firstName(customer?.name) }, earningsPaise: o.totalPaise - o.commissionPaise };
    }
    return {
      ...base,
      related,
      visitPayPaise: o.visitPayPaise,
      canRevisit: o.kind === 'JOB' && ['COMPLETED', 'PAID', 'CLOSED'].includes(o.status) && (await this.aftercare.underWarranty(tx, o)),
      cancelFeePaise: CANCELLABLE.includes(o.status as OrderStatus) ? (await this.feeNow(o)).feePaise : 0,
      invoices: await this.invoices.forOrder(tx, orderId),
      address: addr,
      commissionPaise: o.commissionPaise,
      customer: { id: customer?.id, name: customer?.name, mobile: customer?.mobile, lang: customer?.lang, voiceMode: customer?.voiceMode },
      vendor,
    };
  }

  /** The approved face photo of the vendor on this order, so the customer knows whom to open the door to. */
  async vendorPhoto(orderId: string): Promise<{ data: Buffer; mime: string }> {
    const userId = RequestContext.current().requireUser();
    const doc = await this.db.tx(async (tx) => {
      const o = await this.load(tx, orderId);
      if (o.customerId !== userId || !ACTIVE_JOB_STATUSES.includes(o.status as OrderStatus)) throw notFound('Photo');
      return this.selfieOf(tx, o);
    });
    if (!doc) throw notFound('Photo');
    return { data: await this.files.read(doc.fileKey), mime: doc.mime };
  }

  /** Photos the vendor took of the customer's own job. */
  async myPhoto(orderId: string, photoId: string): Promise<{ data: Buffer; mime: string }> {
    const userId = RequestContext.current().requireUser();
    const p = await this.db.tx(async (tx) => {
      const [x] = await tx.select({ p: orderPhotos, c: orders.customerId }).from(orderPhotos).innerJoin(orders, eq(orders.id, orderPhotos.orderId)).where(and(eq(orderPhotos.id, photoId), eq(orderPhotos.orderId, orderId)));
      if (!x || x.c !== userId) throw notFound('Photo');
      return x.p;
    });
    return { data: await this.files.read(p.fileKey), mime: p.mime };
  }

  private async selfieOf(tx: Tx, o: OrderRow) {
    if (!o.vendorMembershipId) return undefined;
    const [d] = await tx
      .select({ fileKey: vendorDocuments.fileKey, mime: vendorDocuments.mime })
      .from(vendorDocuments)
      .innerJoin(vendorMemberships, eq(vendorMemberships.vendorId, vendorDocuments.vendorId))
      .where(and(eq(vendorMemberships.id, o.vendorMembershipId), eq(vendorDocuments.type, 'SELFIE'), eq(vendorDocuments.status, 'APPROVED')));
    return d;
  }

  /** Orders list for staff, scoped to their org(s) by row-level security. */
  async staffList(status?: string, q?: string, day?: string) {
    return this.db.tx(async (tx) => {
      const vendorUser = alias(users, 'vendor_user');
      const from = day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? istToUtc(day, 0) : null;
      const text = q?.trim().replace(/[%_\\]/g, '');
      const rows = await tx
        .select({ o: orders, customer: users.name, vendor: vendorUser.name })
        .from(orders)
        .leftJoin(users, eq(users.id, orders.customerId))
        .leftJoin(vendorMemberships, eq(vendorMemberships.id, orders.vendorMembershipId))
        .leftJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
        .leftJoin(vendorUser, eq(vendorUser.id, vendors.userId))
        .where(
          and(
            status ? inArray(orders.status, status.split(',')) : undefined,
            from ? and(gte(orders.slotStart, from), lt(orders.slotStart, new Date(from.getTime() + 86400000))) : undefined,
            text ? or(ilike(orders.orderNo, `%${text}%`), ilike(users.name, `%${text}%`), ilike(vendorUser.name, `%${text}%`)) : undefined,
          ),
        )
        .orderBy(desc(orders.slotStart))
        .limit(200);
      return rows.map(({ o, customer, vendor }) => ({
        id: o.id,
        orderNo: o.orderNo,
        orgId: o.orgId,
        status: o.status,
        slotStart: o.slotStart,
        slotEnd: o.slotEnd,
        totalPaise: o.totalPaise,
        paidPaise: o.paidPaise,
        channel: o.channel,
        area: (o.addressSnapshot as AddressSnapshot).area,
        customer,
        vendor,
      }));
    });
  }

  async staffView(orderId: string) {
    return this.db.tx(async (tx) => {
      const o = await this.load(tx, orderId);
      RequestContext.current().assertPerm('order.view', o.orgId);
      return this.view(tx, orderId, 'STAFF');
    });
  }

  assertStaffOrg(orgId: string, perm: Parameters<RequestContext['assertPerm']>[0]) {
    const ctx = RequestContext.current();
    if (ctx.kind !== 'STAFF') throw forbidden('FORBIDDEN', 'Staff only');
    ctx.assertPerm(perm, orgId);
  }
}
