-- Adds 9 event_type enum values for real triggers that already run in
-- production but have never had a corresponding audit-trail event, wiring
-- the 11 "Type 3" notification events flagged in docs/WHAT_NOT_DONE_YET.md:
--   group_frozen / group_unfrozen           — admin.ts group freeze/unfreeze
--   account_frozen / account_unfrozen       — admin.ts user freeze/unfreeze
--   fraud_flag_resolved                     — admin.ts fraud flag resolution
--   trust_band_changed / trust_score_declining — trust.ts's daily computation
--   support_ticket_created / support_ticket_replied /
--   support_ticket_status_updated / support_ticket_resolved — support.ts
-- Purely additive — existing enum values and all existing rows are untouched.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_frozen';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_unfrozen';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'account_frozen';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'account_unfrozen';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'fraud_flag_resolved';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'trust_band_changed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'trust_score_declining';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'support_ticket_created';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'support_ticket_replied';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'support_ticket_status_updated';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'support_ticket_resolved';
