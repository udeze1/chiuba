-- Real, pre-existing bug found as a side effect of the Layer 16 review's
-- signal-wiring verification, unrelated to Layer 16 itself but confirmed
-- live and fixed under the same "fix a real bug in frozen work" policy
-- (CLAUDE.md §17): RULES.DEPOSIT_FAILED and RULES.TRANSFER_FAILED (added in
-- the Transfers & Payments Intelligence Layer coverage audit) were never
-- given matching rule_definitions rows. behavioral_signals.rule_id has a
-- real FK constraint, so every emitSignal() call using either id — 3 real
-- call sites: wallet.ts's /wallet/deposit and /wallet/transfer failure
-- branches, webhooks.ts's async deposit-failure branch — has been failing
-- on a foreign-key violation since that pass shipped. All 3 call sites
-- already .catch() the error (consistent with this codebase's "never let a
-- signal failure break the user-facing response" rule), so the failure was
-- completely silent: every failed deposit/transfer since then produced zero
-- rows in behavioral_signals despite the code looking correctly wired.
INSERT INTO rule_definitions (
  id, event_type, outcome_status, intent_class, scope, priority, risk_severity,
  effective_from, signal_core, signal_value, apply_context, description, is_active, version
) VALUES
  ('a1b2c3d4-0010-0000-0000-000000000010', 'transfer_failed', 'failed', NULL, 'all', 8, 'medium', now(), 'stability',  -0.2, true, 'Deposit failed (provider rejection)', true, 1),
  ('a1b2c3d4-0011-0000-0000-000000000011', 'transfer_failed', 'failed', NULL, 'all', 8, 'medium', now(), 'engagement', -0.2, true, 'Wallet transfer failed (ledger-level failure)', true, 1)
ON CONFLICT (id) DO NOTHING;
