-- Rolls back the INSERT guard. The UPDATE guard is restored to the Chiuba-dev baseline body (20261111160000 as it stands today: no fee-like types) ONLY if 20261119120000 (Part A) is not installed; if Part A is installed, re-apply Part A after this file.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_transactions_fee_like_insert ON public.transactions;
DROP FUNCTION IF EXISTS public.guard_fee_like_insert();
CREATE OR REPLACE FUNCTION public.guard_success_requires_ledger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status::text = 'success' AND OLD.status::text IS DISTINCT FROM 'success'
     AND NEW.transaction_type::text IN ('deposit', 'withdrawal', 'transfer', 'contribution', 'payout', 'airtime', 'data', 'bill', 'emergency_fund_disbursement', 'emergency_fund_repayment')
     AND NOT EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = NEW.id) THEN
    RAISE EXCEPTION 'transaction % (%) cannot be marked successful: the ledger holds no entry for it', NEW.id, NEW.transaction_type USING ERRCODE = 'CG005';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_success_requires_ledger() FROM PUBLIC, anon, authenticated;
COMMIT;
