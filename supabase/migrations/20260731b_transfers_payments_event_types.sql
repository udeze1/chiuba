-- Transfers & Payments production build — new canonical event_type enum
-- values needed to close real notification gaps that were flagged but never
-- had anywhere to emit to (WHAT_NOT_DONE_YET.md: MM-08, MM-15, MM-16, MM-22,
-- MM-28). MM-02 (deposit failed) and MM-05 (transfer failed) reuse the
-- existing transfer_failed value with a payload.type discriminator — the
-- same "one raw type, multiple payload.type variants" pattern already used
-- for transfer_completed (deposit/sent/received) — so no new value needed
-- for those two.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'first_transfer_completed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'withdrawal_manual_review_required';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'large_deposit_received';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'first_transaction_completed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'stuck_pending_transaction';
