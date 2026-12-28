import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, lt, lte, notInArray, or, sql, gte } from 'drizzle-orm';
import { Queue, Worker } from 'bullmq';
import { BLOCKING_STATUSES } from '@hs/shared';
import { DbService, Tx } from '../../db/db.service';
import {
  orderAssignments,
  orderItems,
  orders,
  users,
  vendorLeaves,
  vendorMemberships,
  vendors,
  vendorSchedules,
  vendorSkills,
} from '../../db/schema';
import { FeaturesService } from '../../core/features.service';
import { RedisService } from '../../core/redis.service';
import { NotificationsService } from '../../core/notifications.service';
import { distanceMeters, istParts } from '../../core/geo';
import { conflict, forbidden, notFound } from '../../core/errors';
import { RequestContext } from '../../core/request-context';
import { env } from '../../config';
import { OrderStateService } from './order-state.service';
import { PricingService } from '../pricing/pricing.service';
import { computeTotals, Funder } from './totals';

export interface SlotQuery {
  orgId: string;
  serviceIds: string[];
  slotStart: Date;
  slotEnd: Date;
  lat: number;
  lng: number;
  excludeMembershipIds?: string[];
  ignoreOrderId?: string;
}

export interface Candidate {
  membershipId: string;
  vendorId: string;
  userId: string;
  name: string | null;
  distanceKm: number;
  rating: number;
  jobsToday: number;
  score: number;
}

interface AssignmentConfig {
  mode?: 'AUTO' | 'BROADCAST' | 'MANUAL';
  acceptSeconds?: number;
  maxOffers?: number;
  broadcastSize?: number;
  weights?: Partial<Record<'distance' | 'rating' | 'reliability' | 'fairness', number>>;
}

/** Score weights; each org can change them in the ASSIGNMENT feature config. */
const DEFAULT_WEIGHTS = { distance: 0.35, rating: 0.25, reliability: 0.2, fairness: 0.2 };

/**
 * Finds eligible vendors for a job, scores them and offers the job. Auto mode offers one vendor at a time
 * with an accept timer; broadcast offers several at once (first accept wins); manual sends every job to executives.
 */
@Injectable()
export class AssignmentService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Assignment');
  private queue!: Queue;
  private worker?: Worker;
  private connections: ReturnType<RedisService['client']['duplicate']>[] = [];

  constructor(
    private readonly db: DbService,
    private readonly features: FeaturesService,
    private readonly redis: RedisService,
    private readonly notify: NotificationsService,
    private readonly state: OrderStateService,
    private readonly pricing: PricingService,
  ) {}

  onModuleInit(): void {
    const connection = this.redis.client.duplicate();
    this.connections.push(connection);
    this.queue = new Queue('assignment', { connection });
    if (env.runWorkers) {
      this.worker = new Worker(
        'assignment',
        async (job) => {
          if (job.name === 'offer-timeout') await this.onOfferTimeout(job.data.assignmentId);
          if (job.name === 'broadcast-timeout') await this.onBroadcastTimeout(job.data.orderId);
        },
        { connection: this.track(this.redis.client.duplicate()) },
      );
      this.worker.on('failed', (job, err) => this.log.error(`job ${job?.name} failed: ${err.message}`));
    }
  }

  private track<T extends { disconnect(): void }>(c: T): T {
    this.connections.push(c as any);
    return c;
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    for (const c of this.connections) c.disconnect();
  }

  /* ───────────── eligibility and scoring ───────────── */

  async eligible(tx: Tx, q: SlotQuery): Promise<Candidate[]> {
    const serviceIds = [...new Set(q.serviceIds)];
    const ms = await tx
      .select({ m: vendorMemberships, v: vendors, u: users })
      .from(vendorMemberships)
      .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
      .innerJoin(users, eq(users.id, vendors.userId))
      .where(
        and(
          eq(vendorMemberships.orgId, q.orgId),
          eq(vendorMemberships.status, 'ACTIVE'),
          eq(vendorMemberships.online, true),
          eq(vendors.kycStatus, 'APPROVED'),
          eq(users.status, 'ACTIVE'),
          or(isNull(vendorMemberships.validFrom), lte(vendorMemberships.validFrom, q.slotStart)), // a guest works here only for some days
          or(isNull(vendorMemberships.validTo), gte(vendorMemberships.validTo, q.slotEnd)),
          q.excludeMembershipIds?.length ? notInArray(vendorMemberships.id, q.excludeMembershipIds) : undefined,
        ),
      );
    if (!ms.length) return [];
    const ids = ms.map((r) => r.m.id);

    const skills = await tx
      .select({ m: vendorSkills.membershipId, s: vendorSkills.serviceId })
      .from(vendorSkills)
      .where(and(inArray(vendorSkills.membershipId, ids), eq(vendorSkills.approved, true), inArray(vendorSkills.serviceId, serviceIds)));

    const s = istParts(q.slotStart);
    const e = istParts(new Date(q.slotEnd.getTime() - 1));
    const schedules = await tx
      .select()
      .from(vendorSchedules)
      .where(inArray(vendorSchedules.membershipId, ids));
    // Long work: on duty at these hours on every day of it, except the weekly day off
    const weekdays = [s.weekday];
    if (s.ymd !== e.ymd) {
      const off = (await this.features.get<{ weeklyOff?: number }>('MULTI_DAY', q.orgId)).config.weeklyOff ?? 0;
      const days = Math.round((Date.parse(e.ymd) - Date.parse(s.ymd)) / 86400000);
      for (let n = 1; n <= Math.min(days, 6); n++) if ((s.weekday + n) % 7 !== off) weekdays.push((s.weekday + n) % 7);
    }

    const leaves = await tx
      .select({ m: vendorLeaves.membershipId })
      .from(vendorLeaves)
      .where(and(inArray(vendorLeaves.membershipId, ids), eq(vendorLeaves.status, 'APPROVED'), lt(vendorLeaves.fromTs, q.slotEnd), gt(vendorLeaves.toTs, q.slotStart)));

    // The same person may also work for another branch: busy there is busy here
    const vendorIds = sql.param(ms.map((r) => r.v.id));
    const busy = new Set(
      (await tx.execute<{ id: string }>(sql`select vendor_busy(${vendorIds}::uuid[], ${q.slotStart.toISOString()}::timestamptz, ${q.slotEnd.toISOString()}::timestamptz, ${q.ignoreOrderId ?? null}::uuid, ${sql.param(BLOCKING_STATUSES)}::text[]) as id`)).rows.map((r) => r.id),
    );
    const dayStart = new Date(Date.parse(`${s.ymd}T00:00:00Z`) - 330 * 60000);
    const dayEnd = new Date(dayStart.getTime() + 86400000);
    const today = (await tx.execute<{ vendor_id: string; n: number }>(sql`select * from vendor_day_jobs(${vendorIds}::uuid[], ${dayStart.toISOString()}::timestamptz, ${dayEnd.toISOString()}::timestamptz)`)).rows;

    const history = await tx
      .select({ m: orderAssignments.membershipId, status: orderAssignments.status, n: sql<number>`count(*)::int` })
      .from(orderAssignments)
      .where(inArray(orderAssignments.membershipId, ids))
      .groupBy(orderAssignments.membershipId, orderAssignments.status);

    const out: Candidate[] = [];
    for (const { m, v, u } of ms) {
      const has = new Set(skills.filter((x) => x.m === m.id).map((x) => x.s));
      if (!serviceIds.every((id) => has.has(id))) continue;
      const onDuty = weekdays.every((d) => schedules.some((x) => x.membershipId === m.id && x.weekday === d && x.startMin <= s.minutes && x.endMin >= e.minutes + 1));
      if (!onDuty) continue;
      if (leaves.some((x) => x.m === m.id)) continue;
      if (busy.has(v.id)) continue;
      const jobsToday = today.find((x) => x.vendor_id === v.id)?.n ?? 0;
      if (jobsToday >= m.maxJobsPerDay) continue;
      const km = distanceMeters(q.lat, q.lng, m.baseLat, m.baseLng) / 1000;
      if (km > m.radiusKm) continue;
      const offered = history.filter((h) => h.m === m.id && h.status !== 'WITHDRAWN').reduce((a, h) => a + h.n, 0);
      const accepted = history.filter((h) => h.m === m.id && (h.status === 'ACCEPTED' || h.status === 'MANUAL')).reduce((a, h) => a + h.n, 0);
      out.push({
        membershipId: m.id,
        vendorId: v.id,
        userId: u.id,
        name: u.name,
        distanceKm: Math.round(km * 10) / 10,
        rating: Number(v.ratingAvg),
        jobsToday,
        score: 0,
        // reliability and fairness are folded into score below
        ...{ _rel: offered ? accepted / offered : 0.8, _fair: 1 - jobsToday / m.maxJobsPerDay, _dist: 1 - km / m.radiusKm },
      } as Candidate);
    }
    return out;
  }

  score(cands: Candidate[], cfg: AssignmentConfig): Candidate[] {
    const w = { ...DEFAULT_WEIGHTS, ...(cfg.weights ?? {}) };
    return cands
      .map((c: any) => {
        const rating = c.rating > 0 ? c.rating / 5 : 0.7; // new vendors start mid-table
        const score = w.distance * c._dist + w.rating * rating + w.reliability * c._rel + w.fairness * c._fair;
        const { _rel, _fair, _dist, ...rest } = c;
        return { ...rest, score: Math.round(score * 10000) / 10000 };
      })
      .sort((a, b) => b.score - a.score);
  }

  async ranked(tx: Tx, q: SlotQuery): Promise<Candidate[]> {
    const cfg = (await this.features.get<AssignmentConfig>('ASSIGNMENT', q.orgId)).config;
    return this.score(await this.eligible(tx, q), cfg);
  }

  private async slotQueryFor(tx: Tx, orderId: string, exclude: string[] = []): Promise<{ order: typeof orders.$inferSelect; q: SlotQuery }> {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!order) throw notFound('Order');
    const items = await tx.select({ s: orderItems.serviceId }).from(orderItems).where(and(eq(orderItems.orderId, orderId), eq(orderItems.removed, false)));
    const a = order.addressSnapshot as { lat: number; lng: number };
    return {
      order,
      q: { orgId: order.orgId, serviceIds: items.map((i) => i.s), slotStart: order.slotStart, slotEnd: order.slotEnd, lat: a.lat, lng: a.lng, excludeMembershipIds: exclude, ignoreOrderId: orderId },
    };
  }

  /* ───────────── offers ───────────── */

  /** Called after a booking commits. */
  async start(orderId: string): Promise<void> {
    const [order] = await this.db.system((tx) => tx.select().from(orders).where(eq(orders.id, orderId)));
    const cfg = (await this.features.get<AssignmentConfig>('ASSIGNMENT', order.orgId)).config;
    const mode = cfg.mode ?? 'AUTO';
    if (mode === 'MANUAL') {
      await this.db.system((tx) => this.state.transition(tx, order, 'ESCALATED', { kind: 'SYSTEM' }, 'Manual assignment mode'));
      return;
    }
    if (mode === 'BROADCAST') return this.broadcast(orderId, cfg);
    return this.offerNext(orderId);
  }

  async offerNext(orderId: string): Promise<void> {
    const offer = await this.db.system(async (tx) => {
      const prev = await tx.select().from(orderAssignments).where(eq(orderAssignments.orderId, orderId));
      const { order, q } = await this.slotQueryFor(tx, orderId, prev.filter((p) => p.status !== 'WITHDRAWN').map((p) => p.membershipId));
      if (order.status !== 'BOOKED') return null;
      const cfg = (await this.features.get<AssignmentConfig>('ASSIGNMENT', order.orgId)).config;
      const maxOffers = cfg.maxOffers ?? 3;
      const offersSoFar = prev.filter((p) => p.status === 'TIMEOUT' || p.status === 'REJECTED').length;
      const [best] = offersSoFar >= maxOffers ? [] : this.score(await this.eligible(tx, q), cfg);
      if (!best) {
        await this.state.transition(tx, order, 'ESCALATED', { kind: 'SYSTEM' }, offersSoFar ? 'No vendor accepted in time' : 'No eligible vendor');
        return null;
      }
      const secs = cfg.acceptSeconds ?? 60;
      const [a] = await tx
        .insert(orderAssignments)
        .values({ orgId: order.orgId, orderId, membershipId: best.membershipId, status: 'OFFERED', score: String(best.score), expiresAt: new Date(Date.now() + secs * 1000) })
        .returning();
      return { a, best, secs, order };
    });
    if (!offer) return;
    await this.queue.add('offer-timeout', { assignmentId: offer.a.id }, { delay: offer.secs * 1000, jobId: `offer-${offer.a.id}`, removeOnComplete: true });
    await this.notify.send({ to: offer.best.userId, key: 'job.offer', channels: ['PUSH', 'VOICE_CALL'], data: { orderNo: offer.order.orderNo } });
  }

  private async broadcast(orderId: string, cfg: AssignmentConfig): Promise<void> {
    const res = await this.db.system(async (tx) => {
      const { order, q } = await this.slotQueryFor(tx, orderId);
      const top = this.score(await this.eligible(tx, q), cfg).slice(0, cfg.broadcastSize ?? 5);
      if (!top.length) {
        await this.state.transition(tx, order, 'ESCALATED', { kind: 'SYSTEM' }, 'No eligible vendor');
        return null;
      }
      const secs = cfg.acceptSeconds ?? 60;
      const expiresAt = new Date(Date.now() + secs * 1000);
      await tx.insert(orderAssignments).values(top.map((c) => ({ orgId: order.orgId, orderId, membershipId: c.membershipId, status: 'OFFERED', score: String(c.score), expiresAt })));
      return { top, secs, order };
    });
    if (!res) return;
    await this.queue.add('broadcast-timeout', { orderId }, { delay: res.secs * 1000, jobId: `bcast-${orderId}`, removeOnComplete: true });
    for (const c of res.top) await this.notify.send({ to: c.userId, key: 'job.offer', channels: ['PUSH', 'VOICE_CALL'], data: { orderNo: res.order.orderNo } });
  }

  async onOfferTimeout(assignmentId: string): Promise<void> {
    const orderId = await this.db.system(async (tx) => {
      const r = await tx
        .update(orderAssignments)
        .set({ status: 'TIMEOUT', respondedAt: new Date() })
        .where(and(eq(orderAssignments.id, assignmentId), eq(orderAssignments.status, 'OFFERED')))
        .returning({ orderId: orderAssignments.orderId });
      return r[0]?.orderId ?? null;
    });
    if (orderId) await this.offerNext(orderId);
  }

  /** Can the vendor who has this job also do it at another time? */
  async stillFits(tx: Tx, orderId: string, slotStart: Date, slotEnd: Date): Promise<boolean> {
    const { order, q } = await this.slotQueryFor(tx, orderId);
    return !!order.vendorMembershipId && (await this.eligible(tx, { ...q, slotStart, slotEnd })).some((c) => c.membershipId === order.vendorMembershipId);
  }

  /** Every few minutes: offers whose timer got lost (Redis was restarted), and bookings nobody was ever asked about. */
  async pickUpLost(): Promise<void> {
    const late = await this.db.system((tx) => tx.select().from(orderAssignments).where(and(eq(orderAssignments.status, 'OFFERED'), lt(orderAssignments.expiresAt, new Date(Date.now() - 30000)))).limit(200));
    const several = new Set(late.map((a) => a.orderId).filter((id, n, all) => all.indexOf(id) !== n));
    for (const id of several) await this.onBroadcastTimeout(id).catch((e) => this.log.error(`lost offers of ${id}: ${e.message}`));
    for (const a of late) if (!several.has(a.orderId)) await this.onOfferTimeout(a.id).catch((e) => this.log.error(`lost offer ${a.id}: ${e.message}`));
    const alone = await this.db.system((tx) =>
      tx.select({ id: orders.id }).from(orders).where(and(eq(orders.status, 'BOOKED'), lt(orders.updatedAt, new Date(Date.now() - 180000)), sql`not exists (select 1 from order_assignments a where a.order_id = ${orders.id} and a.status = 'OFFERED')`)).limit(200),
    );
    for (const o of alone) await this.start(o.id).catch((e) => this.log.error(`waiting booking ${o.id}: ${e.message}`));
  }

  async onBroadcastTimeout(orderId: string): Promise<void> {
    await this.db.system(async (tx) => {
      await tx.update(orderAssignments).set({ status: 'TIMEOUT', respondedAt: new Date() }).where(and(eq(orderAssignments.orderId, orderId), eq(orderAssignments.status, 'OFFERED')));
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
      if (order?.status === 'BOOKED') await this.state.transition(tx, order, 'ESCALATED', { kind: 'SYSTEM' }, 'No vendor accepted in time');
    });
  }

  /** Vendor accepts an offer. A Redis lock plus the compare-and-set status change make sure only one vendor wins. */
  async accept(assignmentId: string): Promise<{ orderId: string }> {
    const ctx = RequestContext.current();
    const userId = ctx.requireUser();
    const [a] = await this.db.tx((tx) => tx.select().from(orderAssignments).where(eq(orderAssignments.id, assignmentId)));
    if (!a) throw notFound('Offer');
    const release = await this.redis.lock(`order:${a.orderId}:assign`);
    if (!release) throw conflict('JOB_TAKEN', 'Another vendor is taking this job');
    try {
      const order = await this.db.tx(async (tx) => {
        const [m] = await tx
          .select({ m: vendorMemberships, v: vendors })
          .from(vendorMemberships)
          .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
          .where(eq(vendorMemberships.id, a.membershipId));
        if (!m || (await this.userIdOfVendor(tx, m.v.id)) !== userId) throw forbidden('NOT_YOUR_OFFER', 'This offer is not for you');
        const [cur] = await tx.select().from(orderAssignments).where(eq(orderAssignments.id, assignmentId));
        if (cur.status !== 'OFFERED' || (cur.expiresAt && cur.expiresAt < new Date())) throw conflict('OFFER_EXPIRED', 'This offer has expired');
        const [order] = await tx.select().from(orders).where(eq(orders.id, a.orderId));
        if (order.status !== 'BOOKED' && order.status !== 'ESCALATED') throw conflict('JOB_TAKEN', 'This job is no longer available');

        // Two offers for the same time may both be open; a vendor can hold only one job in a slot.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${m.v.id}))`);
        const [clash] = await tx
          .select({ id: orders.id })
          .from(orders)
          .innerJoin(vendorMemberships, eq(vendorMemberships.id, orders.vendorMembershipId))
          .where(
            and(
              eq(vendorMemberships.vendorId, m.v.id),
              inArray(orders.status, BLOCKING_STATUSES as string[]),
              lt(orders.slotStart, order.slotEnd),
              gt(orders.slotEnd, order.slotStart),
            ),
          )
          .limit(1);
        if (clash) throw conflict('TIME_CLASH', 'You already have a job at this time');

        await this.applyVendor(tx, order, a.membershipId, m.m.commissionTier);
        await this.state.transition(tx, order, 'ASSIGNED', { kind: 'VENDOR', id: userId }, 'Accepted offer', { vendorMembershipId: a.membershipId });
        await tx.update(orderAssignments).set({ status: 'ACCEPTED', respondedAt: new Date() }).where(eq(orderAssignments.id, assignmentId));
        await tx
          .update(orderAssignments)
          .set({ status: 'WITHDRAWN', respondedAt: new Date() })
          .where(and(eq(orderAssignments.orderId, a.orderId), eq(orderAssignments.status, 'OFFERED')));
        return order;
      });
      await this.notify.send({ to: order.customerId, key: 'order.assigned', lang: order.customerLang, channels: ['PUSH', 'SMS'], data: { orderId: order.id, orderNo: order.orderNo } });
      return { orderId: order.id };
    } finally {
      await release();
    }
  }

  async reject(assignmentId: string): Promise<void> {
    const userId = RequestContext.current().requireUser();
    const orderId = await this.db.tx(async (tx) => {
      const [row] = await tx
        .select({ a: orderAssignments, v: vendors })
        .from(orderAssignments)
        .innerJoin(vendorMemberships, eq(vendorMemberships.id, orderAssignments.membershipId))
        .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
        .where(eq(orderAssignments.id, assignmentId));
      if (!row || row.v.userId !== userId) throw notFound('Offer');
      if (row.a.status !== 'OFFERED') return null;
      await tx.update(orderAssignments).set({ status: 'REJECTED', respondedAt: new Date() }).where(eq(orderAssignments.id, assignmentId));
      return row.a.orderId;
    });
    if (orderId) await this.offerNext(orderId);
  }

  /** Executive or admin assigns (or reassigns) a vendor. The vendor must be eligible for the slot. */
  async manualAssign(orderId: string, membershipId: string, note?: string): Promise<void> {
    const ctx = RequestContext.current();
    const { order, previous } = await this.db.tx(async (tx) => {
      const { order, q } = await this.slotQueryFor(tx, orderId);
      ctx.assertPerm('order.assign', order.orgId);
      if (!['BOOKED', 'ESCALATED', 'ASSIGNED'].includes(order.status)) throw conflict('INVALID_TRANSITION', `Cannot assign an order in ${order.status}`);
      const [m] = await tx.select().from(vendorMemberships).where(eq(vendorMemberships.id, membershipId));
      if (m) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${m.vendorId}))`); // another branch may be giving them a job right now
      const ok = !!m && (await this.eligible(tx, q)).some((c) => c.membershipId === membershipId);
      if (!ok) throw conflict('VENDOR_NOT_AVAILABLE', 'This vendor is not available for this slot');
      const previous = order.vendorMembershipId;
      await tx
        .update(orderAssignments)
        .set({ status: 'WITHDRAWN', respondedAt: new Date() })
        .where(and(eq(orderAssignments.orderId, orderId), eq(orderAssignments.status, 'OFFERED')));
      await tx.insert(orderAssignments).values({ orgId: order.orgId, orderId, membershipId, status: 'MANUAL', respondedAt: new Date() });
      await this.applyVendor(tx, order, membershipId, m.commissionTier);
      await this.state.transition(tx, order, 'ASSIGNED', { kind: 'STAFF', id: ctx.userId }, note ?? (previous ? 'Reassigned' : 'Assigned by staff'), { vendorMembershipId: membershipId });
      return { order, previous };
    });
    await this.notify.send({
      to: order.customerId,
      key: previous ? 'order.vendor_changed' : 'order.assigned',
      lang: order.customerLang,
      channels: ['PUSH', 'SMS'],
      data: { orderId, orderNo: order.orderNo },
    });
    // The new vendor must know, and the old one must not go
    const ids = [membershipId, ...(previous && previous !== membershipId ? [previous] : [])];
    const who = await this.db.system((tx) => tx.select({ id: vendorMemberships.id, userId: vendors.userId }).from(vendorMemberships).innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId)).where(inArray(vendorMemberships.id, ids)));
    for (const w of who) await this.notify.send({ to: w.userId, key: w.id === membershipId ? 'job.assigned' : 'job.cancelled', channels: ['PUSH', 'SMS'], data: { orderId, orderNo: order.orderNo } });
  }

  /** Re-resolve commission now that the vendor is known (vendor-specific and tier rules). Prices stay frozen. */
  private async applyVendor(tx: Tx, order: typeof orders.$inferSelect, membershipId: string, tier: string | null): Promise<void> {
    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    const live = items.filter((i) => !i.removed);
    if (!live.length) return;
    const lines = await this.pricing.priceLines(tx, order.orgId, live.map((i) => ({ variantId: i.variantId, qty: i.qty })), membershipId, tier, true);
    for (let k = 0; k < live.length; k++) {
      await tx.update(orderItems).set({ commissionPct: String(lines[k].commissionPct) }).where(eq(orderItems.id, live[k].id));
      live[k].commissionPct = String(lines[k].commissionPct);
    }
    const t = computeTotals(
      items.map((i) => ({ qty: i.qty, unitPricePaise: i.unitPricePaise, commissionPct: Number(i.commissionPct), isExtra: i.isExtra, approved: !!i.approvedAt, removed: i.removed })),
      order.discountPaise,
      order.discountFundedBy as Funder,
      order.visitPayPaise,
    );
    await tx.update(orders).set({ commissionPaise: t.commissionPaise }).where(eq(orders.id, order.id));
    order.commissionPaise = t.commissionPaise;
  }

  private async userIdOfVendor(tx: Tx, vendorId: string): Promise<string | undefined> {
    const [v] = await tx.select({ u: vendors.userId }).from(vendors).where(eq(vendors.id, vendorId));
    return v?.u;
  }
}
