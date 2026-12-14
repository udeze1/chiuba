BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.record_audit_write_failure(text, text, jsonb);
COMMIT;
