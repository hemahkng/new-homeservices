import { desc, eq } from 'drizzle-orm';
import { Tx } from '../../db/db.service';
import { paymentClaims } from '../../db/schema';

/** The newest claim that still matters on screen: waiting, or refused and not yet settled another way. */
export async function claimOf(tx: Tx, orderId: string): Promise<{ status: 'WAITING' | 'DENIED'; method: string; amountPaise: number; at: Date } | null> {
  const [c] = await tx.select().from(paymentClaims).where(eq(paymentClaims.orderId, orderId)).orderBy(desc(paymentClaims.createdAt)).limit(1);
  return c && (c.status === 'WAITING' || c.status === 'DENIED') ? { status: c.status, method: c.method, amountPaise: c.amountPaise, at: c.createdAt } : null;
}
