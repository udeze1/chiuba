-- Cycle/Circle Semantic Correction
--
-- Cycle vs Circle Semantic Audit (2026-08-08) proved that group_behavior_metrics'
-- "cycle"-named columns, and their two downstream copies on financial_identities
-- and trust_engine, all actually measure CIRCLES (complete group rotations —
-- group_members.status='completed', set only when a group's entire rotation
-- finishes, per payoutEngine.ts) rather than individual cycles. This migration
-- corrects the naming only; the underlying data, computation logic, and every
-- score formula are unchanged. Metadata-only renames, no data rewrite, no
-- backfill needed.
--
-- Deliberately NOT touched (verified during the audit, genuinely different or
-- unrelated concepts sharing similar names):
--   - trust_engine.clean_cycles_after_failure — a Trust-recomputation-cadence
--     concept, unrelated to group rotations.
--   - community_metrics.cycle_completion_rate (written by analytics.ts) — a
--     real, correctly-named single-group progress-through-its-own-cycles
--     ratio (current_cycle / total_cycles_planned), a different table and a
--     different, genuinely cycle-based metric.
--   - behavioral_signals.group_cycle_completion_rate (signals.ts) — declared
--     but has zero callers; always null; ambiguous intent, left untouched.
--   - group_cycle_contributions, group_cycles, and everything Group
--     Reputation computes — already genuinely cycle-scoped and correctly
--     named; not part of this correction.

ALTER TABLE group_behavior_metrics RENAME COLUMN cycles_completed TO circles_completed;
ALTER TABLE group_behavior_metrics RENAME COLUMN cycles_abandoned TO circles_abandoned;
ALTER TABLE group_behavior_metrics RENAME COLUMN cycles_active TO circles_active;
ALTER TABLE group_behavior_metrics RENAME COLUMN cycle_completion_rate TO circle_completion_rate;
ALTER TABLE group_behavior_metrics RENAME COLUMN minimum_cycles_reached TO minimum_circles_reached;
ALTER TABLE group_behavior_metrics RENAME COLUMN cycle_multiplier TO circle_multiplier;

ALTER TABLE financial_identities RENAME COLUMN total_cycles_completed TO total_circles_completed;

ALTER TABLE trust_engine RENAME COLUMN total_cycles_completed TO total_circles_completed;
ALTER TABLE trust_engine RENAME COLUMN cycle_multiplier TO circle_multiplier;
ALTER TABLE trust_engine RENAME COLUMN minimum_cycles_completed TO minimum_circles_completed;

-- financial_identity_snapshots.cycles_completed is a daily copy of the same
-- group_behavior_metrics.circles_completed value (financialIdentity.ts),
-- written but never read back by column name elsewhere — same correction.
ALTER TABLE financial_identity_snapshots RENAME COLUMN cycles_completed TO circles_completed;

-- group_behavior_metrics_history / trust_engine_history are append-only
-- audit-trail tables (Intelligence History & Reproducibility Hardening,
-- 2026-07-20), populated by trg_group_behavior_metrics_history /
-- trg_trust_engine_history via `INSERT INTO ... SELECT (OLD).*` — a
-- positional copy, unaffected by renaming columns on either side, so this
-- is safe to do independently. Renaming these too keeps every historical
-- row and its live-table counterpart using the same vocabulary, per the
-- "preserve full historical evidence trail" requirement. Metadata-only,
-- no data rewrite — no historical value is altered.
ALTER TABLE group_behavior_metrics_history RENAME COLUMN cycles_completed TO circles_completed;
ALTER TABLE group_behavior_metrics_history RENAME COLUMN cycles_abandoned TO circles_abandoned;
ALTER TABLE group_behavior_metrics_history RENAME COLUMN cycles_active TO circles_active;
ALTER TABLE group_behavior_metrics_history RENAME COLUMN cycle_completion_rate TO circle_completion_rate;
ALTER TABLE group_behavior_metrics_history RENAME COLUMN minimum_cycles_reached TO minimum_circles_reached;
ALTER TABLE group_behavior_metrics_history RENAME COLUMN cycle_multiplier TO circle_multiplier;

ALTER TABLE trust_engine_history RENAME COLUMN total_cycles_completed TO total_circles_completed;
ALTER TABLE trust_engine_history RENAME COLUMN cycle_multiplier TO circle_multiplier;
ALTER TABLE trust_engine_history RENAME COLUMN minimum_cycles_completed TO minimum_circles_completed;
