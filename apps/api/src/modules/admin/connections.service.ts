import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { env } from '../../config';
import { MESSAGES } from '../../core/messages';
import { conflict, forbidden } from '../../core/errors';
import { NotificationsService } from '../../core/notifications.service';
import { RequestContext } from '../../core/request-context';
import { DbService } from '../../db/db.service';
import { orgPaymentAccounts, orgs, pushDevices, users } from '../../db/schema';
import { Exotel } from '../../providers/exotel';
import { Fcm } from '../../providers/fcm';
import { Msg91 } from '../../providers/msg91';
import { Razorpay } from '../../providers/razorpay';

/** Texts that are also sent as SMS, so each needs an approved template. */
export const SMS_KEYS = Object.keys(MESSAGES).filter((k) => k !== 'job.offer' && k !== 'test');

/** Head office sees which outside services are connected, what went wrong last, and tries each one on itself. */
@Injectable()
export class ConnectionsService {
  constructor(
    private readonly db: DbService,
    private readonly notify: NotificationsService,
    private readonly msg91: Msg91,
    private readonly fcm: Fcm,
    private readonly exotel: Exotel,
    private readonly razorpay: Razorpay,
  ) {}

  private assertHq(): string {
    const ctx = RequestContext.current();
    if (!ctx.hasHqPerm('org.manage')) throw forbidden('HQ_ONLY', 'Only HQ can see this');
    return ctx.requireUser();
  }

  async status() {
    this.assertHq();
    const accounts = await this.db.system((tx) => tx.select({ orgId: orgs.id, org: orgs.name, code: orgs.code, keyId: orgPaymentAccounts.keyId }).from(orgPaymentAccounts).innerJoin(orgs, eq(orgs.id, orgPaymentAccounts.orgId)));
    const problems = await Promise.all((['MSG91', 'FCM', 'EXOTEL', 'RAZORPAY'] as const).map(async (n) => [n, await this.notify.problem(n)] as const));
    return {
      publicUrl: env.publicApiUrl || null,
      sms: { ready: this.msg91.ready, missing: SMS_KEYS.filter((k) => !this.msg91.template(k, 'en')) },
      push: { ready: this.fcm.ready },
      calls: { ready: this.exotel.ready, webhook: !!env.publicApiUrl && !!env.providers.exotelWebhookSecret },
      payments: { live: !env.testPayments, accounts: accounts.map((a) => ({ orgId: a.orgId, org: a.org, live: a.keyId.startsWith('rzp_live_'), webhook: env.publicApiUrl ? `${env.publicApiUrl}/api/v1/payments/webhook/${a.code}` : null })) },
      problems: Object.fromEntries(problems),
    };
  }

  /** Tries one service on the person who asks, and says in words what came back. */
  async test(what: 'sms' | 'push' | 'call' | 'payments', orgId?: string): Promise<{ ok: boolean; said: string | null }> {
    const id = this.assertHq();
    const [me] = await this.db.system((tx) => tx.select().from(users).where(eq(users.id, id)));
    const run = async (name: 'MSG91' | 'FCM' | 'EXOTEL' | 'RAZORPAY', fn: () => Promise<unknown>) => {
      try {
        await fn();
        return { ok: true, said: null };
      } catch (e) {
        return { ok: false, said: (await this.notify.note(name, e)).message };
      }
    };
    if (what === 'sms') {
      if (!this.msg91.ready) throw conflict('NOT_CONNECTED', 'MSG91 is not connected');
      return run('MSG91', () => this.msg91.otp(me.mobile, '123456', me.lang ?? 'en', false));
    }
    if (what === 'push') {
      if (!this.fcm.ready) throw conflict('NOT_CONNECTED', 'Firebase is not connected');
      const devices = await this.db.system((tx) => tx.select().from(pushDevices).where(eq(pushDevices.userId, id)));
      // Staff have no phone app; a made-up phone still proves that the key works: Google answers "not a valid token"
      return run('FCM', () => (devices.length ? Promise.all(devices.map((d) => this.fcm.send(d.token, { title: env.brandName, body: MESSAGES.test.en, url: '/' }))) : this.fcm.send('connection-test', { title: 'x', body: 'x', url: '/' })));
    }
    if (what === 'call') {
      if (!this.exotel.ready) throw conflict('NOT_CONNECTED', 'Exotel is not connected');
      return run('EXOTEL', () => this.exotel.connect(me.mobile, me.mobile, '', false));
    }
    if (env.testPayments) throw conflict('NOT_CONNECTED', 'Payments are in test mode');
    // Opens an order of ₹1 and does not pay it: proves the branch's keys
    return run('RAZORPAY', () => this.razorpay.createOrder(orgId!, 100, 'connection-test', {}));
  }
}
