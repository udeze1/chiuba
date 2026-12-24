-- PROPOSED (2026-11-18, Day 19), OW-94: NOT applied to Chiuba-dev or production. Applied only to LOCAL DISPOSABLE database V. Rollback: 20261120100000_audit_failure_writer_execute.down.sql.
-- WHY: when a best-effort audit write fails, lib/audit.ts must keep a trace of THAT failure in evidence_capture_failures. The table is deliberately SELECT-only for service_role (20261030160000), written only through the
-- SECURITY DEFINER function public.evidence_record_failure, but that function is executable only by postgres, so the application's attempt was refused ("permission denied for table evidence_capture_failures") and the failure was only logged.
-- WHAT: grant EXECUTE on that one existing function to service_role. The table stays non-writable by any API role, rows stay immutable (trg_ecf_immutable_row), nothing else changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
GRANT EXECUTE ON FUNCTION public.evidence_record_failure(text, text, text, text, text, jsonb, boolean) TO service_role;
COMMIT;
