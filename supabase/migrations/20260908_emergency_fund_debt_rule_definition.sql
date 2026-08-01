-- Emergency Fund Debt Attribution & Recovery — schema (5/6).
--
-- Seeds rule_definitions rows for two new ENFORCEMENT_RULES ids
-- (backend/src/lib/rules.ts). rule_execution_log.rule_id has a hard FK to
-- rule_definitions.id (20260729_rule_engine_execution_log_and_seed.sql) —
-- without this, every logBlock()/flag call using these ids would 500.
-- Same signal_core='compliance_gate'/signal_value=0 convention as every
-- other non-signal-scoring rule seeded so far (these are compliance/
-- eligibility gates, not behavioral-signal rules).
--
-- b1c2d3e4-0018: EMERGENCY_FUND_DEBT_BLOCK — blocks group_create/group_join/
-- group_lead_transfer while the user has outstanding Emergency Fund debt in
-- any group. event_type='group_joined' picked as the single representative
-- value (same approach CBN_GROUP_JOIN_TIER took) even though this one rule
-- id is shared across three different call sites.
--
-- b1c2d3e4-0019: EF_RELIANCE_FLAG — same shape as FREE_RIDER_FLAG
-- (20260718c_free_rider_rule_seed.sql): flag + notify the leader only, never
-- an automatic block, for a user with repeated (>=3 lifetime) Emergency Fund
-- debt events.

INSERT INTO rule_definitions (id, event_type, outcome_status, scope, priority, risk_severity, min_kyc_tier, max_transaction_limit, signal_core, signal_value, description, is_active)
VALUES
  ('b1c2d3e4-0018-0000-0000-000000000018', 'group_joined', 'failed', 'group_savings', 5, 'medium', NULL, NULL, 'compliance_gate', 0, 'Outstanding Emergency Fund debt in another group — blocks group creation, joining, and becoming a leader until settled', true),
  ('b1c2d3e4-0019-0000-0000-000000000019', 'group_health_degraded', 'failed', 'group_savings', 5, 'medium', NULL, NULL, 'compliance_gate', 0, 'Repeated Emergency Fund reliance (3+ lifetime debt events) — flags member and notifies group leader, never auto-blocks', true)
ON CONFLICT (id) DO NOTHING;
