-- ROLLBACK of 20261117140000_transaction_status_transitions (OW-67): removes the trigger and its function.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_transactions_status_transition ON public.transactions;
DROP FUNCTION IF EXISTS public.guard_transaction_status_transition();
COMMIT;
