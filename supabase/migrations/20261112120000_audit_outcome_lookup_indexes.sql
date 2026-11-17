-- Audit-evidence detector scalability (found 2026-11-12). detect_audit_discrepancies() asks, for EVERY payment attempt in the last 30 days, "is there an outcome record?" through audit_attempt_has_outcome(),
-- which looks in audit_logs by action plus metadata->>'attempt_ref' (system attempts) or request_id (customer attempts). Neither lookup had an index, so each attempt re-scanned all outcome rows:
-- on a database with ~18,800 attempts and ~18,700 outcomes one run did not finish in 5 minutes and the /admin/audit-ops/run-check route timed out. The cost grows with the SQUARE of the number
-- of attempts, so a busy real database would eventually fail to run the detector at all, silently losing the "attempt without an outcome" alarm. These two indexes make each lookup a direct index
-- probe. Additive and read-only in effect: no table, row, balance, ledger entry, audit record or function body is changed. Rollback: DROP INDEX (see the _rollback file).
BEGIN;
CREATE INDEX IF NOT EXISTS audit_logs_action_attempt_ref_idx ON public.audit_logs (action, (metadata->>'attempt_ref')) WHERE metadata->>'attempt_ref' IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_logs_action_request_idx ON public.audit_logs (action, request_id) WHERE request_id IS NOT NULL;
COMMIT;
