-- Notification Roadmap Phase 1.1 — MM-13 (utility payment pending review).
-- Same shape as 20260731d/20260731e (withdrawal manual review): a
-- rule_definitions row (rule_execution_log.rule_id has a real FK to it) plus
-- a risk_policies row evaluateRiskPolicy() reads. Named 20260731f to sit
-- alongside the other Transfers & Payments production-build migrations this
-- extends, rather than dated today — it's the same rule family, not new work
-- unrelated to that pass.
--
-- ₦100,000 is a tunable default, not a fixed product commitment — utility
-- amounts run far smaller than withdrawals (airtime caps at ₦50k; data/bills
-- vary), so a much lower absolute threshold than withdrawal's ₦1,000,000
-- still meaningfully catches an unusual utility payment. Adjust via the
-- risk_policies row directly; no code change needed either way.

INSERT INTO rule_definitions (id, event_type, outcome_status, scope, priority, risk_severity, min_kyc_tier, max_transaction_limit, signal_core, signal_value, description, is_active)
VALUES
  ('b1c2d3e4-0017-0000-0000-000000000017', 'utility_manual_review_required', 'pending_review', 'all', 5, 'high', NULL, 100000, 'compliance_gate', 0, 'Utility payment above threshold or from an elevated-risk account — held for manual review, never a hard block', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO risk_policies (name, policy_type, config, is_active)
SELECT 'Utility manual review — default', 'utility_manual_review', '{"amountThreshold": 100000, "requireOnRiskStates": ["watch", "review"]}'::jsonb, true
WHERE NOT EXISTS (
  SELECT 1 FROM risk_policies WHERE policy_type = 'utility_manual_review' AND is_active = true
);
