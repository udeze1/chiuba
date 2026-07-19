-- Transfers & Payments production build — configurable fee engine.
-- No hardcoded pricing: this table is the single source an admin edits to
-- change fee behavior without a code change. calculateFee() (backend/src/
-- lib/fees.ts) is the only place that reads it — same "single decision
-- layer" shape as rules.ts for allow/block decisions.
--
-- CHiUBA-to-CHiUBA transfers never look up a rule at all (hardcoded free at
-- the call site, per explicit product instruction) — applies_to is scoped to
-- movements that can legitimately carry a fee.

CREATE TABLE fee_rules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  applies_to   text NOT NULL,              -- e.g. 'external_transfer' — extensible, not an enum, so a new movement type never needs a migration to become fee-configurable
  fee_type     text NOT NULL CHECK (fee_type IN ('flat', 'tiered', 'percentage')),
  config       jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active    boolean NOT NULL DEFAULT true,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- At most one active rule per applies_to at a time — calculateFee() picks
-- the single active rule deterministically; two active rules for the same
-- movement type would make "which fee applies" ambiguous.
CREATE UNIQUE INDEX fee_rules_one_active_per_type
  ON fee_rules (applies_to)
  WHERE is_active = true;

ALTER TABLE fee_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON fee_rules
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');
