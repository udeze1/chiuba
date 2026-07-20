-- Layer 16 review — admin freeze/unfreeze/dissolve actions emit events (for
-- notifications) and log admin_actions (for audit) but never emitted a
-- signal, so these real, significant events about a user were invisible to
-- the Trust/Behavioral Intelligence pipeline — exactly the gap the review's
-- "Freeze User → ... → Trust → ..." example flow was designed to surface.
-- event_type values already exist in the shared enum (used by the
-- notification registry); this just adds the rule_definitions rows
-- behavioral_signals.rule_id requires (real FK constraint).

INSERT INTO rule_definitions (
  id, event_type, outcome_status, intent_class, scope, priority, risk_severity,
  effective_from, signal_core, signal_value, apply_context, description, is_active, version
) VALUES
  ('a1b2c3d4-0012-0000-0000-000000000012', 'account_frozen',   'success', NULL, 'all',           8, 'medium', now(), 'stability', -0.3,  true, 'Account frozen by admin', true, 1),
  ('a1b2c3d4-0013-0000-0000-000000000013', 'account_unfrozen', 'success', NULL, 'all',           8, 'low',    now(), 'stability',  0.15, true, 'Account unfrozen by admin', true, 1),
  ('a1b2c3d4-0014-0000-0000-000000000014', 'group_frozen',     'success', NULL, 'group_savings',  8, 'medium', now(), 'stability', -0.2,  true, 'Group frozen by admin', true, 1),
  ('a1b2c3d4-0015-0000-0000-000000000015', 'group_unfrozen',   'success', NULL, 'group_savings',  8, 'low',    now(), 'stability',  0.1,  true, 'Group unfrozen by admin', true, 1),
  ('a1b2c3d4-0016-0000-0000-000000000016', 'group_dissolved',  'success', NULL, 'group_savings',  8, 'medium', now(), 'stability', -0.15, true, 'Group dissolved by admin', true, 1)
ON CONFLICT (id) DO NOTHING;
