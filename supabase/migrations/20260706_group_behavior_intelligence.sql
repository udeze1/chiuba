-- ═══════════════════════════════════════════════════════════════════════════════
-- CHiUBA — Group Behavior Intelligence
-- Migration: 20260706_group_behavior_intelligence.sql
--
-- Creates the group_behavior_metrics table which captures a user's behavioral
-- patterns across all savings groups they have participated in. This is the
-- fifth layer of the intelligence pipeline:
--
--   Events → Behavioral Signals → Behavioral Metrics → Financial Capacity
--   → GROUP BEHAVIOR ← (this layer)
--   → Trust Engine → Financial Identity
--
-- Every score here feeds the Trust Engine's cycle_multiplier and behavioral
-- weighting system. Idempotent — safe to run multiple times.
-- ═══════════════════════════════════════════════════════════════════════════════

-- ── 1. ENUM ───────────────────────────────────────────────────────────────────
-- Trust band specific to group savings behavior.
-- Separate from chiuba_trust_band (trust_engine) — this is group-domain only.

DO $$ BEGIN
  CREATE TYPE group_trust_band_type AS ENUM (
    'unproven',    -- 0 completed cycles — no track record
    'emerging',    -- some activity but not yet consistent
    'consistent',  -- 3+ cycles completed, score ≥ 0.50
    'reliable',    -- score ≥ 0.70, renewal_rate ≥ 0.70
    'anchor'       -- score ≥ 0.85, held leadership roles
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 2. TABLE ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS group_behavior_metrics (
  -- ── Identity ────────────────────────────────────────────────────────────────
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  window_type   window_type NOT NULL,    -- uses existing enum: 7_day | 30_day | 90_day | lifetime
  window_start  TIMESTAMPTZ NOT NULL,
  window_end    TIMESTAMPTZ NOT NULL,

  -- ── Commitment (cycle-level behavior) ────────────────────────────────────────
  -- How many savings cycles has this user seen through to completion?
  cycles_completed    INTEGER NOT NULL DEFAULT 0,
  cycles_active       INTEGER NOT NULL DEFAULT 0,
  cycles_abandoned    INTEGER NOT NULL DEFAULT 0,
  cycle_completion_rate  NUMERIC NOT NULL DEFAULT 0,  -- completed / (completed + abandoned)
  minimum_cycles_reached BOOLEAN NOT NULL DEFAULT FALSE,  -- true when cycles_completed >= 1

  -- ── Contributions (payment-level behavior) ────────────────────────────────────
  contributions_total       INTEGER NOT NULL DEFAULT 0,
  contributions_made        INTEGER NOT NULL DEFAULT 0,
  contributions_missed      INTEGER NOT NULL DEFAULT 0,
  max_consecutive_on_time   INTEGER NOT NULL DEFAULT 0,
  contribution_timing_score NUMERIC NOT NULL DEFAULT 0,  -- 0-1: success_rate * 0.70 + streak_bonus * 0.30

  -- ── Position behavior (NULL-safe — only populated for ordered-payout groups) ──
  -- Do they take early positions (wanting fast payout) or late positions (patient)?
  groups_with_position_data INTEGER NOT NULL DEFAULT 0,
  early_positions_taken     INTEGER NOT NULL DEFAULT 0,
  late_positions_taken      INTEGER NOT NULL DEFAULT 0,
  neutral_positions_taken   INTEGER NOT NULL DEFAULT 0,
  early_position_rate       NUMERIC,  -- NULL when no ordered-payout groups — explicit NULL means "no data"

  -- ── Loyalty (group-level behavior) ────────────────────────────────────────────
  groups_joined             INTEGER NOT NULL DEFAULT 0,
  groups_completed          INTEGER NOT NULL DEFAULT 0,
  groups_abandoned_count    INTEGER NOT NULL DEFAULT 0,
  renewal_rate              NUMERIC NOT NULL DEFAULT 0,   -- completed / groups_joined
  post_payout_continuation  BOOLEAN NOT NULL DEFAULT FALSE, -- did they stay after receiving payout?
  payout_seeking_flag       BOOLEAN NOT NULL DEFAULT FALSE, -- pattern of leaving after payout

  -- ── Social capital ────────────────────────────────────────────────────────────
  leadership_roles_held INTEGER NOT NULL DEFAULT 0,   -- times serving as group leader
  groups_organized      INTEGER NOT NULL DEFAULT 0,   -- groups they created/organized
  vouching_events       INTEGER NOT NULL DEFAULT 0,   -- vouching for other members (Phase 2)
  social_capital_score  NUMERIC NOT NULL DEFAULT 0,   -- 0-1 composite

  -- ── Recovery (deferred — per-contribution timestamps not yet in schema) ────────
  recovery_events               INTEGER NOT NULL DEFAULT 0,
  recovery_without_escalation   INTEGER NOT NULL DEFAULT 0,
  recovery_after_escalation     INTEGER NOT NULL DEFAULT 0,
  avg_recovery_speed_days       NUMERIC NOT NULL DEFAULT 0,
  recovery_proactivity_score    NUMERIC NOT NULL DEFAULT 0,

  -- ── Cross-group consistency ────────────────────────────────────────────────────
  -- Are they consistent across all groups or only perform well in some?
  groups_with_data          INTEGER NOT NULL DEFAULT 0,
  consistency_across_groups NUMERIC NOT NULL DEFAULT 0,   -- 0-1: 1 - stddev(per_group_rates)
  best_group_timing_score   NUMERIC NOT NULL DEFAULT 0,
  worst_group_timing_score  NUMERIC NOT NULL DEFAULT 0,
  consistency_flag          BOOLEAN NOT NULL DEFAULT FALSE, -- true when best-worst delta > 0.30

  -- ── Network quality ────────────────────────────────────────────────────────────
  avg_peer_trust_score  NUMERIC NOT NULL DEFAULT 0,   -- mean trust score of co-members
  high_trust_peer_count INTEGER NOT NULL DEFAULT 0,   -- peers with chiuba_trust_score >= 0.40

  -- ── Cycle multiplier (diminishing returns gate) ────────────────────────────────
  -- Ensures established users cannot game the system through sheer volume of cycles.
  -- 1-5 cycles = 1.0x | 6-15 = 0.80x | 16-30 = 0.60x | 31+ = 0.50x
  cycle_multiplier          NUMERIC NOT NULL DEFAULT 1.0,
  diminishing_returns_active BOOLEAN NOT NULL DEFAULT FALSE,

  -- ── Composite scores ──────────────────────────────────────────────────────────
  commitment_score      NUMERIC NOT NULL DEFAULT 0,  -- timing * 0.40 + completion * 0.35 + renewal * 0.25
  group_behavior_score  NUMERIC NOT NULL DEFAULT 0,  -- final group behavior composite (0-1)
  group_trust_band      group_trust_band_type NOT NULL DEFAULT 'unproven',

  -- ── Cold start ────────────────────────────────────────────────────────────────
  is_cold_start              BOOLEAN NOT NULL DEFAULT TRUE,   -- true when groups_joined = 0
  minimum_group_data_reached BOOLEAN NOT NULL DEFAULT FALSE,  -- true when cycles_completed >= 1

  -- ── Audit ─────────────────────────────────────────────────────────────────────
  idempotency_key  TEXT UNIQUE,   -- userId:windowType:date — prevents duplicate computation
  computed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  inputs_snapshot  JSONB,         -- snapshot of key inputs at computation time
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── 3. CONSTRAINTS ────────────────────────────────────────────────────────────

ALTER TABLE group_behavior_metrics
  ADD CONSTRAINT valid_gbm_window
    CHECK (window_end > window_start);

ALTER TABLE group_behavior_metrics
  ADD CONSTRAINT valid_group_behavior_score
    CHECK (group_behavior_score BETWEEN 0 AND 1);

ALTER TABLE group_behavior_metrics
  ADD CONSTRAINT valid_commitment_score
    CHECK (commitment_score BETWEEN 0 AND 1);

ALTER TABLE group_behavior_metrics
  ADD CONSTRAINT valid_timing_score
    CHECK (contribution_timing_score BETWEEN 0 AND 1);

ALTER TABLE group_behavior_metrics
  ADD CONSTRAINT valid_cycle_multiplier
    CHECK (cycle_multiplier > 0 AND cycle_multiplier <= 1.0);

ALTER TABLE group_behavior_metrics
  ADD CONSTRAINT valid_cycle_completion_rate
    CHECK (cycle_completion_rate BETWEEN 0 AND 1);

ALTER TABLE group_behavior_metrics
  ADD CONSTRAINT valid_renewal_rate
    CHECK (renewal_rate BETWEEN 0 AND 1);

ALTER TABLE group_behavior_metrics
  ADD CONSTRAINT valid_early_position_rate
    CHECK (early_position_rate IS NULL OR (early_position_rate BETWEEN 0 AND 1));

-- ── 4. INDEXES ────────────────────────────────────────────────────────────────

-- Primary lookup: one row per (user, window) — enforces idempotent upsert
CREATE UNIQUE INDEX IF NOT EXISTS idx_gbm_unique
  ON group_behavior_metrics (user_id, window_type);

-- User-scoped reads (fetch all windows for a user)
CREATE INDEX IF NOT EXISTS idx_gbm_user
  ON group_behavior_metrics (user_id);

-- Score-based ranking and filtering
CREATE INDEX IF NOT EXISTS idx_gbm_score
  ON group_behavior_metrics (user_id, group_behavior_score);

-- Band-based filtering (trust band queries)
CREATE INDEX IF NOT EXISTS idx_gbm_band
  ON group_behavior_metrics (user_id, group_trust_band);

-- Trust engine reads cycle_multiplier to dampen behavioral score
CREATE INDEX IF NOT EXISTS idx_gbm_cycle_multiplier
  ON group_behavior_metrics (user_id, cycle_multiplier);

-- Cold start filtering for batch pipeline skipping
CREATE INDEX IF NOT EXISTS idx_gbm_cold_start
  ON group_behavior_metrics (is_cold_start, minimum_group_data_reached);

-- Payout-seeking flag monitoring (fraud/risk signal)
CREATE INDEX IF NOT EXISTS idx_gbm_payout_seeking
  ON group_behavior_metrics (payout_seeking_flag)
  WHERE payout_seeking_flag = true;

-- Consistency flag monitoring (behavioral anomaly detection)
CREATE INDEX IF NOT EXISTS idx_gbm_consistency_flag
  ON group_behavior_metrics (consistency_flag)
  WHERE consistency_flag = true;

-- Leadership and organizer queries (social capital)
CREATE INDEX IF NOT EXISTS idx_gbm_leadership
  ON group_behavior_metrics (user_id, leadership_roles_held, groups_organized);

-- ── 5. ROW LEVEL SECURITY ─────────────────────────────────────────────────────
-- Users can read their own records. Only service_role can write.
-- No deletes ever — ledger principle applies to behavioral history too.

ALTER TABLE group_behavior_metrics ENABLE ROW LEVEL SECURITY;

-- Users can see their own group behavior metrics (e.g., app dashboard)
CREATE POLICY gbm_user_read_own ON group_behavior_metrics
  FOR SELECT
  USING (auth.uid() = user_id);

-- Only backend service can insert (batch pipeline + event-driven triggers)
CREATE POLICY gbm_insert_service_only ON group_behavior_metrics
  FOR INSERT
  WITH CHECK (auth.role() = 'service_role');

-- Only backend service can update (recomputation)
CREATE POLICY gbm_update_service_only ON group_behavior_metrics
  FOR UPDATE
  USING (auth.role() = 'service_role');

-- No one can delete group behavior records — behavioral history is immutable
CREATE POLICY gbm_no_delete ON group_behavior_metrics
  FOR DELETE
  USING (false);

-- ── 6. SMOKE TEST ─────────────────────────────────────────────────────────────
-- Verify table, indexes, and RLS are in place after migration runs.

SELECT COUNT(*) AS expected_zero FROM group_behavior_metrics;
SELECT COUNT(*) AS index_count FROM pg_indexes WHERE tablename = 'group_behavior_metrics';
SELECT relrowsecurity AS rls_enabled FROM pg_class WHERE relname = 'group_behavior_metrics';
