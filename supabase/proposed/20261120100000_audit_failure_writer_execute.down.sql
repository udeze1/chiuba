BEGIN;
SET LOCAL lock_timeout = '5s';
REVOKE EXECUTE ON FUNCTION public.evidence_record_failure(text, text, text, text, text, jsonb, boolean) FROM service_role;
COMMIT;
