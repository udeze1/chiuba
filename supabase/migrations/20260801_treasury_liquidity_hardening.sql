-- Layer 12: Treasury & Liquidity Engine — production-readiness pass.
--
-- treasury_accounts, liquidity_events, settlement_reserves, settlement_forecasts,
-- and liquidity_health_snapshots already existed live (created directly, before
-- this migrations folder tracked them) alongside three legitimate additions from
-- the same original build (treasury_snapshots, liquidity_metrics,
-- liquidity_intelligence — org-level position history, daily aggregates, and
-- generated insights). This migration only adds what's genuinely missing.

-- 1. Multi-banking-partner support on treasury_accounts (today: VFD only, but
--    the column should exist before a second partner is onboarded).
ALTER TABLE treasury_accounts
  ADD COLUMN IF NOT EXISTS provider TEXT,
  ADD COLUMN IF NOT EXISTS provider_account_reference TEXT;

-- Backfill: all three existing treasury accounts are VFD-backed today.
UPDATE treasury_accounts SET provider = 'vfd' WHERE provider IS NULL;

-- 2. Reserve-release auditability — CLAUDE.md §14: every balance-affecting
--    action must be traceable and explainable. Today a reserve just flips
--    locked=false with no record of when or why.
ALTER TABLE settlement_reserves
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS release_reason TEXT;

-- 3. Usable liquidity distinct from total float — total_float already includes
--    locked settlement reserves; ops needs to see what's actually free to move.
ALTER TABLE liquidity_health_snapshots
  ADD COLUMN IF NOT EXISTS available_liquidity BIGINT DEFAULT 0;

-- 4. settlement_forecasts had no way to correlate a forecast row back to the
--    transaction that created it. wallet.ts's synchronous deposit flow held
--    the forecast id in a local variable and resolved it inline — fine for
--    that one path, but webhooks.ts's async deposit-confirmation branches
--    (a deposit left pending by a crash/timeout, later resolved by a webhook)
--    have no way to find the matching forecast at all. Found live: those
--    forecasts stay status='pending' forever, which is exactly what
--    generateIntelligence()'s "settlement_delay" driver is supposed to catch —
--    it can't, because the row that should flip to 'delayed'/'received' never
--    does.
ALTER TABLE settlement_forecasts
  ADD COLUMN IF NOT EXISTS transaction_id UUID REFERENCES transactions(id);

CREATE INDEX IF NOT EXISTS idx_settlement_forecasts_transaction_id
  ON settlement_forecasts(transaction_id)
  WHERE transaction_id IS NOT NULL;

-- 5. liquidity_metrics has never once written a row — computeDailyMetrics()'s
--    upsert (onConflict: "org_id,date_bucket") has been silently failing every
--    single run since the table was created (confirmed live: 42P10, no unique
--    or exclusion constraint matching the ON CONFLICT specification). 42
--    treasury_snapshots rows exist proving the hourly job has run repeatedly;
--    liquidity_metrics has 0. Same bug class as the settlement_states fix from
--    the Wallet & Ledger pass. 0 existing rows, so no dedup needed first.
ALTER TABLE liquidity_metrics
  ADD CONSTRAINT liquidity_metrics_org_date_unique UNIQUE (org_id, date_bucket);
