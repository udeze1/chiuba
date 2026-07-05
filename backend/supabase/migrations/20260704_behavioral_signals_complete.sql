-- ============================================================
-- BEHAVIORAL SIGNALS — COMPLETE ARCHITECTURE SQL
-- Run this in Supabase SQL Editor (service_role / SQL Editor tab)
-- ============================================================

-- ── SECTION 1: RULE DEFINITIONS SEED ────────────────────────
-- These UUIDs are hard-coded in backend/src/lib/signals.ts (RULES constant).
-- They must exist before any emitSignal() INSERT or the FK constraint fails.
-- Idempotent: ON CONFLICT DO NOTHING — safe to re-run.

INSERT INTO rule_definitions (
  id,
  event_type,
  outcome_status,
  signal_core,
  signal_value,
  scope,
  risk_severity,
  intent_class,
  is_active,
  description
) VALUES
  -- 0001 · CONTRIBUTION_SUCCESS
  (
    'a1b2c3d4-0001-0000-0000-000000000001',
    'contribution_completed',
    'success',
    'reliability',
    1.0,
    'group_savings',
    'low',
    'genuine_attempt',
    true,
    'User made a successful on-time contribution to a group savings cycle'
  ),
  -- 0002 · PAYOUT_COMPLETED
  (
    'a1b2c3d4-0002-0000-0000-000000000002',
    'payout_completed',
    'success',
    'consistency',
    0.5,
    'group_savings',
    'low',
    'genuine_attempt',
    true,
    'User received a group savings payout — confirms active cycle participation'
  ),
  -- 0003 · TRANSFER_COMPLETED
  (
    'a1b2c3d4-0003-0000-0000-000000000003',
    'transfer_completed',
    'success',
    'engagement',
    0.3,
    'daily_utilities',
    'low',
    'genuine_attempt',
    true,
    'User completed a peer-to-peer wallet transfer'
  ),
  -- 0004 · DEPOSIT_SUCCESS
  (
    'a1b2c3d4-0004-0000-0000-000000000004',
    'transfer_completed',
    'success',
    'stability',
    0.3,
    'daily_utilities',
    'low',
    'genuine_attempt',
    true,
    'User deposited funds into their CHiUBA wallet — positive liquidity signal'
  ),
  -- 0005 · WITHDRAWAL_SUCCESS
  (
    'a1b2c3d4-0005-0000-0000-000000000005',
    'withdrawal_completed',
    'success',
    'engagement',
    0.2,
    'daily_utilities',
    'low',
    'genuine_attempt',
    true,
    'User successfully withdrew funds from their wallet'
  ),
  -- 0006 · AIRTIME_PURCHASE
  (
    'a1b2c3d4-0006-0000-0000-000000000006',
    'utility_confirmed',
    'success',
    'engagement',
    0.2,
    'daily_utilities',
    'low',
    'genuine_attempt',
    true,
    'User purchased airtime — regular utility engagement signal'
  ),
  -- 0007 · BILL_PAYMENT
  (
    'a1b2c3d4-0007-0000-0000-000000000007',
    'utility_confirmed',
    'success',
    'stability',
    0.4,
    'daily_utilities',
    'low',
    'genuine_attempt',
    true,
    'User paid a utility bill — stronger stability signal than airtime'
  ),
  -- 0008 · WITHDRAWAL_REVERSED
  (
    'a1b2c3d4-0008-0000-0000-000000000008',
    'withdrawal_reversed',
    'reversed',
    'recovery',
    0.0,
    'daily_utilities',
    'medium',
    'external_failure',
    true,
    'Withdrawal was reversed — negative reliability signal; reserved for future emitSignal integration'
  ),
  -- 0009 · DATA_PURCHASE
  (
    'a1b2c3d4-0009-0000-0000-000000000009',
    'utility_confirmed',
    'success',
    'engagement',
    0.2,
    'daily_utilities',
    'low',
    'genuine_attempt',
    true,
    'User purchased mobile data — regular utility engagement signal'
  )
ON CONFLICT (id) DO NOTHING;


-- ── SECTION 2: INDEXES ────────────────────────────────────────
-- All 9 indexes from the approved schema.
-- CREATE INDEX IF NOT EXISTS — idempotent, safe to re-run.

-- 1. Primary lookup: signals by user, newest first
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_user_created
  ON behavioral_signals (user_id, created_at DESC);

-- 2. Signal core filter (saturation count query + FI reads)
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_user_core
  ON behavioral_signals (user_id, signal_core, created_at DESC);

-- 3. Saturation daily count — scoped to today's signals by user+core
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_saturation
  ON behavioral_signals (user_id, signal_core, created_at DESC)
  WHERE saturation_applied = true;

-- 4. Decay pipeline — rows not yet fully decayed
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_decay
  ON behavioral_signals (created_at, signal_weight)
  WHERE signal_weight > 0.2;

-- 5. Enrichment pipeline — rows with NULL enrichment fields
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_enrichment
  ON behavioral_signals (user_id, created_at DESC)
  WHERE free_rider_score IS NULL;

-- 6. Group-scoped signals (group analytics + trust engine)
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_group
  ON behavioral_signals (group_id, user_id, created_at DESC)
  WHERE group_id IS NOT NULL;

-- 7. Signal direction filter (positive/negative/neutral splits in metrics)
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_direction
  ON behavioral_signals (user_id, signal_direction, created_at DESC);

-- 8. Idempotency key dedup (prevents double-emit on retries)
CREATE UNIQUE INDEX IF NOT EXISTS idx_behavioral_signals_idempotency
  ON behavioral_signals (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 9. Rule FK + event type (rule engine analytics)
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_rule
  ON behavioral_signals (rule_id, event_type, created_at DESC);


-- ── SECTION 3: RLS VERIFICATION ──────────────────────────────
-- Confirm the 4 expected policies exist. Run this SELECT and compare output.
-- Expected rows: signals_select_service_only, signals_insert_service_only,
--                signals_no_update, signals_no_delete

SELECT
  policyname  AS policy_name,
  cmd         AS command,
  permissive  AS is_permissive
FROM pg_policies
WHERE tablename = 'behavioral_signals'
ORDER BY cmd;


-- ── SECTION 4: RLS POLICY REPAIR (run only if Section 3 shows missing policies)
-- Uncomment and run only the missing ones.

-- -- Re-enable RLS if somehow disabled:
-- ALTER TABLE behavioral_signals ENABLE ROW LEVEL SECURITY;

-- -- SELECT — service_role only
-- CREATE POLICY "signals_select_service_only"
--   ON behavioral_signals FOR SELECT
--   USING (auth.role() = 'service_role');

-- -- INSERT — service_role only
-- CREATE POLICY "signals_insert_service_only"
--   ON behavioral_signals FOR INSERT
--   WITH CHECK (auth.role() = 'service_role');

-- -- UPDATE — blocked for all (service_role bypasses this via BYPASSRLS)
-- CREATE POLICY "signals_no_update"
--   ON behavioral_signals FOR UPDATE
--   USING (false);

-- -- DELETE — blocked for all (ledger immutability)
-- CREATE POLICY "signals_no_delete"
--   ON behavioral_signals FOR DELETE
--   USING (false);


-- ── SECTION 5: SMOKE TEST ─────────────────────────────────────
-- After seeding, verify the rules are present and indexes exist.

-- Rule count (expect 9):
SELECT COUNT(*) AS rule_count
FROM rule_definitions
WHERE id IN (
  'a1b2c3d4-0001-0000-0000-000000000001',
  'a1b2c3d4-0002-0000-0000-000000000002',
  'a1b2c3d4-0003-0000-0000-000000000003',
  'a1b2c3d4-0004-0000-0000-000000000004',
  'a1b2c3d4-0005-0000-0000-000000000005',
  'a1b2c3d4-0006-0000-0000-000000000006',
  'a1b2c3d4-0007-0000-0000-000000000007',
  'a1b2c3d4-0008-0000-0000-000000000008',
  'a1b2c3d4-0009-0000-0000-000000000009'
);

-- Index count (expect 9):
SELECT COUNT(*) AS index_count
FROM pg_indexes
WHERE tablename = 'behavioral_signals';

-- RLS enabled (expect: true):
SELECT relrowsecurity AS rls_enabled
FROM pg_class
WHERE relname = 'behavioral_signals';
