/** A vendor who works for two branches, changes home, or leaves for good; and a customer who wants to be forgotten. */
process.env.OTP_MAX_SENDS_PER_IP_PER_HOUR = '1000';
process.env.OTP_MAX_SENDS_PER_HOUR = '50';

import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import Redis from 'ioredis';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { env } from '../src/config';
import { istParts, istToUtc } from '../src/core/geo';
import { AccountService } from '../src/modules/auth/account.service';
import { cashCountsAtOnce } from './helpers';
import { migrate } from '../../../scripts/migrate';
import { seed, SEED } from '../../../scripts/seed';

jest.setTimeout(60000);
let app: INestApplication;
let S: Record<string, any>;
const tokens: Record<string, string> = {};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const day = (n: number) => istParts(new Date(Date.now() + n * 86400000)).ymd;
const slot = (n: number, h: number) => istToUtc(day(n), h).toISOString();
const api = () => request(app.getHttpServer());
const send = (m: 'get' | 'post' | 'put' | 'delete', path: string, who?: string, body?: object) => {
  const r = api()[m](`/api/v1/${path}`).set(who ? { Authorization: `Bearer ${tokens[who]}` } : {});
  return body ? r.send(body) : r;
};
const sql = async (q: string, v: unknown[] = []) => {
  const c = new Client({ connectionString: env.databaseOwnerUrl });
  await c.connect();
  const r = await c.query(q, v);
  await c.end();
  return r.rows;
};
const login = async (mobile: string, kind: string) => {
  const s = await send('post', 'auth/otp/send', undefined, { mobile }).expect(201);
  return send('post', 'auth/otp/verify', undefined, { mobile, code: s.body.devCode, app: kind, deviceId: `d-${mobile}` });
};
const TPT = { lat: 13.63, lng: 79.42, city: 'Tirupati', pincode: '517501' };
const CHN = { lat: 13.0418, lng: 80.2341, city: 'Chennai', pincode: '600017' };

/** A phone booking with a chosen vendor. Returns the answer, also a refusal. */
async function book(admin: string, org: 'CHN' | 'TPT', n: number, h: number, membershipId: string, mobile = SEED.customer) {
  const at = org === 'TPT' ? TPT : CHN;
  const lead = await send('post', 'staff/leads', admin, { orgId: S.orgs[org], mobile, source: 'PHONE' }).expect(201);
  return send('post', `staff/leads/${lead.body.id}/convert`, admin, { address: { line1: '1 Main Road', area: 'Centre', ...at }, items: [{ variantId: S.catalog.fanRepair.variants['ceiling-fan-repair'], qty: 1 }], slotStart: slot(n, h), membershipId });
}
const free = async (who: string, org: 'CHN' | 'TPT', n: number, h: number): Promise<string[]> => {
  const at = org === 'TPT' ? TPT : CHN;
  const r = await send('get', `staff/available-vendors?lat=${at.lat}&lng=${at.lng}&serviceIds=${S.catalog.fanRepair.id}&slotStart=${slot(n, h)}`, who).expect(200);
  return r.body.map((x: any) => x.name);
};
const trip = (from: number, days: number, more: object = {}) => ({ kind: 'TRAVEL', orgId: S.orgs.TPT, baseLat: TPT.lat, baseLng: TPT.lng, radiusKm: 10, from: day(from), days, ...more });
async function finish(id: string, who: string, at: { lat: number; lng: number }, method = 'CASH') {
  await send('post', `vendor/jobs/${id}/on-the-way`, who).expect(201);
  await send('post', `vendor/jobs/${id}/arrived`, who, { lat: at.lat, lng: at.lng }).expect(201);
  await send('post', `vendor/jobs/${id}/start`, who, { otp: (await send('get', `orders/${id}`, 'customer')).body.startOtp }).expect(201);
  for (const kind of ['BEFORE', 'AFTER'])
    await send('post', `vendor/jobs/${id}/photos`, who).field('kind', kind).field('lat', at.lat).field('lng', at.lng).field('takenAt', new Date().toISOString()).attach('file', PNG, 'p.png').expect(201);
  const o = (await send('post', `vendor/jobs/${id}/complete`, who).expect(201)).body;
  await send('post', `vendor/jobs/${id}/collect`, who, { amountPaise: o.totalPaise, method }).expect(201);
  return o.totalPaise as number;
}

beforeAll(async () => {
  await migrate(env.databaseOwnerUrl, false);
  S = await seed(env.databaseOwnerUrl, false);
  await cashCountsAtOnce(env.databaseOwnerUrl);
  const r = new Redis(env.redisUrl);
  await r.flushdb();
  r.disconnect();
  app = configureApp(await NestFactory.create(AppModule, { rawBody: true, logger: false }));
  await app.init();
  for (const [k, m, a] of [['customer', SEED.customer, 'customer'], ['v0', SEED.vendors[0], 'vendor'], ['v1', SEED.vendors[1], 'vendor'], ['tv', SEED.tptVendor, 'vendor'], ['hq', SEED.hqAdmin, 'staff'], ['chn', SEED.chnAdmin, 'staff'], ['tpt', SEED.tptAdmin, 'staff'], ['exec', SEED.chnExec, 'staff']])
    tokens[k] = (await login(m, a).then((x) => x.body)).accessToken;
});
afterAll(() => app.close());

describe('a trip to another branch', () => {
  let moveId: string;
  let guest: string;

  it('is checked: dates, length, own town, jobs at home, one at a time', async () => {
    const ask = (b: object) => send('post', 'vendor/moves', 'v0', b);
    expect((await ask(trip(2, 8))).body).toMatchObject({ code: 'BAD_DATES', details: { maxDays: 7 } });
    expect((await ask(trip(-3, 2))).body.code).toBe('BAD_DATES');
    expect((await ask({ ...trip(2, 2), orgId: S.orgs.CHN })).body.code).toBe('ORG_UNAVAILABLE');
    const o = (await book('chn', 'CHN', 3, 10, S.vendors[0].membershipId).then((r) => r.body)).id;
    expect((await ask(trip(2, 3))).body).toMatchObject({ code: 'JOBS_ON_LEAVE', details: { jobs: 1 } });
    await send('post', `staff/orders/${o}/cancel`, 'chn', { reason: 'test over', byCustomer: false }).expect(201);
    const me = (await ask(trip(2, 3)).expect(201)).body;
    expect(me.move).toMatchObject({ kind: 'TRAVEL', status: 'REQUESTED', org: 'Tirupati' });
    moveId = me.move.id;
    expect((await ask(trip(2, 3))).body.code).toBe('MOVE_OPEN');
  });

  it('only the visited branch decides, sees no papers and no full number', async () => {
    expect((await send('get', 'staff/moves', 'chn').expect(200)).body).toEqual([]);
    await send('post', `staff/moves/${moveId}/decision`, 'chn', { approve: true }).expect(404);
    await send('post', `staff/moves/${moveId}/decision`, 'exec', { approve: true }).expect(403);
    expect((await send('get', 'staff/dashboard', 'tpt')).body.attention.moves).toBe(1);
    const [w] = (await send('get', 'staff/moves', 'tpt').expect(200)).body;
    expect(w).toMatchObject({ id: moveId, name: 'Murugan K', fromOrg: 'Chennai', rating: 4.5, openComplaints: 0 });
    expect(w.mobile).not.toContain(SEED.vendors[0]);
    expect(w.skills).toHaveLength(4);
    expect((await send('post', `staff/moves/${moveId}/decision`, 'tpt', { approve: false })).body.code).toBe('REASON_REQUIRED');
    await send('post', `staff/moves/${moveId}/decision`, 'tpt', { approve: true }).expect(201);
    expect((await send('post', `staff/moves/${moveId}/decision`, 'tpt', { approve: true })).body.code).toBe('ALREADY_DECIDED');
  });

  it('works there on those days only, and home knows they are away', async () => {
    expect(await free('tpt', 'TPT', 1, 10)).toEqual(['Venkat S']);
    expect((await free('tpt', 'TPT', 2, 10)).sort()).toEqual(['Murugan K', 'Venkat S']);
    expect(await free('tpt', 'TPT', 4, 18)).toContain('Murugan K'); // the last evening
    expect(await free('tpt', 'TPT', 5, 10)).toEqual(['Venkat S']);
    expect(await free('chn', 'CHN', 2, 10)).not.toContain('Murugan K');
    expect(await free('chn', 'CHN', 5, 10)).toContain('Murugan K');
    const list = (await send('get', 'staff/vendors?kycStatus=APPROVED', 'tpt').expect(200)).body;
    const g = list.find((x: any) => x.name === 'Murugan K');
    expect(g.type).toBe('GUEST');
    guest = g.membershipId;
    const seen = (await send('get', `staff/vendors/${guest}`, 'tpt').expect(200)).body;
    expect(seen.documents).toEqual([]);
    expect((await send('post', `staff/vendors/${guest}/decision`, 'tpt', { approve: true })).body.code).toBe('HOME_BRANCH_DECIDES');
    // The trip is not shown as a holiday
    expect((await send('get', 'vendor/schedule', 'v0').expect(200)).body.leaves).toEqual([]);
  });

  it('same login token, job done there: money belongs to that branch, and it can pay the guest', async () => {
    const o = (await book('tpt', 'TPT', 2, 10, guest)).body;
    const total = await finish(o.id, 'v0', TPT);
    const e = (await send('get', 'vendor/earnings', 'v0').expect(200)).body;
    const at = (org: string) => e.branches.find((b: any) => b.orgId === S.orgs[org]);
    const fee = total * 0.2;
    expect(at('TPT')).toMatchObject({ type: 'GUEST', balancePaise: -fee });
    expect(at('CHN').balancePaise).toBe(0);
    expect(e.jobs[0].branch).toBe('Tirupati');
    expect((await send('get', `staff/finance/vendors?orgId=${S.orgs.TPT}`, 'tpt').expect(200)).body).toEqual([expect.objectContaining({ membershipId: guest, balancePaise: -fee })]);
    expect((await send('post', `staff/finance/payout-account/${guest}`, 'tpt').expect(201)).body.account).toBe(`${SEED.vendors[0]}@demo`);
    await send('post', `staff/finance/payout-account/${guest}`, 'chn').expect(404);
    expect((await send('get', `staff/orders/${o.id}`, 'chn')).status).toBe(404); // home does not see the work done elsewhere
  });

  it('ends early only without open jobs; then home gets them back', async () => {
    const o = (await book('tpt', 'TPT', 3, 10, guest)).body.id;
    expect((await send('delete', `vendor/moves/${moveId}`, 'v0')).body.code).toBe('OPEN_JOBS');
    await send('post', `staff/orders/${o}/cancel`, 'tpt', { reason: 'test over', byCustomer: false }).expect(201);
    expect((await send('delete', `vendor/moves/${moveId}`, 'v0').expect(200)).body.move).toBeNull();
    expect(await free('chn', 'CHN', 3, 10)).toContain('Murugan K');
    expect(await free('tpt', 'TPT', 3, 10)).not.toContain('Murugan K');
  });

  it('working in both towns: never two jobs at one time, whichever branch asks', async () => {
    await sql(`update feature_settings set config = config || '{"needsApproval": false}' where feature_key = 'TRAVEL_MODE'`);
    const r = new Redis(env.redisUrl);
    const ks = await r.keys('feat*');
    if (ks.length) await r.del(...ks);
    r.disconnect();
    const me = (await send('post', 'vendor/moves', 'v0', trip(6, 3, { homeToo: true })).expect(201)).body;
    expect(me.move.status).toBe('APPROVED'); // this branch lets visitors in without asking
    expect(await free('chn', 'CHN', 6, 10)).toContain('Murugan K');
    const both = await Promise.all([book('tpt', 'TPT', 6, 10, guest), book('chn', 'CHN', 6, 10, S.vendors[0].membershipId)]);
    expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(both.find((x) => x.status === 409)!.body.code).toBe('VENDOR_NOT_AVAILABLE');
    expect(await free('tpt', 'TPT', 6, 10)).not.toContain('Murugan K');
    expect(await free('chn', 'CHN', 6, 10)).not.toContain('Murugan K');

    // Hours and holidays hold for the person, in both branches
    await send('post', 'vendor/leaves', 'v0', { from: day(7), to: day(7) }).expect(201);
    expect(await free('tpt', 'TPT', 7, 10)).not.toContain('Murugan K');
    expect(await free('chn', 'CHN', 7, 10)).not.toContain('Murugan K');
    const l = (await send('get', 'vendor/schedule', 'v0')).body.leaves[0].id;
    await send('delete', `vendor/leaves/${l}`, 'v0').expect(200);
    expect(await free('tpt', 'TPT', 7, 10)).toContain('Murugan K');
  });

  it('stopped at home means stopped everywhere, and a trip cannot wash that off', async () => {
    await send('post', `staff/vendors/${S.vendors[0].membershipId}/active`, 'chn', { active: false, reason: 'Theft complaint' }).expect(201);
    expect(await free('tpt', 'TPT', 7, 10)).not.toContain('Murugan K');
    expect((await sql('select status from vendor_memberships where id = $1', [guest]))[0].status).toBe('BLOCKED');
    expect((await send('post', 'auth/me/delete', 'v0')).body.code).toBe('ASK_OFFICE');
    expect((await send('post', 'vendor/moves', 'v0', { ...trip(20, 2), orgId: S.orgs.PTR })).body.code).toBe('NOT_APPROVED');
  });
});

describe('moving for good', () => {
  it('needs clean hands at home; then papers, skills and home change, and old money stays payable', async () => {
    const m1 = S.vendors[1].membershipId;
    const move = { kind: 'TRANSFER', orgId: S.orgs.TPT, baseLat: TPT.lat, baseLng: TPT.lng, radiusKm: 12 };
    const o = (await book('chn', 'CHN', 1, 14, m1)).body.id;
    expect((await send('post', 'vendor/moves', 'v1', move)).body.code).toBe('OPEN_JOBS');
    const total = await finish(o, 'v1', CHN);
    expect((await send('post', 'vendor/moves', 'v1', move)).body).toMatchObject({ code: 'OWES_BRANCH', details: { paise: total * 0.2 } });
    const pay = { orgId: S.orgs.CHN, party: 'VENDOR', direction: 'IN', membershipId: m1, amountPaise: total * 0.2, method: 'CASH', paidOn: day(0) };
    await send('post', 'staff/finance/transfers', 'chn', { id: '11111111-1111-4111-8111-111111111111', ...pay }).expect(201);
    const mv = (await send('post', 'vendor/moves', 'v1', move).expect(201)).body.move;
    await send('post', `staff/moves/${mv.id}/decision`, 'tpt', { approve: true }).expect(201);

    const me = (await send('get', 'vendor/me', 'v1').expect(200)).body;
    expect(me.membership).toMatchObject({ orgId: S.orgs.TPT, status: 'ACTIVE' });
    expect(me.skills.every((s: any) => s.approved)).toBe(true);
    expect(await free('chn', 'CHN', 9, 10)).not.toContain('Selvam R');
    expect(await free('tpt', 'TPT', 9, 10)).toContain('Selvam R');
    expect((await send('get', 'staff/vendors?kycStatus=APPROVED', 'chn')).body.map((x: any) => x.name)).not.toContain('Selvam R');
    expect((await sql('select org_id from vendor_payout_accounts where vendor_id = $1', [S.vendors[1].vendorId]))[0].org_id).toBe(S.orgs.TPT);
    expect((await send('get', 'vendor/earnings', 'v1')).body.month.jobs).toBe(1); // history goes along
    const act = (await send('get', 'staff/activity', 'chn').expect(200)).body;
    expect(JSON.stringify(act)).toContain('VENDOR_MOVE_APPROVED'); // the old branch can see where they went

    // And back again: the old place is reused, not doubled
    const back = (await send('post', 'vendor/moves', 'v1', { ...move, orgId: S.orgs.CHN, baseLat: CHN.lat, baseLng: CHN.lng }).expect(201)).body.move;
    await send('post', `staff/moves/${back.id}/decision`, 'chn', { approve: true }).expect(201);
    expect(await sql(`select type, status from vendor_memberships where vendor_id = $1 order by type`, [S.vendors[1].vendorId])).toEqual([{ type: 'FORMER', status: 'ENDED' }, { type: 'HOME', status: 'ACTIVE' }]);
  });
});

describe('delete my account', () => {
  it('customer: not while something is open; then name, number and door are gone, bills stay', async () => {
    const mobile = '9855555555';
    tokens.c2 = (await login(mobile, 'customer')).body.accessToken;
    const lead = await send('post', 'staff/leads', 'chn', { orgId: S.orgs.CHN, mobile, source: 'PHONE', name: 'Ravi' }).expect(201);
    const o = (await send('post', `staff/leads/${lead.body.id}/convert`, 'chn', { address: { line1: '77 Secret Street', landmark: 'Blue gate', area: 'Centre', ...CHN }, items: [{ variantId: S.catalog.fanRepair.variants['ceiling-fan-repair'], qty: 1 }], slotStart: slot(9, 16), membershipId: S.vendors[1].membershipId }).expect(201)).body.id;
    expect((await send('post', 'auth/me/delete', 'c2')).body.code).toBe('OPEN_ORDERS');
    await send('post', `orders/${o}/cancel`, 'c2', { feePaise: 0 }).expect(201);
    await send('post', 'auth/me/delete', 'c2').expect(201);
    await send('get', 'orders', 'c2').expect(401);
    for (const t of ['users', 'orders', 'addresses', 'leads']) {
      const all = JSON.stringify(await sql(`select * from ${t}`));
      expect(all).not.toContain(mobile);
      expect(all).not.toContain('Secret Street');
      expect(all).not.toContain('Blue gate');
    }
    expect((await sql('select status from orders where id = $1', [o]))[0].status).toBe('CANCELLED');
    const again = await login(mobile, 'customer');
    expect(again.body.user).toMatchObject({ isNew: true, name: null });
  });

  it('vendor: money first; stops at once; papers go after the waiting time', async () => {
    const { vendorId } = S.tptVendor;
    const o = (await book('tpt', 'TPT', 1, 16, S.tptVendor.membershipId)).body.id;
    const total = await finish(o, 'tv', TPT);
    expect((await send('post', 'auth/me/delete', 'tv')).body.code).toBe('MONEY_OPEN');
    const fee = total * 0.2;
    await send('post', 'staff/finance/transfers', 'tpt', { id: '22222222-2222-4222-8222-222222222222', orgId: S.orgs.TPT, party: 'VENDOR', direction: 'IN', membershipId: S.tptVendor.membershipId, amountPaise: fee, method: 'CASH', paidOn: day(0) }).expect(201);
    await send('post', 'vendor/documents', 'tv').field('type', 'SELFIE').attach('file', PNG, 'me.png').expect(201);
    expect((await send('post', 'auth/me/delete', 'tv').expect(201)).body.keepDays).toBe(180);
    await send('get', 'vendor/me', 'tv').expect(401);
    expect((await login(SEED.tptVendor, 'vendor')).body.code).toBe('ACCOUNT_DELETED');
    expect(await free('tpt', 'TPT', 9, 10)).toEqual([]);

    const job = app.get(AccountService);
    const docs = () => sql('select 1 from vendor_documents where vendor_id = $1', [vendorId]);
    await job.housekeeping();
    expect(await docs()).toHaveLength(1);
    await sql(`update users set deleted_at = now() - interval '181 days' where mobile = $1`, [SEED.tptVendor]);
    await job.housekeeping();
    expect(await docs()).toHaveLength(0);
    expect(await sql('select 1 from users where mobile = $1', [SEED.tptVendor])).toEqual([]);
    expect((await login(SEED.tptVendor, 'vendor')).body.user.isNew).toBe(true);
  });

  it('staff accounts are not deleted this way', async () => {
    expect((await send('post', 'auth/me/delete', 'hq')).body.code).toBe('ASK_OFFICE');
  });
});
