GRANT SELECT, INSERT, UPDATE ON order_messages TO hs_app;
REVOKE DELETE ON order_messages FROM hs_app;
ALTER TABLE order_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON order_messages;
CREATE POLICY org_isolation ON order_messages USING (app_org_allowed(org_id)) WITH CHECK (app_org_allowed(org_id));
INSERT INTO feature_settings (feature_key, org_id, enabled, config)
SELECT 'CHAT', NULL, true, '{}'::jsonb
WHERE EXISTS (SELECT 1 FROM feature_settings) AND NOT EXISTS (SELECT 1 FROM feature_settings WHERE feature_key = 'CHAT' AND org_id IS NULL);
-- Reading aloud and all six languages are there for everyone; nobody can switch them off
DELETE FROM feature_settings WHERE feature_key IN ('VOICE_MODE', 'LANGUAGES');
