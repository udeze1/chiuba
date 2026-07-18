-- Follow-up to 20260718_group_savings_production_foundation.sql — GS-27
-- (payout turn approaching) needs its own event type. Reusing
-- payout_requested (which already means "the leader just triggered a real
-- payout") for a reminder would corrupt that event's meaning — caught during
-- implementation before it shipped.
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'payout_turn_approaching';
