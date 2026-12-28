import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { and, eq, inArray } from 'drizzle-orm';
import { RoleKey, UserKind } from '@hs/shared';
import { DbService, Tx } from '../../db/db.service';
import { orgs, pushDevices, staffRoles, users, vendorMemberships, vendors } from '../../db/schema';
import { RedisService } from '../../core/redis.service';
import { SmsService } from '../../core/notifications.service';
import { randomDigits, randomToken, sha256, safeEqual } from '../../core/crypto';
import { env } from '../../config';
import { AccessClaims } from '../../core/auth.guard';
import { badRequest } from '../../core/errors';

export type AppKind = 'customer' | 'vendor' | 'staff';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  user: { id: string; kind: UserKind; name: string | null; lang: string; voiceMode: boolean; isNew: boolean };
}

const MAX_VERIFY_ATTEMPTS = 3;

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly jwt: JwtService,
    private readonly sms: SmsService,
  ) {}

  normaliseMobile(raw: string): string {
    const d = raw.replace(/\D/g, '');
    const ten = d.length === 12 && d.startsWith('91') ? d.slice(2) : d;
    if (!/^[6-9]\d{9}$/.test(ten)) throw badRequest('INVALID_MOBILE', 'Enter a valid 10-digit Indian mobile number');
    return ten;
  }

  /** Send a 6-digit OTP by SMS or voice call. Limited per number and per IP. */
  async sendOtp(rawMobile: string, channel: 'SMS' | 'VOICE', lang: string, ip: string): Promise<{ sent: true; devCode?: string }> {
    const mobile = this.normaliseMobile(rawMobile);
    for (const [k, limit] of [
      [`otp:rate:m:${mobile}`, env.otpMaxSendsPerHour],
      [`otp:rate:ip:${ip}`, env.otpMaxSendsPerIpPerHour],
    ] as const) {
      const n = await this.redis.client.incr(k);
      if (n === 1) await this.redis.client.expire(k, 3600);
      if (n > limit) throw new HttpException({ code: 'OTP_RATE_LIMIT', message: 'Too many OTP requests. Try again later.', messageKey: 'errors.otp_rate_limit' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    const all = `otp:day:${new Date().toISOString().slice(0, 10)}`;
    const today = await this.redis.client.incr(all);
    if (today === 1) await this.redis.client.expire(all, 2 * 86400);
    if (today > env.otpMaxSendsPerDay) throw new HttpException({ code: 'OTP_RATE_LIMIT', message: 'Too many OTP requests. Try again later.', messageKey: 'errors.otp_rate_limit' }, HttpStatus.TOO_MANY_REQUESTS);
    const code = randomDigits(6);
    await this.redis.client.del(`otp:tries:${mobile}`);
    await this.redis.client.set(`otp:${mobile}`, JSON.stringify({ h: sha256(`${mobile}:${code}`) }), 'EX', env.otpTtlSeconds);
    await this.sms.sendOtp(mobile, code, channel, lang);
    return env.otpDevEcho ? { sent: true, devCode: code } : { sent: true };
  }

  /** Verify the OTP; creates the account on first login for customers and vendors. */
  async verifyOtp(rawMobile: string, code: string, app: AppKind, lang: string, deviceId: string): Promise<TokenPair> {
    const mobile = this.normaliseMobile(rawMobile);
    const key = `otp:${mobile}`;
    const raw = await this.redis.client.get(key);
    if (!raw) throw new UnauthorizedException({ code: 'OTP_EXPIRED', message: 'OTP expired. Request a new one.', messageKey: 'errors.otp_expired' });
    // Counted before comparing: a hundred guesses sent at the same moment are still a hundred tries
    const tries = await this.redis.client.incr(`otp:tries:${mobile}`);
    if (tries === 1) await this.redis.client.expire(`otp:tries:${mobile}`, env.otpTtlSeconds);
    if (tries > MAX_VERIFY_ATTEMPTS) throw new UnauthorizedException({ code: 'OTP_EXPIRED', message: 'OTP expired. Request a new one.', messageKey: 'errors.otp_expired' });
    const rec = JSON.parse(raw) as { h: string };
    if (!safeEqual(rec.h, sha256(`${mobile}:${code}`))) {
      if (tries >= MAX_VERIFY_ATTEMPTS) await this.redis.client.del(key);
      throw new UnauthorizedException({ code: 'OTP_WRONG', message: 'Wrong OTP', messageKey: 'errors.otp_wrong' });
    }
    if (!(await this.redis.client.del(key))) throw new UnauthorizedException({ code: 'OTP_EXPIRED', message: 'OTP expired. Request a new one.', messageKey: 'errors.otp_expired' }); // a code works once

    const { user, isNew } = await this.db.system(async (tx) => {
      const [existing] = await tx.select().from(users).where(eq(users.mobile, mobile));
      if (existing) return { user: existing, isNew: false };
      if (app === 'staff') throw new UnauthorizedException({ code: 'NOT_STAFF', message: 'No staff account for this number', messageKey: 'errors.not_staff' });
      const kind: UserKind = app === 'vendor' ? 'VENDOR' : 'CUSTOMER';
      const [created] = await tx.insert(users).values({ mobile, kind, lang }).returning();
      if (kind === 'VENDOR') await tx.insert(vendors).values({ userId: created.id });
      return { user: created, isNew: true };
    });

    const expectedKind: UserKind = app === 'vendor' ? 'VENDOR' : app === 'staff' ? 'STAFF' : 'CUSTOMER';
    if (user.kind !== expectedKind) {
      throw new UnauthorizedException({ code: 'WRONG_APP', message: `This number is registered as ${user.kind.toLowerCase()}`, messageKey: 'errors.wrong_app' });
    }
    if (user.status === 'DELETED') throw new UnauthorizedException({ code: 'ACCOUNT_DELETED', message: 'This account was deleted', messageKey: 'errors.account_deleted' });
    if (user.status !== 'ACTIVE') throw new UnauthorizedException({ code: 'ACCOUNT_BLOCKED', message: 'Account blocked', messageKey: 'errors.account_blocked' });

    return this.issue(user.id, deviceId, isNew);
  }

  async refresh(refreshToken: string, deviceId: string): Promise<TokenPair> {
    const key = `rt:${sha256(refreshToken)}`;
    const raw = await this.redis.client.get(key);
    if (!raw) throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Session expired', messageKey: 'errors.session_expired' });
    const rec = JSON.parse(raw) as { u: string; d: string };
    await this.redis.client.del(key); // rotation: a refresh token works once
    if (rec.d !== deviceId) throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Session expired', messageKey: 'errors.session_expired' });
    return this.issue(rec.u, deviceId, false);
  }

  async logout(refreshToken: string, deviceId?: string): Promise<void> {
    const raw = await this.redis.client.get(`rt:${sha256(refreshToken)}`);
    if (raw && deviceId) await this.db.system((tx) => tx.delete(pushDevices).where(and(eq(pushDevices.userId, JSON.parse(raw).u), eq(pushDevices.deviceId, deviceId))));
    await this.redis.client.del(`rt:${sha256(refreshToken)}`);
  }

  /** This phone wants push messages for this person. */
  async registerPush(userId: string, d: { token: string; deviceId: string; platform: string }): Promise<void> {
    await this.db.system(async (tx) => {
      await tx.delete(pushDevices).where(and(eq(pushDevices.userId, userId), eq(pushDevices.deviceId, d.deviceId)));
      const row = { userId, deviceId: d.deviceId, platform: d.platform, seenAt: new Date() };
      await tx.insert(pushDevices).values({ token: d.token, ...row }).onConflictDoUpdate({ target: pushDevices.token, set: row });
    });
  }

  /** Force logout everywhere (used when blocking a user). */
  async revokeAll(tx: Tx, userId: string): Promise<void> {
    const [u] = await tx.select({ v: users.tokenVer }).from(users).where(eq(users.id, userId));
    await tx.update(users).set({ tokenVer: (u?.v ?? 1) + 1 }).where(eq(users.id, userId));
    await this.redis.client.del(`uver:${userId}`);
    await tx.delete(pushDevices).where(eq(pushDevices.userId, userId));
  }

  async issue(userId: string, deviceId: string, isNew: boolean): Promise<TokenPair> {
    const { user, roles } = await this.db.system(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, userId));
      const roles =
        user.kind === 'STAFF'
          ? (await tx.select({ r: staffRoles, status: orgs.status }).from(staffRoles).leftJoin(orgs, eq(orgs.id, staffRoles.orgId)).where(eq(staffRoles.userId, userId)))
              .filter((x) => x.r.orgId === null || !['SUSPENDED', 'CLOSED'].includes(x.status ?? ''))
              .map((x) => ({ roleKey: x.r.roleKey as RoleKey, orgId: x.r.orgId }))
          : [];
      if (user.kind === 'STAFF' && !roles.length) {
        throw new UnauthorizedException({ code: 'NO_ACCESS', message: 'Your access is stopped. Contact head office.', messageKey: 'errors.no_access' });
      }
      return { user, roles };
    });
    const claims: AccessClaims = { sub: user.id, kind: user.kind as UserKind, ver: user.tokenVer, lang: user.lang, roles };
    const accessToken = await this.jwt.signAsync(claims);
    const refreshToken = randomToken();
    await this.redis.client.set(`rt:${sha256(refreshToken)}`, JSON.stringify({ u: user.id, d: deviceId }), 'EX', env.refreshTokenDays * 86400);
    return {
      accessToken,
      refreshToken,
      user: { id: user.id, kind: user.kind as UserKind, name: user.name, lang: user.lang, voiceMode: user.voiceMode, isNew },
    };
  }
}
