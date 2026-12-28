/**
 * Applies the Drizzle-generated migrations, then the hand-written SQL (row-level security, triggers).
 * Runs as the database owner (DATABASE_OWNER_URL); the API itself connects as the restricted hs_app role.
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';
import { addServicesOnce } from './more-services';

const OWNER_URL = process.env.DATABASE_OWNER_URL ?? 'postgres://postgres:postgres@localhost:5432/homeservices';

export async function migrate(url = OWNER_URL, log = true): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const dirs = [join(__dirname, '../apps/api/src/db/migrations'), join(__dirname, '../apps/api/src/db/sql')];
    for (const dir of dirs) {
      const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
      for (const file of files) {
        const name = `${dir.endsWith('sql') ? 'sql' : 'drizzle'}/${file}`;
        const done = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
        if (done.rowCount) continue;
        const sql = readFileSync(join(dir, file), 'utf8').replace(/--> statement-breakpoint/g, '');
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [name]);
        await client.query('COMMIT');
        if (log) console.log(`applied ${name}`);
      }
    }
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  // A computer that was set up before the longer list of home services gets them here, with demo vendors for each
  migrate().then(() => addServicesOnce(OWNER_URL, { demo: ['9100000001', '9100000002', '9100000011'] })).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
