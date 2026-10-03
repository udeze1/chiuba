-- Emergency Fund reliability fix, Bug A (see docs/archive/ — Emergency Fund
-- Incident Investigation, 2026-10-03): the EF top-up block in
-- payoutEngine.ts had no idempotency guard, so every retry of an
-- underfunded cycle unconditionally drained more of the Emergency Fund for
-- the SAME already-covered missed obligation.
--
-- This column is the atomic claim mechanism: before any EF money moves for
-- a specific missed contribution, the code must first atomically claim it
-- via `UPDATE group_cycle_contributions SET ef_coverage_claimed_at = now()
-- WHERE id = X AND status = 'missed' AND ef_coverage_claimed_at IS NULL`.
-- Only rows actually returned by that conditional update were claimed by
-- THIS call, and only those are included in the shortfall calculation and
-- subsequent disbursement.
--
-- Scoped to group_cycle_contributions (one row per member per cycle,
-- already the real 1:1 identity of "one missed obligation") rather than a
-- constraint on the shared/combined transactions row, because a single EF
-- disbursement can legitimately cover MULTIPLE different members' misses in
-- the same cycle at once (confirmed from real data) -- the claim must be
-- per-obligation, not per-cycle or per-transaction.
--
-- Nullable, no backfill needed: NULL means "not yet claimed", correct
-- default for all existing rows regardless of their current status.

ALTER TABLE group_cycle_contributions
  ADD COLUMN ef_coverage_claimed_at timestamptz NULL;
