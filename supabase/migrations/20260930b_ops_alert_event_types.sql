-- Reconciliation & Treasury Human Alert Path — pre-AI critical-gap Task 1
-- (docs/AI_OPERATIONAL_LAYER_PRE_AI_TASKS.md).
--
-- A critical reconciliation finding currently only reaches console.error +
-- an ingestSystemEvent() call into system_events_aggregated (Layer 20) —
-- confirmed by direct code read that nothing downstream of that ever
-- reaches a human. Treasury's stressed/critical liquidity branch is a
-- strictly worse gap: confirmed zero ingestSystemEvent() call there at all.
--
-- This adds 2 new raw event_type values (consumed by the existing
-- events -> notificationEventMapping.ts -> Decision Engine -> notification
-- pipeline, the same real infrastructure every other notification in this
-- codebase already uses — no second notification system) and 1 new
-- notification_category_type value ("system_alerts") for the new Ops/Admin
-- recipient class these two events introduce — genuinely distinct from
-- every existing category, which are all personal-finance categories about
-- the recipient's OWN account, not platform-operational alerts.
--
-- Same pattern, same safety, as the existing precedent migration
-- (20260713_add_admin_trust_support_event_types.sql) — purely additive,
-- existing enum values and all existing rows untouched.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'reconciliation_critical_finding';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'treasury_liquidity_critical';
ALTER TYPE notification_category_type ADD VALUE IF NOT EXISTS 'system_alerts';
