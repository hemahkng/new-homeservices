import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import { COMPLAINT_KINDS, ComplaintKind, OrderStatus, RATING_TAGS, URGENT_COMPLAINTS } from '@hs/shared';
import { AuditService } from '../../core/audit.service';
import { badRequest, conflict, notFound } from '../../core/errors';
import { FilesService } from '../../core/files.service';
import { NotificationsService } from '../../core/notifications.service';
import { RequestContext } from '../../core/request-context';
import { DbService, Tx } from '../../db/db.service';
import { complaints, orderItems, orders, orgs, ratings, users, variants, vendorMemberships, vendors } from '../../db/schema';

type OrderRow = typeof orders.$inferSelect;
type Complaint = typeof complaints.$inferSelect;
const DAY = 86400000;
const RATE_DAYS = 14;
const COMPLAIN_DAYS = 30;
const MAX_PHOTOS = 4;

/** What happens after the job: the customer's rating, complaints and how the office settles them. */
@Injectable()
export class AftercareService {
  constructor(
    private readonly db: DbService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly notify: NotificationsService,
  ) {}

  private get ctx() {
    return RequestContext.current();
  }

  /* ───────────── customer ───────────── */

  /** The parts of the customer's order page that come after the job. */
  async forCustomer(tx: Tx, o: OrderRow) {
    const [r] = await tx.select().from(ratings).where(eq(ratings.orderId, o.id));
    const cs = await tx.select().from(complaints).where(eq(complaints.orderId, o.id)).orderBy(desc(complaints.createdAt));
    const open = cs.some((c) => c.status !== 'RESOLVED');
    return {
      rating: r ? { stars: r.stars } : null,
      canRate: !r && this.rateable(o),
      canComplain: !open && Date.now() < (await this.complainUntil(tx, o)),
      complaints: cs.map((c) => ({ id: c.id, kind: c.kind, status: c.status, resolution: c.resolution, photos: c.photos.length, createdAt: c.createdAt })),
    };
  }

  private rateable(o: OrderRow): boolean {
    return !!o.vendorMembershipId && (['COMPLETED', 'PAID', 'CLOSED'] as OrderStatus[]).includes(o.status as OrderStatus) && Date.now() < o.slotEnd.getTime() + RATE_DAYS * DAY;
  }

  /** Thirty days after the visit, or as long as the work is under warranty. */
  private async complainUntil(tx: Tx, o: OrderRow): Promise<number> {
    if (o.status === 'PENDING_PAYMENT') return 0;
    const [w] = await tx.select({ d: sql<number>`coalesce(max(${variants.warrantyDays}), 0)::int` }).from(orderItems).innerJoin(variants, eq(variants.id, orderItems.variantId)).where(and(eq(orderItems.orderId, o.id), eq(orderItems.removed, false)));
    return o.slotEnd.getTime() + Math.max(COMPLAIN_DAYS, w.d) * DAY;
  }

  async underWarranty(tx: Tx, o: OrderRow): Promise<boolean> {
    return Date.now() < (await this.complainUntil(tx, o));
  }

  private async mine(tx: Tx, orderId: string): Promise<OrderRow> {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!o || o.customerId !== this.ctx.requireUser()) throw notFound('Order');
    return o;
  }

  async rate(orderId: string, input: { stars: number; tags?: string[]; comment?: string }) {
    await this.db.tx(async (tx) => {
      const o = await this.mine(tx, orderId);
      if (!this.rateable(o)) throw conflict('CANNOT_RATE', 'This job cannot be rated');
      const known: readonly string[] = input.stars >= 4 ? RATING_TAGS.good : RATING_TAGS.bad;
      const [made] = await tx
        .insert(ratings)
        .values({ orderId, orgId: o.orgId, membershipId: o.vendorMembershipId!, stars: input.stars, tags: [...new Set(input.tags ?? [])].filter((t) => known.includes(t)), comment: input.comment?.trim() || null })
        .onConflictDoNothing()
        .returning();
      if (!made) throw conflict('ALREADY_RATED', 'You have already rated this job');
      const [m] = await tx.select().from(vendorMemberships).where(eq(vendorMemberships.id, o.vendorMembershipId!));
      await tx
        .update(vendors)
        .set({ ratingAvg: sql`round((${vendors.ratingAvg} * ${vendors.ratingCount} + ${input.stars}) / (${vendors.ratingCount} + 1), 2)`, ratingCount: sql`${vendors.ratingCount} + 1` })
        .where(eq(vendors.id, m.vendorId));
    });
    return { ok: true };
  }

  async complain(orderId: string, input: { kind: ComplaintKind; text?: string }) {
    return this.db.tx(async (tx) => {
      const o = await this.mine(tx, orderId);
      if (Date.now() >= (await this.complainUntil(tx, o))) throw conflict('TOO_LATE', 'The time to complain about this job is over');
      return this.open(tx, o, input);
    });
  }

  private async open(tx: Tx, o: OrderRow, input: { kind: ComplaintKind; text?: string }) {
    if (!COMPLAINT_KINDS.includes(input.kind)) throw badRequest('VALIDATION', 'Unknown kind of complaint');
    const urgent = URGENT_COMPLAINTS.includes(input.kind);
    const [c] = await tx
      .insert(complaints)
      .values({ orgId: o.orgId, orderId: o.id, kind: input.kind, urgent, text: input.text?.trim() || null, dueAt: new Date(Date.now() + (urgent ? 2 : 24) * 3600000), createdBy: this.ctx.requireUser() })
      .onConflictDoNothing()
      .returning();
    if (!c) throw conflict('COMPLAINT_OPEN', 'We are already working on a complaint for this job');
    await this.audit.write(tx, { orgId: o.orgId, action: 'COMPLAINT_OPENED', entity: 'complaint', entityId: c.id, after: { kind: c.kind, orderNo: o.orderNo } });
    return { id: c.id };
  }

  async addPhoto(complaintId: string, data: Buffer | undefined) {
    const check = (tx: Tx) =>
      tx
        .select({ c: complaints })
        .from(complaints)
        .innerJoin(orders, eq(orders.id, complaints.orderId))
        .where(and(eq(complaints.id, complaintId), eq(orders.customerId, this.ctx.requireUser())))
        .for('update')
        .then(([r]) => {
          if (!r) throw notFound('Complaint');
          if (r.c.status === 'RESOLVED' || r.c.photos.length >= MAX_PHOTOS) throw conflict('TOO_MANY_PHOTOS', 'No more photos can be added');
          return r.c;
        });
    await this.db.tx(check); // refuse before anything is written to disk
    const f = await this.files.save('complaints', data, false);
    return this.db.tx(async (tx) => {
      const c = await check(tx);
      await tx.update(complaints).set({ photos: [...c.photos, f] }).where(eq(complaints.id, c.id));
      return { photos: c.photos.length + 1 };
    });
  }

  /* ───────────── office ───────────── */

  async list(status?: string) {
    return this.db.tx(async (tx) => {
      const rows = await tx
        .select({ c: complaints, orderNo: orders.orderNo, customer: users.name, org: orgs.code })
        .from(complaints)
        .innerJoin(orders, eq(orders.id, complaints.orderId))
        .innerJoin(orgs, eq(orgs.id, complaints.orgId))
        .leftJoin(users, eq(users.id, orders.customerId))
        .where(status === 'RESOLVED' ? eq(complaints.status, 'RESOLVED') : ne(complaints.status, 'RESOLVED'))
        .orderBy(...(status === 'RESOLVED' ? [desc(complaints.resolvedAt)] : [desc(complaints.urgent), asc(complaints.dueAt)]))
        .limit(200);
      return rows.map((r) => ({ ...this.view(r.c), orderNo: r.orderNo, customer: r.customer, org: r.org }));
    });
  }

  private view(c: Complaint) {
    const { photos, createdBy: _, ...rest } = c;
    return { ...rest, photos: photos.length, late: c.status !== 'RESOLVED' && c.dueAt < new Date() };
  }

  private async managed(tx: Tx, id: string): Promise<Complaint> {
    const [c] = await tx.select().from(complaints).where(eq(complaints.id, id)).for('update');
    if (!c) throw notFound('Complaint');
    this.ctx.assertPerm('complaint.manage', c.orgId);
    return c;
  }

  /** Taken on the phone, for a customer who does not use the app. */
  async openByStaff(input: { orderId: string; kind: ComplaintKind; text?: string }) {
    return this.db.tx(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, input.orderId));
      if (!o) throw notFound('Order');
      this.ctx.assertPerm('complaint.manage', o.orgId);
      return this.open(tx, o, input);
    });
  }

  /** What the office did. For the office only; the customer sees the final answer. */
  async note(id: string, text: string) {
    return this.db.tx(async (tx) => {
      const c = await this.managed(tx, id);
      if (c.status === 'RESOLVED') throw conflict('ALREADY_DECIDED', 'This complaint is closed');
      const [u] = await tx.select({ name: users.name }).from(users).where(eq(users.id, this.ctx.requireUser()));
      const [n] = await tx.update(complaints).set({ status: 'IN_PROGRESS', notes: [...c.notes, { at: new Date().toISOString(), by: u.name, text: text.trim() }] }).where(eq(complaints.id, id)).returning();
      return this.view(n);
    });
  }

  async resolve(id: string, resolution: string) {
    const { c, o } = await this.db.tx(async (tx) => {
      const c = await this.managed(tx, id);
      if (c.status === 'RESOLVED') throw conflict('ALREADY_DECIDED', 'This complaint is closed');
      const [done] = await tx.update(complaints).set({ status: 'RESOLVED', resolution: resolution.trim(), resolvedAt: new Date() }).where(eq(complaints.id, id)).returning();
      const [o] = await tx.select().from(orders).where(eq(orders.id, c.orderId));
      await this.audit.write(tx, { orgId: c.orgId, action: 'COMPLAINT_RESOLVED', entity: 'complaint', entityId: id, after: { kind: c.kind, orderNo: o.orderNo }, reason: resolution });
      return { c: done, o };
    });
    await this.notify.send({ to: o.customerId, key: 'complaint.resolved', lang: o.customerLang, channels: ['PUSH', 'SMS'], data: { orderId: o.id, orderNo: o.orderNo } });
    return this.view(c);
  }

  async photo(id: string, n: number): Promise<{ data: Buffer; mime: string }> {
    const p = await this.db.tx(async (tx) => {
      const [c] = await tx.select().from(complaints).where(eq(complaints.id, id));
      if (!c?.photos[n]) throw notFound('Photo');
      this.ctx.assertPerm('complaint.manage', c.orgId);
      return c.photos[n];
    });
    return { data: await this.files.read(p.fileKey), mime: p.mime };
  }

  /** Rating, last words of customers, complaints, and whether the vendor gets jobs. */
  async vendorRecord(membershipId: string) {
    return this.db.tx(async (tx) => {
      const [m] = await tx.select({ m: vendorMemberships, v: vendors }).from(vendorMemberships).innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId)).where(eq(vendorMemberships.id, membershipId));
      if (!m) throw notFound('Vendor');
      this.ctx.assertPerm('vendor.view', m.m.orgId);
      const rs = await tx.select({ r: ratings, orderNo: orders.orderNo }).from(ratings).innerJoin(orders, eq(orders.id, ratings.orderId)).where(eq(ratings.membershipId, membershipId)).orderBy(desc(ratings.createdAt)).limit(20);
      const cs = await tx.select({ c: complaints, orderNo: orders.orderNo }).from(complaints).innerJoin(orders, eq(orders.id, complaints.orderId)).where(eq(orders.vendorMembershipId, membershipId)).orderBy(desc(complaints.createdAt)).limit(20);
      return {
        status: m.m.status,
        rating: Number(m.v.ratingAvg),
        ratingCount: m.v.ratingCount,
        ratings: rs.map(({ r, orderNo }) => ({ orderId: r.orderId, orderNo, stars: r.stars, tags: r.tags, comment: r.comment, createdAt: r.createdAt })),
        complaints: cs.map(({ c, orderNo }) => ({ id: c.id, orderId: c.orderId, orderNo, kind: c.kind, status: c.status, createdAt: c.createdAt })),
      };
    });
  }

  /** Someone stopped at home must not go on working as a guest elsewhere. */
  private stopGuests(vendorId: string, reason: string): Promise<void> {
    return this.db.system(async (tx) => {
      const gs = await tx.update(vendorMemberships).set({ status: 'BLOCKED' }).where(and(eq(vendorMemberships.vendorId, vendorId), eq(vendorMemberships.type, 'GUEST'), eq(vendorMemberships.status, 'ACTIVE'))).returning();
      for (const g of gs) await this.audit.write(tx, { orgId: g.orgId, action: 'VENDOR_BLOCKED', entity: 'vendor', entityId: g.id, reason });
    });
  }

  /** Stop or allow new jobs. Jobs already given stay until someone reassigns them, so their number is returned. */
  async setVendorActive(membershipId: string, active: boolean, reason: string) {
    return this.db.tx(async (tx) => {
      const [m] = await tx.select().from(vendorMemberships).where(eq(vendorMemberships.id, membershipId)).for('update');
      if (!m) throw notFound('Vendor');
      this.ctx.assertPerm('vendor.kyc.approve', m.orgId);
      const [from, to] = active ? ['BLOCKED', 'ACTIVE'] : ['ACTIVE', 'BLOCKED'];
      if (m.status !== from) throw conflict('ALREADY_DECIDED', 'Nothing to change');
      await tx.update(vendorMemberships).set({ status: to }).where(eq(vendorMemberships.id, membershipId));
      if (!active && m.type === 'HOME') await this.stopGuests(m.vendorId, reason);
      await this.audit.write(tx, { orgId: m.orgId, action: active ? 'VENDOR_UNBLOCKED' : 'VENDOR_BLOCKED', entity: 'vendor', entityId: membershipId, reason });
      const left = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.vendorMembershipId, membershipId), inArray(orders.status, ['ASSIGNED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS']), gte(orders.slotEnd, new Date(Date.now() - DAY))));
      return { status: to, openJobs: left.length };
    });
  }
}
