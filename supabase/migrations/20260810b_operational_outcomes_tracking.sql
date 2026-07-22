-- Operational Intelligence review, 2026-07-22.
--
-- operational_outcomes (plus its 6 enum types, indexes, updated_at trigger,
-- and RLS policies) already existed live — 53 real rows, actively written to
-- by backend/src/lib/outcomes.ts since it was first built — but had no
-- tracked migration anywhere in this repo. Same "untracked baseline" pattern
-- already documented in docs/INFRASTRUCTURE_ARCHITECTURE.md §5 and closed
-- for Layer 20's tables in migration 20260809. This migration closes it here
-- too: everything below is IF NOT EXISTS / DO-block-guarded / DROP-then-
-- CREATE, safe to run against the already-provisioned live database (no-ops
-- there, including the 'data' value added by 20260810 immediately before
-- this file) and sufficient to stand up a fresh environment identically.
--
-- Tracked verbatim as it actually exists live today — including the extra
-- unconditional 'backend_service_role' policy alongside each of the spec's
-- own '*_service_only' policies (functionally redundant since service_role
-- bypasses RLS regardless; same pattern already found and tracked-not-
-- dropped for Layer 20's three tables) and the spec's own
-- current_setting('request.jwt.claim.role') policy style, which differs
-- stylistically from auth.role() used everywhere else in this codebase but
-- is not touched here — see CLAUDE.md's Operational Intelligence entry for
-- why this is a documented style difference, not a functional gap.

-- ── Enums ────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE outcome_status AS ENUM (
    'success', 'failed', 'pending', 'reversed', 'partially_completed'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TYPE outcome_status ADD VALUE IF NOT EXISTS 'recovered';
ALTER TYPE outcome_status ADD VALUE IF NOT EXISTS 'pending_review';

DO $$ BEGIN
  CREATE TYPE failure_reason AS ENUM (
    'insufficient_funds', 'mfb_timeout', 'mfb_rejected', 'duplicate_transaction',
    'account_frozen', 'daily_limit_exceeded', 'weekly_limit_exceeded',
    'system_error', 'user_cancelled', 'manual_review_rejected'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- 'manual_review_rejected' added 2026-07-22 (migration 20260810c) — none of
-- the original 9 values describe an admin rejecting a held withdrawal.
ALTER TYPE failure_reason ADD VALUE IF NOT EXISTS 'manual_review_rejected';

DO $$ BEGIN
  CREATE TYPE friction_type_enum AS ENUM (
    'retry', 'manual_review', 'extended_recovery', 'provider_switch', 'reversal'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE recovery_type_enum AS ENUM (
    'self_recovered', 'admin_assisted', 'system_reversed', 'emergency_fund',
    'peer_assisted', 'written_off'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE social_resolution_enum AS ENUM (
    'leader_waived', 'peer_covered', 'emergency_fund', 'group_vote'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 'data' added 2026-07-22 (migration 20260810) — real, live gap: every
-- data-bundle purchase's recordOutcome() call had been silently failing on
-- an invalid-enum-value error since the route was built. Included here
-- again (idempotent) so a fresh environment gets it in one place.
DO $$ BEGIN
  CREATE TYPE operation_type_enum AS ENUM (
    'deposit', 'withdrawal', 'transfer', 'contribution', 'payout', 'airtime', 'bill', 'data'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TYPE operation_type_enum ADD VALUE IF NOT EXISTS 'data';

-- ── Table ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS operational_outcomes (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  event_id                UUID REFERENCES events(id),
  transaction_id          UUID REFERENCES transactions(id),
  correlation_id          UUID NOT NULL,

  status                  outcome_status NOT NULL,
  failure_reason          failure_reason,

  total_amount            BIGINT NOT NULL,
  fee_amount              BIGINT DEFAULT 0,
  emergency_fund_amount   BIGINT DEFAULT 0,
  net_amount              BIGINT NOT NULL,

  mfb_reference           TEXT,
  mfb_status              TEXT,

  attempt_number          INT NOT NULL DEFAULT 1,
  max_attempts            INT NOT NULL DEFAULT 3,
  last_attempt_at         TIMESTAMPTZ,
  next_retry_at           TIMESTAMPTZ,
  retry_strategy          TEXT DEFAULT 'exponential_backoff',

  suspense_flagged        BOOLEAN DEFAULT FALSE,
  resolved_at             TIMESTAMPTZ,
  resolved_by             UUID REFERENCES auth.users(id),

  reversed_by_outcome_id  UUID REFERENCES operational_outcomes(id),

  version                 INT NOT NULL DEFAULT 1,
  is_final                BOOLEAN DEFAULT FALSE,

  processed_at            TIMESTAMPTZ,
  created_at              TIMESTAMPTZ DEFAULT NOW(),
  updated_at              TIMESTAMPTZ DEFAULT NOW(),

  metadata                JSONB DEFAULT '{}'::jsonb,

  happy_path              BOOLEAN NOT NULL DEFAULT true,
  friction_type           friction_type_enum,
  recovery_type           recovery_type_enum,
  resolution_hours        DECIMAL(10, 2),
  manual_review_reason    TEXT,
  socially_resolved       BOOLEAN,
  social_resolution_type  social_resolution_enum,
  operation_type          operation_type_enum,
  product                 TEXT CHECK (product IN ('daily_utilities', 'group_savings')),

  CONSTRAINT failure_reason_required_if_failed
    CHECK (status != 'failed' OR failure_reason IS NOT NULL)
);

-- Note: the live failure_reason_required_if_failed CHECK is real and
-- unmodified from the original spec — but no recordOutcome() call site ever
-- sets failure_reason (only the free-text metadata/manual_review_reason
-- fields), so a status='failed' outcome relies on that CHECK never actually
-- firing in practice. See CLAUDE.md's Operational Intelligence entry.

-- ── Indexes ──────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_outcomes_event_id ON operational_outcomes(event_id);
CREATE INDEX IF NOT EXISTS idx_outcomes_transaction_id ON operational_outcomes(transaction_id);
CREATE INDEX IF NOT EXISTS idx_outcomes_correlation_id ON operational_outcomes(correlation_id);
CREATE INDEX IF NOT EXISTS idx_outcomes_status ON operational_outcomes(status);
CREATE INDEX IF NOT EXISTS idx_outcomes_created_at ON operational_outcomes(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outcomes_status_created_at ON operational_outcomes(status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_outcomes_event_attempt ON operational_outcomes(event_id, attempt_number);

CREATE INDEX IF NOT EXISTS idx_oo_happy_path ON operational_outcomes(happy_path);
CREATE INDEX IF NOT EXISTS idx_oo_operation_type ON operational_outcomes(operation_type);
CREATE INDEX IF NOT EXISTS idx_oo_product ON operational_outcomes(product);
CREATE INDEX IF NOT EXISTS idx_oo_friction_type ON operational_outcomes(friction_type);

-- ── updated_at trigger ─────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_operational_outcomes_updated_at ON operational_outcomes;
CREATE TRIGGER trg_operational_outcomes_updated_at
BEFORE UPDATE ON operational_outcomes
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- ── RLS ──────────────────────────────────────────────────────────────────────

ALTER TABLE operational_outcomes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS outcomes_select_service_only ON operational_outcomes;
CREATE POLICY "outcomes_select_service_only"
ON operational_outcomes FOR SELECT
USING (current_setting('request.jwt.claim.role', true) = 'service_role');

DROP POLICY IF EXISTS outcomes_insert_service_only ON operational_outcomes;
CREATE POLICY "outcomes_insert_service_only"
ON operational_outcomes FOR INSERT
WITH CHECK (current_setting('request.jwt.claim.role', true) = 'service_role');

DROP POLICY IF EXISTS outcomes_update_service_only ON operational_outcomes;
CREATE POLICY "outcomes_update_service_only"
ON operational_outcomes FOR UPDATE
USING (current_setting('request.jwt.claim.role', true) = 'service_role');

DROP POLICY IF EXISTS outcomes_no_delete ON operational_outcomes;
CREATE POLICY "outcomes_no_delete"
ON operational_outcomes FOR DELETE
USING (false);

DROP POLICY IF EXISTS backend_service_role ON operational_outcomes;
CREATE POLICY backend_service_role
ON operational_outcomes FOR ALL
TO service_role
USING (true)
WITH CHECK (true);
