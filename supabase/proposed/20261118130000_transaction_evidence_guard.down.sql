-- ROLLBACK of 20261118130000_transaction_evidence_guard: removes the facts trigger and restores service_role's previous full rights on payment_references and transaction_attempts. No data is touched.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_transactions_facts_immutable ON public.transactions;
DROP FUNCTION IF EXISTS public.guard_transaction_facts();
GRANT DELETE, TRUNCATE, REFERENCES, TRIGGER, UPDATE ON public.payment_references TO service_role;
GRANT DELETE, TRUNCATE, REFERENCES, TRIGGER, UPDATE ON public.transaction_attempts TO service_role;
COMMIT;
