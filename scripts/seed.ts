/**
 * Development seed. Wipes and recreates demo data: HQ staff, three orgs (franchise + HQ-owned),
 * a translated catalog, commission rules, feature switches, vendors with skills and schedules, and a customer.
 * Runs as the database owner. Never run against production.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as s from '../apps/api/src/db/schema';
import { baseCatalog, baseFeatures, translator } from './base';
import { addServices, demoSkills } from './more-services';
import { encrypt } from '../apps/api/src/core/crypto';

const OWNER_URL = process.env.DATABASE_OWNER_URL ?? 'postgres://postgres:postgres@localhost:5432/homeservices';

export const SEED = {
  hqAdmin: '9000000001',
  hqFinance: '9000000002',
  chnAdmin: '9000000011',
  chnExec: '9000000012',
  tptAdmin: '9000000021',
  vendors: ['9100000001', '9100000002', '9100000003'],
  tptVendor: '9100000011',
  customer: '9800000001',
  webhookSecrets: { CHN: 'whsec_chn_test', PTR: 'whsec_ptr_test', TPT: 'whsec_tpt_test' } as Record<string, string>,
  chennai: { lat: 13.0418, lng: 80.2341, pincode: '600017' },
};

/** `demo`: the demo vendors can do every home service, for trying the apps out. The tests keep to the four basic ones. */
export async function seed(url = OWNER_URL, log = true, demo = false): Promise<Record<string, any>> {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed production');
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema: s });
  const out: Record<string, any> = {};
  try {
    const tables = (await pool.query(`select tablename from pg_tables where schemaname='public' and tablename <> 'schema_migrations'`)).rows.map((r) => r.tablename);
    await pool.query(`TRUNCATE ${tables.map((t) => `"${t}"`).join(', ')} CASCADE`);

    /* Orgs */
    const [chn] = await db.insert(s.orgs).values({ code: 'CHN', name: 'Chennai', type: 'FRANCHISE', status: 'LIVE', legalName: 'Chennai Home Services Pvt Ltd', gstin: '33AAAAA0000A1Z5', billingAddress: '12, Demo Street, T. Nagar, Chennai 600017', defaultLang: 'ta' }).returning();
    const [ptr] = await db.insert(s.orgs).values({ code: 'PTR', name: 'Puttur', type: 'HQ_OWNED', status: 'LIVE', defaultLang: 'te' }).returning();
    const [tpt] = await db.insert(s.orgs).values({ code: 'TPT', name: 'Tirupati', type: 'FRANCHISE', status: 'LIVE', legalName: 'Tirupati Services LLP', defaultLang: 'te' }).returning();
    out.orgs = { CHN: chn.id, PTR: ptr.id, TPT: tpt.id };

    await db.insert(s.orgAgreements).values([
      { orgId: chn.id, shareModel: 'COMMISSION_SHARE', sharePct: '30', dueDays: 7 },
      { orgId: ptr.id, shareModel: 'HQ_OWNED', sharePct: '0' },
      { orgId: tpt.id, shareModel: 'GMV_SHARE', sharePct: '4', dueDays: 7 },
    ]);
    for (const o of [chn, ptr, tpt]) {
      await db.insert(s.orgPaymentAccounts).values({ orgId: o.id, keyId: `rzp_test_${o.code}`, keySecretEnc: encrypt(`secret_${o.code}`), webhookSecretEnc: encrypt(SEED.webhookSecrets[o.code]) });
    }
    const box = (lat: number, lng: number, d: number): [number, number][] => [
      [lng - d, lat - d],
      [lng + d, lat - d],
      [lng + d, lat + d],
      [lng - d, lat + d],
    ];
    const zoneRows = await db.insert(s.zones).values([
      { orgId: chn.id, name: 'Chennai central', pincodes: ['600017', '600018', '600020', '600028'], polygon: box(13.05, 80.24, 0.12) },
      { orgId: ptr.id, name: 'Puttur town', pincodes: ['517583'], polygon: box(13.44, 79.55, 0.05) },
      { orgId: tpt.id, name: 'Tirupati city', pincodes: ['517501', '517502'], polygon: box(13.63, 79.42, 0.08) },
    ]).returning();

    /* Catalog */
    const tr = translator(db);
    await tr('zone', zoneRows[0].id, { en: 'Chennai', ta: 'சென்னை', te: 'చెన్నై', kn: 'ಚೆನ್ನೈ', ml: 'ചെന്നൈ', hi: 'चेन्नई' });
    await tr('zone', zoneRows[1].id, { en: 'Puttur', ta: 'புத்தூர்', te: 'పుత్తూరు', kn: 'ಪುತ್ತೂರು', ml: 'പുത്തൂർ', hi: 'पुत्तूर' });
    await tr('zone', zoneRows[2].id, { en: 'Tirupati', ta: 'திருப்பதி', te: 'తిరుపతి', kn: 'ತಿರುಪತಿ', ml: 'തിരുപ്പതി', hi: 'तिरुपति' });
    out.catalog = await baseCatalog(db);
    await addServices(db);
    const { fanInstall, fanRepair, switchSvc, tapSvc, paintSvc, plumb } = out.catalog;

    // Chennai sells ceiling fan installation a little cheaper (inside HQ's limits); Tirupati switches exhaust fans off.
    await db.insert(s.orgVariantPrices).values([
      { orgId: chn.id, variantId: fanInstall.variants['ceiling-fan-install'], pricePaise: 22900 },
      { orgId: tpt.id, variantId: fanInstall.variants['exhaust-fan-install'], pricePaise: 17900, active: false },
    ]);

    await db.insert(s.commissionRules).values([
      { orgId: null, scopeType: 'DEFAULT', type: 'PERCENT', value: '20' },
      { orgId: chn.id, scopeType: 'CATEGORY', scopeId: plumb, type: 'PERCENT', value: '18' },
      { orgId: null, scopeType: 'TIER', scopeId: 'GOLD', type: 'PERCENT', value: '15' },
    ]);

    await baseFeatures(db);
    await db.insert(s.featureSettings).values({ featureKey: 'NO_SHOW', orgId: ptr.id, enabled: false, config: {} }); // an example of a branch that differs

    /* Staff */
    const staff = async (mobile: string, name: string, roleKey: string, orgId: string | null) => {
      const [u] = await db.insert(s.users).values({ mobile, name, kind: 'STAFF', lang: 'en' }).returning();
      await db.insert(s.staffRoles).values({ userId: u.id, roleKey, orgId });
      return u.id;
    };
    out.staff = {
      hqAdmin: await staff(SEED.hqAdmin, 'HQ Admin', 'HQ_SUPER_ADMIN', null),
      hqFinance: await staff(SEED.hqFinance, 'HQ Finance', 'HQ_FINANCE', null),
      chnAdmin: await staff(SEED.chnAdmin, 'Chennai Admin', 'ORG_ADMIN', chn.id),
      chnExec: await staff(SEED.chnExec, 'Chennai Executive', 'ORG_EXECUTIVE', chn.id),
      tptAdmin: await staff(SEED.tptAdmin, 'Tirupati Admin', 'ORG_ADMIN', tpt.id),
    };

    /* Vendors: approved KYC, active membership, every day 08:00–20:00, all skills */
    const allServices = [fanInstall.id, fanRepair.id, switchSvc.id, tapSvc.id];
    const vendor = async (mobile: string, name: string, orgId: string, lat: number, lng: number, services: string[]) => {
      const [u] = await db.insert(s.users).values({ mobile, name, kind: 'VENDOR', lang: 'ta' }).returning();
      const [v] = await db.insert(s.vendors).values({ userId: u.id, kycStatus: 'APPROVED', aadhaarLast4: mobile.slice(-4), ratingAvg: '4.50', ratingCount: 10 }).returning();
      const [m] = await db.insert(s.vendorMemberships).values({ vendorId: v.id, orgId, type: 'HOME', status: 'ACTIVE', baseLat: lat, baseLng: lng, radiusKm: 15 }).returning();
      await db.insert(s.vendorSkills).values(services.map((serviceId) => ({ orgId, membershipId: m.id, serviceId, approved: true })));
      await db.insert(s.vendorSchedules).values([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ orgId, membershipId: m.id, weekday, startMin: 8 * 60, endMin: 20 * 60 })));
      await db.insert(s.vendorPayoutAccounts).values({ vendorId: v.id, orgId, kind: 'UPI', holder: name, accountEnc: encrypt(`${mobile}@demo`), hint: `${mobile.slice(0, 2)}***@demo` });
      return { userId: u.id, vendorId: v.id, membershipId: m.id };
    };
    out.vendors = [
      await vendor(SEED.vendors[0], 'Murugan K', chn.id, 13.04, 80.234, allServices),
      await vendor(SEED.vendors[1], 'Selvam R', chn.id, 13.06, 80.25, allServices),
      await vendor(SEED.vendors[2], 'Karthik P', chn.id, 13.03, 80.22, [fanInstall.id, fanRepair.id, paintSvc.id]),
    ];
    out.tptVendor = await vendor(SEED.tptVendor, 'Venkat S', tpt.id, 13.63, 79.42, allServices);

    if (demo) await demoSkills(db, [SEED.vendors[0], SEED.vendors[1], SEED.tptVendor]);

    const [cust] = await db.insert(s.users).values({ mobile: SEED.customer, name: 'Lakshmi Priya', kind: 'CUSTOMER', lang: 'ta' }).returning();
    out.customer = cust.id;
    if (log) console.log('Seeded:', JSON.stringify({ orgs: out.orgs }, null, 0));
    return out;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  seed(OWNER_URL, true, true).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
