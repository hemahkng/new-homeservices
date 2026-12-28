import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { FilesService } from '../../core/files.service';
import { CouponsService } from './coupons.service';
import { DbService, Tx } from '../../db/db.service';
import { addresses, leads, orderItems, users } from '../../db/schema';
import { RequestContext } from '../../core/request-context';
import { RedisService } from '../../core/redis.service';
import { conflict, notFound } from '../../core/errors';
import { LocationsService } from '../locations/locations.service';
import { PricingService, PriceItem } from '../pricing/pricing.service';
import { OrdersService } from './orders.service';
import { AssignmentService } from './assignment.service';
import { AuthService } from '../auth/auth.service';

export interface ConvertLeadInput {
  name?: string;
  address: { line1: string; line2?: string; landmark?: string; area: string; city: string; pincode: string; lat: number; lng: number };
  items: PriceItem[];
  slotStart: string;
  membershipId?: string; // assign straight away
  couponCode?: string;
}

/** Anyone can send this without logging in, so only known fields of a sane size are stored. */
export function tidyContext(c: Record<string, unknown> = {}) {
  const cart = Array.isArray(c.cart) ? (c.cart as Record<string, unknown>[]) : [];
  return {
    ...(typeof c.screen === 'string' && { screen: c.screen.slice(0, 120) }),
    voiceMode: c.voiceMode === true,
    cart: cart
      .slice(0, 30)
      .filter((l) => typeof l?.code === 'string' && Number.isInteger(l.qty) && (l.qty as number) > 0 && (l.qty as number) <= 50)
      .map((l) => ({ code: (l.code as string).slice(0, 60), qty: l.qty as number })),
  };
}

/** "Talk to us" call-backs, phone and missed-call leads, and converting a lead into a booked, assigned order. */
@Injectable()
export class LeadsService {
  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly locations: LocationsService,
    private readonly pricing: PricingService,
    private readonly orders: OrdersService,
    private readonly assignment: AssignmentService,
    private readonly auth: AuthService,
    private readonly files: FilesService,
    private readonly coupons: CouponsService,
  ) {}

  /** Public: the "Call me back" button. Routed to the org that serves the customer's location. */
  async callMeBack(input: { mobile: string; name?: string; lang?: string; lat: number; lng: number; context?: Record<string, unknown> }) {
    const mobile = this.auth.normaliseMobile(input.mobile);
    await this.notTooOften(mobile);
    const where = await this.locations.resolve(input.lat, input.lng);
    if (!where.orgId) throw conflict('NOT_SERVED', 'We do not serve this area yet');
    const [lead] = await this.db.tx(
      (tx) =>
        tx
          .insert(leads)
          .values({ orgId: where.orgId!, mobile, name: input.name, lang: input.lang ?? where.defaultLang ?? 'ta', source: 'CALL_ME_BACK', context: tidyContext(input.context) })
          .returning({ id: leads.id }),
      [where.orgId],
    );
    return { leadId: lead.id, message: 'An executive will call you shortly' };
  }

  private async notTooOften(mobile: string): Promise<void> {
    const n = await this.redis.client.incr(`lead:rate:${mobile}`);
    if (n === 1) await this.redis.client.expire(`lead:rate:${mobile}`, 3600);
    if (n > 3) throw new HttpException({ code: 'RATE_LIMIT', message: 'We already have your request; we will call you soon.', messageKey: 'errors.lead_rate_limit' }, HttpStatus.TOO_MANY_REQUESTS);
  }

  /** "I do not know what it is called": the customer sends photos, the office looks and calls back. */
  async fromPhotos(input: { lat: number; lng: number; text?: string; voiceMode?: boolean }): Promise<{ leadId: string }> {
    const userId = RequestContext.current().requireUser();
    const [u] = await this.db.system((tx) => tx.select().from(users).where(eq(users.id, userId)));
    const where = await this.locations.resolve(input.lat, input.lng);
    if (!where.orgId) throw conflict('NOT_SERVED', 'We do not serve this area yet');
    await this.notTooOften(u.mobile);
    const [l] = await this.db.tx(
      (tx) => tx.insert(leads).values({ orgId: where.orgId!, mobile: u.mobile, name: u.name, lang: u.lang, source: 'PHOTO', context: { voiceMode: input.voiceMode === true, text: input.text?.trim() || undefined }, createdBy: userId }).returning({ id: leads.id }),
      [where.orgId],
    );
    return { leadId: l.id };
  }

  async addPhoto(leadId: string, data: Buffer | undefined): Promise<{ photos: number }> {
    const userId = RequestContext.current().requireUser();
    const check = async (tx: Tx) => {
      const [l] = await tx.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.createdBy, userId))).for('update');
      if (!l || l.source !== 'PHOTO') throw notFound('Request');
      if (l.photos.length >= 4 || !['NEW', 'CONTACTED', 'FOLLOW_UP'].includes(l.status)) throw conflict('TOO_MANY_PHOTOS', 'No more photos can be added');
      return l;
    };
    await this.db.system(check);
    const f = await this.files.save('leads', data, false);
    return this.db.system(async (tx) => {
      const l = await check(tx);
      await tx.update(leads).set({ photos: [...l.photos, f] }).where(eq(leads.id, leadId));
      return { photos: l.photos.length + 1 };
    });
  }

  async photo(leadId: string, n: number): Promise<{ data: Buffer; mime: string }> {
    const p = await this.db.tx(async (tx) => {
      const [l] = await tx.select().from(leads).where(eq(leads.id, leadId));
      if (!l?.photos[n]) throw notFound('Photo');
      RequestContext.current().assertPerm('lead.manage', l.orgId);
      return l.photos[n];
    });
    return { data: await this.files.read(p.fileKey), mime: p.mime };
  }

  async create(input: { orgId: string; mobile: string; name?: string; lang?: string; source: string; context?: Record<string, unknown> }) {
    RequestContext.current().assertPerm('lead.manage', input.orgId);
    const mobile = this.auth.normaliseMobile(input.mobile);
    const [lead] = await this.db.tx((tx) =>
      tx.insert(leads).values({ orgId: input.orgId, mobile, name: input.name, lang: input.lang ?? 'ta', source: input.source, context: input.context ?? {}, createdBy: RequestContext.current().userId }).returning(),
    );
    return lead;
  }

  async list(status?: string) {
    return this.db.tx((tx) =>
      tx.select().from(leads).where(status ? inArray(leads.status, status.split(',')) : undefined).orderBy(desc(leads.createdAt)).limit(200),
    ).then((l) => l.map((x) => ({ ...x, photos: x.photos.length })));
  }

  async update(id: string, patch: { status?: string; followUpAt?: string; name?: string }) {
    return this.db.tx(async (tx) => {
      const [l] = await tx.select().from(leads).where(eq(leads.id, id));
      if (!l) throw notFound('Lead');
      RequestContext.current().assertPerm('lead.manage', l.orgId);
      const [u] = await tx
        .update(leads)
        .set({ status: patch.status ?? l.status, name: patch.name ?? l.name, followUpAt: patch.followUpAt ? new Date(patch.followUpAt) : l.followUpAt })
        .where(eq(leads.id, id))
        .returning();
      return u;
    });
  }

  /**
   * One-screen phone booking: find or create the customer, save the address, price the services, book the slot
   * and (optionally) assign the chosen vendor — all in one transaction.
   */
  async convert(leadId: string, input: ConvertLeadInput) {
    const ctx = RequestContext.current();
    const where = await this.locations.resolve(input.address.lat, input.address.lng, input.address.pincode);
    const made = await this.db.tx(async (tx) => {
      const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId));
      if (!lead) throw notFound('Lead');
      ctx.assertPerm('order.create', lead.orgId);
      if (lead.status === 'CONVERTED') throw conflict('ALREADY_CONVERTED', 'This lead is already booked');
      if (where.orgId !== lead.orgId) throw conflict('ADDRESS_OTHER_BRANCH', 'This address belongs to another branch; transfer the lead');

      let [customer] = await tx.select().from(users).where(eq(users.mobile, lead.mobile));
      if (!customer) [customer] = await tx.insert(users).values({ mobile: lead.mobile, name: input.name ?? lead.name, lang: lead.lang, voiceMode: (lead.context as { voiceMode?: boolean }).voiceMode === true, kind: 'CUSTOMER' }).returning();
      else if (customer.kind !== 'CUSTOMER') throw conflict('NOT_A_CUSTOMER', 'This number belongs to a vendor or staff account');
      const [address] = await tx.insert(addresses).values({ ...input.address, userId: customer.id }).returning();
      const lines = await this.pricing.priceLines(tx, lead.orgId, input.items);
      const subtotalPaise = lines.reduce((a, l) => a + l.linePaise, 0);
      const coupon = input.couponCode ? await this.coupons.check(tx, input.couponCode, { orgId: lead.orgId, userId: customer.id, subtotalPaise }, true) : null;
      const list = await this.orders.createOrders(tx, {
        couponId: coupon?.couponId,
        discountPaise: coupon?.discountPaise,
        orgId: lead.orgId,
        customerId: customer.id,
        address,
        lines,
        slotStart: new Date(input.slotStart),
        paymentMode: 'PAY_AFTER',
        channel: lead.source === 'MISSED_CALL' ? 'MISSED_CALL' : 'PHONE',
        createdBy: ctx.userId,
        customerLang: lead.lang,
      }, !!input.membershipId);
      await tx.update(leads).set({ status: 'CONVERTED', orderId: list[0].id }).where(eq(leads.id, leadId));
      return list;
    });
    if (input.membershipId) await this.assignment.manualAssign(made[0].id, input.membershipId, 'Assigned during phone booking');
    else for (const o of made) await this.assignment.start(o.id);
    return this.orders.staffView(made[0].id);
  }

  /** Executive's vendor finder for an order: eligible vendors with distance, rating, today's jobs and score. */
  async candidates(orderId: string) {
    return this.db.tx(async (tx) => {
      const o = await this.orders.load(tx, orderId);
      RequestContext.current().assertPerm('order.assign', o.orgId);
      const items = await tx.select().from(orderItems).where(and(eq(orderItems.orderId, orderId), eq(orderItems.removed, false)));
      const a = o.addressSnapshot as { lat: number; lng: number };
      return this.assignment.ranked(tx, { orgId: o.orgId, serviceIds: items.map((i) => i.serviceId), slotStart: o.slotStart, slotEnd: o.slotEnd, lat: a.lat, lng: a.lng, ignoreOrderId: o.id });
    });
  }
}
