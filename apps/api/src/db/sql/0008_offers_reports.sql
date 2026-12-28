GRANT SELECT, INSERT, UPDATE ON coupons TO hs_app;
REVOKE DELETE ON coupons FROM hs_app;
-- Not private: a customer types a code, and HQ's codes belong to every branch. The service checks who may change them.
CREATE INDEX IF NOT EXISTS orders_coupon ON orders (coupon_id) WHERE coupon_id IS NOT NULL;
INSERT INTO feature_settings (feature_key, org_id, enabled, config)
SELECT k, NULL, e, c::jsonb FROM (VALUES
  ('COUPONS', true, '{"maxPct": 30, "maxPaise": 50000}'),
  ('TDS', true, '{"ratePct": 0.1, "freePaise": 50000000}')) v(k, e, c)
WHERE EXISTS (SELECT 1 FROM feature_settings) AND NOT EXISTS (SELECT 1 FROM feature_settings f WHERE f.feature_key = v.k AND f.org_id IS NULL);

-- HQ's codes are used in every branch, so uses are counted across branches; only a number comes back.
CREATE OR REPLACE FUNCTION booking_count(coupon uuid, customer uuid) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT count(DISTINCT coalesce(group_id, id))::int FROM orders
  WHERE status <> 'CANCELLED' AND kind = 'JOB' AND (coupon IS NULL OR coupon_id = coupon) AND (customer IS NULL OR customer_id = customer)
$$;
REVOKE ALL ON FUNCTION booking_count(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION booking_count(uuid, uuid) TO hs_app;
