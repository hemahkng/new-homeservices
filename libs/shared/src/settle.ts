/**
 * Two balances face each other: what we owe a person and what they hold or owe us
 * (vendor: earnings and collected cash; customer: refund due and unpaid amount).
 * A payment first clears both against each other, then moves the rest.
 * `amount` > 0: we pay them. `amount` < 0: they pay us.
 * Returns by how much each balance goes down (a negative number means it goes up).
 */
export function settle(owed: number, held: number, amount: number): { owedDown: number; heldDown: number } {
  const offset = Math.max(0, Math.min(owed, held));
  const o = Math.max(0, owed - offset);
  const h = Math.max(0, held - offset);
  if (amount >= 0) {
    const part = Math.min(amount, o);
    return { owedDown: offset + part, heldDown: offset - (amount - part) };
  }
  const part = Math.min(-amount, h);
  return { owedDown: offset - (-amount - part), heldDown: offset + part };
}
