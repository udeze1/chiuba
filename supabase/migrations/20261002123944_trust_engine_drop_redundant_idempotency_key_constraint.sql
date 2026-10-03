-- Defect 2 Part A residual gap (see docs/archive/BACKEND_REVIEW_GROUP1_INTELLIGENCE_LAYER_RELIABILITY.md §3):
-- Postgres' `INSERT ... ON CONFLICT (user_id, window_type) DO UPDATE` only
-- suppresses a conflict on the NAMED arbiter. The old `idempotency_key`
-- column (day-granular: `${userId}:${windowType}:${dateOnly}`) still carries
-- its own, separate UNIQUE constraint, which Postgres still checks on every
-- real INSERT attempt. Two concurrent first-time computations for a
-- brand-new user can still both attempt a genuine INSERT (no existing
-- (user_id, window_type) row to trigger the upsert's conflict path yet),
-- and if both compute the same day-based idempotency_key, the second still
-- fails -- confirmed reproducible live, after the Part A fix was deployed.
--
-- The real, correct natural key is now (user_id, window_type), already
-- enforced by trust_engine_user_id_window_type_key (added for Part A). That
-- constraint alone already guarantees exactly one row per user per window --
-- stronger and correctly-scoped protection. The old idempotency_key
-- constraint is now redundant and is the direct cause of the residual
-- collision, not a source of any additional real protection.
--
-- Confirmed safe: idempotency_key is write-only everywhere in the codebase
-- (grepped -- nothing reads it back for lookup/dedup). The column itself is
-- kept (not dropped) for audit/explainability -- only its standalone unique
-- constraint is removed.

ALTER TABLE trust_engine
  DROP CONSTRAINT trust_engine_idempotency_key_key;
