-- rule_definitions rows for admin decisions that change a user's financial
-- identity, compliance, or dispute standing. Run after 20260807 adds the new
-- enum values (separate transaction — new enum values can't be used in the
-- same transaction that creates them).
--
-- Scope notes:
--  - AML: only "cleared" resolutions get a signal (a clear, unambiguous
--    positive fact). "escalated"/"closed" don't represent a proven fact
--    about the user one way or the other, so no signal — see
--    docs/RECOMMENDATIONS.md.
--  - Fraud/risk-flag/dispute "resolved" all signal recovery (positive) —
--    the concern no longer stands against the user. risk_flag_created
--    signals negative — an admin's flag is itself informative even before
--    resolution.
INSERT INTO rule_definitions (
  id, event_type, outcome_status, intent_class, scope, priority, risk_severity,
  effective_from, signal_core, signal_value, apply_context, description, is_active, version
) VALUES
  ('a1b2c3d4-0017-0000-0000-000000000017', 'kyc_approved',        'success', NULL, 'all', 6, 'low',    now(), 'engagement', 0.15,  true, 'KYC approved by admin', true, 1),
  ('a1b2c3d4-0018-0000-0000-000000000018', 'kyc_rejected',        'failed',  NULL, 'all', 6, 'low',    now(), 'engagement', -0.15, true, 'KYC rejected by admin', true, 1),
  ('a1b2c3d4-0019-0000-0000-000000000019', 'aml_case_resolved',   'success', NULL, 'all', 7, 'medium', now(), 'recovery',   0.2,   true, 'AML case cleared by compliance', true, 1),
  ('a1b2c3d4-0020-0000-0000-000000000020', 'fraud_flag_resolved', 'success', NULL, 'all', 7, 'medium', now(), 'recovery',   0.15,  true, 'Fraud flag resolved by admin', true, 1),
  ('a1b2c3d4-0021-0000-0000-000000000021', 'dispute_resolved',    'success', NULL, 'all', 6, 'low',    now(), 'recovery',   0.1,   true, 'Dispute resolved by admin', true, 1),
  ('a1b2c3d4-0022-0000-0000-000000000022', 'risk_flag_created',   'success', NULL, 'all', 7, 'medium', now(), 'stability', -0.15, true, 'Risk flag manually raised by admin', true, 1),
  ('a1b2c3d4-0023-0000-0000-000000000023', 'risk_flag_resolved',  'success', NULL, 'all', 7, 'medium', now(), 'recovery',   0.15,  true, 'Risk flag resolved by admin', true, 1)
ON CONFLICT (id) DO NOTHING;
