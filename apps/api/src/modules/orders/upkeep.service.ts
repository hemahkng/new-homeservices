import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, eq, lt, sql } from 'drizzle-orm';
import { env } from '../../config';
import { RedisService } from '../../core/redis.service';
import { DbService } from '../../db/db.service';
import { orders } from '../../db/schema';
import { AssignmentService } from './assignment.service';
import { ClaimsService } from './claims.service';
import { OrderStateService } from './order-state.service';

const EVERY_MS = 60000;
const UNPAID_MINUTES = 60;

/** Once a minute: whatever got stuck is moved on. A plain timer, not a queue job, because a lost queue is what it repairs. */
@Injectable()
export class UpkeepService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Upkeep');
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly assignment: AssignmentService,
    private readonly claims: ClaimsService,
    private readonly state: OrderStateService,
  ) {}

  onModuleInit(): void {
    if (!env.runWorkers || process.env.JEST_WORKER_ID) return;
    this.timer = setInterval(() => void this.run().catch((e) => this.log.error(e.message)), EVERY_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async run(): Promise<void> {
    const release = await this.redis.lock('upkeep', EVERY_MS - 5000);
    if (!release) return;
    try {
      await this.assignment.pickUpLost();
      await this.claims.settleOld();
      await this.dropUnpaid();
    } finally {
      await release();
    }
  }

  /** Booked "pay now" and never paid: the time is given free again. A payment that still arrives is owed back. */
  private async dropUnpaid(): Promise<void> {
    const old = await this.db.system((tx) => tx.select().from(orders).where(and(eq(orders.status, 'PENDING_PAYMENT'), eq(orders.paidPaise, 0), lt(orders.createdAt, sql`now() - make_interval(mins => ${UNPAID_MINUTES})`))).limit(200));
    for (const o of old) {
      await this.db
        .system((tx) => this.state.transition(tx, o, 'CANCELLED', { kind: 'SYSTEM' }, 'Not paid in time'))
        .catch((e) => this.log.warn(`${o.orderNo}: ${e.message}`));
    }
  }
}
