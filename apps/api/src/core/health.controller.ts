import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { Public } from './decorators';
import { RedisService } from './redis.service';

/** Asked by Docker and by an outside watcher: answers 200 only when the database and Redis answer too. */
@Controller('health')
export class HealthController {
  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
  ) {}

  @Public()
  @Get()
  async health(): Promise<{ ok: true }> {
    const late = new Promise<never>((_, no) => setTimeout(() => no(new Error('late')), 3000).unref());
    try {
      await Promise.race([Promise.all([this.db.system((tx) => tx.execute(sql`select 1`)), this.redis.client.ping()]), late]);
    } catch {
      throw new ServiceUnavailableException({ code: 'NOT_READY', message: 'Not ready' });
    }
    return { ok: true };
  }
}
