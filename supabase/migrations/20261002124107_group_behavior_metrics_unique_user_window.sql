-- Confirmed concurrency defect (see docs/archive/BACKEND_REVIEW_GROUP1_INTELLIGENCE_LAYER_RELIABILITY.md §4.2):
-- groupBehavior.ts's write to group_behavior_metrics used the exact same
-- select-then-branch pattern trust_engine had before its fix -- a
-- day-granular idempotency_key with its own standalone UNIQUE constraint,
-- and no real DB-level constraint on the intended natural key
-- (user_id, window_type). Confirmed reproducible on every single concurrent
-- test run (100% reproduction rate across two separate test sessions).
--
-- This migration does BOTH steps together, learning from the Trust Part A
-- residual-gap mistake (adding only the new constraint there left the OLD
-- idempotency_key constraint still independently enforced, since Postgres'
-- ON CONFLICT only suppresses the conflict it's told about -- a second,
-- narrower collision was later confirmed live). Doing both in one pass here
-- avoids repeating that gap.
--
-- Verified safe before writing this migration: a full paginated scan of all
-- 4,042 existing group_behavior_metrics rows found zero duplicate
-- (user_id, window_type) pairs. idempotency_key is confirmed write-only
-- everywhere in the codebase (grepped -- nothing reads it back).

ALTER TABLE group_behavior_metrics
  ADD CONSTRAINT group_behavior_metrics_user_id_window_type_key UNIQUE (user_id, window_type);

ALTER TABLE group_behavior_metrics
  DROP CONSTRAINT group_behavior_metrics_idempotency_key_key;
