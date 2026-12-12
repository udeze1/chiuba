-- PROPOSED (2026-11-19, Day 17), OW-58 CONSOLIDATED: NOT applied to Chiuba-dev or production; installed only on local disposable databases for testing. Rollback: 20261119110000_transaction_facts_and_evidence_protection.down.sql.
-- CONSOLIDATES 20261117100000_transactions_privilege_boundary (file 4) and the Day 16 proposal 20261118130000_transaction_evidence_guard into ONE file with ONE dependency (public.block_financial_truncate(), migration 20261116120000, applied to Chiuba-dev).
-- It is idempotent and can be applied whether or not file 4 was applied before; if you approve THIS file you do not apply file 4 or the Day 16 proposal separately. Nothing in those files is edited.
-- THE PROBLEM (Chiuba-dev catalog; Day 16 mutation tests): service_role holds DELETE, TRUNCATE and UPDATE of every column on public.transactions, payment_references and transaction_attempts. A failed or pending transaction (no ledger entry), a provider reference or an attempt record can be
--   rewritten or erased; a transaction's financial facts that live only in metadata (account_id, originalTransactionId, chargebackCaseId, beneficiary_user_id, adminActorId) can be wiped.
-- WHAT IT DOES (privileges and guard triggers only; no row, balance, ledger entry or existing function is read, written or changed):
--   1. TRUNCATE guard (block_financial_truncate) on transactions, payment_references and transaction_attempts.
--   2. service_role keeps exactly: transactions SELECT, INSERT and UPDATE of (status, updated_at, metadata, reference, settlement_batch_id); payment_references SELECT, INSERT and UPDATE of (status, response_payload); transaction_attempts SELECT, INSERT and UPDATE of
--      (status, error_code, error_message, metadata). Every other right (DELETE, TRUNCATE, REFERENCES, TRIGGER, UPDATE of any other column) is removed; anon, authenticated and PUBLIC hold nothing. These are the columns the traced writers use (lib/idempotency, outwardPayments,
--      transactionAttempts, webhooks, admin, support).
--   3. guard_transaction_facts(): BEFORE UPDATE on transactions for EVERY role INCLUDING THE TABLE OWNER and SECURITY DEFINER functions: id, transaction_type, total_amount, currency, initiated_by, created_at, idempotency_key and is_test_origin never change after insert,
--      and the five metadata fact keys above can never be removed or changed once set. Adding other metadata keys, status, updated_at, reference and settlement_batch_id remain updatable. Error CG032.
--   4. guard_evidence_no_delete(): BEFORE DELETE on transactions, payment_references and transaction_attempts for EVERY role including the owner: evidence rows are never deleted by ordinary operation (CG032). Legitimate maintenance is a separate privileged procedure that disables the
--      trigger explicitly, in its own reviewed migration; it is not an exemption built into the guard.
-- DELIBERATELY NOT CHANGED: transaction_reversals (routes/admin.ts deletes its own claim row when a reversal fails after claiming: atomic-claim cleanup, not history); the `reference` column (writers assign it later); all ledger tables.
-- TEST FIXTURES: a fixture that needs a backdated created_at or a specific initiated_by must supply them at INSERT; updating them afterwards is refused by design (two suites were corrected for this on Day 17).
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$ BEGIN
  IF to_regprocedure('public.block_financial_truncate()') IS NULL THEN
    RAISE EXCEPTION 'prerequisite missing: public.block_financial_truncate() (migration 20261116120000 must be applied first); nothing was changed';
  END IF;
END $guard$;

DROP TRIGGER IF EXISTS trg_transactions_no_truncate ON public.transactions;
CREATE TRIGGER trg_transactions_no_truncate BEFORE TRUNCATE ON public.transactions FOR EACH STATEMENT EXECUTE FUNCTION public.block_financial_truncate();
DROP TRIGGER IF EXISTS trg_payment_references_no_truncate ON public.payment_references;
CREATE TRIGGER trg_payment_references_no_truncate BEFORE TRUNCATE ON public.payment_references FOR EACH STATEMENT EXECUTE FUNCTION public.block_financial_truncate();
DROP TRIGGER IF EXISTS trg_transaction_attempts_no_truncate ON public.transaction_attempts;
CREATE TRIGGER trg_transaction_attempts_no_truncate BEFORE TRUNCATE ON public.transaction_attempts FOR EACH STATEMENT EXECUTE FUNCTION public.block_financial_truncate();

REVOKE ALL ON public.transactions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.transactions TO service_role;
GRANT UPDATE (status, updated_at, metadata, reference, settlement_batch_id) ON public.transactions TO service_role;
REVOKE ALL ON public.payment_references FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.payment_references TO service_role;
GRANT UPDATE (status, response_payload) ON public.payment_references TO service_role;
REVOKE ALL ON public.transaction_attempts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.transaction_attempts TO service_role;
GRANT UPDATE (status, error_code, error_message, metadata) ON public.transaction_attempts TO service_role;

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

CREATE OR REPLACE FUNCTION public.guard_evidence_no_delete() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  RAISE EXCEPTION 'rows of % are financial evidence and are never deleted', TG_TABLE_NAME USING ERRCODE = 'CG032';
END $fn$;
REVOKE ALL ON FUNCTION public.guard_evidence_no_delete() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_transactions_no_delete ON public.transactions;
CREATE TRIGGER trg_transactions_no_delete BEFORE DELETE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.guard_evidence_no_delete();
DROP TRIGGER IF EXISTS trg_payment_references_no_delete ON public.payment_references;
CREATE TRIGGER trg_payment_references_no_delete BEFORE DELETE ON public.payment_references FOR EACH ROW EXECUTE FUNCTION public.guard_evidence_no_delete();
DROP TRIGGER IF EXISTS trg_transaction_attempts_no_delete ON public.transaction_attempts;
CREATE TRIGGER trg_transaction_attempts_no_delete BEFORE DELETE ON public.transaction_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_evidence_no_delete();

-- 5. guard_evidence_columns(): BEFORE UPDATE for EVERY role including the owner. payment_references: id, transaction_id, provider and a provider_reference that has been set can never change (the provider's own answer, status and response_payload, stays updatable).
--    transaction_attempts: id, transaction_id, attempt_number and created_at can never change (what was tried is history; its outcome columns stay updatable).
CREATE OR REPLACE FUNCTION public.guard_evidence_columns() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF TG_TABLE_NAME = 'payment_references' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id OR NEW.provider IS DISTINCT FROM OLD.provider OR (OLD.provider_reference IS NOT NULL AND NEW.provider_reference IS DISTINCT FROM OLD.provider_reference) THEN
      RAISE EXCEPTION 'payment reference % identity (transaction, provider, provider reference) is immutable', OLD.id USING ERRCODE = 'CG032';
    END IF;
  ELSE
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id OR NEW.attempt_number IS DISTINCT FROM OLD.attempt_number OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'transaction attempt % identity is immutable', OLD.id USING ERRCODE = 'CG032';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_evidence_columns() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_payment_references_columns ON public.payment_references;
CREATE TRIGGER trg_payment_references_columns BEFORE UPDATE ON public.payment_references FOR EACH ROW EXECUTE FUNCTION public.guard_evidence_columns();
DROP TRIGGER IF EXISTS trg_transaction_attempts_columns ON public.transaction_attempts;
CREATE TRIGGER trg_transaction_attempts_columns BEFORE UPDATE ON public.transaction_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_evidence_columns();
COMMIT;
