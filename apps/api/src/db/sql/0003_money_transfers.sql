GRANT SELECT, INSERT, UPDATE ON money_transfers TO hs_app;
-- A recorded payment is never deleted: a mistake is reversed, and both stay visible.
REVOKE DELETE ON money_transfers FROM hs_app;
ALTER TABLE money_transfers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON money_transfers;
CREATE POLICY org_isolation ON money_transfers USING (app_org_allowed(org_id)) WITH CHECK (app_org_allowed(org_id));
ALTER TABLE money_transfers ADD CONSTRAINT money_transfers_positive CHECK (amount_paise > 0);
