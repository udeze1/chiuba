-- DAY 18 REVISION: the reward type was REMOVED (referrals.ts reopens a failed reward by UPDATE failed->success BEFORE posting; this guard would refuse that). Types guarded: fee, fee_reversal, reversal, refund. Reward waits for Part B.
-- PROPOSED (2026-11-19, Day 17), success-before-ledger: NOT applied anywhere; rehearsed ONLY inside a rolled-back transaction on a disposable database. Rollback: 20261119120000_success_requires_ledger_fee_like_types.down.sql.
-- THE WEAKNESS: guard_success_requires_ledger (20261111160000, applied to Chiuba-dev) refuses to MOVE a money transaction to 'success' without a ledger entry, but deliberately exempts fee, fee_reversal, reversal, refund, reward (and others) because eight writers INSERT those rows as 'success'
--   BEFORE their ledger posting (lib/withdrawalRelease.ts fee and reversal, routes/admin.ts reversal and refund, routes/wallet.ts fee, routes/groups.ts contribution fee, lib/feeReversal.ts, lib/referrals.ts reward). If the posting then fails, a 'success' row with no ledger entry
--   remains (OW-90 related; the monitor's F04). The two writers that already follow the safe order (lib/outwardPayments.ts fee and reversal: insert 'pending', post, then update to 'success') are NOT protected either, because the guard exempts the type.
-- PART A (this file, safe on its own): add fee, fee_reversal, reversal, refund and reward to the types that cannot BECOME 'success' without a ledger entry. It changes nothing for a writer that posts first and then updates (outwardPayments, and the OW-84 function), and it
--   does NOT touch writers that INSERT as success (the guard only fires on a status CHANGE), so it cannot break the eight today. It protects the pending -> success path.
-- PART B (NOT in this file, needs your approval of the frozen Transaction Engine writers): change the eight writers to insert 'pending' and set 'success' only after the posting, then add a BEFORE INSERT guard that refuses status 'success' for these five types. Evidence on Chiuba-dev (Day 17,
--   read-only): ZERO fee, fee_reversal, reversal, refund or reward rows exist as success without a ledger entry outside the six-run ZZT-DLW test fixtures, and none is pending without one: the weakness has not manifested in real writer flows there.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.guard_success_requires_ledger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status::text = 'success' AND OLD.status::text IS DISTINCT FROM 'success'
     AND NEW.transaction_type::text IN ('deposit', 'withdrawal', 'transfer', 'contribution', 'payout', 'airtime', 'data', 'bill', 'emergency_fund_disbursement', 'emergency_fund_repayment', 'fee', 'fee_reversal', 'reversal', 'refund')
     AND NOT EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = NEW.id) THEN
    RAISE EXCEPTION 'transaction % (%) cannot be marked successful: the ledger holds no entry for it', NEW.id, NEW.transaction_type USING ERRCODE = 'CG005';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_success_requires_ledger() FROM PUBLIC, anon, authenticated;
COMMIT;
