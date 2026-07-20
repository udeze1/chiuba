-- Fixes a real bug introduced by this same day's migration sequence:
-- 20260720_intelligence_history_hardening.sql created behavioral_metrics_history
-- and capacity_metrics_history via `LIKE <table>` BEFORE
-- 20260720b_metrics_capacity_inputs_snapshot.sql added inputs_snapshot to the
-- live tables. `LIKE` captures columns at CREATE TABLE time only — it does not
-- stay in sync — so the two history tables silently fell out of step with
-- their live counterparts. The trigger functions' positional
-- `INSERT INTO history SELECT (OLD).*, <6 audit cols>` then had a column-count
-- mismatch against the live row's now-wider shape, and Postgres rejected every
-- UPDATE to either table outright (42601, "INSERT has more expressions than
-- target columns") — confirmed live via a direct write test.
--
-- No real data was lost: the mismatch made every affected UPDATE fail atomically
-- (transactional rollback), so no row was ever partially written, and the two
-- tables' only content so far was Part 1's initial backfill row per user. This
-- migration drops and recreates both history tables with the current (correct,
-- inputs_snapshot-inclusive) column layout, then redoes the backfill.
--
-- Lesson for future schema changes: adding a column to any of the six live
-- tables under history tracking (behavioral_metrics, capacity_metrics,
-- trust_engine, group_behavior_metrics, behavioral_signals, rule_definitions)
-- requires a matching `ALTER TABLE <table>_history ADD COLUMN ... ` in the same
-- migration, added in the same relative position (i.e. appended, matching how
-- `LIKE` orders columns) — otherwise this exact failure mode recurs silently.

DROP TABLE IF EXISTS behavioral_metrics_history;
CREATE TABLE behavioral_metrics_history (
  LIKE behavioral_metrics,
  valid_from timestamptz NOT NULL,
  valid_to   timestamptz NOT NULL,
  change_reason text,
  changed_by_job text,
  history_id uuid NOT NULL DEFAULT gen_random_uuid(),
  history_recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (history_id)
);
CREATE INDEX idx_behavioral_metrics_history_user ON behavioral_metrics_history (user_id, window_type, product_context, valid_to);
CREATE INDEX idx_behavioral_metrics_history_orig_id ON behavioral_metrics_history (id);

ALTER TABLE behavioral_metrics_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY backend_service_role ON behavioral_metrics_history FOR ALL TO service_role USING (true);
CREATE POLICY history_insert_service_only ON behavioral_metrics_history FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY history_no_update ON behavioral_metrics_history FOR UPDATE USING (false);
CREATE POLICY history_no_delete ON behavioral_metrics_history FOR DELETE USING (false);
CREATE POLICY history_user_read_own ON behavioral_metrics_history FOR SELECT USING (user_id = auth.uid());

INSERT INTO behavioral_metrics_history
SELECT bm.*,
       COALESCE(bm.updated_at, bm.created_at, now()),
       now(),
       'initial_backfill_at_history_hardening',
       'migration_20260720c',
       gen_random_uuid(), now()
FROM behavioral_metrics bm;

DROP TABLE IF EXISTS capacity_metrics_history;
CREATE TABLE capacity_metrics_history (
  LIKE capacity_metrics,
  valid_from timestamptz NOT NULL,
  valid_to   timestamptz NOT NULL,
  change_reason text,
  changed_by_job text,
  history_id uuid NOT NULL DEFAULT gen_random_uuid(),
  history_recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (history_id)
);
CREATE INDEX idx_capacity_metrics_history_user ON capacity_metrics_history (user_id, window_type, valid_to);
CREATE INDEX idx_capacity_metrics_history_orig_id ON capacity_metrics_history (id);

ALTER TABLE capacity_metrics_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY backend_service_role ON capacity_metrics_history FOR ALL TO service_role USING (true);
CREATE POLICY history_insert_service_only ON capacity_metrics_history FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY history_no_update ON capacity_metrics_history FOR UPDATE USING (false);
CREATE POLICY history_no_delete ON capacity_metrics_history FOR DELETE USING (false);
CREATE POLICY history_user_read_own ON capacity_metrics_history FOR SELECT USING (user_id = auth.uid());

INSERT INTO capacity_metrics_history
SELECT cm.*,
       COALESCE(cm.updated_at, cm.created_at, now()),
       now(),
       'initial_backfill_at_history_hardening',
       'migration_20260720c',
       gen_random_uuid(), now()
FROM capacity_metrics cm;
