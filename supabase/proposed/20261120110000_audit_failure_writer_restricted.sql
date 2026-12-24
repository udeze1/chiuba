-- PROPOSED (2026-11-18, Day 20), OW-94 OPTION B (alternative to 20261120100000): NOT applied to Chiuba-dev or production; tested only on LOCAL DISPOSABLE database V. Rollback: 20261120110000_audit_failure_writer_restricted.down.sql.
-- WHY: 20261120100000 grants service_role EXECUTE on the generic evidence_record_failure(), which accepts ANY source_table, operation and message and unbounded sizes (confirmed by test, Day 20), so a holder of the service-role credential could record fabricated failure rows.
-- WHAT: a narrow wrapper that can record ONLY "a best-effort audit_logs INSERT failed": fixed source_table 'audit_logs' and operation 'INSERT', bounded sizes, and an attempted_event that must be a JSON object carrying the audit row's action. It calls the existing function unchanged.
-- USE: apply THIS file INSTEAD of 20261120100000 (do not grant the generic function to service_role) and change audit.ts keepFailureRecord to call record_audit_write_failure(p_pk, p_message, p_attempted). audit.ts is NOT changed by this proposal.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.record_audit_write_failure(p_pk text, p_message text, p_attempted jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
BEGIN
  IF p_attempted IS NULL OR jsonb_typeof(p_attempted) <> 'object' OR NOT (p_attempted ? 'action') OR jsonb_typeof(p_attempted -> 'action') <> 'string' THEN
    RAISE EXCEPTION 'attempted audit row must be a JSON object with an action' USING ERRCODE = '22023';
  END IF;
  IF pg_column_size(p_attempted) > 65536 THEN RAISE EXCEPTION 'attempted audit row is larger than 64 kB' USING ERRCODE = '22023'; END IF;
  PERFORM public.evidence_record_failure('audit_logs', left(coalesce(p_pk, 'unknown'), 120), 'INSERT', NULL, left(coalesce(p_message, ''), 500), p_attempted, false);
END $f$;
REVOKE ALL ON FUNCTION public.record_audit_write_failure(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_audit_write_failure(text, text, jsonb) TO service_role;
COMMIT;
