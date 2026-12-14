-- PROPOSED (Day 99, 2026-11-24), F-OW-1: NOT applied to Chiuba-dev or production; applied only to the LOCAL DISPOSABLE database for testing. Rollback: 20261127100000_outward_no_success_after_reversal.down.sql.
-- FINDING (Day 98, reproduced on real PostgreSQL): an outward payment (withdrawal, airtime, data, bill) whose reversal credit was already posted could still be flipped from pending to SUCCESS by a late provider confirmation
-- (the original debit AND the reversal credit both recorded while the payment is reported successful). The existing status-transition guard (20261117140000) only protects rows that are already 'success' or 'reversed'.
-- RULE (a narrow guard on status changes only; no data change, no other column): an outward payment that already has a reversal CREDIT posted against it can never be set to 'success'. Error code CG034.
-- The application refuses earlier (finishSuccess path in lib/outwardPayments.ts) and sends the payment to manual review; this is the database wall behind it. 'pending' -> 'reversed' (closing a half-done reversal) is untouched.
-- Uses the existing partial index idx_ledger_reversal_reference (reference_id WHERE reference_type = 'reversal'), so the check is an index lookup, and only when a row becomes 'success'.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.guard_no_success_after_reversal() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF NEW.status::text = 'success' AND OLD.status::text IS DISTINCT FROM 'success'
     AND NEW.transaction_type::text IN ('withdrawal', 'airtime', 'data', 'bill')
     AND EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.reference_id = NEW.id AND e.reference_type = 'reversal' AND e.entry_type::text = 'credit') THEN
    RAISE EXCEPTION 'transaction % already has a reversal credit posted: it cannot become successful (send it to manual review)', NEW.id USING ERRCODE = 'CG034';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_no_success_after_reversal() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_transactions_no_success_after_reversal ON public.transactions;
CREATE TRIGGER trg_transactions_no_success_after_reversal BEFORE UPDATE OF status ON public.transactions FOR EACH ROW WHEN (NEW.status::text = 'success' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.guard_no_success_after_reversal();
COMMIT;
