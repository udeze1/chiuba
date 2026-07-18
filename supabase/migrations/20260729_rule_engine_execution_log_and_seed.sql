-- Rule Engine hardening — makes rule_execution_log actually writable, and
-- seeds real rows for the enforcement rules that have existed as hardcoded
-- UUIDs in backend/src/lib/rules.ts (ENFORCEMENT_RULES) since that file was
-- written, but were never seeded into rule_definitions. Confirmed live before
-- this migration: rule_execution_log had 0 rows ever, and even a corrected
-- caller passing a real event_id would still fail — rule_id has a hard FK to
-- rule_definitions.id, and none of these 11 UUIDs existed there.
--
-- 1. event_id was NOT NULL with an FK to events(id). enforceRules() runs as
--    a pre-flight gate, before any transaction or event exists — there is no
--    real event to reference at a block's point in the flow. Loosening this
--    to nullable (not removing the FK, not restructuring anything) lets a
--    block be logged for what it actually is: a decision made before any
--    event existed, not one describing an event that already happened.
--
-- 2. Seeds rule_definitions with the 11 ENFORCEMENT_RULES UUIDs.
--    rule_definitions' schema (event_type, outcome_status, signal_core,
--    signal_value NOT NULL) was built for signal-scoring rules
--    (signals.ts), not compliance gates — there's a real shape mismatch.
--    Rather than force a fake signal reading, these rows use
--    signal_core='compliance_gate' and signal_value=0 specifically so they
--    are never mistaken for a real behavioral-signal rule when queried
--    alongside the other 9 seeded rows. event_type/outcome_status are set
--    to the closest real, already-defined enum values for each rule's
--    domain — labeled honestly in `description`, not implying the rule
--    fires in response to that event.

ALTER TABLE rule_execution_log ALTER COLUMN event_id DROP NOT NULL;

INSERT INTO rule_definitions (id, event_type, outcome_status, scope, priority, risk_severity, min_kyc_tier, max_transaction_limit, signal_core, signal_value, description, is_active)
VALUES
  ('b1c2d3e4-0001-0000-0000-000000000001', 'transfer_completed', 'failed', 'all', 1, 'high', '1', 50000, 'compliance_gate', 0, 'CBN Tier 1 daily outflow limit (₦50,000) — pre-flight gate, not a post-event rule', true),
  ('b1c2d3e4-0002-0000-0000-000000000002', 'transfer_completed', 'failed', 'all', 1, 'high', '2', 200000, 'compliance_gate', 0, 'CBN Tier 2 daily outflow limit (₦200,000) — pre-flight gate, not a post-event rule', true),
  ('b1c2d3e4-0003-0000-0000-000000000003', 'transfer_completed', 'failed', 'all', 1, 'high', '3', 5000000, 'compliance_gate', 0, 'CBN Tier 3 daily outflow limit (₦5,000,000) — pre-flight gate, not a post-event rule', true),
  ('b1c2d3e4-0004-0000-0000-000000000004', 'transfer_completed', 'failed', 'all', 1, 'high', '1', 300000, 'compliance_gate', 0, 'CBN Tier 1 maximum wallet balance (₦300,000) — pre-flight gate on deposits', true),
  ('b1c2d3e4-0005-0000-0000-000000000005', 'transfer_completed', 'failed', 'all', 1, 'high', '2', 500000, 'compliance_gate', 0, 'CBN Tier 2 maximum wallet balance (₦500,000) — pre-flight gate on deposits', true),
  ('b1c2d3e4-0006-0000-0000-000000000006', 'group_created', 'failed', 'group_savings', 5, 'medium', NULL, NULL, 'compliance_gate', 0, 'Trust score below 0.4 (Known band) — blocks group creation', true),
  ('b1c2d3e4-0007-0000-0000-000000000007', 'group_activated', 'failed', 'group_savings', 5, 'high', NULL, NULL, 'compliance_gate', 0, 'Group composition/health check failed — blocks activation', true),
  ('b1c2d3e4-0008-0000-0000-000000000008', 'payout_completed', 'failed', 'group_savings', 5, 'medium', NULL, NULL, 'compliance_gate', 0, 'Trust score below 0.4 (Trusted band) — blocks early payout', true),
  ('b1c2d3e4-0009-0000-0000-000000000009', 'group_activated', 'failed', 'group_savings', 5, 'high', NULL, NULL, 'compliance_gate', 0, 'Group composition thresholds not met — blocks activation', true),
  ('b1c2d3e4-0010-0000-0000-000000000010', 'group_joined', 'failed', 'group_savings', 5, 'high', NULL, NULL, 'compliance_gate', 0, 'KYC tier daily limit does not support this group''s contribution amount — blocks join', true),
  ('b1c2d3e4-0011-0000-0000-000000000011', 'transfer_completed', 'failed', 'all', 1, 'critical', NULL, NULL, 'compliance_gate', 0, 'AML risk_state=restricted — blocks every restricted action platform-wide', true)
ON CONFLICT (id) DO NOTHING;
