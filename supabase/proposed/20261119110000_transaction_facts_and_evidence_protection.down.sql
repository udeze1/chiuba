-- ROLLBACK of 20261119110000_transaction_facts_and_evidence_protection: removes the guard triggers and functions and restores service_role to the rights it held BEFORE file 4 (full rights on the three tables). No data is touched.
-- NOTE: this returns the database to the pre-file-4 state. To return to the file-4 state instead, re-apply 20261117100000_transactions_privilege_boundary.sql afterwards.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_transactions_facts_immutable ON public.transactions;
DROP TRIGGER IF EXISTS trg_transactions_no_delete ON public.transactions;
DROP TRIGGER IF EXISTS trg_payment_references_no_delete ON public.payment_references;
DROP TRIGGER IF EXISTS trg_transaction_attempts_no_delete ON public.transaction_attempts;
DROP TRIGGER IF EXISTS trg_payment_references_no_truncate ON public.payment_references;
DROP TRIGGER IF EXISTS trg_transaction_attempts_no_truncate ON public.transaction_attempts;
DROP TRIGGER IF EXISTS trg_payment_references_columns ON public.payment_references;
DROP TRIGGER IF EXISTS trg_transaction_attempts_columns ON public.transaction_attempts;
DROP FUNCTION IF EXISTS public.guard_evidence_columns();
DROP FUNCTION IF EXISTS public.guard_transaction_facts();
DROP FUNCTION IF EXISTS public.guard_evidence_no_delete();
GRANT DELETE, TRUNCATE, REFERENCES, TRIGGER, UPDATE ON public.payment_references TO service_role;
GRANT DELETE, TRUNCATE, REFERENCES, TRIGGER, UPDATE ON public.transaction_attempts TO service_role;
GRANT DELETE, TRUNCATE, REFERENCES, TRIGGER, UPDATE ON public.transactions TO service_role;
COMMIT;
