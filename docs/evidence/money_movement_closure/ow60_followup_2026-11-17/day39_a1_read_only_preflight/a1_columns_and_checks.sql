-- DAY 39 A1 final read-only check: do the columns the pilot WRITES exist on the actual hosted tables, and which CHECK constraints could reject its values? READ ONLY. Names/types/definitions only: no row data.
BEGIN READ ONLY;
SELECT jsonb_pretty(jsonb_build_object(
  'transaction_read_only', current_setting('transaction_read_only'),
  'columns', (SELECT jsonb_object_agg(table_name, cols) FROM (SELECT table_name, jsonb_agg(column_name || ':' || data_type || ':' || is_nullable ORDER BY ordinal_position) AS cols FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('admin_users','audit_logs','admin_actions','founder_positions') GROUP BY table_name) t),
  'check_constraints', (SELECT COALESCE(jsonb_agg(c.conrelid::regclass::text || ': ' || pg_get_constraintdef(c.oid) ORDER BY c.conrelid::regclass::text, c.conname), '[]'::jsonb) FROM pg_constraint c WHERE c.contype = 'c' AND c.conrelid IN ('public.audit_logs'::regclass, 'public.admin_actions'::regclass, 'public.admin_users'::regclass)),
  'unique_and_pk_on_admin_users', (SELECT COALESCE(jsonb_agg(pg_get_indexdef(i.indexrelid)), '[]'::jsonb) FROM pg_index i WHERE i.indrelid = 'public.admin_users'::regclass),
  'founder_positions_defs', (SELECT COALESCE(jsonb_agg(pg_get_constraintdef(c.oid)), '[]'::jsonb) FROM pg_constraint c WHERE c.conrelid = 'public.founder_positions'::regclass),
  'triggers_on_admin_users_and_founder_positions', (SELECT COALESCE(jsonb_agg(c.relname || ':' || t.tgname), '[]'::jsonb) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relname IN ('admin_users','founder_positions'))
)) AS day39_columns_checks;
ROLLBACK;
