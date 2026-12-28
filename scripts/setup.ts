/**
 * Prepares a real server. Safe to run at every start: applies new migrations, sets the password of the restricted
 * database user, and on the very first start adds the switches, the starting catalog and the first head-office admin.
 *   DATABASE_OWNER_URL, DB_APP_PASSWORD, FIRST_ADMIN_MOBILE, FIRST_ADMIN_NAME
 */
import { eq, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as s from '../apps/api/src/db/schema';
import { baseCatalog, baseFeatures } from './base';
import { migrate } from './migrate';
import { addServices, addServicesOnce } from './more-services';

export async function setup(url: string, o: { appPassword?: string; adminMobile?: string; adminName?: string }, log = true): Promise<void> {
  await migrate(url, log);
  await addServicesOnce(url, {}, log);
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema: s });
  try {
    if (o.appPassword) {
      if (!/^[A-Za-z0-9_-]{16,}$/.test(o.appPassword)) throw new Error('DB_APP_PASSWORD: at least 16 letters and digits');
      await pool.query(`ALTER ROLE hs_app PASSWORD '${o.appPassword}'`); // the pattern above allows nothing that needs quoting
    }
    const admins = await db.select().from(s.staffRoles).where(eq(s.staffRoles.roleKey, 'HQ_SUPER_ADMIN')).limit(1);
    if (!admins.length) {
      const mobile = (o.adminMobile ?? '').replace(/\D/g, '').slice(-10);
      if (!/^[6-9]\d{9}$/.test(mobile)) throw new Error('FIRST_ADMIN_MOBILE: the 10-digit number of the first head-office admin');
      await db.transaction(async (tx) => {
        const [u] = await tx.insert(s.users).values({ mobile, name: o.adminName?.trim() || 'HQ Admin', kind: 'STAFF', lang: 'ta' }).returning();
        await tx.insert(s.staffRoles).values({ userId: u.id, roleKey: 'HQ_SUPER_ADMIN', orgId: null });
      });
      if (log) console.log('first head-office admin added');
    }
    if (!(await db.select().from(s.featureSettings).where(isNull(s.featureSettings.orgId)).limit(1)).length) {
      await db.transaction(async (tx) => {
        await baseFeatures(tx as never);
        await baseCatalog(tx as never);
        await addServices(tx as never);
        await tx.insert(s.commissionRules).values({ orgId: null, scopeType: 'DEFAULT', type: 'PERCENT', value: '20' });
      });
      if (log) console.log('starting catalog, switches and 20% commission added; change them in the panel');
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) {
    console.error('DATABASE_OWNER_URL is missing');
    process.exit(1);
  }
  setup(url, { appPassword: process.env.DB_APP_PASSWORD, adminMobile: process.env.FIRST_ADMIN_MOBILE, adminName: process.env.FIRST_ADMIN_NAME }).then(
    () => console.log('ready'),
    (e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    },
  );
}
