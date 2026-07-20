-- Member removal for defaulting (groupMembership.ts's removeDefaultingMember,
-- called both by the manual admin trigger and — once wired — the future
-- automated detection job) changes a user's group standing but had no
-- behavioral signal. Already resolves a free-rider prediction
-- (predictions.ts); this adds the missing signal so the removal itself is
-- observable to Metrics/Trust, not just its prediction-accuracy side effect.
INSERT INTO rule_definitions (
  id, event_type, outcome_status, intent_class, scope, priority, risk_severity,
  effective_from, signal_core, signal_value, apply_context, description, is_active, version
) VALUES (
  'a1b2c3d4-0024-0000-0000-000000000024', 'member_removed', 'failed', NULL, 'group_savings', 8, 'medium',
  now(), 'reliability', -0.35, true, 'Member removed from group for defaulting', true, 1
)
ON CONFLICT (id) DO NOTHING;
