import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, gte, isNull } from 'drizzle-orm';
import { CHAT_PRESETS, ChatSide, chatTextAllowed } from '@hs/shared';
import { badRequest, conflict, notFound } from '../../core/errors';
import { FeaturesService } from '../../core/features.service';
import { NotificationsService } from '../../core/notifications.service';
import { RequestContext } from '../../core/request-context';
import { DbService, Tx } from '../../db/db.service';
import { orderMessages, orders, vendorMemberships, vendors } from '../../db/schema';
import { TALKING } from './calls.service';

const PER_HOUR = 40;

/** Short messages between customer and vendor while a job is on. Numbers, UPI IDs and links do not get through. */
@Injectable()
export class ChatService {
  constructor(
    private readonly db: DbService,
    private readonly features: FeaturesService,
    private readonly notify: NotificationsService,
  ) {}

  /** For the order views: may they write now, and how many messages are waiting. Null when chat is switched off. */
  async state(tx: Tx, o: { id: string; orgId: string; status: string; vendorMembershipId: string | null }, side: ChatSide) {
    if (!o.vendorMembershipId || !(await this.features.isOn('CHAT', o.orgId))) return null;
    const [r] = await tx.select({ n: count() }).from(orderMessages).where(and(eq(orderMessages.orderId, o.id), eq(orderMessages.membershipId, o.vendorMembershipId), eq(orderMessages.side, side === 'CUSTOMER' ? 'VENDOR' : 'CUSTOMER'), isNull(orderMessages.seenAt)));
    return { open: TALKING.includes(o.status), unread: r.n };
  }

  /** Reading marks the other side's messages as seen. */
  async list(orderId: string, side: ChatSide) {
    return this.db.tx(async (tx) => {
      const { o } = await this.party(tx, orderId, side);
      const mine = and(eq(orderMessages.orderId, orderId), eq(orderMessages.membershipId, o.vendorMembershipId!));
      await tx.update(orderMessages).set({ seenAt: new Date() }).where(and(mine, eq(orderMessages.side, side === 'CUSTOMER' ? 'VENDOR' : 'CUSTOMER'), isNull(orderMessages.seenAt)));
      const rows = await tx.select().from(orderMessages).where(mine).orderBy(asc(orderMessages.createdAt)).limit(300);
      return { open: TALKING.includes(o.status) && (await this.features.isOn('CHAT', o.orgId)), messages: rows.map((m) => ({ ...this.shown(m), mine: m.side === side })) };
    });
  }

  async send(orderId: string, side: ChatSide, input: { preset?: string; text?: string }) {
    const text = input.text?.trim();
    if (input.preset ? !(CHAT_PRESETS[side] as readonly string[]).includes(input.preset) || !!text : !text) throw badRequest('CHAT_EMPTY', 'Write something or choose a sentence');
    if (text && !chatTextAllowed(text)) throw badRequest('CHAT_CONTACT', 'Phone numbers, UPI IDs and links cannot be sent. Use the call button.');
    const n = await this.db.tx(async (tx) => {
      const { o, me, other } = await this.party(tx, orderId, side);
      if (!TALKING.includes(o.status) || !(await this.features.isOn('CHAT', o.orgId))) throw conflict('CHAT_CLOSED', 'Messages are possible only while the job is on');
      const lately = await tx.select({ text: orderMessages.body, seenAt: orderMessages.seenAt }).from(orderMessages).where(and(eq(orderMessages.orderId, orderId), eq(orderMessages.fromUserId, me), gte(orderMessages.createdAt, new Date(Date.now() - 3600000)))).orderBy(asc(orderMessages.createdAt));
      if (lately.length >= PER_HOUR) throw conflict('CHAT_TOO_MANY', 'Too many messages. Please wait.');
      // A number cut into several messages is still a number
      const tail = lately.slice(-4).map((m) => m.text ?? ' x ').join('');
      if (text && /\p{Nd}/u.test(text) && !chatTextAllowed(tail + text) && chatTextAllowed(tail)) throw badRequest('CHAT_CONTACT', 'Phone numbers, UPI IDs and links cannot be sent. Use the call button.');
      await tx.insert(orderMessages).values({ orgId: o.orgId, orderId, membershipId: o.vendorMembershipId!, fromUserId: me, side, preset: input.preset ?? null, body: text ?? null, lang: RequestContext.current().lang });
      return { other, first: !lately.some((m) => !m.seenAt), orderNo: o.orderNo };
    });
    // One push until they look: ten short messages must not ring ten times
    if (n.first) await this.notify.send({ to: n.other, key: side === 'VENDOR' ? 'chat.customer' : 'chat.vendor', channels: ['PUSH'], data: { orderId, orderNo: n.orderNo } });
    return this.list(orderId, side);
  }

  /** The office reads along when something went wrong between the two. */
  async forStaff(orderId: string) {
    return this.db.tx(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
      if (!o) throw notFound('Order');
      RequestContext.current().assertPerm('order.view', o.orgId);
      return (await tx.select().from(orderMessages).where(eq(orderMessages.orderId, orderId)).orderBy(asc(orderMessages.createdAt))).map((m) => ({ ...this.shown(m), side: m.side }));
    });
  }

  private shown(m: typeof orderMessages.$inferSelect) {
    return { id: m.id, preset: m.preset, text: m.body, lang: m.lang, at: m.createdAt, seen: !!m.seenAt };
  }

  private async party(tx: Tx, orderId: string, side: ChatSide) {
    const me = RequestContext.current().requireUser();
    const [r] = await tx.select({ o: orders, vendor: vendors.userId }).from(orders).innerJoin(vendorMemberships, eq(vendorMemberships.id, orders.vendorMembershipId)).innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId)).where(eq(orders.id, orderId));
    if (!r || (side === 'CUSTOMER' ? r.o.customerId : r.vendor) !== me) throw notFound('Order');
    return { o: r.o, me, other: side === 'CUSTOMER' ? r.vendor : r.o.customerId };
  }
}
