GRANT SELECT, INSERT, UPDATE ON invoice_counters, complaints TO hs_app;
-- Bills and ratings are written once.
GRANT SELECT, INSERT ON invoices, ratings TO hs_app;
REVOKE UPDATE, DELETE ON invoices, ratings FROM hs_app;
REVOKE DELETE ON complaints, invoice_counters FROM hs_app;
ALTER TABLE ratings ADD CONSTRAINT ratings_stars CHECK (stars BETWEEN 1 AND 5);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoice_counters','invoices','ratings','complaints'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (app_org_allowed(org_id)) WITH CHECK (app_org_allowed(org_id))', t);
  END LOOP;
END $$;
