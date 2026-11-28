-- PROPOSED (2026-11-17), OW-60d / OW-63: NOT applied to Chiuba-dev or production; applied only to LOCAL DISPOSABLE databases for testing. Rollback: 20261117130000_treasury_privilege_boundary.down.sql.
-- Privileges and truncate guards only: no table, column, data or function change.
--
-- WHY: the treasury float is reported from treasury_accounts.balance, and its evidence is liquidity_events (read by reconciliation checkMfbMirror, mirrorControls and opsMoneyChecks). Today the backend credential can UPDATE or DELETE any event
-- and rewrite any balance (service_role holds ALL privileges on every treasury table; there is no trigger). On Chiuba-dev the stored float differs from the net of its events by 15,500 (OW-63) and nothing can say how, because nothing made the history
-- tamper-resistant. This keeps exactly what the application writers (traced 2026-11-17, scan_table_writers.js plus a manual read of treasury.ts, settlementBatch.ts, reconciliation.ts) need and removes everything else.
--   treasury_accounts      SELECT, INSERT, UPDATE(balance)                         [applyTreasuryDelta compare-and-set; ensureTreasuryAccounts inserts default rows]
--   liquidity_events       SELECT, INSERT                                          [append-only evidence: no UPDATE, no DELETE]
--   liquidity_health_snapshots, liquidity_intelligence, treasury_snapshots   SELECT, INSERT
--   liquidity_metrics      SELECT, INSERT, UPDATE(8 columns written by the (org_id, date_bucket) upsert)
--   settlement_reserves    SELECT, INSERT, UPDATE(locked, released_at, release_reason)
--   settlement_forecasts   SELECT, INSERT, UPDATE(status, actual_received_time)
--   settlement_batches     SELECT, INSERT, UPDATE(status, total_amount, total_transactions)
--   settlement_states      SELECT, INSERT, UPDATE(transaction_id, internal_status, external_status, final_state, last_checked_at, metadata)   [upsert]
-- Not granted anywhere: DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN, UPDATE of any other column. anon, authenticated and PUBLIC hold nothing on these tables today and are named explicitly so it stays that way.
-- BEFORE TRUNCATE guard (the existing block_financial_truncate()) on treasury_accounts and liquidity_events binds the table owner too.
-- LIMIT, stated plainly: this does not make the balance DERIVED from the events (a balance can still be updated without an event, and an event written without a balance change). That needs the separately approved atomic apply function and a
-- commit-time check (see docs/evidence/money_movement_closure/ow60_followup_2026-11-17/OW63_TREASURY_RECONCILIATION_AND_CONTROLS.md); this migration protects the history, it does not prove it.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $guard$ BEGIN
  IF to_regprocedure('public.block_financial_truncate()') IS NULL THEN
    RAISE EXCEPTION 'prerequisite missing: migration 20261116120000 (block_financial_truncate) must be applied first';
  END IF;
END $guard$;

DROP TRIGGER IF EXISTS trg_treasury_accounts_no_truncate ON public.treasury_accounts;
CREATE TRIGGER trg_treasury_accounts_no_truncate BEFORE TRUNCATE ON public.treasury_accounts FOR EACH STATEMENT EXECUTE FUNCTION public.block_financial_truncate();
DROP TRIGGER IF EXISTS trg_liquidity_events_no_truncate ON public.liquidity_events;
CREATE TRIGGER trg_liquidity_events_no_truncate BEFORE TRUNCATE ON public.liquidity_events FOR EACH STATEMENT EXECUTE FUNCTION public.block_financial_truncate();

REVOKE ALL ON public.treasury_accounts, public.liquidity_events, public.liquidity_health_snapshots, public.liquidity_intelligence, public.treasury_snapshots, public.liquidity_metrics,
              public.settlement_reserves, public.settlement_forecasts, public.settlement_batches, public.settlement_states FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT ON public.treasury_accounts, public.liquidity_events, public.liquidity_health_snapshots, public.liquidity_intelligence, public.treasury_snapshots,
                        public.liquidity_metrics, public.settlement_reserves, public.settlement_forecasts, public.settlement_batches, public.settlement_states TO service_role;
GRANT UPDATE (balance) ON public.treasury_accounts TO service_role;
GRANT UPDATE (org_id, date_bucket, available_float, reserved_float, pending_withdrawals, liquidity_ratio, stress_level, available_liquidity) ON public.liquidity_metrics TO service_role;
GRANT UPDATE (locked, released_at, release_reason) ON public.settlement_reserves TO service_role;
GRANT UPDATE (status, actual_received_time) ON public.settlement_forecasts TO service_role;
GRANT UPDATE (status, total_amount, total_transactions) ON public.settlement_batches TO service_role;
GRANT UPDATE (transaction_id, internal_status, external_status, final_state, last_checked_at, metadata) ON public.settlement_states TO service_role;
COMMIT;
