-- Transfers & Payments production build — configurable risk policy engine.
-- Replaces a hardcoded manual-review threshold with admin-editable data,
-- same "single decision layer reads configuration, not a code constant"
-- shape as fee_rules/calculateFee. evaluateRiskPolicy() (backend/src/lib/
-- riskPolicy.ts) is the only place that reads this table; enforceRules()
-- (rules.ts) is the only caller — the Risk/Fraud engine stays the sole
-- allow/block/flag authority, this table is data it reads, not a second
-- decision-maker.
--
-- config is intentionally not amount-only: minTrustScore, minAccountAgeDays,
-- requireOnRiskStates, and deviceRiskThreshold are all valid keys today (see
-- RiskPolicyConfig), even though only amountThreshold has a live signal
-- wired into enforceRules() yet. When the Trust Engine (trust score, account
-- age, transaction history, behavioral signals, device risk) gets folded in,
-- it's new fields in this same config + new context fields passed to
-- evaluateRiskPolicy() — not a new table or a new decision path.

CREATE TABLE risk_policies (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  policy_type  text NOT NULL,              -- e.g. 'withdrawal_manual_review' — extensible, not an enum
  config       jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active    boolean NOT NULL DEFAULT true,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- At most one active policy per policy_type — same rationale as
-- fee_rules_one_active_per_type: two active policies for the same type would
-- make "which policy applies" ambiguous.
CREATE UNIQUE INDEX risk_policies_one_active_per_type
  ON risk_policies (policy_type)
  WHERE is_active = true;

ALTER TABLE risk_policies ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON risk_policies
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- Seed the initial withdrawal manual-review policy — the ₦1,000,000
-- default now lives here as admin-editable data, not a code constant.
INSERT INTO risk_policies (name, policy_type, config, is_active)
VALUES (
  'Withdrawal manual review — default',
  'withdrawal_manual_review',
  '{"amountThreshold": 1000000, "requireOnRiskStates": ["watch", "review"]}'::jsonb,
  true
);
