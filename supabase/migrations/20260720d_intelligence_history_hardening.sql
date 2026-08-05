-- Intelligence History & Reproducibility Hardening.
--
-- Problem: behavioral_metrics, capacity_metrics, trust_engine, group_behavior_metrics
-- and behavioral_signals (partially) are upserted/updated in place (one row per
-- user+window, enforced by idx_metrics_unique / idx_capacity_unique / idx_gbm_unique /
-- idx_trust_unique). Every recompute (event-driven or nightly batch) silently
-- overwrites the previous state. There is currently no way to answer "what was
-- this user's trust score on 2026-06-01" once it has been recomputed since —
-- confirmed live: zero triggers exist on any of these tables today.
--
-- Fix: one BEFORE UPDATE trigger per table that copies OLD into a matching
-- append-only <table>_history table before the overwrite happens. Nothing about
-- the live tables' shape, defaults, or existing readers changes — this is purely
-- additive. rule_definitions is handled specially: it already has unused
-- version/effective_from/effective_until columns (present since the table was
-- first created, confirmed live — no code anywhere reads or writes them), so
-- this migration is the first thing to ever activate them, per Part 2.
--
-- financial_identities is deliberately NOT given a new history table here — it
-- already has a purpose-built financial_identity_history (on class/trajectory
-- change) + financial_identity_snapshots (daily) pair. Adding a third, generic
-- history table would duplicate that, not harden it.

-- ─── Generic backing function: one row → one snapshot of OLD before it's overwritten ───
-- Table-specific wrappers below call this via a small per-table shim because
-- plpgsql's `SELECT (OLD).*, ...` needs OLD to be resolved at parse time — a
-- single fully-generic trigger can't do that across tables with different
-- shapes, so each table gets its own five-line function instead of one dynamic
-- one. Kept deliberately uniform so every _history table has the same shape:
-- all original columns, then valid_from, valid_to, change_reason,
-- changed_by_job, history_id, history_recorded_at.

-- ═══════════════════════════════════════════════════════════════════════════
-- behavioral_metrics_history
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS behavioral_metrics_history (
  LIKE behavioral_metrics,
  valid_from timestamptz NOT NULL,
  valid_to   timestamptz NOT NULL,
  change_reason text,
  changed_by_job text,
  history_id uuid NOT NULL DEFAULT gen_random_uuid(),
  history_recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (history_id)
);
CREATE INDEX IF NOT EXISTS idx_behavioral_metrics_history_user ON behavioral_metrics_history (user_id, window_type, product_context, valid_to);
CREATE INDEX IF NOT EXISTS idx_behavioral_metrics_history_orig_id ON behavioral_metrics_history (id);

CREATE OR REPLACE FUNCTION fn_behavioral_metrics_history() RETURNS trigger AS $$
BEGIN
  INSERT INTO behavioral_metrics_history
  SELECT (OLD).*,
         COALESCE(OLD.updated_at, OLD.created_at, now()),
         now(),
         COALESCE(current_setting('app.change_reason', true), 'metrics_recomputation'),
         COALESCE(current_setting('app.changed_by_job', true), 'behavioral_metrics_computation'),
         gen_random_uuid(), now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_behavioral_metrics_history ON behavioral_metrics;
CREATE TRIGGER trg_behavioral_metrics_history
  BEFORE UPDATE ON behavioral_metrics
  FOR EACH ROW EXECUTE FUNCTION fn_behavioral_metrics_history();

ALTER TABLE behavioral_metrics_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS backend_service_role ON behavioral_metrics_history;
DROP POLICY IF EXISTS history_insert_service_only ON behavioral_metrics_history;
DROP POLICY IF EXISTS history_no_update ON behavioral_metrics_history;
DROP POLICY IF EXISTS history_no_delete ON behavioral_metrics_history;
DROP POLICY IF EXISTS history_user_read_own ON behavioral_metrics_history;
CREATE POLICY backend_service_role ON behavioral_metrics_history FOR ALL TO service_role USING (true);
CREATE POLICY history_insert_service_only ON behavioral_metrics_history FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY history_no_update ON behavioral_metrics_history FOR UPDATE USING (false);
CREATE POLICY history_no_delete ON behavioral_metrics_history FOR DELETE USING (false);
CREATE POLICY history_user_read_own ON behavioral_metrics_history FOR SELECT USING (user_id = auth.uid());

-- Backfill: preserve current live state as the initial historical snapshot
-- (Part 1's explicit instruction). valid_to = now() marks it as "the state
-- that held up through the moment history tracking began" — not a claim that
-- anything actually changed; the live row is still current and unaffected.
INSERT INTO behavioral_metrics_history
SELECT bm.*,
       COALESCE(bm.updated_at, bm.created_at, now()),
       now(),
       'initial_backfill_at_history_hardening',
       'migration_20260720',
       gen_random_uuid(), now()
FROM behavioral_metrics bm
WHERE NOT EXISTS (
  SELECT 1 FROM behavioral_metrics_history h WHERE h.id = bm.id AND h.change_reason = 'initial_backfill_at_history_hardening'
);

-- ═══════════════════════════════════════════════════════════════════════════
-- capacity_metrics_history
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS capacity_metrics_history (
  LIKE capacity_metrics,
  valid_from timestamptz NOT NULL,
  valid_to   timestamptz NOT NULL,
  change_reason text,
  changed_by_job text,
  history_id uuid NOT NULL DEFAULT gen_random_uuid(),
  history_recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (history_id)
);
CREATE INDEX IF NOT EXISTS idx_capacity_metrics_history_user ON capacity_metrics_history (user_id, window_type, valid_to);
CREATE INDEX IF NOT EXISTS idx_capacity_metrics_history_orig_id ON capacity_metrics_history (id);

CREATE OR REPLACE FUNCTION fn_capacity_metrics_history() RETURNS trigger AS $$
BEGIN
  INSERT INTO capacity_metrics_history
  SELECT (OLD).*,
         COALESCE(OLD.updated_at, OLD.created_at, now()),
         now(),
         COALESCE(current_setting('app.change_reason', true), 'capacity_recomputation'),
         COALESCE(current_setting('app.changed_by_job', true), 'capacity_metrics_computation'),
         gen_random_uuid(), now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_capacity_metrics_history ON capacity_metrics;
CREATE TRIGGER trg_capacity_metrics_history
  BEFORE UPDATE ON capacity_metrics
  FOR EACH ROW EXECUTE FUNCTION fn_capacity_metrics_history();

ALTER TABLE capacity_metrics_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS backend_service_role ON capacity_metrics_history;
DROP POLICY IF EXISTS history_insert_service_only ON capacity_metrics_history;
DROP POLICY IF EXISTS history_no_update ON capacity_metrics_history;
DROP POLICY IF EXISTS history_no_delete ON capacity_metrics_history;
DROP POLICY IF EXISTS history_user_read_own ON capacity_metrics_history;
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
       'migration_20260720',
       gen_random_uuid(), now()
FROM capacity_metrics cm
WHERE NOT EXISTS (
  SELECT 1 FROM capacity_metrics_history h WHERE h.id = cm.id AND h.change_reason = 'initial_backfill_at_history_hardening'
);

-- ═══════════════════════════════════════════════════════════════════════════
-- trust_engine_history
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS trust_engine_history (
  LIKE trust_engine,
  valid_from timestamptz NOT NULL,
  valid_to   timestamptz NOT NULL,
  change_reason text,
  changed_by_job text,
  history_id uuid NOT NULL DEFAULT gen_random_uuid(),
  history_recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (history_id)
);
CREATE INDEX IF NOT EXISTS idx_trust_engine_history_user ON trust_engine_history (user_id, window_type, valid_to);
CREATE INDEX IF NOT EXISTS idx_trust_engine_history_orig_id ON trust_engine_history (id);

CREATE OR REPLACE FUNCTION fn_trust_engine_history() RETURNS trigger AS $$
BEGIN
  INSERT INTO trust_engine_history
  SELECT (OLD).*,
         COALESCE(OLD.updated_at, OLD.created_at, now()),
         now(),
         COALESCE(current_setting('app.change_reason', true), 'trust_recomputation'),
         COALESCE(current_setting('app.changed_by_job', true), 'trust_engine_computation'),
         gen_random_uuid(), now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_trust_engine_history ON trust_engine;
CREATE TRIGGER trg_trust_engine_history
  BEFORE UPDATE ON trust_engine
  FOR EACH ROW EXECUTE FUNCTION fn_trust_engine_history();

ALTER TABLE trust_engine_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS backend_service_role ON trust_engine_history;
DROP POLICY IF EXISTS history_insert_service_only ON trust_engine_history;
DROP POLICY IF EXISTS history_no_update ON trust_engine_history;
DROP POLICY IF EXISTS history_no_delete ON trust_engine_history;
DROP POLICY IF EXISTS history_user_read_own ON trust_engine_history;
CREATE POLICY backend_service_role ON trust_engine_history FOR ALL TO service_role USING (true);
CREATE POLICY history_insert_service_only ON trust_engine_history FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY history_no_update ON trust_engine_history FOR UPDATE USING (false);
CREATE POLICY history_no_delete ON trust_engine_history FOR DELETE USING (false);
CREATE POLICY history_user_read_own ON trust_engine_history FOR SELECT USING (user_id = auth.uid());

INSERT INTO trust_engine_history
SELECT te.*,
       COALESCE(te.updated_at, te.created_at, now()),
       now(),
       'initial_backfill_at_history_hardening',
       'migration_20260720',
       gen_random_uuid(), now()
FROM trust_engine te
WHERE NOT EXISTS (
  SELECT 1 FROM trust_engine_history h WHERE h.id = te.id AND h.change_reason = 'initial_backfill_at_history_hardening'
);

-- ═══════════════════════════════════════════════════════════════════════════
-- group_behavior_metrics_history
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS group_behavior_metrics_history (
  LIKE group_behavior_metrics,
  valid_from timestamptz NOT NULL,
  valid_to   timestamptz NOT NULL,
  change_reason text,
  changed_by_job text,
  history_id uuid NOT NULL DEFAULT gen_random_uuid(),
  history_recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (history_id)
);
CREATE INDEX IF NOT EXISTS idx_group_behavior_metrics_history_user ON group_behavior_metrics_history (user_id, window_type, valid_to);
CREATE INDEX IF NOT EXISTS idx_group_behavior_metrics_history_orig_id ON group_behavior_metrics_history (id);

CREATE OR REPLACE FUNCTION fn_group_behavior_metrics_history() RETURNS trigger AS $$
BEGIN
  INSERT INTO group_behavior_metrics_history
  SELECT (OLD).*,
         COALESCE(OLD.updated_at, OLD.created_at, now()),
         now(),
         COALESCE(current_setting('app.change_reason', true), 'group_behavior_recomputation'),
         COALESCE(current_setting('app.changed_by_job', true), 'group_behavior_metrics_computation'),
         gen_random_uuid(), now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_group_behavior_metrics_history ON group_behavior_metrics;
CREATE TRIGGER trg_group_behavior_metrics_history
  BEFORE UPDATE ON group_behavior_metrics
  FOR EACH ROW EXECUTE FUNCTION fn_group_behavior_metrics_history();

ALTER TABLE group_behavior_metrics_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS backend_service_role ON group_behavior_metrics_history;
DROP POLICY IF EXISTS history_insert_service_only ON group_behavior_metrics_history;
DROP POLICY IF EXISTS history_no_update ON group_behavior_metrics_history;
DROP POLICY IF EXISTS history_no_delete ON group_behavior_metrics_history;
DROP POLICY IF EXISTS history_user_read_own ON group_behavior_metrics_history;
CREATE POLICY backend_service_role ON group_behavior_metrics_history FOR ALL TO service_role USING (true);
CREATE POLICY history_insert_service_only ON group_behavior_metrics_history FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY history_no_update ON group_behavior_metrics_history FOR UPDATE USING (false);
CREATE POLICY history_no_delete ON group_behavior_metrics_history FOR DELETE USING (false);
CREATE POLICY history_user_read_own ON group_behavior_metrics_history FOR SELECT USING (user_id = auth.uid());

INSERT INTO group_behavior_metrics_history
SELECT gbm.*,
       COALESCE(gbm.updated_at, gbm.created_at, now()),
       now(),
       'initial_backfill_at_history_hardening',
       'migration_20260720',
       gen_random_uuid(), now()
FROM group_behavior_metrics gbm
WHERE NOT EXISTS (
  SELECT 1 FROM group_behavior_metrics_history h WHERE h.id = gbm.id AND h.change_reason = 'initial_backfill_at_history_hardening'
);

-- ═══════════════════════════════════════════════════════════════════════════
-- behavioral_signals_history
-- Signal rows are otherwise near-immutable (see signals.ts comments) — only
-- signal_weight/last_decayed_at (weekly decay job) and free_rider_score/
-- churn_risk_score/debt_interference_detected (daily enrichment) ever change
-- post-insert. This preserves every value these columns held before each
-- mutation, closing the one real in-place-update path this table has.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS behavioral_signals_history (
  LIKE behavioral_signals,
  valid_from timestamptz NOT NULL,
  valid_to   timestamptz NOT NULL,
  change_reason text,
  changed_by_job text,
  history_id uuid NOT NULL DEFAULT gen_random_uuid(),
  history_recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (history_id)
);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_history_user ON behavioral_signals_history (user_id, valid_to);
CREATE INDEX IF NOT EXISTS idx_behavioral_signals_history_orig_id ON behavioral_signals_history (id);

CREATE OR REPLACE FUNCTION fn_behavioral_signals_history() RETURNS trigger AS $$
BEGIN
  INSERT INTO behavioral_signals_history
  SELECT (OLD).*,
         COALESCE(OLD.created_at, now()),
         now(),
         COALESCE(current_setting('app.change_reason', true), 'signal_decay_or_enrichment'),
         COALESCE(current_setting('app.changed_by_job', true), 'signal_decay_or_enrichment_pipeline'),
         gen_random_uuid(), now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_behavioral_signals_history ON behavioral_signals;
CREATE TRIGGER trg_behavioral_signals_history
  BEFORE UPDATE ON behavioral_signals
  FOR EACH ROW EXECUTE FUNCTION fn_behavioral_signals_history();

ALTER TABLE behavioral_signals_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS backend_service_role ON behavioral_signals_history;
DROP POLICY IF EXISTS history_insert_service_only ON behavioral_signals_history;
DROP POLICY IF EXISTS history_no_update ON behavioral_signals_history;
DROP POLICY IF EXISTS history_no_delete ON behavioral_signals_history;
DROP POLICY IF EXISTS history_user_read_own ON behavioral_signals_history;
CREATE POLICY backend_service_role ON behavioral_signals_history FOR ALL TO service_role USING (true);
CREATE POLICY history_insert_service_only ON behavioral_signals_history FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY history_no_update ON behavioral_signals_history FOR UPDATE USING (false);
CREATE POLICY history_no_delete ON behavioral_signals_history FOR DELETE USING (false);
CREATE POLICY history_user_read_own ON behavioral_signals_history FOR SELECT USING (user_id = auth.uid());

-- No backfill for behavioral_signals: rows that have never been decayed/enriched
-- yet have nothing prior to preserve (their current state IS their only state
-- since insert) — inserting a synthetic "backfill" row here would fabricate a
-- transition that never happened, which is exactly what this migration exists
-- to prevent elsewhere. Every row's real first mutation, whenever it happens,
-- is captured correctly by the trigger from this point forward.

-- ═══════════════════════════════════════════════════════════════════════════
-- Part 2 — rule_definitions versioning (activates existing, previously-unused
-- version / effective_from / effective_until columns; confirmed live that these
-- columns exist since the table's creation but no application code has ever
-- read or written them — this migration is the first thing to wire them up).
--
-- rule_definitions.id is a hard FK target (behavioral_signals.rule_id,
-- rule_execution_log.rule_id) AND the stable UUID constants hardcoded in
-- signals.ts/rules.ts (e.g. RULES.CONTRIBUTION_SUCCESS) — a rule's id can
-- never change across versions or every call site referencing it breaks.
-- So "versioning" here does not mean a new row per version (that would need a
-- new id); it means: the live row IS the current version, and every time its
-- decision-relevant fields change, the pre-change state is snapshotted into
-- rule_definitions_history and the live row's version/effective_from advance.
-- This reuses the exact same history mechanism as every table above — Parts 1
-- and 2 collapse into one consistent design for this table.
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS rule_definitions_history (
  LIKE rule_definitions,
  valid_to   timestamptz NOT NULL,
  change_reason text,
  changed_by_job text,
  history_id uuid NOT NULL DEFAULT gen_random_uuid(),
  history_recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (history_id)
);
CREATE INDEX IF NOT EXISTS idx_rule_definitions_history_orig_id ON rule_definitions_history (id, valid_to);

CREATE OR REPLACE FUNCTION fn_rule_definitions_history() RETURNS trigger AS $$
BEGIN
  -- OLD.effective_from is already the correct valid_from for this closed
  -- version — no separate column needed the way the other tables need one.
  INSERT INTO rule_definitions_history
  SELECT (OLD).*,
         now(),
         COALESCE(current_setting('app.change_reason', true), NULL),
         COALESCE(current_setting('app.changed_by_job', true), 'admin_rule_update'),
         gen_random_uuid(), now();

  NEW.version         := COALESCE(OLD.version, 1) + 1;
  NEW.effective_from   := now();
  NEW.effective_until  := NULL;
  NEW.updated_at        := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_rule_definitions_history ON rule_definitions;
CREATE TRIGGER trg_rule_definitions_history
  BEFORE UPDATE ON rule_definitions
  FOR EACH ROW
  WHEN (
    OLD.signal_value IS DISTINCT FROM NEW.signal_value OR
    OLD.is_active IS DISTINCT FROM NEW.is_active OR
    OLD.min_kyc_tier IS DISTINCT FROM NEW.min_kyc_tier OR
    OLD.max_transaction_limit IS DISTINCT FROM NEW.max_transaction_limit OR
    OLD.free_rider_threshold IS DISTINCT FROM NEW.free_rider_threshold OR
    OLD.contribution_lookback_days IS DISTINCT FROM NEW.contribution_lookback_days OR
    OLD.min_contribution_rate IS DISTINCT FROM NEW.min_contribution_rate OR
    OLD.risk_severity IS DISTINCT FROM NEW.risk_severity OR
    OLD.priority IS DISTINCT FROM NEW.priority OR
    OLD.scope IS DISTINCT FROM NEW.scope
  )
  EXECUTE FUNCTION fn_rule_definitions_history();

ALTER TABLE rule_definitions_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS backend_service_role ON rule_definitions_history;
DROP POLICY IF EXISTS history_insert_service_only ON rule_definitions_history;
DROP POLICY IF EXISTS history_no_update ON rule_definitions_history;
DROP POLICY IF EXISTS history_no_delete ON rule_definitions_history;
CREATE POLICY backend_service_role ON rule_definitions_history FOR ALL TO service_role USING (true);
CREATE POLICY history_insert_service_only ON rule_definitions_history FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY history_no_update ON rule_definitions_history FOR UPDATE USING (false);
CREATE POLICY history_no_delete ON rule_definitions_history FOR DELETE USING (false);
-- No user-read-own policy: rule_definitions is a system/compliance table, not
-- user-scoped (no user_id column) — matches rule_definitions' own RLS shape.

-- Backfill: every rule currently seeded is Version 1, effective since its
-- creation, with no prior version to preserve (nothing has ever changed a
-- rule's weight in place — confirmed live, zero code paths do this today) —
-- so there is nothing to insert into rule_definitions_history yet. The
-- existing version=1 default on every live row already satisfies "Backfill
-- all current rules as Version 1."
