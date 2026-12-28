import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import { Permission, UserKind } from '@hs/shared';
import { IS_PUBLIC, KINDS, PERMS } from './decorators';
import { RequestContext, RoleGrant } from './request-context';
import { RedisService } from './redis.service';
import { DbService } from '../db/db.service';
import { users, vendorMemberships, vendors } from '../db/schema';

export interface AccessClaims {
  sub: string;
  kind: UserKind;
  ver: number;
  lang: string;
  roles: RoleGrant[];
}

/**
 * Global guard: verifies the access token, checks the token version (blocked users are logged out at once),
 * fills the RequestContext and resolves the org scope.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly redis: RedisService,
    private readonly db: DbService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const ctx = RequestContext.current();
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets);

    const header: string | undefined = req.headers['authorization'];
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) {
      if (isPublic) return true;
      throw new UnauthorizedException({ code: 'LOGIN_REQUIRED', message: 'Login required', messageKey: 'errors.login_required' });
    }

    let claims: AccessClaims;
    try {
      claims = await this.jwt.verifyAsync<AccessClaims>(token);
    } catch {
      throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Session expired', messageKey: 'errors.session_expired' });
    }
    if ((await this.currentVersion(claims.sub)) !== claims.ver) {
      throw new UnauthorizedException({ code: 'TOKEN_REVOKED', message: 'Session ended', messageKey: 'errors.session_expired' });
    }

    ctx.userId = claims.sub;
    ctx.kind = claims.kind;
    ctx.lang = (req.headers['accept-language'] as string)?.slice(0, 2) || claims.lang;
    ctx.roles = claims.roles ?? [];
    if (claims.kind === 'VENDOR') ctx.vendorOrgIds = await this.vendorOrgs(claims.sub);
    ctx.orgScope = claims.kind === 'VENDOR' ? ctx.vendorOrgIds : this.scopeFor(claims, req.headers['x-org-id'] as string | undefined);

    const kinds = this.reflector.getAllAndOverride<UserKind[]>(KINDS, targets);
    if (kinds && !kinds.includes(claims.kind)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Not available for this account', messageKey: 'errors.forbidden' });
    }
    const perms = this.reflector.getAllAndOverride<Permission[]>(PERMS, targets);
    if (perms && !perms.some((p) => ctx.hasPerm(p))) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: `Missing permission ${perms.join(' or ')}`, messageKey: 'errors.forbidden' });
    }
    return true;
  }

  private scopeFor(c: AccessClaims, pickedOrg?: string): '*' | string[] {
    if (c.kind === 'CUSTOMER') return '*'; // customer queries always filter by customer_id
    if (pickedOrg && !/^[0-9a-f-]{36}$/i.test(pickedOrg)) pickedOrg = undefined;
    const isHq = c.roles.some((r) => r.orgId === null);
    if (isHq) return pickedOrg ? [pickedOrg] : '*'; // HQ org picker narrows the scope
    return [...new Set(c.roles.map((r) => r.orgId as string))];
  }

  /** Every branch the vendor works or worked for: they still see their money there. Read live, so a move counts at once. */
  private vendorOrgs(userId: string): Promise<string[]> {
    return this.db.system(async (tx) => {
      const ms = await tx.select({ orgId: vendorMemberships.orgId }).from(vendorMemberships).innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId)).where(eq(vendors.userId, userId));
      return ms.map((m) => m.orgId);
    });
  }

  private async currentVersion(userId: string): Promise<number> {
    const cacheKey = `uver:${userId}`;
    const cached = await this.redis.client.get(cacheKey);
    if (cached) return Number(cached);
    const [u] = await this.db.system((tx) => tx.select({ v: users.tokenVer, s: users.status }).from(users).where(eq(users.id, userId)));
    const v = !u || u.s !== 'ACTIVE' ? -1 : u.v;
    await this.redis.client.set(cacheKey, String(v), 'EX', 300);
    return v;
  }
}
