import { Injectable } from '@nestjs/common';
import { SQL, and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { FEATURES, RoleKey, ROLE_KEYS } from '@hs/shared';
import { DbService, Tx } from '../../db/db.service';
import {
  auditLogs,
  complaints,
  categories,
  leads,
  ledgerEntries,
  moneyTransfers,
  orderOverrides,
  orders,
  orgAgreements,
  orgPaymentAccounts,
  orgs,
  orgVariantPrices,
  services,
  staffRoles,
  subcategories,
  translations,
  users,
  variants,
  vendorMemberships,
  vendorMoves,
  vendorDocuments,
  paymentClaims, vendors,
  zones,
} from '../../db/schema';
import { AuditService } from '../../core/audit.service';
import { encrypt } from '../../core/crypto';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import { FeaturesService } from '../../core/features.service';
import { istParts, istToUtc, pointInPolygon } from '../../core/geo';
import { RequestContext } from '../../core/request-context';
import { env } from '../../config';
import { AuthService } from '../auth/auth.service';
import { effectivePrice } from '../catalog/catalog.service';
import { LedgerService } from '../ledger/ledger.service';
import { LocationsService } from '../locations/locations.service';
import { OrdersService } from '../orders/orders.service';
import { PlannerService } from '../orders/planner.service';
import { CallsService } from '../orders/calls.service';
import { MoneyService } from './money.service';
import { AssignmentService } from '../orders/assignment.service';

const HQ_ROLES: RoleKey[] = ['HQ_SUPER_ADMIN', 'HQ_FINANCE', 'HQ_OPS'];

/** Reads and settings behind the staff panel. Every method checks the caller's permission for the exact org. */
@Injectable()
export class StaffService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly features: FeaturesService,
    private readonly ledger: LedgerService,
    private readonly locations: LocationsService,
    private readonly assignment: AssignmentService,
    private readonly money: MoneyService,
    private readonly calls: CallsService,
    private readonly orders: OrdersService,
    private readonly planner: PlannerService,
  ) {}

  private get ctx() {
    return RequestContext.current();
  }

  async me() {
    const id = this.ctx.requireUser();
    const [u] = await this.db.system((tx) => tx.select().from(users).where(eq(users.id, id)));
    return { id: u.id, name: u.name, lang: u.lang, roles: this.ctx.roles, calls: this.calls.ready };
  }

  /* ───────────── today ───────────── */

  /** What needs a person right now, and today's numbers. HQ sees all orgs or the one picked in the header. */
  async dashboard() {
    const { ymd } = istParts(new Date());
    const from = istToUtc(ymd, 0);
    const to = new Date(from.getTime() + 86400000);
    const count = sql<number>`count(*)::int`;
    return this.db.tx(async (tx) => {
      const one = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
      const [byStatus, escalated, late, approvals, newLeads, vendorsWaiting, settlements, complaintsOpen, urgent, moves, papers, unpaidClaims] = await Promise.all([
        tx.select({ status: orders.status, n: count }).from(orders).where(and(gte(orders.slotStart, from), lt(orders.slotStart, to))).groupBy(orders.status),
        one(tx.select({ n: count }).from(orders).where(eq(orders.status, 'ESCALATED'))),
        one(tx.select({ n: count }).from(orders).where(and(eq(orders.status, 'ASSIGNED'), lt(orders.slotStart, new Date())))),
        one(tx.select({ n: count }).from(orderOverrides).where(eq(orderOverrides.status, 'PENDING_APPROVAL'))),
        one(tx.select({ n: count }).from(leads).where(eq(leads.status, 'NEW'))),
        one(
          tx
            .select({ n: count })
            .from(vendorMemberships)
            .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
            .where(eq(vendors.kycStatus, 'SUBMITTED')),
        ),
        one(tx.select({ n: count }).from(moneyTransfers).where(eq(moneyTransfers.status, 'WAITING'))),
        one(tx.select({ n: count }).from(complaints).where(ne(complaints.status, 'RESOLVED'))),
        one(tx.select({ n: count }).from(complaints).where(and(ne(complaints.status, 'RESOLVED'), or(eq(complaints.urgent, true), lt(complaints.dueAt, new Date()))))),
        one(tx.select({ n: count }).from(vendorMoves).where(eq(vendorMoves.status, 'REQUESTED'))),
        one(tx.select({ n: count }).from(vendorDocuments).where(or(and(eq(vendorDocuments.status, 'APPROVED'), lte(vendorDocuments.expiresOn, istParts(new Date(Date.now() + 30 * 86400000)).ymd)), and(eq(vendorDocuments.status, 'PENDING'), inArray(vendorDocuments.vendorId, tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.kycStatus, 'APPROVED'))))))),
        // The customer said "I did not pay" and nothing was paid since
        one(tx.select({ n: sql<number>`count(distinct ${orders.id})::int` }).from(paymentClaims).innerJoin(orders, eq(orders.id, paymentClaims.orderId)).where(and(eq(paymentClaims.status, 'DENIED'), inArray(orders.status, ['COMPLETED', 'IN_PROGRESS']), lt(orders.paidPaise, orders.totalPaise)))),
      ]);
      let money = null;
      if (this.ctx.hasPerm('finance.view')) {
        const [m] = await tx
          .select({ jobs: count, total: sql<string>`coalesce(sum(${orders.totalPaise}),0)`, commission: sql<string>`coalesce(sum(${orders.commissionPaise}),0)` })
          .from(orders)
          .where(gte(orders.earningsPostedAt, from));
        const [h] = await tx
          .select({ hq: sql<string>`coalesce(sum(${ledgerEntries.creditPaise} - ${ledgerEntries.debitPaise}),0)` })
          .from(ledgerEntries)
          .where(and(eq(ledgerEntries.account, 'HQ_PAYABLE'), gte(ledgerEntries.createdAt, from)));
        money = { jobs: m.jobs, totalPaise: Number(m.total), commissionPaise: Number(m.commission), hqSharePaise: Number(h.hq) };
      }
      return { date: ymd, byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r.n])), attention: { escalated, late, approvals, leads: newLeads, vendors: vendorsWaiting, unpaidClaims, moves, papers, settlements, complaints: complaintsOpen, urgent }, money };
    });
  }

  /* ───────────── phone booking ───────────── */

  /** Which branch serves this house, and which times are free for this work. */
  async slots(q: { lat: number; lng: number; pincode?: string; serviceIds?: string; items?: string; date: string }) {
    const org = await this.servedOrg(q.lat, q.lng, q.pincode);
    return { orgId: org, slots: await this.db.tx((tx) => this.orders.freeTimes(tx, org, q, q, q.date), [org]) };
  }

  /** Free vendors who can do all of it at this time, best first, before the order exists. */
  async vendorsFor(q: { lat: number; lng: number; pincode?: string; serviceIds?: string; items?: string; slotStart: string }) {
    const org = await this.servedOrg(q.lat, q.lng, q.pincode);
    const slotStart = new Date(q.slotStart);
    return this.db.tx(async (tx) => {
      const lines = q.items ? await this.planner.lines(tx, org, q.items) : null;
      const w = lines ? await this.planner.window(org, lines, slotStart) : { slotEnd: new Date(slotStart.getTime() + env.slotHours * 3600000) };
      if (!w) return [];
      return this.assignment.ranked(tx, { orgId: org, serviceIds: lines ? lines.map((l) => l.serviceId) : (q.serviceIds ?? '').split(','), slotStart, slotEnd: w.slotEnd, lat: q.lat, lng: q.lng });
    }, [org]);
  }

  private async servedOrg(lat: number, lng: number, pincode?: string): Promise<string> {
    const w = await this.locations.resolve(lat, lng, pincode);
    if (!w.served || !w.orgId) throw conflict('NOT_SERVED', 'We do not serve this address');
    this.ctx.assertPerm('order.create', w.orgId);
    return w.orgId;
  }

  /** Full number of a lead, for people who may see numbers, with a reason, recorded. */
  async revealLead(leadId: string, reason: string) {
    return this.db.tx(async (tx) => {
      const [l] = await tx.select().from(leads).where(eq(leads.id, leadId));
      if (!l) throw notFound('Lead');
      this.ctx.assertPerm('pii.view', l.orgId);
      await this.audit.write(tx, { orgId: l.orgId, action: 'PII_VIEWED', entity: 'lead', entityId: l.id, after: { field: 'mobile' }, reason });
      return { value: l.mobile };
    });
  }

  /* ───────────── prices ───────────── */

  /** Every service with HQ's price, HQ's limits and this branch's own price. */
  async prices(orgId: string) {
    this.assertPrices(orgId);
    return this.db.tx(async (tx) => {
      const rows = await tx
        .select({ v: variants, s: services, sub: subcategories, cat: categories, op: orgVariantPrices })
        .from(variants)
        .innerJoin(services, eq(services.id, variants.serviceId))
        .innerJoin(subcategories, eq(subcategories.id, services.subcategoryId))
        .innerJoin(categories, eq(categories.id, subcategories.categoryId))
        .leftJoin(orgVariantPrices, and(eq(orgVariantPrices.variantId, variants.id), eq(orgVariantPrices.orgId, orgId)))
        .where(eq(variants.active, true))
        .orderBy(asc(categories.sort), asc(subcategories.sort), asc(services.sort), asc(variants.sort));
      const names = await tx.select().from(translations).where(and(eq(translations.field, 'name'), inArray(translations.lang, [this.ctx.lang, 'en'])));
      const name = (id: string) => names.find((n) => n.entityId === id && n.lang === this.ctx.lang)?.text ?? names.find((n) => n.entityId === id)?.text ?? '';
      return rows.map((r) => ({
        variantId: r.v.id,
        code: r.v.code,
        category: name(r.cat.id),
        service: name(r.s.id),
        name: name(r.v.id),
        hqPaise: r.v.basePricePaise,
        minPaise: r.v.minPricePaise,
        maxPaise: r.v.maxPricePaise,
        ownPaise: r.op?.pricePaise ?? null,
        chargedPaise: effectivePrice(r.v, r.op),
        active: r.op?.active ?? true,
      }));
    }, [orgId]);
  }

  async setPrice(variantId: string, p: { orgId: string; pricePaise: number; active: boolean }) {
    this.assertPrices(p.orgId);
    await this.db.tx(async (tx) => {
      const [v] = await tx.select().from(variants).where(eq(variants.id, variantId));
      if (!v) throw notFound('Service');
      if (p.pricePaise < v.minPricePaise || p.pricePaise > v.maxPricePaise) {
        throw badRequest('OUT_OF_LIMIT', `Price must be between ₹${v.minPricePaise / 100} and ₹${v.maxPricePaise / 100}`, { min: v.minPricePaise, max: v.maxPricePaise });
      }
      const key = and(eq(orgVariantPrices.orgId, p.orgId), eq(orgVariantPrices.variantId, variantId));
      const [before] = await tx.select().from(orgVariantPrices).where(key);
      const row = { pricePaise: p.pricePaise, active: p.active };
      if (before) await tx.update(orgVariantPrices).set(row).where(key);
      else await tx.insert(orgVariantPrices).values({ orgId: p.orgId, variantId, ...row });
      await this.audit.write(tx, { orgId: p.orgId, action: 'PRICE_CHANGED', entity: 'variant', entityId: v.code, before: before ? { pricePaise: before.pricePaise, active: before.active } : { pricePaise: v.basePricePaise, active: true }, after: row });
    }, [p.orgId]);
    return { ok: true };
  }

  private assertPrices(orgId: string): void {
    if (!this.ctx.hasHqPerm('catalog.manage')) this.ctx.assertPerm('catalog.price.local', orgId);
  }

  /* ───────────── switches ───────────── */

  async featureList(orgId: string) {
    if (!this.ctx.hasHqPerm('feature.edit')) this.ctx.assertPerm('feature.edit.allowed', orgId);
    return Promise.all(Object.values(FEATURES).map((k) => this.features.get(k, orgId)));
  }

  /* ───────────── money ───────────── */

  /** What each vendor of the branch is owed or owes. */
  async vendorBalances(orgId: string) {
    this.ctx.assertPerm('finance.view', orgId);
    return this.db.tx(async (tx) => {
      const all = await this.ledger.balances(tx, orgId, 'VENDOR_');
      const ms = await tx
        .select({ id: vendorMemberships.id, name: users.name })
        .from(vendorMemberships)
        .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
        .innerJoin(users, eq(users.id, vendors.userId))
        .where(eq(vendorMemberships.orgId, orgId));
      return ms
        .map((m) => {
          const earnedPaise = -(all[`VENDOR_PAYABLE:${m.id}`] ?? 0);
          const cashPaise = all[`VENDOR_CASH_HELD:${m.id}`] ?? 0;
          return { membershipId: m.id, name: m.name, earnedPaise, cashPaise, balancePaise: earnedPaise - cashPaise };
        })
        .filter((m) => m.earnedPaise || m.cashPaise)
        .sort((a, b) => a.balancePaise - b.balancePaise);
    }, [orgId]);
  }

  /* ───────────── branches (HQ) ───────────── */

  async branches() {
    if (!this.ctx.hasHqPerm('org.status') && !this.ctx.hasHqPerm('org.manage')) throw forbidden('HQ_ONLY', 'Only HQ can see all branches');
    return this.db.system(async (tx) => {
      const rows = await tx.select().from(orgs).orderBy(asc(orgs.createdAt));
      const ags = await tx.select().from(orgAgreements).orderBy(desc(orgAgreements.validFrom));
      const accounts = await tx.select({ orgId: orgPaymentAccounts.orgId, keyId: orgPaymentAccounts.keyId }).from(orgPaymentAccounts);
      const zs = await tx.select().from(zones);
      const admins = await tx.select({ orgId: staffRoles.orgId }).from(staffRoles).where(eq(staffRoles.roleKey, 'ORG_ADMIN'));
      const dues = new Map<string, Awaited<ReturnType<MoneyService['hqDue']>>>();
      for (const o of rows) dues.set(o.id, await this.money.hqDue(tx, o.id));
      const vs = await tx.select({ orgId: vendorMemberships.orgId, n: sql<number>`count(*)::int` }).from(vendorMemberships).where(eq(vendorMemberships.status, 'ACTIVE')).groupBy(vendorMemberships.orgId);
      return rows.map((o) => {
        const a = ags.find((x) => x.orgId === o.id);
        return {
          id: o.id,
          code: o.code,
          name: o.name,
          type: o.type,
          status: o.status,
          statusReason: o.statusReason,
          bill: { legalName: o.legalName, gstin: o.gstin, address: o.billingAddress },
          shareModel: a?.shareModel ?? null,
          sharePct: Number(a?.sharePct ?? 0),
          pincodes: zs.filter((z) => z.orgId === o.id).flatMap((z) => z.pincodes),
          area: this.areaOf(zs.find((z) => z.orgId === o.id && z.active)?.polygon),
          vendors: vs.find((v) => v.orgId === o.id)?.n ?? 0,
          hqDuePaise: dues.get(o.id)!.duePaise,
          overduePaise: dues.get(o.id)!.overduePaise,
          waitingPaise: dues.get(o.id)!.waitingPaise,
          dueDays: dues.get(o.id)!.dueDays,
          webhookUrl: env.publicApiUrl ? `${env.publicApiUrl}/api/v1/payments/webhook/${o.code}` : null,
          paymentKeyId: accounts.find((x) => x.orgId === o.id)?.keyId ?? null,
          hasAdmin: admins.some((x) => x.orgId === o.id),
        };
      });
    });
  }

  /** A new city: the branch, its agreement and its area, as a draft. It takes bookings only after "go live". */
  async createBranch(b: {
    code: string;
    name: string;
    localName: string;
    type: 'FRANCHISE' | 'HQ_OWNED';
    lang: string;
    shareModel: 'COMMISSION_SHARE' | 'GMV_SHARE';
    sharePct: number;
    pincodes: string[];
    lat: number;
    lng: number;
    radiusKm: number;
  }) {
    if (!this.ctx.hasHqPerm('org.manage')) throw forbidden('HQ_ONLY', 'Only HQ can open a branch');
    return this.db.system(async (tx) => {
      const [dup] = await tx.select().from(orgs).where(eq(orgs.code, b.code));
      if (dup) throw conflict('CODE_TAKEN', `The code ${b.code} is already used`);
      const taken = (await tx.select().from(zones)).flatMap((z) => z.pincodes).filter((p) => b.pincodes.includes(p));
      if (taken.length) throw conflict('AREA_TAKEN', `Another branch already serves ${taken.join(', ')}`, taken);
      const centre = await this.locations.resolve(b.lat, b.lng);
      if (centre.orgId) throw conflict('AREA_TAKEN', `This place is already served by ${centre.orgCode}`);

      const [o] = await tx.insert(orgs).values({ code: b.code, name: b.name, type: b.type, status: 'DRAFT', defaultLang: b.lang }).returning();
      const hq = b.type === 'HQ_OWNED';
      await tx.insert(orgAgreements).values({ orgId: o.id, shareModel: hq ? 'HQ_OWNED' : b.shareModel, sharePct: hq ? '0' : String(b.sharePct) });
      const ring = this.circle(b);
      const [z] = await tx.insert(zones).values({ orgId: o.id, name: b.name, pincodes: b.pincodes, polygon: ring }).returning();
      const names = [{ lang: 'en', text: b.name }, ...(b.lang !== 'en' ? [{ lang: b.lang, text: b.localName }] : [])];
      await tx.insert(translations).values(names.map((n) => ({ entity: 'zone', entityId: z.id, field: 'name', ...n })));
      await this.audit.write(tx, { orgId: o.id, action: 'ORG_CREATED', entity: 'org', entityId: o.id, after: { ...b } });
      return { id: o.id, code: o.code, status: o.status };
    });
  }

  private circle(b: { lat: number; lng: number; radiusKm: number }): [number, number][] {
    return Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * 2 * Math.PI;
      return [b.lng + (b.radiusKm / (111.32 * Math.cos((b.lat * Math.PI) / 180))) * Math.cos(a), b.lat + (b.radiusKm / 110.57) * Math.sin(a)];
    });
  }

  /** A branch grows or shrinks. Bookings already made stay where they are; new ones follow the new area. */
  async setArea(orgId: string, b: { pincodes: string[]; lat: number; lng: number; radiusKm: number }) {
    if (!this.ctx.hasHqPerm('org.manage')) throw forbidden('HQ_ONLY', 'Only HQ can change an area');
    return this.db.system(async (tx) => {
      const all = await tx.select({ z: zones, code: orgs.code, status: orgs.status }).from(zones).innerJoin(orgs, eq(orgs.id, zones.orgId));
      const mine = all.filter((x) => x.z.orgId === orgId);
      if (!mine.length) throw notFound('Branch');
      const others = all.filter((x) => x.z.orgId !== orgId && x.status !== 'CLOSED');
      const taken = others.flatMap((x) => x.z.pincodes).filter((p) => b.pincodes.includes(p));
      if (taken.length) throw conflict('AREA_TAKEN', `Another branch already serves ${taken.join(', ')}`, taken);
      const polygon = this.circle(b);
      // Neighbours may touch at the edge, but nobody's centre may lie in somebody else's area
      const clash = others.find((x) => x.z.polygon && (pointInPolygon(b.lng, b.lat, x.z.polygon) || pointInPolygon(...this.centre(x.z.polygon), polygon)));
      if (clash) throw conflict('AREA_TAKEN', `This place is already served by ${clash.code}`);
      const [first, ...rest] = mine;
      const pincodes = [...new Set(b.pincodes)];
      await tx.update(zones).set({ pincodes, polygon }).where(eq(zones.id, first.z.id));
      if (rest.length) await tx.update(zones).set({ active: false, pincodes: [] }).where(inArray(zones.id, rest.map((x) => x.z.id)));
      await this.audit.write(tx, { orgId, action: 'AREA_CHANGED', entity: 'org', entityId: orgId, before: { pincodes: mine.flatMap((x) => x.z.pincodes) }, after: { ...b, pincodes } });
      return { ok: true };
    });
  }

  private areaOf(ring?: [number, number][] | null) {
    if (!ring?.length) return null;
    const [lng, lat] = this.centre(ring);
    return { lat, lng, radiusKm: Math.max(1, Math.round(Math.max(...ring.map((p) => Math.abs(p[1] - lat))) * 1105.7) / 10) };
  }

  private centre(ring: [number, number][]): [number, number] {
    return [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];
  }

  /** Name, address and GSTIN printed on this branch's bills. Bills already issued do not change. */
  async setBillDetails(orgId: string, b: { legalName: string; address: string; gstin?: string }) {
    if (!this.ctx.hasHqPerm('org.manage')) throw forbidden('HQ_ONLY', 'Only HQ can change bill details');
    return this.db.system(async (tx) => {
      const [o] = await tx.select().from(orgs).where(eq(orgs.id, orgId));
      if (!o) throw notFound('Branch');
      const row = { legalName: b.legalName.trim(), billingAddress: b.address.trim(), gstin: b.gstin || null };
      await tx.update(orgs).set(row).where(eq(orgs.id, orgId));
      await this.audit.write(tx, { orgId, action: 'BILL_DETAILS_CHANGED', entity: 'org', entityId: orgId, before: { legalName: o.legalName, gstin: o.gstin }, after: row });
      return row;
    });
  }

  /** The branch's own Razorpay keys. Secrets are encrypted and never shown again. */
  async setPaymentAccount(orgId: string, a: { keyId: string; keySecret: string; webhookSecret: string }) {
    if (!this.ctx.hasHqPerm('org.manage')) throw forbidden('HQ_ONLY', 'Only HQ can change payment accounts');
    return this.db.system(async (tx) => {
      const [o] = await tx.select().from(orgs).where(eq(orgs.id, orgId));
      if (!o) throw notFound('Branch');
      const row = { keyId: a.keyId, keySecretEnc: encrypt(a.keySecret), webhookSecretEnc: encrypt(a.webhookSecret) };
      const [before] = await tx.select({ keyId: orgPaymentAccounts.keyId }).from(orgPaymentAccounts).where(eq(orgPaymentAccounts.orgId, orgId));
      await tx.insert(orgPaymentAccounts).values({ orgId, ...row }).onConflictDoUpdate({ target: orgPaymentAccounts.orgId, set: row });
      await this.audit.write(tx, { orgId, action: 'PAYMENT_ACCOUNT_CHANGED', entity: 'org', entityId: orgId, before: before ?? null, after: { keyId: a.keyId } });
      return { keyId: a.keyId };
    });
  }

  /* ───────────── staff accounts ───────────── */

  async staffUsers(orgId?: string) {
    return this.db.system(async (tx) => {
      const isHq = this.ctx.hasHqPerm('staff.manage');
      if (!isHq) this.ctx.assertPerm('staff.manage', orgId ?? null);
      const mine = this.ctx.roles.filter((r) => r.roleKey === 'ORG_ADMIN').map((r) => r.orgId!);
      const where: SQL | undefined = orgId ? eq(staffRoles.orgId, orgId) : isHq ? undefined : inArray(staffRoles.orgId, mine);
      const rows = await tx
        .select({ r: staffRoles, u: users, org: orgs })
        .from(staffRoles)
        .innerJoin(users, eq(users.id, staffRoles.userId))
        .leftJoin(orgs, eq(orgs.id, staffRoles.orgId))
        .where(where)
        .orderBy(asc(orgs.name), asc(users.name));
      return rows.map((x) => ({ id: x.r.id, userId: x.u.id, name: x.u.name, mobile: x.u.mobile, roleKey: x.r.roleKey, orgId: x.r.orgId, orgName: x.org?.name ?? null }));
    });
  }

  /** HQ gives any role. A branch admin gives only branch roles below their own, only in their branch. */
  private assertMayGrant(roleKey: RoleKey, orgId: string | null): void {
    if (this.ctx.hasHqPerm('staff.manage')) return;
    if (!orgId) throw forbidden('HQ_ONLY', 'Only HQ can manage HQ staff');
    this.ctx.assertPerm('staff.manage', orgId);
    if (!['ORG_EXECUTIVE', 'ORG_FINANCE'].includes(roleKey)) throw forbidden('HQ_ONLY', 'Only HQ can add a branch admin');
  }

  async addStaff(s: { name: string; mobile: string; roleKey: RoleKey; orgId: string | null }) {
    if (!ROLE_KEYS.includes(s.roleKey) || HQ_ROLES.includes(s.roleKey) !== (s.orgId === null)) throw badRequest('BAD_ROLE', 'Choose a branch for a branch role');
    this.assertMayGrant(s.roleKey, s.orgId);
    const mobile = this.auth.normaliseMobile(s.mobile);
    return this.db.system(async (tx) => {
      let [u] = await tx.select().from(users).where(eq(users.mobile, mobile));
      if (u && u.kind !== 'STAFF') throw conflict('NUMBER_IN_USE', 'This number is a customer or vendor account. Use another number.');
      if (!u) [u] = await tx.insert(users).values({ mobile, name: s.name, kind: 'STAFF', lang: 'en' }).returning();
      const same = and(eq(staffRoles.userId, u.id), eq(staffRoles.roleKey, s.roleKey), s.orgId ? eq(staffRoles.orgId, s.orgId) : isNull(staffRoles.orgId));
      const [has] = await tx.select().from(staffRoles).where(same);
      if (has) throw conflict('ALREADY_STAFF', 'This person already has this role');
      const [r] = await tx.insert(staffRoles).values({ userId: u.id, roleKey: s.roleKey, orgId: s.orgId }).returning();
      await this.auth.revokeAll(tx, u.id); // the next login carries the new role
      await this.audit.write(tx, { orgId: s.orgId, action: 'STAFF_ADDED', entity: 'user', entityId: u.id, after: { roleKey: s.roleKey } });
      return { id: r.id };
    });
  }

  async removeStaff(roleId: string) {
    return this.db.system(async (tx) => {
      const [r] = await tx.select().from(staffRoles).where(eq(staffRoles.id, roleId));
      if (!r) throw notFound('Staff role');
      if (r.userId === this.ctx.userId) throw badRequest('NOT_YOURSELF', 'You cannot remove yourself');
      this.assertMayGrant(r.roleKey as RoleKey, r.orgId);
      await tx.delete(staffRoles).where(eq(staffRoles.id, roleId));
      await this.auth.revokeAll(tx, r.userId); // logged out at once
      await this.audit.write(tx, { orgId: r.orgId, action: 'STAFF_REMOVED', entity: 'user', entityId: r.userId, before: { roleKey: r.roleKey } });
      return { ok: true };
    });
  }

  /* ───────────── activity ───────────── */

  /** Who did what. A branch admin sees their branch only. */
  async activity(action?: string) {
    const scope = this.ctx.orgScope;
    return this.db.system(async (tx: Tx) => {
      const rows = await tx
        .select({ a: auditLogs, who: users.name, org: orgs.code })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.actorId))
        .leftJoin(orgs, eq(orgs.id, auditLogs.orgId))
        .where(and(scope === '*' ? undefined : inArray(auditLogs.orgId, scope?.length ? scope : ['00000000-0000-0000-0000-000000000000']), action ? eq(auditLogs.action, action) : undefined))
        .orderBy(desc(auditLogs.createdAt))
        .limit(200);
      return rows.map((r) => ({ id: r.a.id, at: r.a.createdAt, who: r.who, org: r.org, action: r.a.action, entity: r.a.entity, entityId: r.a.entityId, before: r.a.before, after: r.a.after, reason: r.a.reason }));
    });
  }
}
