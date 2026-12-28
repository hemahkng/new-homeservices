import { Injectable } from '@nestjs/common';
import { and, eq, like, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { Tx } from '../../db/db.service';
import { ledgerEntries } from '../../db/schema';

export interface LedgerLine {
  account: string;
  debit?: number;
  credit?: number;
}

/**
 * Double-entry ledger. Every money movement is one balanced journal.
 * Accounts (per org row):
 *   ORG_GATEWAY                     money received in the org's gateway / bank
 *   ORG_BANK                        money staff moved outside the gateway (bank, UPI, cash), recorded by hand
 *   CUSTOMER_ADVANCE:<orderId>      money received for an order not yet earned
 *   VENDOR_PAYABLE:<membershipId>   earnings the org owes a vendor
 *   VENDOR_CASH_HELD:<membershipId> cash collected by a vendor on the org's behalf
 *   ORG_COMMISSION                  the org's commission income
 *   HQ_PAYABLE                      HQ's share owed by the org
 *   CUSTOMER_REFUND_DUE:<orderId>   money to give back to a customer
 *   FEE_PENDING:<orderId>           a cancellation or visit fee charged but not yet paid by the customer
 *   CUSTOMER_RECEIVABLE:<orderId>   money a customer still owes after an increase
 */
export const Acc = {
  gateway: () => 'ORG_GATEWAY',
  bank: () => 'ORG_BANK',
  advance: (orderId: string) => `CUSTOMER_ADVANCE:${orderId}`,
  vendorPayable: (m: string) => `VENDOR_PAYABLE:${m}`,
  vendorCash: (m: string) => `VENDOR_CASH_HELD:${m}`,
  commission: () => 'ORG_COMMISSION',
  hqPayable: () => 'HQ_PAYABLE',
  refundDue: (orderId: string) => `CUSTOMER_REFUND_DUE:${orderId}`,
  feePending: (orderId: string) => `FEE_PENDING:${orderId}`,
  receivable: (orderId: string) => `CUSTOMER_RECEIVABLE:${orderId}`,
};

export class UnbalancedJournalError extends Error {}

export function assertBalanced(lines: LedgerLine[]): void {
  const d = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const c = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  if (d !== c) throw new UnbalancedJournalError(`Journal not balanced: debit ${d} ≠ credit ${c}`);
  if (lines.some((l) => (l.debit ?? 0) < 0 || (l.credit ?? 0) < 0)) throw new UnbalancedJournalError('Negative ledger amount');
}

@Injectable()
export class LedgerService {
  /** Post one balanced journal. Zero lines are dropped; the database also checks balance at commit. */
  async post(tx: Tx, orgId: string, refType: string, refId: string, lines: LedgerLine[], memo?: string): Promise<string | null> {
    const kept = lines.filter((l) => (l.debit ?? 0) !== 0 || (l.credit ?? 0) !== 0);
    if (!kept.length) return null;
    assertBalanced(kept);
    const journalId = randomUUID();
    await tx.insert(ledgerEntries).values(
      kept.map((l) => ({ orgId, journalId, account: l.account, debitPaise: l.debit ?? 0, creditPaise: l.credit ?? 0, refType, refId, memo })),
    );
    return journalId;
  }

  /** Balance as debit − credit. */
  async balance(tx: Tx, orgId: string, account: string): Promise<number> {
    const [r] = await tx
      .select({ b: sql<string>`coalesce(sum(${ledgerEntries.debitPaise} - ${ledgerEntries.creditPaise}), 0)` })
      .from(ledgerEntries)
      .where(and(eq(ledgerEntries.orgId, orgId), eq(ledgerEntries.account, account)));
    return Number(r.b);
  }

  /** Balances of all accounts in an org, optionally filtered by prefix (e.g. VENDOR_PAYABLE). */
  async balances(tx: Tx, orgId: string, prefix?: string): Promise<Record<string, number>> {
    const rows = await tx
      .select({ account: ledgerEntries.account, b: sql<string>`sum(${ledgerEntries.debitPaise} - ${ledgerEntries.creditPaise})` })
      .from(ledgerEntries)
      .where(and(eq(ledgerEntries.orgId, orgId), prefix ? like(ledgerEntries.account, `${prefix}%`) : undefined))
      .groupBy(ledgerEntries.account);
    return Object.fromEntries(rows.map((r) => [r.account, Number(r.b)]));
  }
}
