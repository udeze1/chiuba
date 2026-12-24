-- ROLLBACK for the INSTALLED migration 20261216100000_sms_hook_deliveries (applied to Chiuba-dev on 16 December 2026 under the narrow backup waiver WAIVER-2026-12-16-01).
-- Removes ONLY what that migration added: the three functions, the table (operational ledger rows only: hashed webhook ids and delivery states, no customer data) and its history row.
-- Not run. Run only on the founder's instruction, after stopping live SMS (HOOK_LEDGER=postgres makes the hook fail closed while the functions are missing).
BEGIN;
DROP FUNCTION IF EXISTS public.sms_hook_finish(text, text, text, text);
DROP FUNCTION IF EXISTS public.sms_hook_mark_sending(text, text, integer);
DROP FUNCTION IF EXISTS public.sms_hook_begin(text, text, integer, integer);
DROP TABLE IF EXISTS public.sms_hook_deliveries;
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261216100000';
COMMIT;
