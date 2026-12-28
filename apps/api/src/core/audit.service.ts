import { Injectable } from '@nestjs/common';
import { auditLogs } from '../db/schema';
import { Tx } from '../db/db.service';
import { RequestContext } from './request-context';

export interface AuditEntry {
  orgId?: string | null;
  action: string; // SETTING_CHANGED, PII_VIEWED, ORG_STATUS_CHANGED, ORDER_OVERRIDDEN …
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
}

/** Append-only audit trail. Always written inside the same transaction as the change it records. */
@Injectable()
export class AuditService {
  async write(tx: Tx, e: AuditEntry): Promise<void> {
    await tx.insert(auditLogs).values({
      orgId: e.orgId ?? null,
      actorId: RequestContext.current().userId,
      action: e.action,
      entity: e.entity,
      entityId: e.entityId,
      before: (e.before ?? null) as any,
      after: (e.after ?? null) as any,
      reason: e.reason ?? null,
    });
  }
}
