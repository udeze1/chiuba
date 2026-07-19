-- Transfers & Payments production build — MM-08 (withdrawal pending manual
-- review). Same signal_core='compliance_gate' / signal_value=0 convention as
-- the free-rider rule (20260718c) — this is a compliance/behavioral gate,
-- not a signal-scoring rule. Held rather than auto-approved: a large-value
-- withdrawal, or any withdrawal from an account already carrying an elevated
-- (but not fully restricted) risk_state.
INSERT INTO rule_definitions (id, event_type, outcome_status, scope, priority, risk_severity, min_kyc_tier, max_transaction_limit, signal_core, signal_value, description, is_active)
VALUES
  ('b1c2d3e4-0013-0000-0000-000000000013', 'withdrawal_manual_review_required', 'pending_review', 'wallet', 5, 'high', NULL, 1000000, 'compliance_gate', 0, 'Withdrawal above threshold or from an elevated-risk account — held for manual review, never a hard block', true)
ON CONFLICT (id) DO NOTHING;
