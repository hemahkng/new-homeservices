GRANT SELECT, INSERT, UPDATE ON vendor_moves TO hs_app;
REVOKE DELETE ON vendor_moves FROM hs_app;
ALTER TABLE vendor_moves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON vendor_moves;
CREATE POLICY org_isolation ON vendor_moves USING (app_org_allowed(org_id)) WITH CHECK (app_org_allowed(org_id));

-- A vendor can work for two branches. A branch may learn THAT the vendor is busy, never with what or for whom,
-- so these two look past row-level security and return only that.
CREATE OR REPLACE FUNCTION vendor_busy(vendor_ids uuid[], s timestamptz, e timestamptz, skip_order uuid, blocking text[])
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT m.vendor_id FROM orders o JOIN vendor_memberships m ON m.id = o.vendor_membership_id
  WHERE m.vendor_id = ANY (vendor_ids) AND o.status = ANY (blocking) AND o.slot_start < e AND o.slot_end > s
    AND (skip_order IS NULL OR o.id <> skip_order)
$$;
CREATE OR REPLACE FUNCTION vendor_day_jobs(vendor_ids uuid[], s timestamptz, e timestamptz)
RETURNS TABLE (vendor_id uuid, n int) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.vendor_id, count(*)::int FROM orders o JOIN vendor_memberships m ON m.id = o.vendor_membership_id
  WHERE m.vendor_id = ANY (vendor_ids) AND o.slot_start >= s AND o.slot_start < e AND o.status <> 'CANCELLED'
  GROUP BY m.vendor_id
$$;
REVOKE ALL ON FUNCTION vendor_busy(uuid[], timestamptz, timestamptz, uuid, text[]), vendor_day_jobs(uuid[], timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vendor_busy(uuid[], timestamptz, timestamptz, uuid, text[]), vendor_day_jobs(uuid[], timestamptz, timestamptz) TO hs_app;

UPDATE feature_settings SET config = config || '{"needsApproval": true}'::jsonb WHERE feature_key = 'TRAVEL_MODE' AND org_id IS NULL AND NOT config ? 'needsApproval';
