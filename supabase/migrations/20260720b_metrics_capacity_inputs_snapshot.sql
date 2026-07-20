-- Part 3 of Intelligence History & Reproducibility Hardening.
--
-- trust_engine and group_behavior_metrics already persist inputs_snapshot
-- (jsonb) at computation time — confirmed live in trust.ts and
-- groupBehavior.ts. behavioral_metrics and capacity_metrics had no equivalent
-- column at all. Adding it here; application code wiring is in metrics.ts and
-- capacity.ts (same commit).

ALTER TABLE behavioral_metrics ADD COLUMN IF NOT EXISTS inputs_snapshot jsonb;
ALTER TABLE capacity_metrics ADD COLUMN IF NOT EXISTS inputs_snapshot jsonb;
