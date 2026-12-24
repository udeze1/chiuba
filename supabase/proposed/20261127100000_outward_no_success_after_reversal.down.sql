-- Rolls back 20261127100000_outward_no_success_after_reversal (removes the trigger and its function only; no data is touched). After this, the application check in lib/outwardPayments.ts is the only protection against F-OW-1.
BEGIN;
DROP TRIGGER IF EXISTS trg_transactions_no_success_after_reversal ON public.transactions;
DROP FUNCTION IF EXISTS public.guard_no_success_after_reversal();
COMMIT;
