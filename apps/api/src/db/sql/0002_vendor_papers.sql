GRANT SELECT, INSERT, UPDATE, DELETE ON vendor_documents, vendor_payout_accounts, order_photos TO hs_app;
-- Proof of acceptance and job photos are evidence: the application can add them but never change or remove them.
GRANT SELECT, INSERT ON terms_acceptances TO hs_app;
REVOKE UPDATE, DELETE ON order_photos FROM hs_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vendor_documents','vendor_payout_accounts','order_photos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (app_org_allowed(org_id)) WITH CHECK (app_org_allowed(org_id))', t);
  END LOOP;
END $$;
