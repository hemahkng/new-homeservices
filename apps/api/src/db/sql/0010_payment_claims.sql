GRANT SELECT, INSERT, UPDATE ON payment_claims TO hs_app;
-- What a vendor said about money stays readable, also when the customer said no.
REVOKE DELETE ON payment_claims FROM hs_app;
ALTER TABLE payment_claims ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON payment_claims;
CREATE POLICY org_isolation ON payment_claims USING (app_org_allowed(org_id)) WITH CHECK (app_org_allowed(org_id));
ALTER TABLE payment_claims ADD CONSTRAINT payment_claims_positive CHECK (amount_paise > 0);

UPDATE feature_settings SET config = '{"customerConfirms": true, "confirmHours": 24}'::jsonb || config WHERE feature_key = 'CASH_PAYMENT' AND org_id IS NULL;
