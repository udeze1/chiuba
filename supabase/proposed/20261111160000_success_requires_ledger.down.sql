-- Rollback for the PROPOSED D-MF-06 trigger. Removes the trigger and its function only; no data is touched.
BEGIN;
DROP TRIGGER IF EXISTS trg_guard_success_requires_ledger ON public.transactions;
DROP FUNCTION IF EXISTS public.guard_success_requires_ledger();
COMMIT;
