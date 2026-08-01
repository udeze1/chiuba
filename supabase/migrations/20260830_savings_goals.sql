-- Roadmap continuation, Feature 9 of 9 — RW-01/RW-02/RW-03 (personal
-- savings goals). Genuinely new, no pre-existing schema found this time.
--
-- Deliberately a notional progress tracker, NOT a real segregated
-- sub-account: accounts.account_type is a fixed enum (user_main,
-- group_pool, group_emergency_fund, chiuba_operating, mfb_mirror,
-- suspense) and getUserAccount() (reused across wallet.ts, groups.ts,
-- utilities.ts, scheduledPayments.ts, referrals.ts) assumes exactly one
-- active owner_type='user' account per user via .single() — adding a
-- second real per-user account row for goals would break every one of
-- those call sites app-wide. A notional tracker avoids that landmine
-- entirely while still being a real, working feature (the user manually
-- logs progress toward a target; no money moves, no balance is claimed to
-- be set aside) — the same honest framing this codebase already uses
-- elsewhere for tracking-only signals.

CREATE TABLE IF NOT EXISTS savings_goals (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  target_amount   BIGINT NOT NULL CHECK (target_amount > 0),
  current_amount  BIGINT NOT NULL DEFAULT 0 CHECK (current_amount >= 0),
  target_date     DATE NOT NULL,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  last_milestone_percent INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_savings_goals_user ON savings_goals (user_id, status);

ALTER TABLE savings_goals ENABLE ROW LEVEL SECURITY;
CREATE POLICY backend_service_role ON savings_goals FOR ALL TO service_role USING (true);
CREATE POLICY savings_goals_self_read ON savings_goals FOR SELECT USING (auth.uid() = user_id);

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'savings_goal_created';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'savings_goal_progress_milestone';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'savings_goal_completed';
