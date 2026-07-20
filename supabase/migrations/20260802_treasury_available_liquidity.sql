-- Layer 12 follow-up: available_liquidity redefined as a properly derived
-- metric — Total Float − Locked Settlement Reserves − Pending Confirmed
-- Outflows. The previous pass added liquidity_health_snapshots.available_liquidity
-- but populated it with totalFloat − lockedReserves only (missing the
-- pending-outflows term). This corrects that and extends the same derived
-- value to treasury_snapshots and liquidity_metrics so it's visible
-- everywhere treasury position is recorded — computed once in
-- computePosition(), written in three places, never independently tracked.

ALTER TABLE treasury_snapshots
  ADD COLUMN IF NOT EXISTS available_liquidity BIGINT DEFAULT 0;

ALTER TABLE liquidity_metrics
  ADD COLUMN IF NOT EXISTS available_liquidity BIGINT DEFAULT 0;
