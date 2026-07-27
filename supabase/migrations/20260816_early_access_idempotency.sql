-- Payout System item 6 — Early Payout Protection: the same idempotency
-- pattern real payout/contribution routes already use (findIdempotentReplay
-- / insertIdempotentTransaction against transactions.idempotency_key),
-- applied to group_early_access_requests, which isn't a transactions row.
-- Nullable + unique so a request without a key behaves exactly as before
-- (the existing (group_id, cycle_number, member_id) unique constraint is
-- the real duplicate-purchase guard either way) — this is specifically for
-- safely replaying an identical retried request instead of erroring on it.

ALTER TABLE group_early_access_requests
  ADD COLUMN idempotency_key text UNIQUE;
