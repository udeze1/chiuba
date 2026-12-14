-- Rollback of 20261106100000_revoke_api_role_table_writes.sql: restores the previous Supabase default (API roles hold ALL privileges on public tables and sequences).
-- WARNING: running this re-opens the vulnerability described in the migration header (a logged-in customer can change their own profiles / users / authentication rows). Use only to diagnose.
BEGIN;
SET LOCAL lock_timeout = '10s';
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;
COMMIT;
