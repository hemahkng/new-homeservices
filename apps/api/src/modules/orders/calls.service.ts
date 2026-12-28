import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { env } from '../../config';
import { conflict, notFound } from '../../core/errors';
import { FeaturesService } from '../../core/features.service';
import { NotificationsService } from '../../core/notifications.service';
import { RequestContext } from '../../core/request-context';
import { safeEqual } from '../../core/crypto';
import { DbService } from '../../db/db.service';
import { callLogs, leads, orders, users, vendorMemberships, vendors } from '../../db/schema';
import { Exotel } from '../../providers/exotel';

interface CallsConfig {
  maxCallsPerOrder?: number;
  /** Customers and vendors cannot ring each other between these Indian times. */
  nightBlock?: [string, string];
  record?: boolean;
}
type Side = 'CUSTOMER' | 'VENDOR';
/** Customer and vendor may talk only while a job is on. */
export const TALKING = ['ASSIGNED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'];

export function inNight(block: [string, string] | undefined, now = new Date()): boolean {
  if (!block) return false;
  const t = new Date(now.getTime() + env.timezoneOffsetMinutes * 60000).toISOString().slice(11, 16);
  const [from, to] = block;
  return from <= to ? t >= from && t < to : t >= from || t < to;
}

/** Calls through our own number: both phones ring, nobody sees a number, and every call is written down. */
@Injectable()
export class CallsService {
  constructor(
    private readonly db: DbService,
    private readonly features: FeaturesService,
    private readonly exotel: Exotel,
    private readonly notify: NotificationsService,
  ) {}

  /** Whether apps should show the call button for this order. */
  async possible(orgId: string, status: string): Promise<boolean> {
    return this.exotel.ready && TALKING.includes(status) && (await this.features.get('CALLS', orgId)).enabled;
  }

  get ready(): boolean {
    return this.exotel.ready;
  }

  /** Customer ↔ vendor, about one job. */
  async byParty(orderId: string, side: Side) {
    const userId = RequestContext.current().requireUser();
    const p = await this.parties(orderId);
    if (!p || (side === 'CUSTOMER' ? p.customer.id : p.vendor?.id) !== userId || !p.vendor) throw notFound('Order');
    const f = await this.features.get<CallsConfig>('CALLS', p.order.orgId);
    if (!f.enabled || !TALKING.includes(p.order.status)) throw conflict('CALLS_OFF', 'Calling is not possible for this job now');
    if (inNight(f.config.nightBlock)) throw conflict('CALLS_NIGHT', 'Calling is closed at night');
    return this.start({
      orgId: p.order.orgId, orderId, by: userId, byKind: side, toKind: side === 'CUSTOMER' ? 'VENDOR' : 'CUSTOMER', max: f.config.maxCallsPerOrder ?? 5, record: f.config.record === true,
      from: side === 'CUSTOMER' ? p.customer.mobile : p.vendor.mobile, to: side === 'CUSTOMER' ? p.vendor.mobile : p.customer.mobile,
    });
  }

  /** The office rings a customer or vendor. The staff member's own phone rings first; they never see the number. */
  async byStaff(orderId: string, to: Side) {
    const p = await this.parties(orderId);
    if (!p) throw notFound('Order');
    RequestContext.current().assertPerm('order.view', p.order.orgId);
    const other = to === 'CUSTOMER' ? p.customer : p.vendor;
    if (!other) throw notFound('Vendor');
    return this.fromStaff(p.order.orgId, other.mobile, to, { orderId });
  }

  async byStaffToLead(leadId: string) {
    const l = await this.db.tx(async (tx) => (await tx.select().from(leads).where(eq(leads.id, leadId)))[0]);
    if (!l) throw notFound('Lead');
    RequestContext.current().assertPerm('lead.manage', l.orgId);
    return this.fromStaff(l.orgId, l.mobile, l.source === 'VENDOR_HELP' ? 'VENDOR' : 'CUSTOMER', { leadId });
  }

  private async fromStaff(orgId: string, to: string, toKind: Side, about: { orderId?: string; leadId?: string }) {
    const by = RequestContext.current().requireUser();
    const [me] = await this.db.system((tx) => tx.select().from(users).where(eq(users.id, by)));
    const f = await this.features.get<CallsConfig>('CALLS', orgId);
    return this.start({ orgId, ...about, by, byKind: 'STAFF', toKind, from: me.mobile, to, max: 30, record: f.config.record === true });
  }

  private async start(c: { orgId: string; orderId?: string; leadId?: string; by: string; byKind: string; toKind: string; from: string; to: string; max: number; record: boolean }) {
    if (!this.exotel.ready) throw conflict('CALLS_OFF', 'No calling service is connected');
    const log = await this.db.tx(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'call:' + c.by}))`);
      const about = c.orderId ? eq(callLogs.orderId, c.orderId) : eq(callLogs.leadId, c.leadId!);
      const mine = await tx.select().from(callLogs).where(and(about, eq(callLogs.byUserId, c.by), gte(callLogs.createdAt, new Date(Date.now() - 86400000)))).orderBy(desc(callLogs.createdAt));
      if (mine[0]?.status === 'STARTED' && Date.now() - mine[0].createdAt.getTime() < 30000) throw conflict('CALL_RUNNING', 'Your phone is already ringing');
      if (mine.filter((x) => x.status !== 'FAILED').length >= c.max) throw conflict('TOO_MANY_CALLS', 'You have called too many times today. Ask the office.');
      const [row] = await tx.insert(callLogs).values({ orgId: c.orgId, orderId: c.orderId ?? null, leadId: c.leadId ?? null, byUserId: c.by, byKind: c.byKind, toKind: c.toKind, status: 'STARTED' }).returning();
      return row;
    }, [c.orgId]);
    const set = (v: Partial<typeof callLogs.$inferInsert>) => this.db.tx((tx) => tx.update(callLogs).set(v).where(eq(callLogs.id, log.id)), [c.orgId]);
    try {
      const { sid } = await this.exotel.connect(c.from, c.to, log.id, c.record);
      await set({ providerSid: sid });
    } catch (e) {
      await this.notify.note('EXOTEL', e);
      await set({ status: 'FAILED' });
      throw conflict('CALL_FAILED', 'The call could not be connected. Try again.');
    }
    return { ringing: true };
  }

  /** Exotel tells how a call ended. The address holds a secret, because Exotel does not sign its reports. */
  async report(secret: string, b: Record<string, any>) {
    const right = env.providers.exotelWebhookSecret;
    if (!right || !safeEqual(right, secret)) throw notFound('Route');
    const ref = String(b.CustomField ?? '');
    const sid = String(b.CallSid ?? '');
    const status = { completed: 'COMPLETED', 'no-answer': 'NO_ANSWER', busy: 'NO_ANSWER', failed: 'FAILED', canceled: 'NO_ANSWER' }[String(b.Status ?? '').toLowerCase()];
    if (!status || (!sid && !ref)) return { ignored: true };
    const seconds = Number(b.ConversationDuration ?? b.Legs?.[1]?.OnCallDuration ?? 0);
    await this.db.system((tx) =>
      tx
        .update(callLogs)
        .set({ status, seconds: Number.isFinite(seconds) ? Math.round(seconds) : null, ...(sid && { providerSid: sid }) })
        .where(and(/^[0-9a-f-]{36}$/i.test(ref) ? eq(callLogs.id, ref) : eq(callLogs.providerSid, sid), inArray(callLogs.status, ['STARTED', 'FAILED']))),
    );
    return { ok: true };
  }

  /** For the office: who rang whom about this order, and how long they spoke. */
  async forOrder(orderId: string) {
    return this.db.tx(async (tx) => {
      const rows = await tx.select({ c: callLogs, name: users.name }).from(callLogs).leftJoin(users, eq(users.id, callLogs.byUserId)).where(eq(callLogs.orderId, orderId)).orderBy(desc(callLogs.createdAt)).limit(50);
      return rows.map(({ c, name }) => ({ id: c.id, by: name, byKind: c.byKind, toKind: c.toKind, status: c.status, seconds: c.seconds, at: c.createdAt }));
    });
  }

  private parties(orderId: string) {
    return this.db.tx(async (tx) => {
      const [r] = await tx.select({ order: orders, customer: users }).from(orders).innerJoin(users, eq(users.id, orders.customerId)).where(eq(orders.id, orderId));
      if (!r) return null;
      const [v] = r.order.vendorMembershipId
        ? await tx.select({ u: users }).from(vendorMemberships).innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId)).innerJoin(users, eq(users.id, vendors.userId)).where(eq(vendorMemberships.id, r.order.vendorMembershipId))
        : [];
      return { ...r, vendor: v?.u ?? null };
    });
  }
}
