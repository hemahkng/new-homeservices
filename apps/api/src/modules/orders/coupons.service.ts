import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { AuditService } from '../../core/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import { FeaturesService } from '../../core/features.service';
import { istToUtc } from '../../core/geo';
import { RequestContext } from '../../core/request-context';
import { DbService, Tx } from '../../db/db.service';
import { coupons, orders, orgs } from '../../db/schema';

type Coupon = typeof coupons.$inferSelect;
export interface CouponInput {
  orgId: string | null;
  code: string;
  kind: 'PERCENT' | 'FLAT';
  value: number;
  maxPaise?: number;
  minOrderPaise: number;
  from: string;
  to: string;
  totalUses?: number;
  usesPerCustomer: number;
  firstOrderOnly: boolean;
}
/** One cart that became several orders is one use; a cancelled booking gives the use back. */
const uses = sql<number>`count(distinct coalesce(${orders.groupId}, ${orders.id}))::int`;

@Injectable()
export class CouponsService {
  constructor(
    private readonly db: DbService,
    private readonly features: FeaturesService,
    private readonly audit: AuditService,
  ) {}

  /**
   * What this code takes off for this customer now, or a reason in words. `lock`: at checkout, so that the last use
   * cannot be given to two people.
   */
  async check(tx: Tx, code: string, c: { orgId: string; userId: string; subtotalPaise: number }, lock = false): Promise<{ couponId: string; code: string; discountPaise: number }> {
    const q = tx.select().from(coupons).where(eq(coupons.code, code.trim().toUpperCase()));
    const [k] = await (lock ? q.for('update') : q);
    const now = new Date();
    if (!k || !k.active || (k.orgId && k.orgId !== c.orgId) || now < k.fromTs || !(await this.features.isOn('COUPONS', c.orgId))) throw conflict('COUPON_UNKNOWN', 'This code does not work here');
    if (now >= k.toTs) throw conflict('COUPON_OVER', 'This offer is over');
    if (c.subtotalPaise < k.minOrderPaise) throw conflict('COUPON_MIN', `For bookings of ₹${k.minOrderPaise / 100} or more`, { minPaise: k.minOrderPaise });
    const count = async (coupon: string | null, customer: string | null) => (await tx.execute<{ n: number }>(sql`select booking_count(${coupon}::uuid, ${customer}::uuid) as n`)).rows[0].n;
    if (k.totalUses !== null && (await count(k.id, null)) >= k.totalUses) throw conflict('COUPON_OVER', 'This offer is over');
    if ((await count(k.id, c.userId)) >= k.usesPerCustomer) throw conflict('COUPON_USED', 'You have already used this code');
    if (k.firstOrderOnly && (await count(null, c.userId)) > 0) throw conflict('COUPON_FIRST', 'This code is for the first booking only');
    const off = k.kind === 'FLAT' ? k.value : Math.min(Math.round((c.subtotalPaise * k.value) / 100), k.maxPaise ?? Infinity);
    return { couponId: k.id, code: k.code, discountPaise: Math.min(off, c.subtotalPaise) };
  }

  /** At checkout: the offer may have ended or been used up while the customer was looking. */
  async recheck(tx: Tx, couponId: string, c: { orgId: string; userId: string; subtotalPaise: number }): Promise<void> {
    const [k] = await tx.select({ code: coupons.code }).from(coupons).where(eq(coupons.id, couponId));
    await this.check(tx, k.code, c, true);
  }

  /** The same share of the discount for every order of a cart; no paisa lost by rounding. */
  static spread(discountPaise: number, totals: number[]): number[] {
    const sum = totals.reduce((a, b) => a + b, 0);
    let left = discountPaise;
    return totals.map((t, n) => {
      const d = n === totals.length - 1 ? left : Math.min(left, Math.floor((discountPaise * t) / (sum || 1)));
      left -= d;
      return d;
    });
  }

  /* ───────────── office ───────────── */

  private assertMay(orgId: string | null): void {
    const ctx = RequestContext.current();
    if (ctx.hasHqPerm('catalog.manage')) return;
    if (!orgId) throw forbidden('HQ_ONLY', 'Only HQ can make offers for all branches');
    ctx.assertPerm('catalog.price.local', orgId);
  }

  async list(orgId?: string) {
    const ctx = RequestContext.current();
    const mine = ctx.isHq ? (orgId ? [orgId] : null) : ctx.roles.map((r) => r.orgId!);
    return this.db.system(async (tx) => {
      const rows = await tx.select({ k: coupons, org: orgs.name }).from(coupons).leftJoin(orgs, eq(orgs.id, coupons.orgId)).where(mine ? or(isNull(coupons.orgId), inArray(coupons.orgId, mine)) : undefined).orderBy(desc(coupons.createdAt)).limit(200);
      const used = rows.length
        ? await tx
            .select({ id: orders.couponId, n: uses, paise: sql<string>`coalesce(sum(${orders.discountPaise}), 0)` })
            .from(orders)
            .where(and(inArray(orders.couponId, rows.map((r) => r.k.id)), ne(orders.status, 'CANCELLED'), mine ? inArray(orders.orgId, mine) : undefined))
            .groupBy(orders.couponId)
        : [];
      return rows.map(({ k, org }) => {
        const u = used.find((x) => x.id === k.id);
        const { createdBy: _, ...rest } = k;
        return { ...rest, org, used: u?.n ?? 0, givenPaise: Number(u?.paise ?? 0), over: k.toTs <= new Date() };
      });
    });
  }

  async create(i: CouponInput) {
    this.assertMay(i.orgId);
    const [fromTs, end] = [istToUtc(i.from, 0), istToUtc(i.to, 0)];
    const toTs = new Date(end.getTime() + 86400000);
    if (isNaN(fromTs.getTime()) || isNaN(end.getTime()) || toTs <= fromTs || toTs <= new Date()) throw badRequest('BAD_DATES', 'Check the dates');
    if (i.kind === 'PERCENT' && (i.value > 100 || !i.maxPaise)) throw badRequest('COUPON_VALUE', 'A percentage needs a highest amount');
    if (!RequestContext.current().hasHqPerm('catalog.manage')) {
      const cap = (await this.features.get<{ maxPct?: number; maxPaise?: number }>('COUPONS', i.orgId!)).config;
      const [pct, paise] = [cap.maxPct ?? 0, cap.maxPaise ?? 0];
      if ((i.kind === 'PERCENT' && i.value > pct) || (i.kind === 'FLAT' ? i.value : i.maxPaise!) > paise) throw badRequest('OUT_OF_LIMIT', `At most ${pct}% and ₹${paise / 100}`, { max: paise });
    }
    return this.db.system(async (tx) => {
      const { from: _f, to: _t, ...rest } = i;
      const [k] = await tx.insert(coupons).values({ ...rest, code: i.code.toUpperCase(), fromTs, toTs, createdBy: RequestContext.current().requireUser() }).onConflictDoNothing().returning();
      if (!k) throw conflict('CODE_TAKEN', 'This code is already used');
      await this.audit.write(tx, { orgId: i.orgId, action: 'COUPON_CREATED', entity: 'coupon', entityId: k.code, after: { ...rest } });
      return { id: k.id, code: k.code };
    });
  }

  /** Stops a code at once. Bookings already made keep their price. */
  async setActive(id: string, active: boolean) {
    return this.db.system(async (tx) => {
      const [k]: Coupon[] = await tx.select().from(coupons).where(eq(coupons.id, id));
      if (!k) throw notFound('Offer');
      this.assertMay(k.orgId);
      await tx.update(coupons).set({ active }).where(eq(coupons.id, id));
      await this.audit.write(tx, { orgId: k.orgId, action: active ? 'COUPON_STARTED' : 'COUPON_STOPPED', entity: 'coupon', entityId: k.code });
      return { ok: true };
    });
  }
}
