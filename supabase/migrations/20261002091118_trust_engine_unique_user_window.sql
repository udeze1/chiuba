-- Group 1 financial-identity test finding (Defect 2, Part A): triggerTrust()
-- (backend/src/lib/trust.ts) intends exactly one row per (user_id,
-- window_type), but the only DB-level uniqueness today is on the unrelated
-- idempotency_key column. Two concurrent first-time computations for the
-- same user can both see "no existing row" and both attempt an INSERT,
-- colliding on idempotency_key instead of being handled as the real
-- (user_id, window_type) conflict they actually are.
--
-- This constraint lets trust.ts replace its select-then-branch with a single
-- atomic `upsert(row, { onConflict: "user_id,window_type" })`.
--
-- Verified safe before writing this migration: a full paginated scan of all
-- 2,286 existing trust_engine rows found zero duplicate (user_id,
-- window_type) pairs, so this ADD CONSTRAINT cannot fail against current data.
--
-- Purely additive — no existing column, index, or frozen Trust logic is
-- touched by this migration.

ALTER TABLE trust_engine
  ADD CONSTRAINT trust_engine_user_id_window_type_key UNIQUE (user_id, window_type);
