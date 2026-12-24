-- PROPOSED (2026-11-18, Day 20), OW-92 FINAL STEP: NOT applied to Chiuba-dev or production; installed ONLY on LOCAL DISPOSABLE databases for testing. Rollback: 20261120130000_fee_like_insert_guard.down.sql.
-- !! MUST BE APPLIED LAST, ONLY AFTER every writer that inserts these types has been changed to the atomic functions (20261120120000) !! Today eleven frozen application sites INSERT fee, reversal, refund, fee_reversal and reward rows as 'success'; with this guard installed
-- they would be refused. It is therefore NOT approved for installation with the other proposals. (Also affected: lib/devEdition/simulation.ts inserts a 'fee' as success.)
-- 1. BEFORE INSERT guard: a row of type fee, fee_reversal, reversal, refund or reward cannot be INSERTED with status 'success' (CG006); it becomes successful only by an UPDATE, which the status guard allows only when a ledger entry exists.
-- 2. The existing UPDATE guard guard_success_requires_ledger is re-stated with 'reward' added (Part A deliberately left reward out because referrals.ts reopened a failed reward by UPDATE before posting; the atomic function reopens failed -> pending -> posting -> success, so reward is safe here).
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.guard_fee_like_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN
  IF NEW.status::text = 'success' AND NEW.transaction_type::text IN ('fee', 'fee_reversal', 'reversal', 'refund', 'reward') THEN
    RAISE EXCEPTION 'a % transaction cannot be inserted as successful; it becomes successful only after its ledger posting', NEW.transaction_type USING ERRCODE = 'CG006';
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.guard_fee_like_insert() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_transactions_fee_like_insert ON public.transactions;
CREATE TRIGGER trg_transactions_fee_like_insert BEFORE INSERT ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.guard_fee_like_insert();

CREATE OR REPLACE FUNCTION public.guard_success_requires_ledger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status::text = 'success' AND OLD.status::text IS DISTINCT FROM 'success'
     AND NEW.transaction_type::text IN ('deposit', 'withdrawal', 'transfer', 'contribution', 'payout', 'airtime', 'data', 'bill', 'emergency_fund_disbursement', 'emergency_fund_repayment', 'fee', 'fee_reversal', 'reversal', 'refund', 'reward')
     AND NOT EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = NEW.id) THEN
    RAISE EXCEPTION 'transaction % (%) cannot be marked successful: the ledger holds no entry for it', NEW.id, NEW.transaction_type USING ERRCODE = 'CG005';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_success_requires_ledger() FROM PUBLIC, anon, authenticated;
COMMIT;
