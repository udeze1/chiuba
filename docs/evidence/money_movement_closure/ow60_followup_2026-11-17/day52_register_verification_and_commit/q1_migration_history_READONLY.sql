-- DAY 52 q1: READ ONLY. Is each of the four register-corrected migration versions RECORDED in the hosted Supabase migration history? Versions and names only; no statement text, no data.
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'), 'database', current_database(), 'current_user', current_user,
  'four_versions', (SELECT jsonb_agg(jsonb_build_object('version', v, 'recorded_in_history', EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations m WHERE m.version = v), 'recorded_name', (SELECT m.name FROM supabase_migrations.schema_migrations m WHERE m.version = v LIMIT 1)) ORDER BY v)
       FROM unnest(ARRAY['20261117110000', '20261117120000', '20261117140000', '20261117150000']) v),
  'context_versions_20261116_to_20261123', (SELECT COALESCE(jsonb_agg(jsonb_build_object('version', m.version, 'name', m.name) ORDER BY m.version), '[]'::jsonb) FROM supabase_migrations.schema_migrations m WHERE m.version >= '20261116000000' AND m.version < '20261124000000'),
  'history_total_rows', (SELECT count(*) FROM supabase_migrations.schema_migrations),
  'identity_migrations_recorded', (SELECT COALESCE(jsonb_agg(m.version ORDER BY m.version), '[]'::jsonb) FROM supabase_migrations.schema_migrations m WHERE m.version IN ('20261122090000', '20261123090000'))
)) AS day52_q1;
ROLLBACK;
