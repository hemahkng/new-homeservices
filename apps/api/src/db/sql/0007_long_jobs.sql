UPDATE feature_settings SET config = (config - 'advancePct') || '{"hoursPerDay": 8, "weeklyOff": 0, "maxDays": 20}'::jsonb
WHERE feature_key = 'MULTI_DAY' AND NOT config ? 'hoursPerDay';
