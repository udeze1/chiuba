-- PROPOSED (2026-11-17), OW-67: NOT applied to Chiuba-dev or production; applied only to LOCAL DISPOSABLE databases for testing. Rollback: 20261117140000_transaction_status_transitions.down.sql.
-- FINDING (verified 2026-11-17 by direct test as service_role): the database only enforces "success requires a ledger entry" (guard_success_requires_ledger). Nothing stops the REVERSE: a transaction whose money has already moved can be set
-- back to 'failed', 'pending' or 'processing', and a 'reversed' transaction can be set to anything. The ledger is unaffected (a second movement is still refused by guard_transaction_for_movement, CG004), but the transaction's STATUS, which customers,
-- support, recovery jobs and reports read, can be falsified (money moved, status failed), and a recovery job that trusts status could act on it.
-- RULES (a narrow guard on status changes only; no other column, no data change):
--   1. a transaction that is 'reversed' never changes status again (a reversal is final);
--   2. a transaction that is 'success' and HAS ledger entries cannot go back to 'pending', 'processing' or 'failed' (money moved: only 'reversed', through compensating entries, may follow).
--   A 'success' with NO ledger entry (legacy rows) may still be failed (reconcile_fail_transaction_if_no_ledger); 'failed' -> 'success' stays governed by guard_success_requires_ledger; 'failed' -> 'pending' (retry) and pending/processing moves are untouched.
-- Error code CG030.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.guard_transaction_status_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF OLD.status = 'reversed' THEN
    RAISE EXCEPTION 'transaction % is reversed and its status can never change again (got %)', NEW.id, NEW.status USING ERRCODE = 'CG030';
  END IF;
  IF OLD.status = 'success' AND NEW.status IN ('pending', 'processing', 'failed') AND EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.transaction_id = NEW.id) THEN
    RAISE EXCEPTION 'transaction % moved money and is successful: it cannot become % (correct it with a reversal)', NEW.id, NEW.status USING ERRCODE = 'CG030';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_transaction_status_transition() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_transactions_status_transition ON public.transactions;
CREATE TRIGGER trg_transactions_status_transition BEFORE UPDATE OF status ON public.transactions FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.guard_transaction_status_transition();
COMMIT;
