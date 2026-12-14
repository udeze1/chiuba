-- KYC Stage 4 follow-up (founder-approved 2026-12-01): seed the three missing rule_definitions rows for ENFORCEMENT_RULES GROUP_CONTRIBUTION_CEILING (0014), MAX_ACTIVE_GROUPS_EXCEEDED (0015) and MAX_GROUPS_LED_EXCEEDED (0016).
-- DEFINITIONS ONLY. The enforcement lives in backend/src/lib/rules.ts and decisionSnapshots.ts and is NOT changed: no source file reads rule_definitions at runtime (rule ids are fixed constants). What was missing is the
-- referenced row: rule_execution_log, rule_appeals and behavioral_signals have a foreign key to rule_definitions.id, so every block under these rules enforced correctly but its log row (and any appeal) was refused.
-- Same compliance-gate convention as the other gates (signal_core 'compliance_gate', signal_value 0: signal-neutral). event_type / outcome_status follow the sibling group rules (0006 group_created, 0018 group_joined, all failed / group_savings).
-- Additive; ON CONFLICT DO NOTHING (re-runnable). Rollback: 20261203170000_group_rule_definitions_seed.down.sql (refuses while any log, appeal or signal row references a rule).
BEGIN;
INSERT INTO public.rule_definitions (id, event_type, outcome_status, scope, priority, risk_severity, min_kyc_tier, max_transaction_limit, signal_core, signal_value, description, is_active)
VALUES
  ('b1c2d3e4-0014-0000-0000-000000000014', 'group_created', 'failed', 'group_savings', 5, 'medium', NULL, NULL, 'compliance_gate', 0, 'Proposed per-cycle contribution exceeds the member trust-band ceiling - blocks group creation or leader transfer at that amount', true),
  ('b1c2d3e4-0015-0000-0000-000000000015', 'group_joined',  'failed', 'group_savings', 5, 'low',    NULL, NULL, 'compliance_gate', 0, 'Active group membership limit reached - blocks joining or creating another group', true),
  ('b1c2d3e4-0016-0000-0000-000000000016', 'group_created', 'failed', 'group_savings', 5, 'low',    NULL, NULL, 'compliance_gate', 0, 'Groups-led limit reached - blocks creating or taking over leadership of another group', true)
ON CONFLICT (id) DO NOTHING;
COMMIT;
