import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { AddressSnapshot, maskAccount } from '@hs/shared';
import { DbService, Tx } from '../../db/db.service';
import {
  moneyTransfers,
  leads,
  orders,
  orgs,
  services,
  termsAcceptances,
  users,
  vendorDocuments,
  vendorLeaves,
  vendorMemberships,
  vendorPayoutAccounts,
  vendors,
  vendorSchedules,
  vendorSkills,
} from '../../db/schema';
import { AuditService } from '../../core/audit.service';
import { encrypt } from '../../core/crypto';
import { badRequest, conflict, notFound } from '../../core/errors';
import { FilesService } from '../../core/files.service';
import { istParts, istToUtc } from '../../core/geo';
import { NotificationsService } from '../../core/notifications.service';
import { RequestContext } from '../../core/request-context';
import { Acc, LedgerService } from '../ledger/ledger.service';
import { AssignmentService } from '../orders/assignment.service';
import { MovesService } from './moves.service';
import { OrderStateService } from '../orders/order-state.service';

export const DOC_TYPES = ['SELFIE', 'AADHAAR', 'PAN', 'ADDRESS', 'CERTIFICATE', 'POLICE'] as const;
export type DocType = (typeof DOC_TYPES)[number];
const REQUIRED_DOCS: DocType[] = ['SELFIE', 'AADHAAR', 'PAN', 'ADDRESS'];
export const VENDOR_TERMS_VERSION = '2026-12';

type Vendor = typeof vendors.$inferSelect;
type Membership = typeof vendorMemberships.$inferSelect;

/** Vendor registration, papers, working hours, leave and earnings; and the org admin's side of approval. */
@Injectable()
export class VendorsService {
  constructor(
    private readonly db: DbService,
    private readonly files: FilesService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly notify: NotificationsService,
    private readonly state: OrderStateService,
    private readonly assignment: AssignmentService,
    private readonly moves: MovesService,
  ) {}

  /* ───────────── who is asking ───────────── */

  private async vendor(tx: Tx): Promise<Vendor> {
    const [v] = await tx.select().from(vendors).where(eq(vendors.userId, RequestContext.current().requireUser()));
    if (!v) throw notFound('Vendor');
    return v;
  }

  /** The vendor's home membership; most screens work on it. */
  private async home(tx: Tx): Promise<{ v: Vendor; m: Membership }> {
    const v = await this.vendor(tx);
    const ms = await tx.select().from(vendorMemberships).where(eq(vendorMemberships.vendorId, v.id));
    const m = ms.find((x) => x.type === 'HOME') ?? ms[0];
    if (!m) throw conflict('NOT_REGISTERED', 'Finish your registration first');
    return { v, m };
  }

  /** Home and guest branches where the vendor works now; hours and holidays hold for the person, so for all of them. */
  private async working(tx: Tx): Promise<Membership[]> {
    const { v, m } = await this.home(tx);
    const ms = await tx.select().from(vendorMemberships).where(eq(vendorMemberships.vendorId, v.id));
    return [m, ...ms.filter((x) => x.id !== m.id && x.type === 'GUEST' && x.status === 'ACTIVE')];
  }

  /* ───────────── registration ───────────── */

  /** Everything the app needs to know where the vendor stands: what is filled in, what is missing, what was rejected. */
  async me() {
    return this.db.system(async (tx) => {
      const v = await this.vendor(tx);
      const [u] = await tx.select().from(users).where(eq(users.id, v.userId));
      const [m] = await tx
        .select({ m: vendorMemberships, org: orgs })
        .from(vendorMemberships)
        .innerJoin(orgs, eq(orgs.id, vendorMemberships.orgId))
        .where(eq(vendorMemberships.vendorId, v.id))
        .orderBy(desc(vendorMemberships.type));
      const docs = await tx.select().from(vendorDocuments).where(and(eq(vendorDocuments.vendorId, v.id), ne(vendorDocuments.status, 'REPLACED')));
      const [pay] = await tx.select().from(vendorPayoutAccounts).where(eq(vendorPayoutAccounts.vendorId, v.id));
      const move = await this.moves.current(tx, v.id);
      const skills = m ? await tx.select().from(vendorSkills).where(eq(vendorSkills.membershipId, m.m.id)) : [];
      return {
        name: u.name,
        kycStatus: v.kycStatus,
        aadhaarLast4: v.aadhaarLast4,
        rating: Number(v.ratingAvg),
        ratingCount: v.ratingCount,
        membership: m
          ? {
              id: m.m.id,
              orgId: m.m.orgId,
              orgCode: m.org.code,
              status: m.m.status,
              online: m.m.online,
              radiusKm: m.m.radiusKm,
              baseLat: m.m.baseLat,
              baseLng: m.m.baseLng,
            }
          : null,
        skills: skills.map((s) => ({ serviceId: s.serviceId, approved: s.approved })),
        documents: docs.map((d) => ({ id: d.id, type: d.type, status: d.status, rejectReason: d.rejectReason, expiresOn: d.expiresOn })),
        payout: pay ? { kind: pay.kind, holder: pay.holder, hint: pay.hint } : null,
        missing: this.missing(v, docs, !!pay, skills.length),
        /** A trip or move that is asked for or running, or was refused a short while ago. */
        move,
        termsVersion: VENDOR_TERMS_VERSION,
      };
    });
  }

  private missing(v: Vendor, docs: { type: string; status: string }[], hasPayout: boolean, skills: number): string[] {
    const out: string[] = [];
    if (!skills) out.push('SKILLS');
    for (const t of REQUIRED_DOCS) if (!docs.some((d) => d.type === t && d.status !== 'REJECTED')) out.push(t);
    if (!v.aadhaarLast4) out.push('AADHAAR_LAST4');
    if (!hasPayout) out.push('PAYOUT');
    return out;
  }

  /** First step: name, town, where the vendor starts from, how far they travel, and what they can do. */
  async register(input: { name: string; orgId: string; baseLat: number; baseLng: number; radiusKm: number; serviceIds: string[] }) {
    await this.db.system(async (tx) => {
      const v = await this.vendor(tx);
      const [org] = await tx.select().from(orgs).where(eq(orgs.id, input.orgId));
      if (!org || !['LIVE', 'WARNED'].includes(org.status)) throw conflict('ORG_UNAVAILABLE', 'This branch is not taking new vendors now');
      const [existing] = await tx.select().from(vendorMemberships).where(eq(vendorMemberships.vendorId, v.id));
      if (existing && existing.status !== 'PENDING') throw conflict('ALREADY_REGISTERED', 'You are already registered');
      await tx.update(users).set({ name: input.name }).where(eq(users.id, v.userId));

      const base = { orgId: input.orgId, baseLat: input.baseLat, baseLng: input.baseLng, radiusKm: input.radiusKm };
      let m = existing;
      if (m) {
        await tx.update(vendorMemberships).set(base).where(eq(vendorMemberships.id, m.id));
        // Papers and hours move with the vendor if the town is corrected before approval.
        for (const t of [vendorSchedules, vendorLeaves]) await tx.update(t).set({ orgId: input.orgId }).where(eq(t.membershipId, m.id));
        await tx.update(vendorDocuments).set({ orgId: input.orgId }).where(eq(vendorDocuments.vendorId, v.id));
        await tx.update(vendorPayoutAccounts).set({ orgId: input.orgId }).where(eq(vendorPayoutAccounts.vendorId, v.id));
      } else {
        [m] = await tx.insert(vendorMemberships).values({ ...base, vendorId: v.id, type: 'HOME', status: 'PENDING', online: true }).returning();
        await tx.insert(vendorSchedules).values(
          [1, 2, 3, 4, 5, 6].map((weekday) => ({ orgId: input.orgId, membershipId: m.id, weekday, startMin: 9 * 60, endMin: 18 * 60 })),
        );
      }
      await this.replaceSkills(tx, m.id, input.orgId, input.serviceIds);
    });
    return this.me();
  }

  /** New skills wait for approval; skills already approved stay approved. */
  private async replaceSkills(tx: Tx, membershipId: string, orgId: string, serviceIds: string[]): Promise<void> {
    const want = [...new Set(serviceIds)];
    const known = await tx.select({ id: services.id }).from(services).where(and(inArray(services.id, want), eq(services.active, true)));
    if (!want.length || known.length !== want.length) throw badRequest('UNKNOWN_SERVICE', 'Choose at least one service from the list');
    const have = await tx.select().from(vendorSkills).where(eq(vendorSkills.membershipId, membershipId));
    const drop = have.filter((s) => !want.includes(s.serviceId) || s.orgId !== orgId).map((s) => s.id);
    if (drop.length) await tx.delete(vendorSkills).where(inArray(vendorSkills.id, drop));
    const kept = new Set(have.filter((s) => !drop.includes(s.id)).map((s) => s.serviceId));
    const add = want.filter((id) => !kept.has(id));
    if (add.length) await tx.insert(vendorSkills).values(add.map((serviceId) => ({ orgId, membershipId, serviceId, approved: false })));
  }

  async setSkills(serviceIds: string[]) {
    await this.db.tx(async (tx) => {
      const { m } = await this.home(tx);
      await this.replaceSkills(tx, m.id, m.orgId, serviceIds);
    });
    return this.me();
  }

  async addDocument(type: DocType, data: Buffer | undefined, aadhaarLast4?: string) {
    const { v, m } = await this.db.tx((tx) => this.home(tx));
    if (type === 'AADHAAR' && !/^\d{4}$/.test(aadhaarLast4 ?? '')) throw badRequest('AADHAAR_LAST4', 'Enter the last 4 digits of the Aadhaar number');
    const file = await this.files.save(`vendors/${v.id}`, data, type !== 'SELFIE');
    await this.db.tx(async (tx) => {
      if (type !== 'CERTIFICATE') {
        await tx.update(vendorDocuments).set({ status: 'REPLACED' }).where(and(eq(vendorDocuments.vendorId, v.id), eq(vendorDocuments.type, type)));
      }
      await tx.insert(vendorDocuments).values({ orgId: m.orgId, vendorId: v.id, type, ...file });
      if (type === 'AADHAAR') await tx.update(vendors).set({ aadhaarLast4 }).where(eq(vendors.id, v.id)); // the full number is never asked for
    });
    return this.me();
  }

  async setPayout(input: { kind: 'UPI' | 'BANK'; holder: string; account: string; ifsc?: string }) {
    const account = input.account.replace(/\s/g, '');
    if (input.kind === 'UPI' && !/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(account)) throw badRequest('BAD_UPI', 'Enter a UPI ID like name@bank');
    if (input.kind === 'BANK' && (!/^\d{9,18}$/.test(account) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(input.ifsc ?? ''))) {
      throw badRequest('BAD_BANK', 'Check the account number and IFSC code');
    }
    const hint = input.kind === 'UPI' ? `${account.slice(0, 2)}***@${account.split('@')[1]}` : maskAccount(account)!;
    await this.db.tx(async (tx) => {
      const { v, m } = await this.home(tx);
      const row = { orgId: m.orgId, kind: input.kind, holder: input.holder, accountEnc: encrypt(account), ifsc: input.kind === 'BANK' ? input.ifsc! : null, hint, updatedAt: new Date() };
      await tx.insert(vendorPayoutAccounts).values({ vendorId: v.id, ...row }).onConflictDoUpdate({ target: vendorPayoutAccounts.vendorId, set: row });
      // Changing where money goes is a classic fraud: keep a trail.
      await this.audit.write(tx, { orgId: m.orgId, action: 'VENDOR_PAYOUT_CHANGED', entity: 'vendor', entityId: v.id, after: { kind: input.kind, hint } });
    });
    return this.me();
  }

  /** Vendor accepts the agreement and sends the papers to the org admin. */
  async submit(termsVersion: string) {
    if (termsVersion !== VENDOR_TERMS_VERSION) throw conflict('TERMS_CHANGED', 'The agreement has changed. Please read it again.');
    const status = await this.me();
    if (status.missing.length) throw conflict('PAPERS_MISSING', 'Some details are still missing', status.missing);
    if (status.kycStatus === 'APPROVED') throw conflict('ALREADY_REGISTERED', 'You are already approved');
    await this.db.tx(async (tx) => {
      const { v } = await this.home(tx);
      await tx.insert(termsAcceptances).values({ userId: v.userId, document: 'VENDOR_AGREEMENT', version: termsVersion, lang: RequestContext.current().lang });
      await tx.update(vendors).set({ kycStatus: 'SUBMITTED' }).where(eq(vendors.id, v.id));
    });
    return this.me();
  }

  /* ───────────── working hours and leave ───────────── */

  async schedule() {
    return this.db.tx(async (tx) => {
      const { m } = await this.home(tx);
      const days = await tx.select().from(vendorSchedules).where(eq(vendorSchedules.membershipId, m.id)).orderBy(asc(vendorSchedules.weekday), asc(vendorSchedules.startMin));
      const leaves = await tx
        .select()
        .from(vendorLeaves)
        .where(and(eq(vendorLeaves.membershipId, m.id), eq(vendorLeaves.status, 'APPROVED'), isNull(vendorLeaves.moveId), gt(vendorLeaves.toTs, new Date())))
        .orderBy(asc(vendorLeaves.fromTs));
      return {
        days: days.map((d) => ({ weekday: d.weekday, startMin: d.startMin, endMin: d.endMin })),
        leaves: leaves.map((l) => ({ id: l.id, from: istParts(l.fromTs).ymd, to: istParts(new Date(l.toTs.getTime() - 1)).ymd, emergency: l.emergency })),
      };
    });
  }

  async setSchedule(days: { weekday: number; startMin: number; endMin: number }[]) {
    if (days.some((d) => d.endMin - d.startMin < 120) || new Set(days.map((d) => d.weekday)).size !== days.length) {
      throw badRequest('BAD_HOURS', 'Each working day needs at least two hours');
    }
    await this.db.tx(async (tx) => {
      for (const m of await this.working(tx)) {
        await tx.delete(vendorSchedules).where(eq(vendorSchedules.membershipId, m.id));
        if (days.length) await tx.insert(vendorSchedules).values(days.map((d) => ({ weekday: d.weekday, startMin: d.startMin, endMin: d.endMin, orgId: m.orgId, membershipId: m.id })));
      }
    });
    return this.schedule();
  }

  /**
   * Whole-day leave. If jobs are already booked on those days the vendor is told how many; confirming with
   * `giveUpJobs` sends them back to assignment (and marks the leave as an emergency).
   */
  async addLeave(from: string, to: string, giveUpJobs: boolean) {
    const start = istToUtc(from, 0);
    const end = new Date(istToUtc(to, 0).getTime() + 86400000);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start || end <= new Date() || end.getTime() - start.getTime() > 60 * 86400000) {
      throw badRequest('BAD_DATES', 'Check the leave dates');
    }
    const released = await this.db.tx(async (tx) => {
      const ms = await this.working(tx);
      const clash = await tx
        .select()
        .from(orders)
        .where(and(inArray(orders.vendorMembershipId, ms.map((m) => m.id)), eq(orders.status, 'ASSIGNED'), lt(orders.slotStart, end), gt(orders.slotEnd, start)));
      if (clash.length && !giveUpJobs) throw conflict('JOBS_ON_LEAVE', 'You have jobs on these days', { jobs: clash.length });
      await tx.insert(vendorLeaves).values(ms.map((m) => ({ orgId: m.orgId, membershipId: m.id, fromTs: start, toTs: end, emergency: clash.length > 0 })));
      for (const o of clash) await this.state.transition(tx, o, 'BOOKED', { kind: 'SYSTEM' }, 'Vendor on leave', { vendorMembershipId: null });
      return clash.map((o) => o.id);
    });
    for (const id of released) await this.assignment.start(id);
    return this.schedule();
  }

  async removeLeave(id: string) {
    await this.db.tx(async (tx) => {
      const { m } = await this.home(tx);
      const r = await tx.update(vendorLeaves).set({ status: 'CANCELLED' }).where(and(eq(vendorLeaves.id, id), eq(vendorLeaves.membershipId, m.id))).returning();
      if (!r.length) throw notFound('Leave');
      const others = (await this.working(tx)).filter((x) => x.id !== m.id).map((x) => x.id);
      if (others.length) await tx.update(vendorLeaves).set({ status: 'CANCELLED' }).where(and(inArray(vendorLeaves.membershipId, others), eq(vendorLeaves.fromTs, r[0].fromTs), eq(vendorLeaves.toTs, r[0].toTs)));
    });
    return this.schedule();
  }

  /* ───────────── money ───────────── */

  /** What the vendor earned, what the org owes them, and what cash they hold for the org. All from the ledger and frozen order amounts. */
  async earnings() {
    return this.db.tx(async (tx) => {
      const { v } = await this.home(tx);
      const all = await tx.select({ m: vendorMemberships, org: orgs.name }).from(vendorMemberships).innerJoin(orgs, eq(orgs.id, vendorMemberships.orgId)).where(eq(vendorMemberships.vendorId, v.id)).orderBy(desc(vendorMemberships.type));
      const ids = all.map((x) => x.m.id);
      const { ymd, weekday } = istParts(new Date());
      const today = istToUtc(ymd, 0);
      const week = new Date(today.getTime() - ((weekday + 6) % 7) * 86400000); // Monday
      const month = istToUtc(`${ymd.slice(0, 8)}01`, 0);
      const since = async (from: Date) => {
        const [r] = await tx
          .select({ p: sql<string>`coalesce(sum(${orders.totalPaise} - ${orders.commissionPaise}), 0)`, n: sql<number>`count(*)::int` })
          .from(orders)
          .where(and(inArray(orders.vendorMembershipId, ids), gte(orders.earningsPostedAt, from)));
        const [f] = await tx
          .select({ p: sql<string>`coalesce(sum(${orders.feeVendorPaise}), 0)` })
          .from(orders)
          .where(and(inArray(orders.vendorMembershipId, ids), eq(orders.feeStatus, 'PAID'), gte(orders.feePaidAt, from)));
        return { paise: Number(r.p) + Number(f.p), jobs: r.n };
      };
      // One branch's debt is never set off against another's: they are separate companies
      const branches = [];
      for (const { m, org } of all) {
        const earnedPaise = -(await this.ledger.balance(tx, m.orgId, Acc.vendorPayable(m.id)));
        const cashHeldPaise = await this.ledger.balance(tx, m.orgId, Acc.vendorCash(m.id));
        branches.push({ orgId: m.orgId, name: org, type: m.type, earnedPaise, cashHeldPaise, balancePaise: earnedPaise - cashHeldPaise });
      }
      const nameOf = (membershipId: string | null) => (all.length > 1 ? (all.find((x) => x.m.id === membershipId)?.org ?? null) : null);
      const payable = branches.reduce((a, b) => a + b.earnedPaise, 0);
      const cashHeld = branches.reduce((a, b) => a + b.cashHeldPaise, 0);
      const recent = await tx
        .select()
        .from(orders)
        .where(and(inArray(orders.vendorMembershipId, ids), gte(orders.earningsPostedAt, new Date(0))))
        .orderBy(desc(orders.earningsPostedAt))
        .limit(30);
      const fees = await tx
        .select()
        .from(orders)
        .where(and(inArray(orders.vendorMembershipId, ids), gt(orders.feeVendorPaise, 0), isNotNull(orders.feePaidAt)))
        .orderBy(desc(orders.feePaidAt))
        .limit(30);
      const moved = await tx
        .select()
        .from(moneyTransfers)
        .where(and(inArray(moneyTransfers.membershipId, ids), eq(moneyTransfers.status, 'DONE')))
        .orderBy(desc(moneyTransfers.createdAt))
        .limit(30);
      return {
        /** Money the office sent (OUT) or received (IN), so the vendor can check it against their bank. */
        transfers: moved.map((t) => ({ id: t.id, direction: t.direction, amountPaise: t.amountPaise, method: t.method, reference: t.reference, paidOn: t.paidOn, branch: nameOf(t.membershipId) })),
        /** The vendor's part of paid cancellation and visit fees. */
        fees: fees.map((o) => ({ orderId: o.id, at: o.feePaidAt, area: (o.addressSnapshot as AddressSnapshot).area, paise: o.feeVendorPaise })),
        today: await since(today),
        week: await since(week),
        month: await since(month),
        earnedPaise: payable,
        cashHeldPaise: cashHeld,
        /** Positive: the org pays the vendor. Negative: the vendor owes the org. */
        balancePaise: payable - cashHeld,
        /** The same per branch; the app shows this when there is more than one. */
        branches,
        jobs: recent.map((o) => ({
          orderId: o.id,
          orderNo: o.orderNo,
          at: o.earningsPostedAt,
          area: (o.addressSnapshot as AddressSnapshot).area,
          branch: nameOf(o.vendorMembershipId),
          totalPaise: o.totalPaise,
          commissionPaise: o.commissionPaise,
          earnedPaise: o.totalPaise - o.commissionPaise,
        })),
      };
    });
  }

  /** "Help" in the vendor app: the executive gets a call-back request, with the job the vendor was looking at. */
  async askForHelp(context: Record<string, unknown>) {
    return this.db.tx(async (tx) => {
      const { v, m: home } = await this.home(tx);
      // Asked from a job of another branch: that branch must help
      const jobId = /^\/job\/([0-9a-f-]{36})/.exec(String(context.screen ?? ''))?.[1];
      const [job] = jobId ? await tx.select({ orgId: orders.orgId }).from(orders).innerJoin(vendorMemberships, eq(vendorMemberships.id, orders.vendorMembershipId)).where(and(eq(orders.id, jobId), eq(vendorMemberships.vendorId, v.id))) : [];
      const m = { orgId: job?.orgId ?? home.orgId };
      const [u] = await tx.select().from(users).where(eq(users.id, v.userId));
      const [open] = await tx.select({ id: leads.id }).from(leads).where(and(eq(leads.mobile, u.mobile), eq(leads.source, 'VENDOR_HELP'), eq(leads.status, 'NEW')));
      if (!open) await tx.insert(leads).values({ orgId: m.orgId, mobile: u.mobile, name: u.name, lang: u.lang, source: 'VENDOR_HELP', context, createdBy: u.id });
      return { ok: true };
    });
  }

  /* ───────────── org admin: approval ───────────── */

  async staffList(kycStatus?: string) {
    return this.db.tx(async (tx) => {
      const rows = await tx
        .select({ m: vendorMemberships, v: vendors, u: users })
        .from(vendorMemberships)
        .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
        .innerJoin(users, eq(users.id, vendors.userId))
        .where(and(ne(vendorMemberships.type, 'FORMER'), ne(vendorMemberships.status, 'ENDED'), kycStatus ? inArray(vendors.kycStatus, kycStatus.split(',')) : undefined))
        .orderBy(desc(vendors.createdAt))
        .limit(200);
      const waiting = rows.length
        ? await tx.select({ m: vendorSkills.membershipId }).from(vendorSkills).where(and(eq(vendorSkills.approved, false), inArray(vendorSkills.membershipId, rows.map((r) => r.m.id))))
        : [];
      return rows.map((r) => ({
        membershipId: r.m.id,
        vendorId: r.v.id,
        orgId: r.m.orgId,
        name: r.u.name,
        mobile: r.u.mobile,
        kycStatus: r.v.kycStatus,
        membershipStatus: r.m.status,
        type: r.m.type,
        validTo: r.m.validTo,
        rating: Number(r.v.ratingAvg),
        skillsWaiting: waiting.filter((w) => w.m === r.m.id).length,
      }));
    });
  }

  private async membershipFor(tx: Tx, membershipId: string, perm: 'vendor.view' | 'vendor.kyc.approve') {
    const [r] = await tx
      .select({ m: vendorMemberships, v: vendors, u: users })
      .from(vendorMemberships)
      .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
      .innerJoin(users, eq(users.id, vendors.userId))
      .where(eq(vendorMemberships.id, membershipId));
    if (!r) throw notFound('Vendor');
    RequestContext.current().assertPerm(perm, r.m.orgId);
    return r;
  }

  async staffView(membershipId: string) {
    return this.db.tx(async (tx) => {
      const { m, v, u } = await this.membershipFor(tx, membershipId, 'vendor.view');
      const docs = await tx.select().from(vendorDocuments).where(and(eq(vendorDocuments.vendorId, v.id), ne(vendorDocuments.status, 'REPLACED')));
      const skills = await tx.select({ s: vendorSkills, code: services.code }).from(vendorSkills).innerJoin(services, eq(services.id, vendorSkills.serviceId)).where(eq(vendorSkills.membershipId, m.id));
      const [pay] = await tx.select().from(vendorPayoutAccounts).where(eq(vendorPayoutAccounts.vendorId, v.id));
      return {
        membershipId: m.id,
        orgId: m.orgId,
        name: u.name,
        mobile: u.mobile,
        kycStatus: v.kycStatus,
        membershipStatus: m.status,
        type: m.type,
        validTo: m.validTo,
        aadhaarLast4: v.aadhaarLast4,
        radiusKm: m.radiusKm,
        skills: skills.map((r) => ({ serviceId: r.s.serviceId, code: r.code, approved: r.s.approved })),
        documents: docs.map((d) => ({ id: d.id, type: d.type, mime: d.mime, status: d.status, rejectReason: d.rejectReason, expiresOn: d.expiresOn })),
        payout: pay ? { kind: pay.kind, holder: pay.holder, hint: pay.hint } : null,
      };
    });
  }

  /**
   * Approve: papers and skills are accepted and the vendor starts getting jobs.
   * Reject: name the bad papers; the vendor sees the reason in the app and sends only those again.
   */
  async decide(membershipId: string, d: { approve: boolean; reason?: string; rejectDocumentIds?: string[] }) {
    const userId = await this.db.tx(async (tx) => {
      const { m, v, u } = await this.membershipFor(tx, membershipId, 'vendor.kyc.approve');
      if (m.type !== 'HOME') throw conflict('HOME_BRANCH_DECIDES', 'The home branch checks the papers of this vendor');
      const docs = await tx.select().from(vendorDocuments).where(and(eq(vendorDocuments.vendorId, v.id), ne(vendorDocuments.status, 'REPLACED')));
      if (d.approve) {
        const [pay] = await tx.select().from(vendorPayoutAccounts).where(eq(vendorPayoutAccounts.vendorId, v.id));
        const skills = await tx.select({ id: vendorSkills.id }).from(vendorSkills).where(eq(vendorSkills.membershipId, m.id));
        const missing = this.missing(v, docs, !!pay, skills.length);
        if (v.kycStatus !== 'APPROVED' && (missing.length || v.kycStatus !== 'SUBMITTED')) throw conflict('PAPERS_MISSING', 'The vendor has not sent everything yet', missing);
        await tx.update(vendorDocuments).set({ status: 'APPROVED', rejectReason: null }).where(and(eq(vendorDocuments.vendorId, v.id), eq(vendorDocuments.status, 'PENDING')));
        await tx.update(vendorSkills).set({ approved: true }).where(eq(vendorSkills.membershipId, m.id));
        await tx.update(vendors).set({ kycStatus: 'APPROVED' }).where(eq(vendors.id, v.id));
        await tx.update(vendorMemberships).set({ status: 'ACTIVE' }).where(eq(vendorMemberships.id, m.id));
      } else {
        if (!d.reason?.trim()) throw badRequest('REASON_REQUIRED', 'Tell the vendor what is wrong');
        const bad = docs.filter((x) => d.rejectDocumentIds?.includes(x.id)).map((x) => x.id);
        if (!bad.length) throw badRequest('CHOOSE_PAPERS', 'Choose the papers that must be sent again');
        await tx.update(vendorDocuments).set({ status: 'REJECTED', rejectReason: d.reason }).where(inArray(vendorDocuments.id, bad));
        // Someone who already works keeps working while a renewed paper is sent again; stopping is a decision of its own
        if (v.kycStatus !== 'APPROVED') await tx.update(vendors).set({ kycStatus: 'CHANGES_NEEDED' }).where(eq(vendors.id, v.id));
      }
      await this.audit.write(tx, { orgId: m.orgId, action: d.approve ? 'VENDOR_APPROVED' : 'VENDOR_PAPERS_REJECTED', entity: 'vendor', entityId: v.id, before: { kycStatus: v.kycStatus }, after: { rejected: d.rejectDocumentIds ?? [] }, reason: d.reason ?? null });
      return { id: u.id, lang: u.lang };
    });
    await this.notify.send({ to: userId.id, key: d.approve ? 'vendor.approved' : 'vendor.papers_rejected', lang: userId.lang, channels: ['PUSH', 'SMS', 'VOICE_CALL'], data: { reason: d.reason } });
    return this.staffView(membershipId);
  }

  /* ───────────── papers that run out ───────────── */

  async setExpiry(documentId: string, expiresOn: string | null) {
    await this.db.tx(async (tx) => {
      const [d] = await tx.select().from(vendorDocuments).where(eq(vendorDocuments.id, documentId));
      if (!d) throw notFound('Document');
      RequestContext.current().assertPerm('vendor.kyc.approve', d.orgId);
      await tx.update(vendorDocuments).set({ expiresOn, remindedAt: null }).where(eq(vendorDocuments.id, documentId));
      await this.audit.write(tx, { orgId: d.orgId, action: 'PAPER_EXPIRY_SET', entity: 'vendor_document', entityId: d.id, before: { expiresOn: d.expiresOn }, after: { type: d.type, expiresOn } });
    });
    return { ok: true };
  }

  /** Papers that ran out or will within 30 days, and renewed ones that nobody has looked at yet. The office decides what follows; nobody is stopped by a date alone. */
  async papersRunningOut() {
    return this.db.tx(async (tx) => {
      const rows = await tx
        .select({ d: vendorDocuments, name: users.name, m: vendorMemberships.id })
        .from(vendorDocuments)
        .innerJoin(vendors, eq(vendors.id, vendorDocuments.vendorId))
        .innerJoin(users, and(eq(users.id, vendors.userId), eq(users.status, 'ACTIVE')))
        .innerJoin(vendorMemberships, and(eq(vendorMemberships.vendorId, vendors.id), eq(vendorMemberships.type, 'HOME')))
        .where(or(and(eq(vendorDocuments.status, 'APPROVED'), lte(vendorDocuments.expiresOn, istParts(new Date(Date.now() + 30 * 86400000)).ymd)), and(eq(vendorDocuments.status, 'PENDING'), eq(vendors.kycStatus, 'APPROVED'))))
        .orderBy(asc(vendorDocuments.expiresOn))
        .limit(200);
      const today = istParts(new Date()).ymd;
      return rows.map((r) => ({ id: r.d.id, type: r.d.type, expiresOn: r.d.expiresOn, fresh: r.d.status === 'PENDING', over: !!r.d.expiresOn && r.d.expiresOn < today, name: r.name, membershipId: r.m }));
    });
  }

  /** From the hourly housekeeping: a message 30 days before, and again a week before. */
  async remindPapers(): Promise<void> {
    const day = (n: number) => istParts(new Date(Date.now() + n * 86400000)).ymd;
    const due = await this.db.system(async (tx) => {
      const rows = await tx
        .select({ id: vendorDocuments.id, userId: vendors.userId, expiresOn: vendorDocuments.expiresOn, remindedAt: vendorDocuments.remindedAt })
        .from(vendorDocuments)
        .innerJoin(vendors, eq(vendors.id, vendorDocuments.vendorId))
        .where(and(eq(vendorDocuments.status, 'APPROVED'), gte(vendorDocuments.expiresOn, day(0)), lte(vendorDocuments.expiresOn, day(30))));
      const now = rows.filter((r) => !r.remindedAt || (r.expiresOn! <= day(7) && r.remindedAt.getTime() < istToUtc(r.expiresOn!, 0).getTime() - 7 * 86400000));
      if (now.length) await tx.update(vendorDocuments).set({ remindedAt: new Date() }).where(inArray(vendorDocuments.id, now.map((r) => r.id)));
      return now;
    });
    for (const userId of new Set(due.map((r) => r.userId))) await this.notify.send({ to: userId, key: 'vendor.paper_expiring', channels: ['PUSH', 'SMS'], data: {} });
  }

  /** KYC papers open only for people who may approve them, and every opening is recorded. */
  async documentFile(documentId: string): Promise<{ data: Buffer; mime: string }> {
    const doc = await this.db.tx(async (tx) => {
      const [doc] = await tx.select().from(vendorDocuments).where(eq(vendorDocuments.id, documentId));
      if (!doc) throw notFound('Document');
      RequestContext.current().assertPerm('vendor.kyc.approve', doc.orgId);
      await this.audit.write(tx, { orgId: doc.orgId, action: 'KYC_DOCUMENT_VIEWED', entity: 'vendor_document', entityId: doc.id, after: { type: doc.type } });
      return doc;
    });
    return { data: await this.files.read(doc.fileKey), mime: doc.mime };
  }
}
