import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { and, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import { env } from '../../config';
import { AuditService } from '../../core/audit.service';
import { conflict } from '../../core/errors';
import { FilesService } from '../../core/files.service';
import { RedisService } from '../../core/redis.service';
import { RequestContext } from '../../core/request-context';
import { DbService, Tx } from '../../db/db.service';
import { addresses, leads, orderMessages, orders, users, vendorDocuments, vendorMemberships, vendorMoves, vendorPayoutAccounts, vendors } from '../../db/schema';
import { Acc, LedgerService } from '../ledger/ledger.service';
import { MovesService, OPEN_JOB } from '../vendors/moves.service';
import { VendorsService } from '../vendors/vendors.service';
import { AuthService } from './auth.service';

type User = typeof users.$inferSelect;
const OVER = ['PAID', 'CLOSED', 'CANCELLED', 'NO_SHOW'];

/**
 * "Delete my account", as the app stores and the law ask for. A customer is forgotten at once. A vendor stops at once, but the
 * papers stay for PAPERS_KEEP_DAYS, because a theft can be reported later. Bills and the ledger stay: tax law requires them.
 */
@Injectable()
export class AccountService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Account');
  private queue?: Queue;
  private worker?: Worker;
  private connections: { disconnect(): void }[] = [];

  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly auth: AuthService,
    private readonly ledger: LedgerService,
    private readonly files: FilesService,
    private readonly moves: MovesService,
    private readonly audit: AuditService,
    private readonly vendorsService: VendorsService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!env.runWorkers) return;
    const conn = () => {
      const c = this.redis.client.duplicate();
      this.connections.push(c);
      return c;
    };
    this.queue = new Queue('housekeeping', { connection: conn() });
    this.worker = new Worker('housekeeping', () => this.housekeeping(), { connection: conn() });
    this.worker.on('failed', (_j, e) => this.log.error(`housekeeping failed: ${e.message}`));
    await this.queue.upsertJobScheduler('hourly', { every: 3600000 }, { name: 'hourly', opts: { removeOnComplete: true, removeOnFail: 20 } });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    for (const c of this.connections) c.disconnect();
  }

  async deleteMe(): Promise<{ ok: true; keepDays: number }> {
    const id = RequestContext.current().requireUser();
    await this.db.system(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, id)).for('update');
      if (u.kind === 'CUSTOMER') await this.customer(tx, u);
      else if (u.kind === 'VENDOR') await this.vendor(tx, u);
      else throw conflict('ASK_OFFICE', 'Staff accounts are removed by the branch');
      await this.auth.revokeAll(tx, id);
      await this.audit.write(tx, { orgId: null, action: 'ACCOUNT_DELETED', entity: 'user', entityId: id, after: { kind: u.kind } });
    });
    return { ok: true, keepDays: RequestContext.current().kind === 'VENDOR' ? env.papersKeepDays : 0 };
  }

  private async customer(tx: Tx, u: User): Promise<void> {
    const mine = eq(orders.customerId, u.id);
    const list = await tx.select().from(orders).where(mine);
    if (list.some((o) => !OVER.includes(o.status))) throw conflict('OPEN_ORDERS', 'You have a booking that is not finished');
    if (list.some((o) => o.feeStatus === 'DUE')) throw conflict('FEE_DUE', 'A fee is still open');
    const price = (o: (typeof list)[number]) => (['CANCELLED', 'NO_SHOW'].includes(o.status) ? (o.feeStatus === 'PAID' ? o.feePaise : 0) : o.totalPaise);
    if (list.some((o) => o.paidPaise > price(o))) throw conflict('REFUND_OPEN', 'We still owe you money. Ask for it first.');
    await tx.delete(addresses).where(eq(addresses.userId, u.id));
    // The branch keeps what was done and where roughly, not the door
    await tx.update(orders).set({ addressSnapshot: sql`${orders.addressSnapshot} - 'line2' - 'landmark' || '{"line1": "—"}'::jsonb` }).where(mine);
    await this.forget(tx, u);
  }

  private async vendor(tx: Tx, u: User): Promise<void> {
    const [v] = await tx.select().from(vendors).where(eq(vendors.userId, u.id));
    const ms = await tx.select().from(vendorMemberships).where(eq(vendorMemberships.vendorId, v.id));
    if (ms.some((m) => m.status === 'BLOCKED')) throw conflict('ASK_OFFICE', 'Talk to the office first');
    if (ms.length) {
      const open = await tx.select({ id: orders.id }).from(orders).where(and(inArray(orders.vendorMembershipId, ms.map((m) => m.id)), inArray(orders.status, OPEN_JOB)));
      if (open.length) throw conflict('OPEN_JOBS', 'Finish your jobs first', { jobs: open.length });
      for (const m of ms) {
        const sum = (await this.ledger.balance(tx, m.orgId, Acc.vendorCash(m.id))) + (await this.ledger.balance(tx, m.orgId, Acc.vendorPayable(m.id)));
        if (sum !== 0) throw conflict('MONEY_OPEN', 'Money between you and the office must be settled first');
      }
      await tx.update(vendorMemberships).set({ status: 'ENDED', online: false }).where(eq(vendorMemberships.vendorId, v.id));
      await tx.update(vendorMoves).set({ status: 'CANCELLED' }).where(and(eq(vendorMoves.vendorId, v.id), eq(vendorMoves.status, 'REQUESTED')));
    }
    if (ms.length) await tx.update(users).set({ status: 'DELETED', deletedAt: new Date() }).where(eq(users.id, u.id));
    else await this.forget(tx, u); // never registered: nothing to keep
  }

  /** The number is free again; someone who comes back starts as a new person. */
  private async forget(tx: Tx, u: User): Promise<void> {
    await tx.update(orderMessages).set({ body: null }).where(eq(orderMessages.fromUserId, u.id));
    await tx.update(leads).set({ mobile: 'deleted', name: null, context: {} }).where(eq(leads.mobile, u.mobile));
    await tx.update(users).set({ mobile: `deleted:${u.id}`, name: null, email: null, status: 'DELETED', deletedAt: u.deletedAt ?? new Date() }).where(eq(users.id, u.id));
  }

  /** Every hour: trips that are over, and papers of vendors who left long ago. */
  async housekeeping(): Promise<void> {
    const keys = await this.db.system(async (tx) => {
      await this.moves.closeFinished(tx);
      const gone = await tx
        .select({ u: users, v: vendors })
        .from(users)
        .innerJoin(vendors, eq(vendors.userId, users.id))
        .where(and(eq(users.status, 'DELETED'), isNotNull(users.deletedAt), lt(users.deletedAt, new Date(Date.now() - env.papersKeepDays * 86400000)), sql`${users.mobile} not like 'deleted:%'`))
        .limit(50);
      const files: string[] = [];
      for (const { u, v } of gone) {
        files.push(...(await tx.delete(vendorDocuments).where(eq(vendorDocuments.vendorId, v.id)).returning({ k: vendorDocuments.fileKey })).map((d) => d.k));
        await tx.delete(vendorPayoutAccounts).where(eq(vendorPayoutAccounts.vendorId, v.id));
        await tx.update(vendors).set({ aadhaarLast4: null }).where(eq(vendors.id, v.id));
        await this.forget(tx, u);
      }
      return files;
    });
    await this.vendorsService.remindPapers();
    for (const k of keys) await this.files.remove(k).catch((e) => this.log.error(`could not delete ${k}: ${e.message}`));
  }
}
