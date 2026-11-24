BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_transactions_reference_guard ON public.transactions;
DROP FUNCTION IF EXISTS public.guard_transaction_reference();
COMMIT;
