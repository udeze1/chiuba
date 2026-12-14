-- Rollback for 20261112120000_audit_outcome_lookup_indexes.sql: removes only the two indexes. No data is touched.
BEGIN;
DROP INDEX IF EXISTS public.audit_logs_action_attempt_ref_idx;
DROP INDEX IF EXISTS public.audit_logs_action_request_idx;
COMMIT;
