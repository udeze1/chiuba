-- Rollback of 20261106110000_guarded_first_debit.sql. Redeploy the backend version that does not pass firstMovementGuard first (otherwise the three first-debit call sites would fail with "function does not exist").
BEGIN;
SET LOCAL lock_timeout = '10s';
DROP FUNCTION IF EXISTS public.guarded_process_ledger_debit_first(uuid, uuid, numeric, text, uuid, text, jsonb);
COMMIT;
