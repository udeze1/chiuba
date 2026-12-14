-- PROPOSED (2026-11-18, Day 16), OW-58 part 2: NOT applied to Chiuba-dev or production; installed only TRANSIENTLY on a disposable database for regression testing, then removed. Rollback: 20261118130000_transaction_evidence_guard.down.sql.
-- BUILDS ON 20261117100000_transactions_privilege_boundary (file 4, column-level UPDATE rights on public.transactions). File 4 stops the application credential rewriting a transaction's facts (amount, type, currency, initiator, created_at, key) and deleting it.
--   Day 16 mutation tests (docs/evidence/.../day16_ow58_mutation_result_*.txt) show what file 4 does NOT cover, all verified as service_role on a database that carries file 4:
--     (1) the transaction's `metadata` can be wiped or have a financial fact removed (account_id, originalTransactionId, chargebackCaseId, beneficiary_user_id, adminActorId are kept ONLY in metadata);
--     (2) payment_references (the provider reference and the provider's response) can be deleted or rewritten; (3) transaction_attempts (what was tried against the provider) can be deleted.
-- WHAT THIS ADDS (privileges and one guard trigger only; no row, balance, ledger entry or existing function is read, written or changed):
--   A. guard_transaction_facts(): BEFORE UPDATE on public.transactions, for EVERY role including the owner and SECURITY DEFINER functions: id, transaction_type, total_amount, currency, initiated_by, created_at, idempotency_key and is_test_origin
--      can never change after insert; and the five financial-fact keys in metadata can never be removed or changed once set. A legitimate writer that only ADDS metadata keys, changes status, updated_at, reference or settlement_batch_id is unaffected. Error code CG032.
--   B. payment_references: service_role keeps SELECT, INSERT and UPDATE of (status, response_payload) only (the only columns any writer updates: lib/outwardPayments.ts, routes/webhooks.ts); loses DELETE, TRUNCATE, REFERENCES, TRIGGER and UPDATE of provider, provider_reference, transaction_id.
--   C. transaction_attempts: service_role keeps SELECT, INSERT and UPDATE of (status, error_code, error_message, metadata) (lib/transactionAttempts.ts); loses DELETE, TRUNCATE, REFERENCES, TRIGGER and UPDATE of transaction_id, attempt_number.
-- DELIBERATELY NOT CHANGED: transaction_reversals (routes/admin.ts legitimately DELETES its own claim row when a reversal fails after claiming; that path is atomic-claim cleanup, not history); the `reference` column (writers assign it later); every ledger table.
-- DEPENDS ON: file 4 (the migration refuses to run without it). Not applied anywhere but a disposable database.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.transactions'::regclass AND tgname = 'trg_transactions_no_truncate' AND NOT tgisinternal)
     OR has_table_privilege('service_role', 'public.transactions', 'DELETE') THEN
    RAISE EXCEPTION 'prerequisite missing: 20261117100000_transactions_privilege_boundary (file 4) must be applied first; nothing was changed';
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.guard_transaction_facts() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
DECLARE k text;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.transaction_type IS DISTINCT FROM OLD.transaction_type OR NEW.total_amount IS DISTINCT FROM OLD.total_amount OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.initiated_by IS DISTINCT FROM OLD.initiated_by OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.is_test_origin IS DISTINCT FROM OLD.is_test_origin THEN
    RAISE EXCEPTION 'transaction % facts (type, amount, currency, initiator, creation time, key) are immutable', OLD.id USING ERRCODE = 'CG032';
  END IF;
  FOREACH k IN ARRAY ARRAY['account_id', 'originalTransactionId', 'chargebackCaseId', 'beneficiary_user_id', 'adminActorId'] LOOP
    IF coalesce(OLD.metadata, '{}'::jsonb) ? k AND (NOT coalesce(NEW.metadata, '{}'::jsonb) ? k OR (NEW.metadata -> k) IS DISTINCT FROM (OLD.metadata -> k)) THEN
      RAISE EXCEPTION 'transaction % metadata key % is a financial fact and cannot be removed or changed', OLD.id, k USING ERRCODE = 'CG032';
    END IF;
  END LOOP;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_transaction_facts() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_transactions_facts_immutable ON public.transactions;
CREATE TRIGGER trg_transactions_facts_immutable BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.guard_transaction_facts();

REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER, UPDATE ON public.payment_references FROM service_role;
GRANT UPDATE (status, response_payload) ON public.payment_references TO service_role;
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER, UPDATE ON public.transaction_attempts FROM service_role;
GRANT UPDATE (status, error_code, error_message, metadata) ON public.transaction_attempts TO service_role;
COMMIT;
