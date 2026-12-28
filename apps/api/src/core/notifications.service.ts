import { HttpException, HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { eq } from 'drizzle-orm';
import { env } from '../config';
import { DbService } from '../db/db.service';
import { pushDevices, users } from '../db/schema';
import { Exotel } from '../providers/exotel';
import { Fcm } from '../providers/fcm';
import { ProviderError } from '../providers/http';
import { Msg91 } from '../providers/msg91';
import { MESSAGES } from './messages';
import { RedisService } from './redis.service';

export type Channel = 'PUSH' | 'SMS' | 'VOICE_CALL';

export interface OutgoingMessage {
  to: string; // user id
  key: string; // a key of MESSAGES
  lang?: string; // used only when the person has none
  channels: Channel[];
  data: { orderId?: string; orderNo?: string; amountPaise?: number; code?: string; link?: string; [k: string]: unknown };
}
export type ProviderName = 'MSG91' | 'FCM' | 'EXOTEL' | 'RAZORPAY';

/** The page an app opens for a message. */
function target(m: OutgoingMessage): string {
  if (m.key === 'job.offer') return '/';
  if (m.key.startsWith('chat.')) return `/chat/${m.data.orderId}`;
  if (m.key.startsWith('job.')) return m.key === 'job.assigned' && m.data.orderId ? `/job/${m.data.orderId}` : '/';
  if (m.key.startsWith('vendor.move_') || m.key === 'vendor.paper_expiring') return '/tabs/me';
  if (m.key === 'vendor.paid' || m.key === 'vendor.cash_received') return '/tabs/money';
  return m.data.orderId ? `/order/${m.data.orderId}` : '/';
}

/** Fills {no}, {amt} and {code} into the text of the person's language. */
export function messageText(m: Pick<OutgoingMessage, 'key' | 'data'>, lang: string): { text: string; vars: Record<string, string> } {
  const vars: Record<string, string> = {
    ...(m.data.orderNo && { no: m.data.orderNo }),
    ...(m.data.amountPaise !== undefined && { amt: (m.data.amountPaise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }) }),
    ...(m.data.code && { code: m.data.code }),
    ...(m.data.link && { link: m.data.link }),
  };
  const raw = MESSAGES[m.key]?.[lang] ?? MESSAGES[m.key]?.en ?? '';
  return { text: raw.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? ''), vars };
}

/**
 * Messages to people. Callers never wait for a provider and never fail because of one: sending happens in a queue
 * and is tried again when a provider is down. Push is free, so SMS (and a recorded call) go only to people no push reached.
 */
@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Notify');
  /** The last messages, for tests and development. */
  readonly sent: OutgoingMessage[] = [];
  private queue!: Queue<OutgoingMessage>;
  private worker?: Worker<OutgoingMessage>;
  private readonly connections: { disconnect(): void }[] = [];

  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly fcm: Fcm,
    private readonly msg91: Msg91,
    private readonly exotel: Exotel,
  ) {}

  onModuleInit(): void {
    const connect = () => {
      const c = this.redis.client.duplicate();
      this.connections.push(c);
      return c;
    };
    this.queue = new Queue('notify', { connection: connect(), defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 3000 }, removeOnComplete: true, removeOnFail: 500 } });
    if (env.runWorkers) {
      this.worker = new Worker('notify', (job) => this.deliver(job.data), { connection: connect(), concurrency: 10 });
      this.worker.on('failed', (job, err) => this.log.warn(`${job?.name}: ${err.message}`));
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    for (const c of this.connections) c.disconnect();
  }

  async send(msg: OutgoingMessage): Promise<void> {
    this.sent.push(msg);
    if (this.sent.length > 1000) this.sent.shift();
    if (!this.fcm.ready && !this.msg91.ready && !this.exotel.ready) {
      this.log.debug(`${msg.key} → ${msg.to} via ${msg.channels.join(',')} (no provider set)`);
      return;
    }
    // An offer lives a minute: do not ring for it later
    const opt = msg.key === 'job.offer' ? { attempts: 2, backoff: { type: 'fixed' as const, delay: 2000 } } : {};
    await this.queue.add(msg.key, msg, opt).catch((e) => this.log.error(`queue: ${e.message}`));
  }

  /** Returns the way the message went, or null when there was none. */
  async deliver(m: OutgoingMessage): Promise<Channel | null> {
    const { user, devices } = await this.db.system(async (tx) => ({
      user: (await tx.select().from(users).where(eq(users.id, m.to)))[0],
      devices: await tx.select().from(pushDevices).where(eq(pushDevices.userId, m.to)),
    }));
    if (!user || user.status !== 'ACTIVE') return null;
    const lang = user.lang ?? m.lang ?? 'en';
    const { text, vars } = messageText(m, lang);
    let failed: ProviderError | null = null;
    const attempt = async (name: ProviderName, fn: () => Promise<boolean>): Promise<boolean> => {
      try {
        return await fn();
      } catch (e) {
        failed = await this.note(name, e);
        return false;
      }
    };

    if (m.channels.includes('PUSH') && this.fcm.ready) {
      const offer = m.key === 'job.offer';
      let reached = false;
      for (const d of devices) {
        const ok = await attempt('FCM', async () => {
          const alive = await this.fcm.send(d.token, { title: env.brandName, body: text, url: target(m), urgent: offer, ttl: offer ? 90 : undefined });
          if (!alive) await this.db.system((tx) => tx.delete(pushDevices).where(eq(pushDevices.token, d.token)));
          return alive;
        });
        reached ||= ok;
      }
      if (reached) return 'PUSH';
    }
    const flow = env.providers.voiceFlows[m.key];
    const flowId = flow?.[lang] || flow?.en;
    if (m.channels.includes('VOICE_CALL') && this.exotel.ready && flowId) {
      if (await attempt('EXOTEL', async () => !!(await this.exotel.playFlow(user.mobile, flowId)).sid)) return 'VOICE_CALL';
    }
    const template = this.msg91.template(m.key, lang);
    if (m.channels.includes('SMS') && this.msg91.ready && template) {
      if (await attempt('MSG91', async () => (await this.msg91.sms(user.mobile, template, vars), true))) return 'SMS';
    }
    const f = failed as ProviderError | null;
    if (f?.retry) throw f;
    return null;
  }

  /** Remembers the last problem of a provider, shown to head office on the Connections page. */
  async note(name: ProviderName, e: unknown): Promise<ProviderError> {
    const err = e instanceof ProviderError ? e : new ProviderError(name, 'unexpected error', false);
    if (!(e instanceof ProviderError)) this.log.error(e);
    else this.log.warn(`${name}: ${err.message}`);
    await this.redis.client.set(`provider:problem:${name}`, JSON.stringify({ at: new Date().toISOString(), text: err.message }), 'EX', 7 * 86400).catch(() => undefined);
    return err;
  }

  async problem(name: ProviderName): Promise<{ at: string; text: string } | null> {
    const v = await this.redis.client.get(`provider:problem:${name}`);
    return v ? JSON.parse(v) : null;
  }
}

/** Login codes. The person is waiting, so this one is sent at once and says when it could not. */
@Injectable()
export class SmsService {
  private readonly log = new Logger('SMS');
  constructor(
    private readonly msg91: Msg91,
    private readonly notify: NotificationsService,
  ) {}

  async sendOtp(mobile: string, code: string, channel: 'SMS' | 'VOICE', lang: string): Promise<void> {
    if (!this.msg91.ready) {
      if (env.otpDevEcho) return;
      if (env.loginCodeOnServer) return this.log.warn('SMS is not connected: read the login code on the server (scripts/login-code)');
      this.log.error('MSG91_AUTH_KEY is not set: nobody can log in');
      throw this.failed();
    }
    try {
      await this.msg91.otp(mobile, code, lang, channel === 'VOICE');
    } catch (e) {
      await this.notify.note('MSG91', e);
      throw this.failed();
    }
  }

  private failed(): HttpException {
    return new HttpException({ code: 'SMS_FAILED', message: 'The code could not be sent. Please try again.', messageKey: 'errors.sms_failed' }, HttpStatus.SERVICE_UNAVAILABLE);
  }
}
