import { AsyncLocalStorage } from 'async_hooks';
import { ForbiddenException } from '@nestjs/common';
import { Permission, ROLE_PERMISSIONS, RoleKey, rolesAllow, UserKind } from '@hs/shared';

export type OrgScope = '*' | string[];

export interface RoleGrant {
  roleKey: RoleKey;
  orgId: string | null; // null = HQ, all orgs
}

/** Per-request identity and org scope. Set by the auth guard, read by services and the database layer. */
export class RequestContext {
  userId: string | null = null;
  kind: UserKind | null = null;
  lang = 'ta';
  roles: RoleGrant[] = [];
  /** Org ids the vendor is a member of (vendors only). */
  vendorOrgIds: string[] = [];
  orgScope: OrgScope | null = null;

  private static als = new AsyncLocalStorage<RequestContext>();

  static run<T>(ctx: RequestContext, fn: () => T): T {
    return RequestContext.als.run(ctx, fn);
  }

  static current(): RequestContext {
    return RequestContext.als.getStore() ?? new RequestContext();
  }

  get isHq(): boolean {
    return this.kind === 'STAFF' && this.roles.some((r) => r.orgId === null);
  }

  /** True if any role grants the permission for the org (or for all orgs when orgId is omitted). */
  hasPerm(perm: Permission, orgId?: string | null): boolean {
    return rolesAllow(this.roles, perm, orgId);
  }

  /** HQ-level permission: granted by a role with no org restriction. */
  hasHqPerm(perm: Permission): boolean {
    return this.roles.some((r) => {
      if (r.orgId !== null) return false;
      const perms = ROLE_PERMISSIONS[r.roleKey] ?? [];
      return perms.includes('*') || perms.includes(perm);
    });
  }

  assertPerm(perm: Permission, orgId?: string | null): void {
    if (!this.hasPerm(perm, orgId)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: `Missing permission ${perm}`, messageKey: 'errors.forbidden' });
    }
  }

  requireUser(): string {
    if (!this.userId) throw new ForbiddenException({ code: 'LOGIN_REQUIRED', message: 'Login required', messageKey: 'errors.login_required' });
    return this.userId;
  }
}
