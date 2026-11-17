-- D-MF-06 (rehearsed on a disposable database; see the gap register section 15 and 16): a money-moving transaction cannot be MOVED TO success unless
-- the immutable ledger already holds at least one entry for it.
--
-- WHY on UPDATE only: several real flows INSERT a fee or reversal row as `success` BEFORE the ledger posts (withdrawalRelease.ts, wallet.ts, utilities.ts),
-- so an INSERT trigger would break them, and a commit-time check cannot span separate API calls. Those insert-as-success rows stay under DETECTION
-- (money_integrity_report: success_without_ledger) until the code is reordered. The status-transition is where the application actually records a result
-- (a pending row becomes success once the movement is done), so that is the one transition this guards.
--
-- WHAT IT DOES NOT DO: it never touches a balance, a ledger entry or an existing row. It only refuses one status write.
-- It does not apply to: fee, fee_reversal, reversal, refund, reward, interest, suspense_credit, utility_payment (their success is recorded around their own
-- ledger posting or through helper rows; left to detection) and emergency_fund_disbursement is INCLUDED (its movement always precedes success).

BEGIN;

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

DROP TRIGGER IF EXISTS trg_guard_success_requires_ledger ON public.transactions;
CREATE TRIGGER trg_guard_success_requires_ledger
  BEFORE UPDATE OF status ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.guard_success_requires_ledger();

REVOKE ALL ON FUNCTION public.guard_success_requires_ledger() FROM PUBLIC, anon, authenticated;

COMMIT;
