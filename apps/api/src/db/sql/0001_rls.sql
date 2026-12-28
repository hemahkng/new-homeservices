-- Application role: not a superuser and not the table owner, so row-level security always applies to it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hs_app') THEN
    CREATE ROLE hs_app LOGIN PASSWORD 'hs_app';
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO hs_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hs_app;
-- The audit log is append-only for the application.
REVOKE UPDATE, DELETE ON audit_logs FROM hs_app;

-- Returns true when the row's org is inside the request's org scope ('*' = all orgs, used by HQ and system jobs).
CREATE OR REPLACE FUNCTION app_org_allowed(row_org uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN current_setting('app.org_ids', true) IS NULL OR current_setting('app.org_ids', true) = '' THEN false
    WHEN current_setting('app.org_ids', true) = '*' THEN true
    ELSE row_org = ANY (string_to_array(current_setting('app.org_ids', true), ',')::uuid[])
  END
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'org_agreements','org_payment_accounts','zones','org_counters',
    'vendor_memberships','vendor_skills','vendor_schedules','vendor_leaves',
    'org_variant_prices','quotes','orders','order_items','order_status_history',
    'order_assignments','order_overrides','payments','ledger_entries','leads'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (app_org_allowed(org_id)) WITH CHECK (app_org_allowed(org_id))', t);
  END LOOP;
END $$;

-- A ledger journal must balance: checked at commit time for every journal touched in the transaction.
CREATE OR REPLACE FUNCTION ledger_check_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE diff bigint;
BEGIN
  SELECT COALESCE(SUM(debit_paise),0) - COALESCE(SUM(credit_paise),0) INTO diff
  FROM ledger_entries WHERE journal_id = NEW.journal_id;
  IF diff <> 0 THEN
    RAISE EXCEPTION 'Ledger journal % is not balanced (difference % paise)', NEW.journal_id, diff;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS ledger_balanced ON ledger_entries;
CREATE CONSTRAINT TRIGGER ledger_balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_balanced();
