import { ForbiddenException, Injectable, OnModuleDestroy } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import * as schema from './schema';
import { env } from '../config';
import { OrgScope, RequestContext } from '../core/request-context';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const NO_ORG = '00000000-0000-0000-0000-000000000000';

/**
 * Database access. Every query runs inside a transaction that first sets `app.org_ids`;
 * PostgreSQL row-level security then hides rows of any other org, even if a query forgets a filter.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool = new Pool({ connectionString: env.databaseUrl, max: 20 });
  readonly db: Db = drizzle(this.pool, { schema });

  /** Run in the current request's org scope, or in an explicit scope. */
  async tx<T>(fn: (tx: Tx) => Promise<T>, scope?: OrgScope): Promise<T> {
    const effective = scope ?? RequestContext.current().orgScope;
    if (!effective) {
      throw new ForbiddenException({ code: 'NO_ORG_SCOPE', message: 'No organisation scope for this request', messageKey: 'errors.forbidden' });
    }
    const ids = effective === '*' ? '*' : effective.length ? effective.join(',') : NO_ORG;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.org_ids', ${ids}, true)`);
      return fn(tx);
    });
  }

  /** All orgs. Only for system jobs, public lookups that span orgs, and HQ. */
  system<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.tx(fn, '*');
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
