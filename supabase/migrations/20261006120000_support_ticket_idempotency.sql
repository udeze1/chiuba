-- Support ticket duplicate-submission protection that holds across any number of
-- backend instances. The in-memory guard in routes/support.ts is only a fast
-- first layer; this unique index is the actual guarantee: two requests carrying
-- the same (user_id, idempotency_key) can never both insert, no matter which
-- server handled them or how close together they arrived.
--
-- Nullable so every pre-existing ticket stays valid untouched (Postgres treats
-- NULLs as distinct, and the partial index ignores them anyway).
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS support_tickets_user_idempotency_key_uniq
  ON support_tickets (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
