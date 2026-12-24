-- KYC Stage 4 follow-up: seed the missing rule_definitions row for ENFORCEMENT_RULES.LIVENESS_VERIFICATION_REQUIRED (b1c2d3e4-0020), which the Stage 4 verified-identity gate also uses.
-- rule_execution_log.rule_id has a hard foreign key to rule_definitions.id, so a block under this rule id enforced correctly but its log row was refused (the error was only printed). Same convention as the
-- other compliance gates (signal_core compliance_gate, signal_value 0, event_type transfer_completed / failed / all): signal-neutral, never read as a signal rule (see signals.ts). Additive; ON CONFLICT DO NOTHING.
-- NOT covered (separate finding, frozen group-savings rules, needs approval): b1c2d3e4-0014, -0015, -0016 are also absent on Chiuba-dev.
-- Rollback: 20261203160000_liveness_rule_definition_seed.down.sql
BEGIN;
INSERT INTO public.rule_definitions (id, event_type, outcome_status, scope, priority, risk_severity, min_kyc_tier, max_transaction_limit, signal_core, signal_value, description, is_active)
VALUES ('b1c2d3e4-0020-0000-0000-000000000020', 'transfer_completed', 'failed', 'all', 5, 'high', NULL, NULL, 'compliance_gate', 0, 'Identity verification (BVN/NIN and selfie) required before money can move - blocks every restricted money action until a verified-identity decision is recorded', true)
ON CONFLICT (id) DO NOTHING;
COMMIT;
