-- ── Platform Contribution Fee — seed fee_rules row ───────────────────────────
-- Phase 1 of the payments-hardening pass (2026-08-04, explicitly authorized).
--
-- The Fee Engine (backend/src/lib/fees.ts, frozen with the Transfers &
-- Payments build) is the single place fee amounts are decided; this is pure
-- configuration DATA for it, not new fee logic. /groups/contribute now calls
-- calculateFee('contribution', amount) exactly the way /wallet/withdraw
-- already calls calculateFee('external_transfer', amount).
--
-- Flat ₦100 per contribution, per explicit product direction. Changeable or
-- deactivatable at any time via the existing /admin/fees endpoints — never a
-- deploy. Deactivating it returns /groups/contribute to charging no fee.
--
-- Idempotent: the fee_rules_one_active_per_type partial unique index only
-- permits one active 'contribution' rule; WHERE NOT EXISTS makes a re-run a
-- no-op instead of a unique-violation error.

INSERT INTO fee_rules (name, applies_to, fee_type, config, is_active, created_by)
SELECT
  'Group contribution platform fee',
  'contribution',
  'flat',
  '{"amount": 100}'::jsonb,
  true,
  NULL
WHERE NOT EXISTS (
  SELECT 1 FROM fee_rules WHERE applies_to = 'contribution' AND is_active = true
);
