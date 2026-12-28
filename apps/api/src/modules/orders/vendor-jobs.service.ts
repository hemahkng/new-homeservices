import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray } from 'drizzle-orm';
import { AddressSnapshot, areaOnly, OrderStatus } from '@hs/shared';
import { DbService, Tx } from '../../db/db.service';
import { orderAssignments, orderItems, orderPhotos, orders, orderStatusHistory, vendorMemberships, paymentClaims, vendors } from '../../db/schema';
import { RequestContext } from '../../core/request-context';
import { NotificationsService } from '../../core/notifications.service';
import { FilesService } from '../../core/files.service';
import { RedisService } from '../../core/redis.service';
import { FeaturesService } from '../../core/features.service';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import { distanceMeters } from '../../core/geo';
import { safeEqual } from '../../core/crypto';
import { env } from '../../config';
import { OrdersService } from './orders.service';
import { OrderStateService } from './order-state.service';
import { EarningsService } from './earnings.service';
import { workDue } from './totals';
import { PricingService } from '../pricing/pricing.service';

const START_TRIES = 5;
const START_PAUSE_S = 900;

/** Everything a vendor does on a job, in order: travel, arrive, start with the customer's OTP, extras, complete, collect. */
@Injectable()
export class VendorJobsService {
  constructor(
    private readonly db: DbService,
    private readonly orders: OrdersService,
    private readonly state: OrderStateService,
    private readonly earnings: EarningsService,
    private readonly pricing: PricingService,
    private readonly notify: NotificationsService,
    private readonly features: FeaturesService,
    private readonly files: FilesService,
    private readonly redis: RedisService,
  ) {}

  private async myMemberships(tx: Tx): Promise<string[]> {
    const userId = RequestContext.current().requireUser();
    const rows = await tx
      .select({ id: vendorMemberships.id })
      .from(vendorMemberships)
      .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
      .where(eq(vendors.userId, userId));
    return rows.map((r) => r.id);
  }

  private async myOrder(tx: Tx, orderId: string, lock = false) {
    const o = await this.orders.load(tx, orderId, lock);
    if (!o.vendorMembershipId || !(await this.myMemberships(tx)).includes(o.vendorMembershipId)) throw notFound('Job');
    return o;
  }

  private actor() {
    return { kind: 'VENDOR' as const, id: RequestContext.current().userId };
  }

  /** Open offers with area-level address and the vendor's earnings for the job. */
  async offers() {
    return this.db.tx(async (tx) => {
      const ms = await this.myMemberships(tx);
      if (!ms.length) return [];
      const rows = await tx
        .select({ a: orderAssignments, o: orders })
        .from(orderAssignments)
        .innerJoin(orders, eq(orders.id, orderAssignments.orderId))
        .where(and(inArray(orderAssignments.membershipId, ms), eq(orderAssignments.status, 'OFFERED'), gt(orderAssignments.expiresAt, new Date())));
      const lang = RequestContext.current().lang;
      return Promise.all(
        rows.map(async ({ a, o }) => {
          const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, o.id));
          return {
            offerId: a.id,
            orderId: o.id,
            orderNo: o.orderNo,
            expiresAt: a.expiresAt,
            secondsLeft: Math.max(0, Math.round((a.expiresAt!.getTime() - Date.now()) / 1000)), // phone clocks can be wrong
            slotStart: o.slotStart,
            slotEnd: o.slotEnd,
            area: areaOnly(o.addressSnapshot as AddressSnapshot),
            items: items.map((i) => ({ variantId: i.variantId, name: i.nameSnapshot[lang] ?? i.nameSnapshot.en, qty: i.qty })),
            earningsPaise: o.totalPaise - o.commissionPaise,
            days: o.days,
            kind: o.kind,
          };
        }),
      );
    });
  }

  async jobs(status?: string) {
    return this.db.tx(async (tx) => {
      const ms = await this.myMemberships(tx);
      if (!ms.length) return [];
      const rows = await tx
        .select()
        .from(orders)
        .where(and(inArray(orders.vendorMembershipId, ms), status ? inArray(orders.status, status.split(',')) : undefined))
        .orderBy(asc(orders.slotStart));
      return Promise.all(rows.map((o) => this.orders.view(tx, o.id, 'VENDOR')));
    });
  }

  async job(orderId: string) {
    return this.db.tx(async (tx) => {
      await this.myOrder(tx, orderId);
      return this.orders.view(tx, orderId, 'VENDOR');
    });
  }

  async onTheWay(orderId: string) {
    const o = await this.db.tx(async (tx) => {
      const o = await this.myOrder(tx, orderId);
      await this.state.transition(tx, o, 'ON_THE_WAY', this.actor());
      return o;
    });
    await this.notify.send({ to: o.customerId, key: 'order.on_the_way', lang: o.customerLang, channels: ['PUSH', 'SMS'], data: { orderId: o.id, orderNo: o.orderNo, code: o.startOtp } });
    return this.job(orderId);
  }

  /** Arrived is accepted only near the address pin (default 200 m). */
  async arrived(orderId: string, lat: number, lng: number) {
    return this.db.tx(async (tx) => {
      const o = await this.myOrder(tx, orderId);
      const a = o.addressSnapshot as AddressSnapshot;
      const meters = distanceMeters(lat, lng, a.lat, a.lng);
      if (meters > env.arrivalRadiusMeters) {
        throw conflict('TOO_FAR', `You are ${Math.round(meters)} m from the address. Move closer or call the executive.`, { meters: Math.round(meters) });
      }
      await this.state.transition(tx, o, 'ARRIVED', this.actor(), `GPS ${lat.toFixed(5)},${lng.toFixed(5)}`);
      return this.orders.view(tx, orderId, 'VENDOR');
    });
  }

  /** Work can start only with the 4-digit code the customer reads out at the door. */
  async start(orderId: string, otp: string) {
    return this.db.tx(async (tx) => {
      const o = await this.myOrder(tx, orderId);
      if (o.status !== 'ARRIVED') throw conflict('INVALID_TRANSITION', 'Mark yourself arrived first');
      // Four digits are quickly guessed: a few tries, then a pause
      const tries = `start:tries:${orderId}`;
      const n = await this.redis.client.incr(tries);
      if (n === 1) await this.redis.client.expire(tries, START_PAUSE_S);
      if (n > START_TRIES) throw conflict('START_TRIES', 'Too many wrong codes. Wait 15 minutes or call the office.');
      if (!safeEqual(String(otp), o.startOtp)) throw badRequest('OTP_WRONG', 'Wrong start code. Ask the customer for the code in their app or SMS.');
      await this.state.transition(tx, o, 'IN_PROGRESS', this.actor(), 'Started with customer OTP');
      return this.orders.view(tx, orderId, 'VENDOR');
    });
  }

  /** Extra item added on site. It costs the customer nothing until they approve it in their app. */
  async addExtra(orderId: string, variantId: string, qty: number) {
    const res = await this.db.tx(async (tx) => {
      const o = await this.myOrder(tx, orderId);
      if (o.status !== 'IN_PROGRESS') throw conflict('INVALID_TRANSITION', 'Start the job before adding items');
      const [m] = await tx.select().from(vendorMemberships).where(eq(vendorMemberships.id, o.vendorMembershipId!));
      const [line] = await this.pricing.priceLines(tx, o.orgId, [{ variantId, qty }], m.id, m.commissionTier);
      const [item] = await tx
        .insert(orderItems)
        .values({
          orgId: o.orgId,
          orderId,
          variantId,
          serviceId: line.serviceId,
          nameSnapshot: line.name,
          qty,
          unitPricePaise: line.unitPricePaise,
          commissionPct: String(line.commissionPct),
          gstRate: String(line.gstRate),
          isExtra: true,
        })
        .returning();
      await this.state.transition(tx, o, 'IN_PROGRESS', this.actor(), 'Extra item proposed');
      return { o, item };
    });
    await this.notify.send({ to: res.o.customerId, key: 'order.extra_needs_approval', lang: res.o.customerLang, channels: ['PUSH', 'SMS'], data: { orderId: res.o.id, orderNo: res.o.orderNo } });
    return this.job(orderId);
  }

  async complete(orderId: string) {
    const o = await this.db.tx(async (tx) => {
      const o = await this.myOrder(tx, orderId, true);
      const waiting = (await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId))).filter((i) => i.isExtra && !i.removed && !i.approvedAt);
      if (waiting.length) throw conflict('EXTRA_PENDING', 'The customer has not approved the extra items yet');
      const need = await this.features.get<{ required?: boolean }>('GEO_PHOTOS', o.orgId);
      if (need.enabled && need.config.required) {
        const have = await tx.select({ kind: orderPhotos.kind }).from(orderPhotos).where(eq(orderPhotos.orderId, orderId));
        const missing = ['BEFORE', 'AFTER'].filter((k) => !have.some((p) => p.kind === k));
        if (missing.length) throw conflict('PHOTOS_MISSING', 'Take a photo before and after the work', missing);
      }
      await this.state.transition(tx, o, 'COMPLETED', this.actor());
      if (o.paidPaise >= o.totalPaise) await this.earnings.recognise(tx, o);
      return o;
    });
    await this.notify.send({ to: o.customerId, key: 'order.completed', lang: o.customerLang, channels: ['PUSH', 'SMS'], data: { orderId: o.id, orderNo: o.orderNo, amountPaise: Math.max(0, o.totalPaise - o.paidPaise) } });
    return this.job(orderId);
  }

  /** Long work: a part is done. Shown with a photo, then the next payment is due. */
  async stageDone(orderId: string) {
    const o = await this.db.tx(async (tx) => {
      const o = await this.myOrder(tx, orderId, true);
      if (!o.stages || o.status !== 'IN_PROGRESS' || o.stageReached >= o.stages.length - 1) throw conflict('INVALID_TRANSITION', 'There is no next part to finish');
      const shots = await tx.select({ id: orderPhotos.id }).from(orderPhotos).where(and(eq(orderPhotos.orderId, orderId), eq(orderPhotos.kind, 'PROGRESS')));
      if (shots.length < o.stageReached) throw conflict('PHOTOS_MISSING', 'Take a photo of the work so far', ['PROGRESS']);
      await this.state.transition(tx, o, 'IN_PROGRESS', this.actor(), `Part ${o.stageReached} of ${o.stages.length - 1} done`, { stageReached: o.stageReached + 1 });
      o.stageReached += 1;
      return o;
    });
    const due = workDue(o);
    if (due) await this.notify.send({ to: o.customerId, key: 'order.stage_due', lang: o.customerLang, channels: ['PUSH', 'SMS'], data: { orderId: o.id, orderNo: o.orderNo, amountPaise: due } });
    return this.job(orderId);
  }

  /** Vendor collected cash or UPI to their own account. Once the customer agrees, the vendor holds that money for the org. */
  async collect(orderId: string, amountPaise: number, method: 'CASH' | 'UPI_TO_VENDOR') {
    const { view, ask } = await this.db.tx(async (tx) => {
      const o = await this.myOrder(tx, orderId, true);
      if (!(await this.features.isOn('CASH_PAYMENT', o.orgId))) throw forbidden('PAYMENT_MODE_UNAVAILABLE', 'Cash collection is switched off for this branch');
      if (o.status !== 'COMPLETED' && !(o.stages && o.status === 'IN_PROGRESS')) throw conflict('INVALID_TRANSITION', 'Complete the job before collecting payment');
      const due = workDue(o);
      if (!due) throw conflict('NOTHING_TO_PAY', 'There is nothing to collect now');
      if (amountPaise !== due) throw badRequest('AMOUNT_MISMATCH', `Collect exactly the amount shown in the app (${due / 100})`, { duePaise: due });
      const by = RequestContext.current().requireUser();
      const rule = await this.features.get<{ customerConfirms?: boolean }>('CASH_PAYMENT', o.orgId);
      const ask = rule.config.customerConfirms !== false;
      if (ask) {
        const made = await tx.insert(paymentClaims).values({ orgId: o.orgId, orderId, method, amountPaise, claimedBy: by }).onConflictDoNothing().returning({ id: paymentClaims.id });
        if (!made.length) throw conflict('CLAIM_WAITING', 'The customer has not answered yet');
      } else await this.earnings.recordPayment(tx, o, { method, amountPaise, recordedBy: by });
      return { view: await this.orders.view(tx, orderId, 'VENDOR'), ask: ask ? o : null };
    });
    if (ask) await this.notify.send({ to: ask.customerId, key: 'order.paid_to_vendor', lang: ask.customerLang, channels: ['PUSH', 'SMS'], data: { orderId, orderNo: ask.orderNo, amountPaise } });
    return view;
  }

  /** Photo taken on the job: checked against the address and the clock, stored encrypted, never editable. */
  async addPhoto(orderId: string, p: { kind: 'BEFORE' | 'PROGRESS' | 'AFTER'; lat: number; lng: number; takenAt: string }, data?: Buffer) {
    const o = await this.db.tx((tx) => this.myOrder(tx, orderId));
    if (o.status !== 'IN_PROGRESS') throw conflict('INVALID_TRANSITION', 'Start the job before taking photos');
    const a = o.addressSnapshot as AddressSnapshot;
    const meters = Math.round(distanceMeters(p.lat, p.lng, a.lat, a.lng));
    if (meters > env.photoRadiusMeters) throw conflict('TOO_FAR', `This photo was taken ${meters} m from the address`, { meters });
    const takenAt = new Date(p.takenAt);
    if (takenAt.getTime() > Date.now() + 5 * 60000 || takenAt.getTime() < Date.now() - 12 * 3600000) throw badRequest('PHOTO_TIME', 'Check the date and time on your phone');
    const file = await this.files.save(`orders/${orderId}`, data, false);
    await this.db.tx((tx) =>
      tx.insert(orderPhotos).values({ orgId: o.orgId, orderId, kind: p.kind, ...file, lat: p.lat, lng: p.lng, metersFromAddress: meters, takenAt, uploadedBy: RequestContext.current().userId! }),
    );
    return this.job(orderId);
  }

  async staffPhotos(orderId: string) {
    return this.db.tx(async (tx) => {
      const o = await this.orders.load(tx, orderId);
      RequestContext.current().assertPerm('order.view', o.orgId);
      const rows = await tx.select().from(orderPhotos).where(eq(orderPhotos.orderId, orderId)).orderBy(asc(orderPhotos.takenAt));
      return rows.map((p) => ({ id: p.id, kind: p.kind, takenAt: p.takenAt, receivedAt: p.createdAt, metersFromAddress: p.metersFromAddress }));
    });
  }

  async photoFile(photoId: string): Promise<{ data: Buffer; mime: string }> {
    const p = await this.db.tx(async (tx) => {
      const [p] = await tx.select().from(orderPhotos).where(eq(orderPhotos.id, photoId));
      if (!p) throw notFound('Photo');
      RequestContext.current().assertPerm('order.view', p.orgId);
      return p;
    });
    return { data: await this.files.read(p.fileKey), mime: p.mime };
  }

  /** Where the vendor is, only while travelling. Kept for two minutes, then gone. */
  async reportLocation(orderId: string, lat: number, lng: number) {
    const o = await this.db.tx((tx) => this.myOrder(tx, orderId));
    if (o.status !== 'ON_THE_WAY') return { tracking: false };
    await this.redis.client.set(`vloc:${orderId}`, JSON.stringify({ lat, lng, at: new Date().toISOString() }), 'EX', 120);
    return { tracking: true };
  }

  /** Nobody at home: allowed only after waiting the time HQ set, counted from the GPS-checked arrival. */
  async noShow(orderId: string) {
    return this.db.tx(async (tx) => {
      const o = await this.myOrder(tx, orderId);
      const f = await this.features.get<{ waitMinutes?: number; feePaise?: number; vendorCompensationPaise?: number }>('NO_SHOW', o.orgId);
      if (!f.enabled) throw forbidden('FEATURE_OFF', 'Call the executive if nobody is at home');
      const [arrival] = await tx
        .select()
        .from(orderStatusHistory)
        .where(and(eq(orderStatusHistory.orderId, orderId), eq(orderStatusHistory.toStatus, 'ARRIVED')))
        .orderBy(desc(orderStatusHistory.createdAt))
        .limit(1);
      const wait = f.config.waitMinutes ?? 15;
      const waited = arrival ? (Date.now() - arrival.createdAt.getTime()) / 60000 : 0;
      if (o.status === 'ARRIVED' && waited < wait) throw conflict('WAIT_LONGER', `Wait ${Math.ceil(wait - waited)} more minutes`, { minutes: Math.ceil(wait - waited) });
      await this.state.transition(tx, o, 'NO_SHOW', this.actor(), 'Nobody at home');
      const feePaise = o.kind === 'REVISIT' ? 0 : Math.min(f.config.feePaise ?? 0, o.totalPaise);
      await this.earnings.closeWithFee(tx, o, { feePaise, vendorPaise: Math.min(f.config.vendorCompensationPaise ?? 0, feePaise) });
      return this.orders.view(tx, orderId, 'VENDOR');
    });
  }

  async setOnline(online: boolean) {
    return this.db.tx(async (tx) => {
      const ms = await this.myMemberships(tx);
      if (ms.length) await tx.update(vendorMemberships).set({ online }).where(inArray(vendorMemberships.id, ms));
      return { online };
    });
  }

  statusOf(o: { status: string }): OrderStatus {
    return o.status as OrderStatus;
  }
}
