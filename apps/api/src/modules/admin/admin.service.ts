import { Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DbService } from '../../db/db.service';
import { orders, orgPaymentAccounts, orgs, staffRoles, users, vendorMemberships, vendors } from '../../db/schema';
import { RequestContext } from '../../core/request-context';
import { AuditService } from '../../core/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import { AuthService } from '../auth/auth.service';
import { LedgerService } from '../ledger/ledger.service';

const ORG_STATUSES = ['LIVE', 'WARNED', 'PAUSED', 'SUSPENDED', 'CLOSED'] as const;
export type OrgStatusChange = (typeof ORG_STATUSES)[number];

@Injectable()
export class AdminService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly ledger: LedgerService,
  ) {}

  /**
   * HQ blocks or restores an org. WARNED: banner only. PAUSED: no new bookings, running jobs continue.
   * SUSPENDED: org staff are logged out and lose access; HQ takes over.
   */
  async setOrgStatus(orgId: string, status: OrgStatusChange, reason: string) {
    const ctx = RequestContext.current();
    if (!ctx.hasHqPerm('org.status')) throw forbidden('HQ_ONLY', 'Only HQ can change an organisation’s status');
    if (!ORG_STATUSES.includes(status)) throw badRequest('INVALID_STATUS', 'Unknown status');
    if (!reason?.trim()) throw badRequest('REASON_REQUIRED', 'A reason is required');
    return this.db.system(async (tx) => {
      const [org] = await tx.select().from(orgs).where(eq(orgs.id, orgId));
      if (!org) throw notFound('Organisation');
      if (org.status === 'DRAFT' && status === 'LIVE') {
        const [acc] = await tx.select({ id: orgPaymentAccounts.orgId }).from(orgPaymentAccounts).where(eq(orgPaymentAccounts.orgId, orgId));
        const [admin] = await tx.select({ id: staffRoles.id }).from(staffRoles).where(and(eq(staffRoles.orgId, orgId), eq(staffRoles.roleKey, 'ORG_ADMIN')));
        const missing = [...(acc ? [] : ['PAYMENT_ACCOUNT']), ...(admin ? [] : ['ADMIN'])];
        if (missing.length) throw conflict('NOT_READY', 'Add a payment account and a branch admin first', missing);
      }
      const [updated] = await tx.update(orgs).set({ status, statusReason: reason }).where(eq(orgs.id, orgId)).returning();
      if (status === 'SUSPENDED' || status === 'CLOSED') {
        const staff = await tx.select({ u: staffRoles.userId }).from(staffRoles).where(eq(staffRoles.orgId, orgId));
        for (const s of staff) await this.auth.revokeAll(tx, s.u);
      }
      await this.audit.write(tx, { orgId, action: 'ORG_STATUS_CHANGED', entity: 'org', entityId: orgId, before: { status: org.status }, after: { status }, reason });
      return { id: updated.id, code: updated.code, status: updated.status, statusReason: updated.statusReason };
    });
  }

  /**
   * Full phone number or email, for HQ and org admins only, with a reason. Org admins may reveal only people
   * connected to their org (its customers or vendors). Every reveal is written to the audit log.
   */
  async revealPii(input: { userId: string; field: 'mobile' | 'email'; orgId: string; reason: string }) {
    const ctx = RequestContext.current();
    ctx.assertPerm('pii.view', input.orgId);
    if (!input.reason?.trim()) throw badRequest('REASON_REQUIRED', 'A reason is required');
    return this.db.tx(async (tx) => {
      if (!ctx.isHq) {
        const related =
          (await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.orgId, input.orgId), eq(orders.customerId, input.userId))).limit(1)).length > 0 ||
          (
            await tx
              .select({ id: vendorMemberships.id })
              .from(vendorMemberships)
              .innerJoin(vendors, eq(vendors.id, vendorMemberships.vendorId))
              .where(and(eq(vendorMemberships.orgId, input.orgId), eq(vendors.userId, input.userId)))
              .limit(1)
          ).length > 0;
        if (!related) throw forbidden('NOT_YOUR_ORG', 'This person is not linked to your organisation');
      }
      const [u] = await tx.select().from(users).where(eq(users.id, input.userId));
      if (!u) throw notFound('User');
      await this.audit.write(tx, { orgId: input.orgId, action: 'PII_VIEWED', entity: 'user', entityId: u.id, after: { field: input.field }, reason: input.reason });
      return { userId: u.id, field: input.field, value: input.field === 'mobile' ? u.mobile : u.email };
    }, ctx.isHq ? '*' : [input.orgId]);
  }

  /** Money position of an org from the ledger: vendor earnings owed, cash held by vendors, HQ share owed, refunds due. */
  async balances(orgId: string) {
    RequestContext.current().assertPerm('finance.view', orgId);
    return this.db.tx(async (tx) => {
      const all = await this.ledger.balances(tx, orgId);
      const sum = (prefix: string) => Object.entries(all).filter(([k]) => k.startsWith(prefix)).reduce((s, [, v]) => s + v, 0);
      return {
        orgId,
        gatewayPaise: sum('ORG_GATEWAY') + sum('ORG_BANK'),
        vendorPayablePaise: -sum('VENDOR_PAYABLE'),
        vendorCashHeldPaise: sum('VENDOR_CASH_HELD'),
        orgCommissionPaise: -sum('ORG_COMMISSION'),
        hqPayablePaise: -sum('HQ_PAYABLE'),
        refundsDuePaise: -sum('CUSTOMER_REFUND_DUE'),
        customerReceivablePaise: sum('CUSTOMER_RECEIVABLE'),
        unearnedAdvancesPaise: -sum('CUSTOMER_ADVANCE'),
        accounts: all,
      };
    }, [orgId]);
  }

  async orgsList() {
    const ctx = RequestContext.current();
    return this.db.system((tx) =>
      tx
        .select({ id: orgs.id, code: orgs.code, name: orgs.name, type: orgs.type, status: orgs.status, statusReason: orgs.statusReason })
        .from(orgs)
        .where(ctx.isHq ? undefined : inArray(orgs.id, ctx.roles.map((r) => r.orgId).filter(Boolean) as string[])),
    );
  }
}
