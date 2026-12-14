-- PROPOSED (2026-11-17), OW-60(d): TRANSACTIONS PRIVILEGE BOUNDARY. NOT applied to Chiuba-dev or production. Applied only to LOCAL DISPOSABLE databases until the migration and its test evidence are reviewed and the founder approves.
-- Rollback: 20261117100000_transactions_privilege_boundary.down.sql. Evidence: docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ (writer trace, privilege matrix, suite results).
--
-- THE FINDING (Chiuba-dev catalog 2026-11-17 and a fresh build of the baseline): service_role holds DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE (and MAINTAIN on PG 17) on public.transactions with NO column restriction,
--   and there is no TRUNCATE guard on the table. A transaction that has no ledger entry (a failed or pending attempt, evidence of what was tried) can therefore be deleted, TRUNCATEd, or have its facts (total_amount, transaction_type,
--   idempotency_key, initiated_by, created_at) rewritten by anyone holding the application credential. A transaction WITH ledger entries cannot be deleted (foreign key), and `TRUNCATE ... CASCADE` was already stopped at the ledger by
--   the 20261116120000 guard, but a failed/pending attempt carries no ledger entry and was unprotected.
--
-- WHAT THE APPLICATION LEGITIMATELY DOES (traced 2026-11-17 with a brace-matching scan of every supabase-js write; see transactions_writers_src.txt):
--   * INSERT: lib/idempotency.ts (the single claim path, a payload object), lib/payoutEngine.ts, lib/withdrawalRelease.ts, routes/admin.ts, routes/groups.ts, lib/devEdition/simulation.ts.   -> INSERT stays (all columns).
--   * UPDATE: 66 call sites, and the ONLY columns ever written are  status, updated_at, metadata, reference, settlement_batch_id  (the one spread `...extra` in lib/outwardPayments.ts mergeMetadata is never given a value by any caller).
--   * DELETE / TRUNCATE: no call site in backend/src. Database functions that write the table (reconcile_fail_transaction_if_no_ledger) are SECURITY DEFINER and run as the owner, so they do not need service_role's rights.
--   * Triggers on the table (transactions_new_device_outflow_cap, trg_guard_success_requires_ledger, trg_transaction_test_origin) are unchanged; the two INVOKER ones run as the caller and need nothing this migration removes.
--
-- WHAT THIS DOES (privileges and one guard trigger only; no row, balance, ledger entry or function body is read, written or changed):
--   1. TRUNCATE guard (the same block_financial_truncate() 20261116120000 created) on public.transactions.
--   2. service_role keeps exactly: SELECT, INSERT, and UPDATE of (status, updated_at, metadata, reference, settlement_batch_id). It loses DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN and UPDATE of every other column (including
--      is_test_origin, which the guard_transaction_test_origin trigger already refuses to change: the refusal is now a permission error one layer earlier).
--   3. anon / authenticated / PUBLIC: nothing (they already had nothing; stated explicitly).
-- DELIBERATELY NOT DONE HERE (separate, separately assessed): an immutable-facts trigger (type, amount, currency, initiator, created_at frozen after insert). It would touch the frozen Transaction Engine and needs its own impact analysis.
-- DEPENDS ON: public.block_financial_truncate() (migration 20261116120000, applied to Chiuba-dev 2026-11-16). The migration refuses to run if it is missing.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
BEGIN
  IF to_regprocedure('public.block_financial_truncate()') IS NULL THEN
    RAISE EXCEPTION 'prerequisite missing: public.block_financial_truncate() (migration 20261116120000 must be applied first); nothing was changed';
  END IF;
END $guard$;

DROP TRIGGER IF EXISTS trg_transactions_no_truncate ON public.transactions;
CREATE TRIGGER trg_transactions_no_truncate BEFORE TRUNCATE ON public.transactions FOR EACH STATEMENT EXECUTE FUNCTION public.block_financial_truncate();

REVOKE ALL ON public.transactions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.transactions TO service_role;
GRANT UPDATE (status, updated_at, metadata, reference, settlement_batch_id) ON public.transactions TO service_role;

COMMIT;
