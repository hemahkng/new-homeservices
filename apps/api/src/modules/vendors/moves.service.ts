import { Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, lt, ne, or, sql } from 'drizzle-orm';
import { DbService, Tx } from '../../db/db.service';
import { complaints, orders, orgs, services, users, vendorDocuments, vendorLeaves, vendorMemberships, vendorMoves, vendorPayoutAccounts, vendors, vendorSchedules, vendorSkills } from '../../db/schema';
import { AuditService } from '../../core/audit.service';
import { badRequest, conflict, notFound } from '../../core/errors';
import { FeaturesService } from '../../core/features.service';
import { istToUtc } from '../../core/geo';
import { NotificationsService } from '../../core/notifications.service';
import { RequestContext } from '../../core/request-context';
import { Acc, LedgerService } from '../ledger/ledger.service';

const DAY = 86400000;
/** Work or money that still ties a vendor to a branch. */
export const OPEN_JOB = ['ASSIGNED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED'];
type Move = typeof vendorMoves.$inferSelect;
interface TravelConfig {
  maxDays?: number;
  /** The branch that is visited says yes first. */
  needsApproval?: boolean;
}
export interface MoveInput {
  kind: 'TRAVEL' | 'TRANSFER';
  orgId: string;
  baseLat: number;
  baseLng: number;
  radiusKm: number;
  from?: string;
  days?: number;
  homeToo?: boolean;
}

/**
 * Working for another branch. TRAVEL: a guest for some days, papers and home stay where they are. TRANSFER: the vendor
 * changes home for good. Jobs and money always stay with the branch where the job was done.
 */
@Injectable()
export class MovesService {
  constructor(
    private readonly db: DbService,
    private readonly features: FeaturesService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly notify: NotificationsService,
  ) {}

  private get ctx() {
    return RequestContext.current();
  }

  /* ───────────── vendor ───────────── */

  /** What the vendor's app shows: asked for, running, or refused in the last three days. */
  async current(tx: Tx, vendorId: string) {
    const [r] = await tx
      .select({ mv: vendorMoves, org: orgs.name })
      .from(vendorMoves)
      .innerJoin(orgs, eq(orgs.id, vendorMoves.orgId))
      .where(
        and(
          eq(vendorMoves.vendorId, vendorId),
          or(
            eq(vendorMoves.status, 'REQUESTED'),
            and(eq(vendorMoves.status, 'APPROVED'), eq(vendorMoves.kind, 'TRAVEL'), gt(vendorMoves.toTs, new Date())),
            and(eq(vendorMoves.status, 'REJECTED'), gt(vendorMoves.createdAt, new Date(Date.now() - 3 * DAY))),
          ),
        ),
      )
      .orderBy(desc(vendorMoves.createdAt))
      .limit(1);
    if (!r) return null;
    return { id: r.mv.id, kind: r.mv.kind, status: r.mv.status, orgId: r.mv.orgId, org: r.org, from: r.mv.fromTs, to: r.mv.toTs, homeToo: r.mv.homeToo, reason: r.mv.status === 'REJECTED' ? r.mv.reason : null };
  }

  async ask(input: MoveInput): Promise<void> {
    const cfg = await this.features.get<TravelConfig>('TRAVEL_MODE', input.orgId);
    let span: { fromTs: Date; toTs: Date } | null = null;
    if (input.kind === 'TRAVEL') {
      if (!cfg.enabled) throw conflict('FEATURE_OFF', 'This branch does not take visiting vendors');
      const start = istToUtc(input.from ?? '', 0);
      const days = input.days ?? 0;
      if (isNaN(start.getTime()) || start.getTime() < Date.now() - DAY || start.getTime() > Date.now() + 60 * DAY || days < 1 || days > (cfg.config.maxDays ?? 7)) {
        throw badRequest('BAD_DATES', 'Check the dates', { maxDays: cfg.config.maxDays ?? 7 });
      }
      span = { fromTs: start, toTs: new Date(start.getTime() + days * DAY) };
    }
    await this.db.system(async (tx) => {
      const { v, home } = await this.mine(tx);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${v.id}))`);
      if (v.kycStatus !== 'APPROVED' || home.status !== 'ACTIVE') throw conflict('NOT_APPROVED', 'Your home branch must approve you first');
      const [org] = await tx.select().from(orgs).where(eq(orgs.id, input.orgId));
      if (!org || !['LIVE', 'WARNED'].includes(org.status) || org.id === home.orgId) throw conflict('ORG_UNAVAILABLE', 'Choose another town');
      const now = await this.current(tx, v.id);
      if (now && now.status !== 'REJECTED') throw conflict('MOVE_OPEN', 'You already have a request or a trip');
      const [there] = await tx.select().from(vendorMemberships).where(and(eq(vendorMemberships.vendorId, v.id), eq(vendorMemberships.orgId, org.id)));
      if (there?.status === 'BLOCKED') throw conflict('ORG_UNAVAILABLE', 'Choose another town');
      if (input.kind === 'TRANSFER') await this.assertFree(tx, home);
      else if (!input.homeToo) {
        const jobs = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.vendorMembershipId, home.id), inArray(orders.status, OPEN_JOB), lt(orders.slotStart, span!.toTs), gt(orders.slotEnd, span!.fromTs)));
        if (jobs.length) throw conflict('JOBS_ON_LEAVE', 'You have jobs at home on these days', { jobs: jobs.length });
      }
      const [mv] = await tx
        .insert(vendorMoves)
        .values({ orgId: org.id, vendorId: v.id, fromOrgId: home.orgId, kind: input.kind, status: 'REQUESTED', ...span, homeToo: input.kind === 'TRAVEL' && !!input.homeToo, baseLat: input.baseLat, baseLng: input.baseLng, radiusKm: input.radiusKm })
        .returning();
      if (input.kind === 'TRAVEL' && cfg.config.needsApproval === false) {
        await this.apply(tx, mv);
        await tx.update(vendorMoves).set({ status: 'APPROVED' }).where(eq(vendorMoves.id, mv.id));
      }
    });
  }

  /** Takes a request back, or ends a trip early. */
  async stop(id: string): Promise<void> {
    await this.db.system(async (tx) => {
      const { v } = await this.mine(tx);
      const [mv] = await tx.select().from(vendorMoves).where(and(eq(vendorMoves.id, id), eq(vendorMoves.vendorId, v.id))).for('update');
      if (!mv) throw notFound('Move');
      if (mv.status === 'REQUESTED') return void (await tx.update(vendorMoves).set({ status: 'CANCELLED' }).where(eq(vendorMoves.id, id)));
      if (mv.status !== 'APPROVED' || mv.kind !== 'TRAVEL') throw conflict('ALREADY_DECIDED', 'Nothing to change');
      const [m] = await tx.select().from(vendorMemberships).where(and(eq(vendorMemberships.vendorId, v.id), eq(vendorMemberships.orgId, mv.orgId)));
      await this.assertNoJobs(tx, m.id, ['ASSIGNED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS']);
      if (m.status === 'ACTIVE') await tx.update(vendorMemberships).set({ status: 'ENDED', validTo: new Date() }).where(eq(vendorMemberships.id, m.id)); // a block stays a block
      await tx.update(vendorLeaves).set({ status: 'CANCELLED' }).where(eq(vendorLeaves.moveId, id));
      await tx.update(vendorMoves).set({ status: 'ENDED' }).where(eq(vendorMoves.id, id));
    });
  }

  private async mine(tx: Tx) {
    const [r] = await tx
      .select({ v: vendors, home: vendorMemberships })
      .from(vendors)
      .innerJoin(vendorMemberships, and(eq(vendorMemberships.vendorId, vendors.id), eq(vendorMemberships.type, 'HOME')))
      .where(eq(vendors.userId, this.ctx.requireUser()));
    if (!r) throw conflict('NOT_REGISTERED', 'Finish your registration first');
    return r;
  }

  private async assertNoJobs(tx: Tx, membershipId: string, statuses = OPEN_JOB): Promise<void> {
    const open = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.vendorMembershipId, membershipId), inArray(orders.status, statuses)));
    if (open.length) throw conflict('OPEN_JOBS', 'Finish your jobs first', { jobs: open.length });
  }

  /** Nobody leaves a branch with its jobs or its cash. Money the branch owes the vendor stays visible and payable. */
  private async assertFree(tx: Tx, m: typeof vendorMemberships.$inferSelect): Promise<void> {
    await this.assertNoJobs(tx, m.id);
    const owes = (await this.ledger.balance(tx, m.orgId, Acc.vendorCash(m.id))) + (await this.ledger.balance(tx, m.orgId, Acc.vendorPayable(m.id)));
    if (owes > 0) throw conflict('OWES_BRANCH', 'Hand in the money of your branch first', { paise: owes });
  }

  /* ───────────── branch ───────────── */

  /** Requests waiting here. The visited branch learns enough to decide, but not the papers: the home branch checked those. */
  async waiting() {
    const rows = await this.db.tx((tx) => tx.select().from(vendorMoves).where(eq(vendorMoves.status, 'REQUESTED')).orderBy(vendorMoves.createdAt).limit(100));
    if (!rows.length) return [];
    return this.db.system(async (tx) => {
      const vs = await tx.select({ v: vendors, name: users.name, mobile: users.mobile }).from(vendors).innerJoin(users, eq(users.id, vendors.userId)).where(inArray(vendors.id, rows.map((r) => r.vendorId)));
      const os = await tx.select({ id: orgs.id, name: orgs.name }).from(orgs);
      const skills = await tx
        .select({ vendorId: vendorMemberships.vendorId, id: services.id, code: services.code })
        .from(vendorSkills)
        .innerJoin(vendorMemberships, and(eq(vendorMemberships.id, vendorSkills.membershipId), eq(vendorMemberships.type, 'HOME')))
        .innerJoin(services, eq(services.id, vendorSkills.serviceId))
        .where(and(eq(vendorSkills.approved, true), inArray(vendorMemberships.vendorId, rows.map((r) => r.vendorId))));
      const bad = await tx
        .select({ vendorId: vendorMemberships.vendorId, n: sql<number>`count(*)::int` })
        .from(complaints)
        .innerJoin(orders, eq(orders.id, complaints.orderId))
        .innerJoin(vendorMemberships, eq(vendorMemberships.id, orders.vendorMembershipId))
        .where(and(ne(complaints.status, 'RESOLVED'), inArray(vendorMemberships.vendorId, rows.map((r) => r.vendorId))))
        .groupBy(vendorMemberships.vendorId);
      return rows.map((r) => {
        const v = vs.find((x) => x.v.id === r.vendorId)!;
        const org = (id: string) => os.find((o) => o.id === id)?.name ?? null;
        return {
          id: r.id, kind: r.kind, orgId: r.orgId, org: org(r.orgId), fromOrg: org(r.fromOrgId), name: v.name, mobile: v.mobile, rating: Number(v.v.ratingAvg), ratingCount: v.v.ratingCount,
          openComplaints: bad.find((b) => b.vendorId === r.vendorId)?.n ?? 0, skills: skills.filter((s) => s.vendorId === r.vendorId).map((s) => ({ serviceId: s.id, code: s.code })),
          from: r.fromTs, to: r.toTs, homeToo: r.homeToo, radiusKm: r.radiusKm, createdAt: r.createdAt,
        };
      });
    });
  }

  async decide(id: string, approve: boolean, reason?: string): Promise<{ status: string }> {
    const [seen] = await this.db.tx((tx) => tx.select().from(vendorMoves).where(eq(vendorMoves.id, id)));
    if (!seen) throw notFound('Move');
    this.ctx.assertPerm('vendor.kyc.approve', seen.orgId);
    if (!approve && !reason?.trim()) throw badRequest('REASON_REQUIRED', 'Tell the vendor why');
    // Two branches change together, so this runs over both; the permission above is for the deciding one
    const userId = await this.db.system(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${seen.vendorId}))`);
      const [mv] = await tx.select().from(vendorMoves).where(eq(vendorMoves.id, id)).for('update');
      if (mv.status !== 'REQUESTED') throw conflict('ALREADY_DECIDED', 'This was already decided');
      if (approve) await this.apply(tx, mv);
      await tx.update(vendorMoves).set({ status: approve ? 'APPROVED' : 'REJECTED', reason: reason ?? null, decidedBy: this.ctx.userId }).where(eq(vendorMoves.id, id));
      const entry = { action: approve ? 'VENDOR_MOVE_APPROVED' : 'VENDOR_MOVE_REFUSED', entity: 'vendor', entityId: mv.vendorId, after: { kind: mv.kind, from: mv.fromOrgId, to: mv.orgId }, reason: reason ?? null };
      await this.audit.write(tx, { orgId: mv.orgId, ...entry });
      if (approve) await this.audit.write(tx, { orgId: mv.fromOrgId, ...entry }); // the branch they come from sees it too
      const [v] = await tx.select({ u: vendors.userId }).from(vendors).where(eq(vendors.id, mv.vendorId));
      return v.u;
    });
    await this.notify.send({ to: userId, key: approve ? 'vendor.move_approved' : 'vendor.move_refused', channels: ['PUSH', 'SMS'], data: {} });
    return { status: approve ? 'APPROVED' : 'REJECTED' };
  }

  private async apply(tx: Tx, mv: Move): Promise<void> {
    const [home] = await tx.select().from(vendorMemberships).where(and(eq(vendorMemberships.vendorId, mv.vendorId), eq(vendorMemberships.type, 'HOME'))).for('update');
    if (!home || home.status !== 'ACTIVE' || home.orgId !== mv.fromOrgId) throw conflict('NOT_APPROVED', 'The home branch has stopped this vendor');
    const travel = mv.kind === 'TRAVEL';
    if (travel && mv.toTs! <= new Date()) throw conflict('BAD_DATES', 'These days are over');
    if (!travel) await this.assertFree(tx, home);

    const [there] = await tx.select().from(vendorMemberships).where(and(eq(vendorMemberships.vendorId, mv.vendorId), eq(vendorMemberships.orgId, mv.orgId))).for('update');
    if (there?.status === 'BLOCKED') throw conflict('VENDOR_BLOCKED_HERE', 'This branch has stopped this vendor');
    const row = { type: travel ? 'GUEST' : 'HOME', status: 'ACTIVE', baseLat: mv.baseLat, baseLng: mv.baseLng, radiusKm: mv.radiusKm, online: home.online, maxJobsPerDay: home.maxJobsPerDay, validFrom: mv.fromTs, validTo: mv.toTs, commissionTier: null };
    // One HOME at a time
    if (!travel) await tx.update(vendorMemberships).set({ type: 'FORMER', status: 'ENDED', validTo: new Date() }).where(eq(vendorMemberships.id, home.id));
    const [m] = await tx
      .insert(vendorMemberships)
      .values({ vendorId: mv.vendorId, orgId: mv.orgId, ...row })
      .onConflictDoUpdate({ target: [vendorMemberships.vendorId, vendorMemberships.orgId], set: row })
      .returning();

    for (const t of [vendorSkills, vendorSchedules, vendorLeaves]) await tx.delete(t).where(eq(t.membershipId, m.id));
    const here = { orgId: mv.orgId, membershipId: m.id };
    const skills = await tx.select().from(vendorSkills).where(and(eq(vendorSkills.membershipId, home.id), eq(vendorSkills.approved, true)));
    if (skills.length) await tx.insert(vendorSkills).values(skills.map((s) => ({ ...here, serviceId: s.serviceId, approved: true })));
    const hours = await tx.select().from(vendorSchedules).where(eq(vendorSchedules.membershipId, home.id));
    if (hours.length) await tx.insert(vendorSchedules).values(hours.map((h) => ({ ...here, weekday: h.weekday, startMin: h.startMin, endMin: h.endMin })));
    const off = await tx.select().from(vendorLeaves).where(and(eq(vendorLeaves.membershipId, home.id), eq(vendorLeaves.status, 'APPROVED'), gt(vendorLeaves.toTs, new Date())));
    if (off.length) await tx.insert(vendorLeaves).values(off.map((l) => ({ ...here, fromTs: l.fromTs, toTs: l.toTs, emergency: l.emergency })));

    if (travel) {
      if (!mv.homeToo) await tx.insert(vendorLeaves).values({ orgId: home.orgId, membershipId: home.id, fromTs: mv.fromTs!, toTs: mv.toTs!, moveId: mv.id });
    } else {
      await tx.update(vendorDocuments).set({ orgId: mv.orgId }).where(eq(vendorDocuments.vendorId, mv.vendorId));
      await tx.update(vendorPayoutAccounts).set({ orgId: mv.orgId }).where(eq(vendorPayoutAccounts.vendorId, mv.vendorId));
    }
  }

  /** Guests whose days are over. Offers stop by date anyway; this keeps the lists clean. */
  async closeFinished(tx: Tx): Promise<void> {
    await tx.update(vendorMemberships).set({ status: 'ENDED' }).where(and(eq(vendorMemberships.type, 'GUEST'), eq(vendorMemberships.status, 'ACTIVE'), lt(vendorMemberships.validTo, new Date())));
    await tx.update(vendorMoves).set({ status: 'ENDED' }).where(and(eq(vendorMoves.kind, 'TRAVEL'), eq(vendorMoves.status, 'APPROVED'), lt(vendorMoves.toTs, new Date())));
    await tx.update(vendorMoves).set({ status: 'CANCELLED' }).where(and(eq(vendorMoves.kind, 'TRAVEL'), eq(vendorMoves.status, 'REQUESTED'), lt(vendorMoves.toTs, new Date())));
  }
}
