-- ROLLBACK of 20261119120000_success_requires_ledger_fee_like_types: restores the body installed by 20261111160000_success_requires_ledger exactly. No data is touched.
BEGIN;
SET LOCAL lock_timeout = '5s';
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
