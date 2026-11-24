-- PROPOSED (2026-11-17), OW-62: NOT applied to Chiuba-dev or production. Applied only to LOCAL DISPOSABLE databases for testing. Rollback: 20261117110000_balance_check_multi_posting.down.sql (restores the function body of 20261116120000 exactly).
--
-- THE LIMITATION (verified 2026-11-17, docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow62_*):
--   assert_balance_matches_ledger() (migration 20261116120000, CG021) is a DEFERRED row trigger on UPDATE OF accounts.balance. When one database transaction posts twice to the same account, two trigger events are queued;
--   at COMMIT each event is checked with ITS OWN NEW.balance (an intermediate value for the first event) against the single LATEST ledger entry. The first event's intermediate balance can never equal the latest entry's balance_after,
--   so a valid, balanced, fully-ledgered double posting is refused with CG021 (the transaction rolls back completely: fails closed, nothing partial). Ledger entries use clock_timestamp(), so they are strictly ordered.
-- IS IT AN INVARIANT? No. The invariant the control exists to enforce is "a balance only ever changes together with a ledger entry that carries that balance". The rejection of repeated postings is an implementation side effect.
--   No CURRENT flow posts twice to one account in one transaction (all nine posting functions touch distinct accounts per posting), so nothing is broken today; a future flow (for example fee and principal to one account) would be refused.
-- THE CORRECTION keeps the invariant and removes the side effect. A naive "compare only the final balance" would WEAKEN the control (a direct balance edit followed by a legitimate posting in the same transaction would then pass),
--   so two conditions are enforced for every balance change:
--   (1) FINAL: the account's balance as it stands at commit equals balance_after of its latest ledger entry (same rule as before, applied to the final row, not the queued intermediate version);
--   (2) EACH VERSION: the balance this event wrote equals balance_after of the latest entry (the old rule) OR of a ledger entry for the account written by THIS transaction (created_at >= transaction_timestamp(); only the posting
--       functions, running as owner, write ledger rows, and they stamp clock_timestamp(), which is never earlier than the transaction start).
--   (3) CONTINUITY (added after a verified finding, see OW-64): the entries this transaction posted to the account must chain among themselves (balance_before = previous in-transaction balance_after).
--   Rejected exactly as before: a direct balance edit; an edit before a posting (the edited value matches no entry); an edit after a posting (final differs from the latest entry); an edit that restores an earlier in-transaction value
--   (final differs from the latest entry); an account with no ledger entry at all. Residual boundary, stated plainly: an intermediate edit whose value coincidentally equals an in-transaction entry's balance_after is not refused by this
--   trigger; the hash chain (verify_ledger_chain_integrity, balance_before continuity) and nightly reconciliation still detect the discontinuity, and the application credential cannot update balance at all (20261116120000 privileges).
-- No table, column, trigger, privilege or data changes: one function body. The trigger trg_accounts_balance_matches_ledger is untouched.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $guard$ BEGIN
  IF to_regprocedure('public.assert_balance_matches_ledger()') IS NULL OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_accounts_balance_matches_ledger' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'prerequisite missing: migration 20261116120000 (assert_balance_matches_ledger and its trigger) must be applied first';
  END IF;
END $guard$;

-- EXISTING-DEFINITION CHECK (added Day 8, 2026-11-17, founder authorisation): this file replaces assert_balance_matches_ledger, the commit-time balance control. It refuses to run (the whole transaction rolls back, nothing changes)
-- unless the function that exists NOW is exactly one of the two reviewed bodies (md5 of pg_proc.prosrc):
--   c8c68eb3ce796c589f3717e70d1776b0 = the original body (equal to the 2026-11-16 baseline AND verified live on Chiuba-dev by the Day 8 read-only inspection);
--   5e04582e3a9d9956fe0f05b9e4420b62 = the body this file installs (so a deliberate re-run stays safe).
-- It also requires exactly one such function, SECURITY DEFINER, with the reviewed fixed search_path. Anything else is NOT overwritten: investigate, then revise this file with the new reviewed hash.
-- BEGIN-existing-definition-check
DO $chk$
DECLARE v_hash text; v_secdef boolean; v_cfg text[]; v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'assert_balance_matches_ledger';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'existing-definition check failed: expected exactly one public.assert_balance_matches_ledger, found %; nothing was changed', v_n USING ERRCODE = 'CG040';
  END IF;
  SELECT md5(p.prosrc), p.prosecdef, p.proconfig INTO v_hash, v_secdef, v_cfg FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'assert_balance_matches_ledger' AND pg_get_function_identity_arguments(p.oid) = '';
  IF v_hash IS NULL THEN
    RAISE EXCEPTION 'existing-definition check failed: public.assert_balance_matches_ledger exists with an unexpected argument list; nothing was changed' USING ERRCODE = 'CG040';
  END IF;
  IF v_hash NOT IN ('c8c68eb3ce796c589f3717e70d1776b0', '5e04582e3a9d9956fe0f05b9e4420b62') THEN
    RAISE EXCEPTION 'existing-definition check failed: the deployed assert_balance_matches_ledger body (md5 %) is not a reviewed version; it was NOT overwritten; nothing was changed', v_hash USING ERRCODE = 'CG040';
  END IF;
  IF v_secdef IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'existing-definition check failed: assert_balance_matches_ledger is not SECURITY DEFINER as reviewed; nothing was changed' USING ERRCODE = 'CG040';
  END IF;
  IF v_cfg IS DISTINCT FROM ARRAY['search_path=pg_catalog, public']::text[] THEN
    RAISE EXCEPTION 'existing-definition check failed: assert_balance_matches_ledger does not have the reviewed fixed search_path (found %); nothing was changed', v_cfg USING ERRCODE = 'CG040';
  END IF;
END
$chk$;
-- END-existing-definition-check

CREATE OR REPLACE FUNCTION public.assert_balance_matches_ledger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE v_last timestamptz; v_final numeric;
BEGIN
  SELECT max(e.created_at) INTO v_last FROM public.ledger_entries e WHERE e.account_id = NEW.id;
  IF v_last IS NULL THEN
    RAISE EXCEPTION 'account % balance changed from % to % but the ledger holds no entry for it: a balance is derived from the ledger and cannot be set directly', NEW.id, OLD.balance, NEW.balance USING ERRCODE = 'CG021';
  END IF;
  -- (1) the balance the account holds at commit must be the balance_after of its latest ledger entry
  SELECT a.balance INTO v_final FROM public.accounts a WHERE a.id = NEW.id;
  IF NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.account_id = NEW.id AND e.created_at = v_last AND e.balance_after = v_final) THEN
    RAISE EXCEPTION 'account % balance % does not match its latest ledger entry: a balance is derived from the ledger and cannot be set directly (it changed from %)', NEW.id, v_final, OLD.balance USING ERRCODE = 'CG021';
  END IF;
  -- (2) the balance THIS update wrote must be backed by an entry: the latest one, or one this same transaction posted
  IF NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.account_id = NEW.id AND e.balance_after = NEW.balance AND (e.created_at = v_last OR e.created_at >= transaction_timestamp())) THEN
    RAISE EXCEPTION 'account % balance % is not backed by any ledger entry of this transaction or by its latest entry: a balance is derived from the ledger and cannot be set directly (it changed from %)', NEW.id, NEW.balance, OLD.balance USING ERRCODE = 'CG021';
  END IF;
  -- (3) CONTINUITY: the entries THIS transaction posted to the account form an unbroken chain among themselves (each balance_before is the previous in-transaction balance_after). Only in-transaction entries are compared, so an account whose older history is already inconsistent is not newly blocked (Chiuba-dev holds two September 2026 test-fixture accounts like that). This is what stops a posting function that reads one
  --     balance twice (for example a transfer whose sender and recipient are the SAME account: both entries start from the same balance, so the balance_after values disagree) from minting money; the old check passed that case because
  --     both entries carry the same timestamp (verified 2026-11-17: balance 1000 became 1400).
  IF EXISTS (
    SELECT 1 FROM (
      SELECT e.balance_before, lag(e.balance_after) OVER (ORDER BY e.created_at, e.id) AS prev_after
      FROM public.ledger_entries e
      WHERE e.account_id = NEW.id AND e.created_at >= transaction_timestamp()
    ) s WHERE s.prev_after IS NOT NULL AND s.balance_before IS DISTINCT FROM s.prev_after
  ) THEN
    RAISE EXCEPTION 'account % ledger entries of this transaction are not a continuous chain (a balance_before differs from the previous balance_after): a posting read a stale balance', NEW.id USING ERRCODE = 'CG021';
  END IF;
  RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.assert_balance_matches_ledger() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
