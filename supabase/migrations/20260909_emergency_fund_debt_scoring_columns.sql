-- Emergency Fund Debt Attribution & Recovery — schema (6/6).
-- Additive-only columns feeding Trust/Group Behaviour/Group Health with an
-- Emergency-Fund-usage signal, plus one new operation_type_enum value so
-- debt repayment can reuse the existing operational_outcomes mechanism
-- (same precedent as the 'data' addition in 20260810_operational_outcomes_
-- data_enum_fix.sql). No existing column, row, or behavior is touched.

-- Trust (backend/src/lib/trust.ts) — a one-time-per-event, never-reversed
-- penalty. Monotonically non-decreasing by design: nothing anywhere
-- decrements these, which is what structurally guarantees a repayment can
-- never restore Trust.
ALTER TABLE trust_engine ADD COLUMN IF NOT EXISTS ef_debt_penalty_events_applied integer NOT NULL DEFAULT 0;
ALTER TABLE trust_engine ADD COLUMN IF NOT EXISTS ef_debt_penalty_total numeric NOT NULL DEFAULT 0;

-- Group Behaviour (backend/src/lib/groupBehavior.ts) — window-scoped counts,
-- recomputed fresh each run per (user_id, window_type).
ALTER TABLE group_behavior_metrics ADD COLUMN IF NOT EXISTS emergency_fund_debt_events integer NOT NULL DEFAULT 0;
ALTER TABLE group_behavior_metrics ADD COLUMN IF NOT EXISTS emergency_fund_debt_outstanding_amount numeric NOT NULL DEFAULT 0;
ALTER TABLE group_behavior_metrics ADD COLUMN IF NOT EXISTS emergency_fund_debt_penalty numeric NOT NULL DEFAULT 0;

-- Group Health (backend/src/lib/groupHealth.ts) — the penalty applied this
-- run (audit trail on the snapshot), and the group's persisted risk band for
-- GS-48's crossing-detection, mirroring the role groups.group_health_score
-- already plays for GS-14.
ALTER TABLE group_health_snapshots ADD COLUMN IF NOT EXISTS ef_usage_penalty numeric NOT NULL DEFAULT 0;
ALTER TABLE groups ADD COLUMN IF NOT EXISTS ef_risk_band text NOT NULL DEFAULT 'safe' CHECK (ef_risk_band IN ('safe', 'elevated', 'critical'));

-- operational_outcomes reuse for debt-repayment events (backend/src/lib/outcomes.ts).
ALTER TYPE operation_type_enum ADD VALUE IF NOT EXISTS 'emergency_fund_repayment';
