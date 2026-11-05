-- Stage 2: DECISION SNAPSHOTS (docs/STAGE2_DECISION_SNAPSHOTS_DESIGN.md). ADDITIVE: nothing existing is edited, no score, rule, ranking, payout or
-- ledger behaviour changes.
--
-- Every important intelligence decision (a payout order, a Trust band or maturity change, a leadership eligibility decision) is preserved as an IMMUTABLE,
-- APPEND-ONLY snapshot: what was decided, about whom, when, from which exact inputs (with their own as-of times), under which engine/policy/threshold
-- versions, which reason codes, what evidence was missing or stale, and who/what decided. A later correction or review is a LINKED new record, never an edit.
--
--   decision_snapshots              one header per logical decision (decision_key is unique: a retry returns the same row)
--   decision_snapshot_candidates    one row per candidate considered (eligible or excluded) for ranking decisions
--   decision_snapshot_links         append-only review / correction / superseded_by / appeal links between snapshots
--   decision_snapshot_failures      append-only record of a derived-decision capture that could not be written (Trust trigger only)
--
-- Writes happen ONLY through SECURITY DEFINER functions (record_decision_snapshot, link_decision_snapshots, the Trust trigger). The API roles get nothing; the
-- backend role (service_role) can only SELECT and EXECUTE. Immutability triggers are ENABLE ALWAYS and refuse UPDATE, DELETE and TRUNCATE for every role.
BEGIN;

CREATE OR REPLACE FUNCTION public.decision_snapshot_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'decision_snapshot_immutable: % of %.% is not permitted', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE = 'DS403';
END $$;

CREATE TABLE IF NOT EXISTS public.decision_snapshots (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_key        text        NOT NULL UNIQUE CHECK (length(decision_key) BETWEEN 8 AND 300),
  category            text        NOT NULL CHECK (category IN ('ranking', 'promotion', 'leadership', 'eligibility', 'group')),
  decision_type       text        NOT NULL CHECK (length(decision_type) BETWEEN 3 AND 80),
  subject_user_id     uuid,
  group_id            uuid,
  rotation_number     integer,
  cycle_number        integer,
  decided_at          timestamptz NOT NULL,
  outcome             text        NOT NULL CHECK (length(outcome) BETWEEN 1 AND 80),
  outcome_detail      jsonb       NOT NULL,
  inputs              jsonb       NOT NULL,
  evidence_refs       jsonb       NOT NULL DEFAULT '[]'::jsonb,
  engine_version      text        NOT NULL CHECK (length(engine_version) BETWEEN 1 AND 80),
  policy_versions     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  thresholds          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  reason_codes        text[]      NOT NULL CHECK (cardinality(reason_codes) >= 1),
  explanation         text        NOT NULL CHECK (length(explanation) >= 1),
  missing_evidence    jsonb       NOT NULL DEFAULT '[]'::jsonb,
  source_timestamps   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  responsible_process text        NOT NULL CHECK (length(responsible_process) BETWEEN 1 AND 120),
  inputs_hash         text        NOT NULL,
  recorded_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  db_txid             bigint      NOT NULL DEFAULT txid_current()
);
CREATE INDEX IF NOT EXISTS decision_snapshots_subject_idx ON public.decision_snapshots (subject_user_id, decision_type, decided_at DESC);
CREATE INDEX IF NOT EXISTS decision_snapshots_group_idx   ON public.decision_snapshots (group_id, decision_type, decided_at DESC);

CREATE TABLE IF NOT EXISTS public.decision_snapshot_candidates (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot_id        uuid    NOT NULL REFERENCES public.decision_snapshots (id),
  subject_user_id    uuid    NOT NULL,
  member_id          uuid,
  eligible           boolean NOT NULL,
  exclusion_reasons  jsonb   NOT NULL DEFAULT '[]'::jsonb,
  inputs             jsonb   NOT NULL,
  criteria           jsonb   NOT NULL DEFAULT '[]'::jsonb,
  draw_key           jsonb,
  rank               integer CHECK (rank IS NULL OR rank >= 1),
  UNIQUE (snapshot_id, subject_user_id),
  CHECK ((eligible AND rank IS NOT NULL) OR (NOT eligible AND rank IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS decision_snapshot_candidates_rank_uniq ON public.decision_snapshot_candidates (snapshot_id, rank) WHERE rank IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.decision_snapshot_links (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_snapshot_id uuid NOT NULL REFERENCES public.decision_snapshots (id),
  to_snapshot_id   uuid REFERENCES public.decision_snapshots (id),
  link_type        text NOT NULL CHECK (link_type IN ('review', 'correction', 'superseded_by', 'appeal')),
  note             text,
  actor_id         uuid,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (to_snapshot_id IS NULL OR to_snapshot_id <> from_snapshot_id)
);

CREATE TABLE IF NOT EXISTS public.decision_snapshot_failures (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  decision_key  text,
  decision_type text,
  source_table  text,
  sqlstate      text,
  error_message text,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp()
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['decision_snapshots', 'decision_snapshot_candidates', 'decision_snapshot_links', 'decision_snapshot_failures'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_immutable_row ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_immutable_row BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.decision_snapshot_immutable()', t, t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_no_truncate ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.decision_snapshot_immutable()', t, t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER trg_%s_immutable_row', t, t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER trg_%s_no_truncate', t, t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE public.decision_snapshot_candidates_id_seq FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.decision_snapshot_links_id_seq      FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.decision_snapshot_failures_id_seq   FROM PUBLIC, anon, authenticated, service_role;

-- ── The only writer for a decision: header + candidates in ONE atomic call, idempotent by decision_key ─────────────────────────────────────────────────
-- A retry with the same key and the same content returns the existing snapshot (replayed = true). The same key with DIFFERENT content is refused (DS409):
-- a logical decision is recorded once; a different decision needs a different key and, if it replaces an earlier one, a link.
CREATE OR REPLACE FUNCTION public.record_decision_snapshot(p_header jsonb, p_candidates jsonb DEFAULT '[]'::jsonb)
RETURNS TABLE (snapshot_id uuid, replayed boolean, inputs_hash text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
DECLARE
  v_key text := p_header ->> 'decision_key';
  v_hash text;
  v_id uuid;
  v_existing_hash text;
  v_reasons text[];
  c jsonb;
BEGIN
  IF jsonb_typeof(p_header) IS DISTINCT FROM 'object' OR jsonb_typeof(coalesce(p_candidates, '[]'::jsonb)) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'decision_snapshot_invalid: header must be an object and candidates an array' USING ERRCODE = 'DS400';
  END IF;
  IF v_key IS NULL OR length(v_key) < 8 THEN RAISE EXCEPTION 'decision_snapshot_invalid: decision_key is required' USING ERRCODE = 'DS400'; END IF;
  IF jsonb_typeof(p_header -> 'inputs') IS DISTINCT FROM 'object' OR jsonb_typeof(p_header -> 'outcome_detail') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'decision_snapshot_invalid: inputs and outcome_detail must be objects' USING ERRCODE = 'DS400';
  END IF;
  v_reasons := ARRAY(SELECT jsonb_array_elements_text(coalesce(p_header -> 'reason_codes', '[]'::jsonb)));
  v_hash := md5(jsonb_build_object('inputs', p_header -> 'inputs', 'outcome', p_header -> 'outcome_detail', 'candidates', coalesce(p_candidates, '[]'::jsonb))::text);

  INSERT INTO public.decision_snapshots (decision_key, category, decision_type, subject_user_id, group_id, rotation_number, cycle_number, decided_at, outcome, outcome_detail,
      inputs, evidence_refs, engine_version, policy_versions, thresholds, reason_codes, explanation, missing_evidence, source_timestamps, responsible_process, inputs_hash)
  VALUES (v_key, p_header ->> 'category', p_header ->> 'decision_type', (p_header ->> 'subject_user_id')::uuid, (p_header ->> 'group_id')::uuid,
      (p_header ->> 'rotation_number')::int, (p_header ->> 'cycle_number')::int, (p_header ->> 'decided_at')::timestamptz, p_header ->> 'outcome', p_header -> 'outcome_detail',
      p_header -> 'inputs', coalesce(p_header -> 'evidence_refs', '[]'::jsonb), p_header ->> 'engine_version', coalesce(p_header -> 'policy_versions', '{}'::jsonb),
      coalesce(p_header -> 'thresholds', '{}'::jsonb), v_reasons, p_header ->> 'explanation', coalesce(p_header -> 'missing_evidence', '[]'::jsonb),
      coalesce(p_header -> 'source_timestamps', '{}'::jsonb), p_header ->> 'responsible_process', v_hash)
  ON CONFLICT (decision_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT s.id, s.inputs_hash INTO v_id, v_existing_hash FROM public.decision_snapshots s WHERE s.decision_key = v_key;
    IF v_existing_hash IS DISTINCT FROM v_hash THEN
      RAISE EXCEPTION 'decision_snapshot_conflict: key % already holds a different decision', v_key USING ERRCODE = 'DS409';
    END IF;
    RETURN QUERY SELECT v_id, true, v_hash;
    RETURN;
  END IF;

  FOR c IN SELECT * FROM jsonb_array_elements(coalesce(p_candidates, '[]'::jsonb)) LOOP
    INSERT INTO public.decision_snapshot_candidates (snapshot_id, subject_user_id, member_id, eligible, exclusion_reasons, inputs, criteria, draw_key, rank)
    VALUES (v_id, (c ->> 'subject_user_id')::uuid, (c ->> 'member_id')::uuid, (c ->> 'eligible')::boolean, coalesce(c -> 'exclusion_reasons', '[]'::jsonb),
            c -> 'inputs', coalesce(c -> 'criteria', '[]'::jsonb), c -> 'draw_key', (c ->> 'rank')::int);
  END LOOP;
  RETURN QUERY SELECT v_id, false, v_hash;
END $$;

-- Review / correction / superseded_by / appeal: a NEW linked record. The original snapshot is never touched.
CREATE OR REPLACE FUNCTION public.link_decision_snapshots(p_from uuid, p_to uuid, p_type text, p_note text DEFAULT NULL, p_actor uuid DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
DECLARE v_id bigint;
BEGIN
  INSERT INTO public.decision_snapshot_links (from_snapshot_id, to_snapshot_id, link_type, note, actor_id) VALUES (p_from, p_to, p_type, p_note, p_actor) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ── One consistent read of everything a payout ranking uses (a single statement = a single snapshot of the database) ──────────────────────────────────
-- The same tables and columns lib/rules.ts rankPayoutOrder reads: active members with their in-group counters, the stored Trust score and the lifetime Group
-- Behaviour score, each with the time it was computed, plus the migration "already paid" claims. A missing score row is reported as missing (the live code
-- then uses 0). Returns exactly the data the caller ranks and records, so the recorded inputs ARE the ranked inputs.
CREATE OR REPLACE FUNCTION public.decision_payout_ranking_inputs(p_group_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
BEGIN
  RETURN (
    SELECT jsonb_build_object(
      'read_at', clock_timestamp(),
      'group_id', p_group_id,
      'migration_checkpoint_id', (SELECT g.migration_checkpoint_id FROM public.groups g WHERE g.id = p_group_id),
      'members', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'member_id', gm.id, 'user_id', gm.user_id,
          'made', gm.total_contributions_made, 'missed', gm.total_contributions_missed, 'joined_at', gm.joined_at,
          'trust_row_present', te.user_id IS NOT NULL, 'trust_score', te.chiuba_trust_score, 'trust_computed_at', te.computed_at,
          'behavior_row_present', gbm.user_id IS NOT NULL, 'behavior_score', gbm.group_behavior_score, 'behavior_computed_at', gbm.computed_at,
          'migration_paid_claim', EXISTS (SELECT 1 FROM public.group_migration_members mm
                                          WHERE mm.checkpoint_id = (SELECT g2.migration_checkpoint_id FROM public.groups g2 WHERE g2.id = p_group_id)
                                            AND mm.user_id = gm.user_id AND mm.claimed_payout_received)
        ) ORDER BY gm.user_id)
        FROM public.group_members gm
        LEFT JOIN public.trust_engine te ON te.user_id = gm.user_id
        LEFT JOIN public.group_behavior_metrics gbm ON gbm.user_id = gm.user_id AND gbm.window_type = 'lifetime'
        WHERE gm.group_id = p_group_id AND gm.status = 'active'), '[]'::jsonb)));
END $$;

-- ── Trust band / maturity change: captured by the database in the SAME transaction as the Trust write ───────────────────────────────────────────────────
-- A Trust band or maturity change is a DERIVED state, not an action someone is waiting on. If the capture itself fails, the Trust write is NOT blocked (a bug
-- here must never stop Trust recomputation platform-wide); the failure is written to decision_snapshot_failures, which is the visible, append-only record that a
-- change has no snapshot (same policy as the Stage 1 capture triggers). Actioned decisions (activation order, leadership hand-over) fail CLOSED instead.
CREATE OR REPLACE FUNCTION public.capture_trust_change_snapshot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
DECLARE
  n jsonb; o jsonb;
  v_inputs jsonb; v_key text; v_hash text; v_id uuid;
  v_old_band text; v_new_band text; v_old_mat text; v_new_mat text;
  v_types text[] := ARRAY[]::text[]; v_t text;
  v_dir text; v_expl text; v_codes text[];
BEGIN
  -- Cheap exit first: the great majority of Trust writes change neither the band nor the maturity stage, and building JSON of the whole 85-column row for each
  -- of them would be wasted work on the hot Trust path.
  IF TG_OP = 'UPDATE' AND NEW.trust_band IS NOT DISTINCT FROM OLD.trust_band AND NEW.maturity_stage IS NOT DISTINCT FROM OLD.maturity_stage THEN RETURN NEW; END IF;
  n := to_jsonb(NEW); o := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END;
  v_new_band := n ->> 'trust_band'; v_new_mat := n ->> 'maturity_stage';
  v_old_band := o ->> 'trust_band'; v_old_mat := o ->> 'maturity_stage';
  IF v_new_band IS DISTINCT FROM v_old_band THEN v_types := array_append(v_types, 'trust_band_change'::text); END IF;
  -- (the initial seeding of a maturity stage is not a progression, so only UPDATEs count)
  IF TG_OP = 'UPDATE' AND v_new_mat IS DISTINCT FROM v_old_mat THEN v_types := array_append(v_types, 'trust_maturity_change'::text); END IF;
  IF cardinality(v_types) = 0 THEN RETURN NEW; END IF;

  -- The exact stored values the Trust computation produced (the whole row as written), minus free-text display fields and the bulky snapshot already stored elsewhere.
  v_inputs := n - 'display_message' - 'inputs_snapshot';
  FOREACH v_t IN ARRAY v_types LOOP
    BEGIN
      v_key := v_t || ':' || (n ->> 'user_id') || ':' || (n ->> 'window_type') || ':' || coalesce(n ->> 'computed_at', n ->> 'updated_at', n ->> 'id');
      IF v_t = 'trust_band_change' THEN
        v_dir := CASE WHEN v_old_band IS NULL THEN 'first_assignment'
                      WHEN array_position(ARRAY['emerging','known','trusted','respected','elder'], v_new_band) > array_position(ARRAY['emerging','known','trusted','respected','elder'], v_old_band) THEN 'promotion'
                      WHEN array_position(ARRAY['emerging','known','trusted','respected','elder'], v_new_band) < array_position(ARRAY['emerging','known','trusted','respected','elder'], v_old_band) THEN 'demotion'
                      ELSE 'change' END;
        v_codes := ARRAY['TRUST_BAND_' || upper(v_dir)];
        v_expl := format('Trust band %s: %s to %s. Stored trust score %s (raw %s), computed with model %s. The band follows the stored score; the inputs recorded here are the values the Trust computation wrote.',
                         v_dir, coalesce(v_old_band, 'none'), v_new_band, n ->> 'chiuba_trust_score', n ->> 'raw_trust_score', n ->> 'trust_model_version');
      ELSE
        v_dir := CASE WHEN v_old_mat IS NULL THEN 'first_assignment' ELSE 'change' END;
        v_codes := ARRAY['TRUST_MATURITY_' || upper(v_dir)];
        v_expl := format('Trust maturity stage %s: %s to %s (account age %s days, circles completed %s), model %s.',
                         v_dir, coalesce(v_old_mat, 'none'), v_new_mat, n ->> 'account_age_days', n ->> 'total_circles_completed', n ->> 'trust_model_version');
      END IF;
      INSERT INTO public.decision_snapshots (decision_key, category, decision_type, subject_user_id, decided_at, outcome, outcome_detail, inputs, evidence_refs, engine_version,
          policy_versions, thresholds, reason_codes, explanation, missing_evidence, source_timestamps, responsible_process, inputs_hash)
      VALUES (v_key, 'promotion', v_t, (n ->> 'user_id')::uuid, coalesce((n ->> 'computed_at')::timestamptz, clock_timestamp()),
          CASE WHEN v_t = 'trust_band_change' THEN v_dir ELSE 'maturity_' || v_dir END,
          jsonb_build_object('previous_band', v_old_band, 'new_band', v_new_band, 'previous_maturity_stage', v_old_mat, 'new_maturity_stage', v_new_mat,
                             'previous_trust_score', o ->> 'chiuba_trust_score', 'new_trust_score', n ->> 'chiuba_trust_score'),
          v_inputs, jsonb_build_array(jsonb_build_object('type', 'trust_engine', 'id', n ->> 'id', 'as_of', n ->> 'computed_at')),
          coalesce(n ->> 'trust_model_version', 'unknown'),
          jsonb_build_object('trust_model_version', n ->> 'trust_model_version', 'computation_version', n ->> 'computation_version'),
          jsonb_build_object('score_velocity_cap', n -> 'score_velocity_cap', 'max_single_drop', n -> 'max_single_drop', 'recovery_cap', n -> 'recovery_cap',
                             'velocity_cap_hit', n -> 'velocity_cap_hit', 'in_recovery_mode', n -> 'in_recovery_mode', 'severe_violation', n -> 'severe_violation',
                             'minimum_inputs_reached', n -> 'minimum_inputs_reached', 'is_cold_start', n -> 'is_cold_start'),
          v_codes, v_expl,
          CASE WHEN coalesce((n ->> 'minimum_inputs_reached')::boolean, true) THEN '[]'::jsonb
               ELSE jsonb_build_array(jsonb_build_object('item', 'trust_inputs', 'status', 'insufficient', 'detail', 'minimum inputs not reached')) END,
          jsonb_build_object('computed_at', n ->> 'computed_at', 'window_start', n ->> 'window_start', 'window_end', n ->> 'window_end'),
          'trust.computeTrust (database trigger capture_trust_change_snapshot)',
          md5(jsonb_build_object('inputs', v_inputs, 'outcome', v_dir)::text))
      ON CONFLICT (decision_key) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      BEGIN
        INSERT INTO public.decision_snapshot_failures (decision_key, decision_type, source_table, sqlstate, error_message) VALUES (v_key, v_t, 'trust_engine', SQLSTATE, left(SQLERRM, 500));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'decision snapshot capture AND its failure record both failed for %: %', v_key, SQLERRM;   -- still never blocks Trust; report_decision_snapshot_gaps() finds the gap from the Trust state
      END;
    END;
  END LOOP;
  RETURN NEW;
END $$;

DO $$ BEGIN
  IF to_regclass('public.trust_engine') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_trust_engine_decision_snapshot ON public.trust_engine;
    CREATE TRIGGER trg_trust_engine_decision_snapshot AFTER INSERT OR UPDATE ON public.trust_engine
      FOR EACH ROW EXECUTE FUNCTION public.capture_trust_change_snapshot();
  END IF;
END $$;

-- ── Detection and reconciliation of Trust snapshot gaps (read-only detector + one explicit, labelled reconciler) ───────────────────────────────────────
-- A Trust capture that failed is recorded in decision_snapshot_failures, but the failure record itself could also be lost; the detector therefore ALSO compares
-- every Trust row computed since p_since with the band last snapshotted for that user (or, with no snapshot, the last band in trust_engine_history before
-- p_since). A difference means a band change happened without its snapshot. Nothing is written by the detector.
CREATE OR REPLACE FUNCTION public.report_decision_snapshot_gaps(p_since timestamptz)
RETURNS TABLE (gap_type text, subject_user_id uuid, detail jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
BEGIN
  RETURN QUERY
    SELECT 'capture_failure'::text, NULL::uuid, jsonb_build_object('decision_key', f.decision_key, 'decision_type', f.decision_type, 'sqlstate', f.sqlstate, 'at', f.created_at)
      FROM public.decision_snapshot_failures f WHERE f.created_at >= p_since;
  RETURN QUERY
    SELECT 'trust_band_without_snapshot'::text, te.user_id,
           jsonb_build_object('current_band', te.trust_band::text, 'expected_previous_band', e.band, 'computed_at', te.computed_at)
      FROM public.trust_engine te
      CROSS JOIN LATERAL (SELECT coalesce(
          (SELECT s.outcome_detail ->> 'new_band' FROM public.decision_snapshots s
            WHERE s.subject_user_id = te.user_id AND s.decision_type = 'trust_band_change' ORDER BY s.decided_at DESC, s.recorded_at DESC LIMIT 1),
          (SELECT h.trust_band::text FROM public.trust_engine_history h WHERE h.user_id = te.user_id AND h.computed_at < p_since ORDER BY h.computed_at DESC LIMIT 1)) AS band) e
     WHERE te.computed_at >= p_since AND e.band IS NOT NULL AND e.band IS DISTINCT FROM te.trust_band::text;
END $$;

-- Reconciler: records a clearly-labelled LATE snapshot of the CURRENT Trust row for a gap the detector reported. It cannot know the moment or inputs of the
-- missed change; it says so (outcome 'late_capture', missing_evidence original_capture_failed) and never pretends to be the original.
CREATE OR REPLACE FUNCTION public.reconcile_trust_snapshot_gap(p_user uuid, p_window text DEFAULT '30_day')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
DECLARE n jsonb; v_id uuid; v_key text;
BEGIN
  SELECT to_jsonb(t) INTO n FROM public.trust_engine t WHERE t.user_id = p_user AND t.window_type::text = p_window;
  IF n IS NULL THEN RAISE EXCEPTION 'decision_snapshot_invalid: no Trust row for user %', p_user USING ERRCODE = 'DS400'; END IF;
  v_key := 'trust_band_change_late:' || p_user || ':' || p_window || ':' || coalesce(n ->> 'computed_at', n ->> 'id');
  INSERT INTO public.decision_snapshots (decision_key, category, decision_type, subject_user_id, decided_at, outcome, outcome_detail, inputs, evidence_refs, engine_version, policy_versions,
      thresholds, reason_codes, explanation, missing_evidence, source_timestamps, responsible_process, inputs_hash)
  VALUES (v_key, 'promotion', 'trust_band_change', p_user, coalesce((n ->> 'computed_at')::timestamptz, clock_timestamp()), 'late_capture',
      jsonb_build_object('new_band', n ->> 'trust_band', 'new_maturity_stage', n ->> 'maturity_stage', 'new_trust_score', n ->> 'chiuba_trust_score', 'captured_late', true),
      n - 'display_message' - 'inputs_snapshot', jsonb_build_array(jsonb_build_object('type', 'trust_engine', 'id', n ->> 'id', 'as_of', n ->> 'computed_at')),
      coalesce(n ->> 'trust_model_version', 'unknown'), jsonb_build_object('trust_model_version', n ->> 'trust_model_version', 'computation_version', n ->> 'computation_version'), '{}'::jsonb,
      ARRAY['TRUST_BAND_CAPTURED_LATE'],
      'Captured late by reconciliation from the CURRENT stored Trust row because the original change had no snapshot. The time and inputs of the original change are not known.',
      jsonb_build_array(jsonb_build_object('item', 'original_capture', 'status', 'failed_or_missing')), jsonb_build_object('captured_at', clock_timestamp()),
      'reconcile_trust_snapshot_gap', md5(n::text))
  ON CONFLICT (decision_key) DO NOTHING RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Exposure: only the backend role may call the writers/readers; trigger and immutability functions are not callable by API roles.
REVOKE ALL ON FUNCTION public.decision_snapshot_immutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.capture_trust_change_snapshot() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_decision_snapshot(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.link_decision_snapshots(uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.decision_payout_ranking_inputs(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.report_decision_snapshot_gaps(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reconcile_trust_snapshot_gap(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_decision_snapshot(jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.link_decision_snapshots(uuid, uuid, text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.decision_payout_ranking_inputs(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.report_decision_snapshot_gaps(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_trust_snapshot_gap(uuid, text) TO service_role;

COMMIT;
