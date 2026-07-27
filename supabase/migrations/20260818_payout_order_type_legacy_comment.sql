-- groups.payout_order_type is now a legacy compatibility field only.
-- Payout System item 3 removed manual order as a real behavior: every
-- group's schedule (including any pre-existing group still labeled
-- 'manual') comes from the same backend ranking, and no runtime code path
-- branches on this column's value anymore. It is kept — not dropped —
-- purely because one frontend screen (GroupDetailsScreen.tsx, via GET
-- /:groupId/public-preview) still displays it. Purely additive/inert:
-- documentation only, no behavior or data change.
COMMENT ON COLUMN groups.payout_order_type IS
  'Legacy compatibility field. No longer read by any runtime payout decision (Payout System item 3, 2026-07). Kept only because GroupDetailsScreen.tsx still displays it via GET /:groupId/public-preview. Safe to drop in a future migration once that display is removed or updated.';
