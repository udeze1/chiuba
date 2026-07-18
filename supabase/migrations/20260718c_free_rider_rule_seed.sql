-- Seeds the rule_definitions row for the free-rider enforcement loop (Group
-- Savings production-readiness pass). Closes the loop between signals
-- already computed nightly (behavioral_signals.free_rider_score,
-- group_behavior_metrics.payout_seeking_flag — both real, both idle since
-- they were written) and a real, conservative action: flag + notify the
-- group leader, never an automatic payout block. Same
-- signal_core='compliance_gate' / signal_value=0 convention as the 11 rows
-- in 20260729_rule_engine_execution_log_and_seed.sql, for the same reason:
-- this isn't a signal-scoring rule, it's a compliance/behavioral gate, and
-- rule_definitions' schema was built for the former.
INSERT INTO rule_definitions (id, event_type, outcome_status, scope, priority, risk_severity, min_kyc_tier, max_transaction_limit, signal_core, signal_value, description, is_active)
VALUES
  ('b1c2d3e4-0012-0000-0000-000000000012', 'group_health_degraded', 'failed', 'group_savings', 5, 'medium', NULL, NULL, 'compliance_gate', 0, 'Free-rider score above threshold — flags member and notifies group leader, never auto-blocks a payout', true)
ON CONFLICT (id) DO NOTHING;
