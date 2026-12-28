import { Client } from 'pg';

/** These tests are about other things: "got cash" counts without asking the customer, as a branch can choose (CASH_PAYMENT). */
export async function cashCountsAtOnce(url: string): Promise<void> {
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query(`UPDATE feature_settings SET config = config || '{"customerConfirms": false}' WHERE feature_key = 'CASH_PAYMENT'`);
  await c.end();
}
