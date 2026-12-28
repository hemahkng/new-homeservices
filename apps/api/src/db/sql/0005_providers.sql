GRANT SELECT, INSERT, UPDATE ON payment_attempts, call_logs TO hs_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON push_devices TO hs_app;
REVOKE DELETE ON payment_attempts, call_logs FROM hs_app;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payment_attempts','call_logs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (app_org_allowed(org_id)) WITH CHECK (app_org_allowed(org_id))', t);
  END LOOP;
END $$;
