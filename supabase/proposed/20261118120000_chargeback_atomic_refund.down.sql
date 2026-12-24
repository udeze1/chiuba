-- ROLLBACK of 20261118120000_chargeback_atomic_refund (OW-84): removes only the new function. No data is touched; refunds already made through it stay (they are ordinary transactions, ledger entries and case rows).
-- After a rollback the application route must be the previous version (or the new route fails with "function does not exist" and refunds are refused, never half-done).
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.process_chargeback_refund(uuid, uuid, text);
COMMIT;
