-- PROPOSED (2026-11-18, Day 19; CORRECTED Day 20), OW-58 field-level rule for transactions.reference: NOT applied to Chiuba-dev or production; applied only to LOCAL DISPOSABLE database V. Rollback: 20261119115000_transaction_reference_submitted_guard.down.sql.
-- DAY 20 CORRECTION (design defect found in review of the Day 19 text): the Day 19 trigger skipped ALL provider-submission checks when OLD.reference was NULL or empty, so a transaction already submitted to the provider could have a reference assigned afterwards.
-- The submission checks now run on EVERY reference change.
-- WHY (evidence, Day 19): reference is CHiUBA's own identifier (prefixes WDR-, FEE-, REV-, ...), NOT provider-assigned (that is payment_references.provider_reference) and NOT the transaction identity (id + idempotency_key are; reference is not unique and 5,963 rows have none on Chiuba-dev).
-- It has two meanings over time: an internal label before the payment is submitted, and, once sent to the provider, the correlation handle that webhooks, provider_interactions and audit lookups use to find the transaction. The only application writer that changes it is
-- lib/withdrawalRelease.ts (a held withdrawal gets a fresh WDR- reference immediately BEFORE submission). Freezing the whole column would break that; leaving it free lets a submitted payment lose or gain its handle.
-- RULE, whenever reference changes (any role, error CG033):
--   1. if the transaction has a payment_references row: refused (it was submitted), whatever the old reference was (including NULL or empty);
--   2. if a provider_interactions row exists for the transaction, or for the old non-empty reference: refused;
--   3. if the old reference is non-empty: it may be renamed only while the transaction is still pending;
--   4. otherwise (never submitted; a missing reference being assigned, or a pending rename) the change is allowed.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.guard_transaction_reference() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE v_had_reference boolean := OLD.reference IS NOT NULL AND OLD.reference <> '';
BEGIN
  IF NEW.reference IS DISTINCT FROM OLD.reference THEN
    IF EXISTS (SELECT 1 FROM public.payment_references WHERE transaction_id = OLD.id)
       OR EXISTS (SELECT 1 FROM public.provider_interactions WHERE transaction_id = OLD.id OR (v_had_reference AND request_reference = OLD.reference)) THEN
      RAISE EXCEPTION 'transaction % reference cannot change: the payment was already submitted to the provider', OLD.id USING ERRCODE = 'CG033';
    END IF;
    IF v_had_reference AND OLD.status::text <> 'pending' THEN
      RAISE EXCEPTION 'transaction % reference cannot change once the transaction has left pending (status %)', OLD.id, OLD.status USING ERRCODE = 'CG033';
    END IF;
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.guard_transaction_reference() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_transactions_reference_guard ON public.transactions;
CREATE TRIGGER trg_transactions_reference_guard BEFORE UPDATE OF reference ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.guard_transaction_reference();
COMMIT;
