-- Stage 1 / M1: append-only evidence log for group obligations (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md, revision 2.1).
-- Chiuba-dev only until a separate production decision (R-045). Rollback: supabase/proposed/20261030160000_group_obligation_evidence.down.sql
--
-- WHAT: every change to a group_cycle_contributions row (opened, claimed, released, paid, missed, recovered, EF coverage claim/release,
-- anomalies, deletes) is recorded ONCE as an immutable event, by a database trigger, so no caller can forget and none can overwrite history.
-- A recovery is its own event linked (recovers_seq) to the exact miss it recovers. This migration also creates the shared evidence
-- infrastructure used by M1b/M2a/M2b: the failure ledger, the divergence-findings table, the immutability guard and the divergence check.
--
-- WHAT IT DOES NOT DO: it changes no existing row, score, ledger entry, balance or policy. The baseline writes only into the NEW log.
--
-- INSTALLATION (design §10.2, procedure P-A): one transaction, writers of group_cycle_contributions wait until COMMIT (reads continue);
-- the baseline is ONE INSERT ... SELECT (one statement snapshot) that reads only the locked table, group_cycles (static) and
-- ledger_entries (immutable). It does NOT read transactions (a mutable table).
--
-- TRIGGER MODES (design §10.3): capture triggers stay ORIGIN (default); the protection triggers are ENABLE ALWAYS.
-- FAILURE POLICY (design §8.6/§8.7): this table's capture is capture-first (a failed capture is written to evidence_capture_failures and
-- the business statement proceeds); timeouts and cancellations are never swallowed. EV001 = capture failed (fail-closed paths),
-- EV002 = attempt to modify protected evidence.

BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.group_cycle_contributions IN SHARE ROW EXCLUSIVE MODE;

-- ── shared helpers ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.evidence_ts(p timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT to_char(p AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') $$;

CREATE OR REPLACE FUNCTION public.evidence_block_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $fn$
BEGIN
  RAISE EXCEPTION 'evidence_immutable: % of %.% is not permitted', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'EV002';
END;
$fn$;

-- ── tables ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.group_obligation_events (
  seq             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  obligation_id   uuid        NOT NULL,   -- group_cycle_contributions.id; deliberately NO foreign key (must outlive deletion)
  group_id        uuid        NOT NULL,
  cycle_number    integer     NOT NULL,
  member_id       uuid        NOT NULL,
  user_id         uuid        NOT NULL,
  event_type      text        NOT NULL CHECK (event_type IN
                    ('baseline','opened','payment_claimed','claim_released','paid','missed','recovered',
                     'ef_coverage_claimed','ef_coverage_released',
                     'ef_debt_opened','ef_debt_link_changed','ef_debt_status_changed','ef_repayment_recorded',
                     'anomalous_transition','divergence_noted','deleted')),
  provenance      text        NOT NULL DEFAULT 'live' CHECK (provenance IN ('live','baseline','reconciled')),
  from_status     text,
  to_status       text,
  changes         jsonb       NOT NULL,   -- every tracked column that changed in this row change: {"status":{"old":..,"new":..}}
  after           jsonb       NOT NULL,   -- the tracked columns AFTER the change (the divergence check compares a source row with this)
  transaction_id  uuid,                   -- as on the row after the change (no FK)
  due_at          timestamptz,            -- schedule clocks copied at the time
  grace_ends_at   timestamptz,
  payment_at_ledger timestamptz,          -- AUTHORITATIVE payment time: min(ledger_entries.created_at) for transaction_id
  tx_created_at   timestamptz,            -- transactions.created_at (start of the attempt)
  row_paid_at     timestamptz,            -- paid_at as REPORTED on the row
  recorded_at     timestamptz,            -- row updated_at as REPORTED by the application
  occurred_at     timestamptz NOT NULL DEFAULT clock_timestamp(),     -- when the database wrote this evidence (NOT the payment time)
  statement_at    timestamptz NOT NULL DEFAULT statement_timestamp(), -- identical for every row written by one statement
  db_txid         bigint      NOT NULL DEFAULT txid_current(),
  recovers_seq    bigint,                 -- only on 'recovered'
  ef_debt_id      uuid,
  ef_disbursement_transaction_id uuid,
  ef_repayment_transaction_id    uuid,
  ef_original_amount numeric,
  detail          jsonb       NOT NULL DEFAULT '{}',
  UNIQUE (seq, obligation_id),
  FOREIGN KEY (recovers_seq, obligation_id) REFERENCES public.group_obligation_events (seq, obligation_id),
  CHECK (recovers_seq IS NULL OR event_type = 'recovered'),
  CHECK (event_type NOT IN ('ef_debt_opened','ef_debt_link_changed','ef_debt_status_changed','ef_repayment_recorded') OR ef_debt_id IS NOT NULL),
  CHECK (ef_debt_id IS NULL OR event_type IN ('ef_debt_opened','ef_debt_link_changed','ef_debt_status_changed','ef_repayment_recorded','baseline')),
  CHECK ((event_type = 'ef_repayment_recorded') = (ef_repayment_transaction_id IS NOT NULL)),
  CHECK (ef_original_amount IS NULL OR event_type IN ('ef_debt_opened','ef_debt_link_changed','baseline')),
  CHECK ((event_type = 'baseline') = (provenance = 'baseline')),
  CHECK ((event_type = 'divergence_noted') = (provenance = 'reconciled')),
  CHECK (provenance <> 'baseline' OR (from_status IS NULL AND recovers_seq IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_goe_one_recovery_per_miss ON public.group_obligation_events (recovers_seq) WHERE event_type = 'recovered' AND recovers_seq IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_goe_obligation  ON public.group_obligation_events (obligation_id, seq);
CREATE INDEX IF NOT EXISTS idx_goe_user_time   ON public.group_obligation_events (user_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_goe_group_cycle ON public.group_obligation_events (group_id, cycle_number);
CREATE INDEX IF NOT EXISTS idx_goe_ef_debt     ON public.group_obligation_events (ef_debt_id) WHERE ef_debt_id IS NOT NULL;

-- the failure ledger: must be the hardest thing to make fail (no foreign keys, no CHECKs beyond NOT NULL on the essentials)
CREATE TABLE IF NOT EXISTS public.evidence_capture_failures (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_table    text NOT NULL,
  source_pk       text NOT NULL,
  operation       text NOT NULL,
  failed_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  sqlstate        text,
  error_message   text,
  attempted_event jsonb,
  db_txid         bigint DEFAULT txid_current(),
  statement_at    timestamptz DEFAULT statement_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_ecf_source ON public.evidence_capture_failures (source_table, source_pk);

CREATE TABLE IF NOT EXISTS public.evidence_divergence_findings (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id          uuid NOT NULL,
  found_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  source_table    text NOT NULL,
  source_pk       text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('known_capture_failure','unexplained_divergence','event_without_source')),
  expected        jsonb,
  observed        jsonb,
  last_event_seq  bigint,
  failure_id      bigint
);
CREATE INDEX IF NOT EXISTS idx_edf_run ON public.evidence_divergence_findings (run_id);

-- ── protection: append-only for every role, ALWAYS mode (design §10.1, §10.3) ─
DROP TRIGGER IF EXISTS trg_goe_immutable_row ON public.group_obligation_events;
CREATE TRIGGER trg_goe_immutable_row BEFORE UPDATE OR DELETE ON public.group_obligation_events
  FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation();
DROP TRIGGER IF EXISTS trg_goe_no_truncate ON public.group_obligation_events;
CREATE TRIGGER trg_goe_no_truncate BEFORE TRUNCATE ON public.group_obligation_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation();
DROP TRIGGER IF EXISTS trg_ecf_immutable_row ON public.evidence_capture_failures;
CREATE TRIGGER trg_ecf_immutable_row BEFORE UPDATE OR DELETE ON public.evidence_capture_failures
  FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation();
DROP TRIGGER IF EXISTS trg_ecf_no_truncate ON public.evidence_capture_failures;
CREATE TRIGGER trg_ecf_no_truncate BEFORE TRUNCATE ON public.evidence_capture_failures
  FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation();
DROP TRIGGER IF EXISTS trg_edf_immutable_row ON public.evidence_divergence_findings;
CREATE TRIGGER trg_edf_immutable_row BEFORE UPDATE OR DELETE ON public.evidence_divergence_findings
  FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation();
DROP TRIGGER IF EXISTS trg_edf_no_truncate ON public.evidence_divergence_findings;
CREATE TRIGGER trg_edf_no_truncate BEFORE TRUNCATE ON public.evidence_divergence_findings
  FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.group_obligation_events ENABLE ALWAYS TRIGGER trg_goe_immutable_row;
ALTER TABLE public.group_obligation_events ENABLE ALWAYS TRIGGER trg_goe_no_truncate;
ALTER TABLE public.evidence_capture_failures ENABLE ALWAYS TRIGGER trg_ecf_immutable_row;
ALTER TABLE public.evidence_capture_failures ENABLE ALWAYS TRIGGER trg_ecf_no_truncate;
ALTER TABLE public.evidence_divergence_findings ENABLE ALWAYS TRIGGER trg_edf_immutable_row;
ALTER TABLE public.evidence_divergence_findings ENABLE ALWAYS TRIGGER trg_edf_no_truncate;

-- RLS stops anon/authenticated only (service_role bypasses it); the privileges below stop the API roles from writing at all.
ALTER TABLE public.group_obligation_events      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_capture_failures    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_divergence_findings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.group_obligation_events      FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.evidence_capture_failures    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.evidence_divergence_findings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.group_obligation_events      TO service_role;
GRANT SELECT ON TABLE public.evidence_capture_failures    TO service_role;
GRANT SELECT ON TABLE public.evidence_divergence_findings TO service_role;
REVOKE ALL ON SEQUENCE public.group_obligation_events_seq_seq      FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.evidence_capture_failures_id_seq     FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.evidence_divergence_findings_id_seq  FROM PUBLIC, anon, authenticated, service_role;

-- ── the failure ledger writer ────────────────────────────────────────────────
-- fail_closed => raise EV001 (the statement fails). Otherwise write the full attempted event to the failure ledger inside the
-- caller's transaction; if THAT fails too, only a WARNING remains (a log line is NOT evidence).
CREATE OR REPLACE FUNCTION public.evidence_record_failure(
  p_table text, p_pk text, p_op text, p_sqlstate text, p_message text, p_attempted jsonb, p_fail_closed boolean
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
BEGIN
  IF p_fail_closed THEN
    RAISE EXCEPTION 'evidence_capture_failed: % (% on %, pk %)', p_message, p_op, p_table, p_pk USING ERRCODE = 'EV001';
  END IF;
  BEGIN
    INSERT INTO public.evidence_capture_failures (source_table, source_pk, operation, sqlstate, error_message, attempted_event)
    VALUES (p_table, p_pk, p_op, p_sqlstate, p_message, p_attempted);
  EXCEPTION
    WHEN lock_not_available OR deadlock_detected OR serialization_failure OR query_canceled THEN RAISE;
    WHEN OTHERS THEN
      RAISE WARNING 'evidence_capture_unrecorded: % on % pk % (capture error: %; failure-ledger error: %)', p_op, p_table, p_pk, p_message, SQLERRM;
  END;
END;
$fn$;

-- ── obligation capture ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.goe_tracked(r public.group_cycle_contributions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'status', r.status, 'transaction_id', r.transaction_id, 'paid_at', public.evidence_ts(r.paid_at),
    'ef_coverage_claimed_at', public.evidence_ts(r.ef_coverage_claimed_at),
    'group_id', r.group_id, 'cycle_number', r.cycle_number, 'member_id', r.member_id, 'user_id', r.user_id)
$$;

-- Classification of one UPDATE (priority: anomalous > recovered > paid > missed > claim/release > EF claim/release). NULL = nothing tracked changed.
CREATE OR REPLACE FUNCTION public.goe_classify(o public.group_cycle_contributions, n public.group_cycle_contributions) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp
AS $fn$
BEGIN
  IF o.group_id IS DISTINCT FROM n.group_id OR o.cycle_number IS DISTINCT FROM n.cycle_number
     OR o.member_id IS DISTINCT FROM n.member_id OR o.user_id IS DISTINCT FROM n.user_id THEN
    RETURN 'anomalous_transition';
  END IF;
  IF o.transaction_id IS NOT NULL AND n.transaction_id IS NOT NULL AND o.transaction_id IS DISTINCT FROM n.transaction_id THEN
    RETURN 'anomalous_transition';
  END IF;
  IF o.paid_at IS NOT NULL AND o.paid_at IS DISTINCT FROM n.paid_at THEN
    RETURN 'anomalous_transition';
  END IF;
  IF o.status IS DISTINCT FROM n.status THEN
    IF o.status = 'pending' AND n.status = 'missed' THEN RETURN 'missed'; END IF;
    IF o.status = 'pending' AND n.status IN ('paid_early','paid_on_time','paid_late') THEN RETURN 'paid'; END IF;
    IF o.status = 'missed' AND n.status IN ('recovered','paid_early','paid_on_time','paid_late') THEN RETURN 'recovered'; END IF;
    RETURN 'anomalous_transition';
  END IF;
  IF o.paid_at IS DISTINCT FROM n.paid_at THEN RETURN 'anomalous_transition'; END IF;
  IF o.transaction_id IS DISTINCT FROM n.transaction_id THEN
    IF o.transaction_id IS NULL THEN RETURN 'payment_claimed'; END IF;
    IF n.transaction_id IS NULL THEN RETURN 'claim_released'; END IF;
    RETURN 'anomalous_transition';
  END IF;
  IF o.ef_coverage_claimed_at IS DISTINCT FROM n.ef_coverage_claimed_at THEN
    IF o.ef_coverage_claimed_at IS NULL THEN RETURN 'ef_coverage_claimed'; END IF;
    IF n.ef_coverage_claimed_at IS NULL THEN RETURN 'ef_coverage_released'; END IF;
    RETURN 'anomalous_transition';
  END IF;
  RETURN NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.goe_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  r            public.group_cycle_contributions;
  v_type       text;
  v_old        jsonb;
  v_new        jsonb;
  v_changes    jsonb := '{}'::jsonb;
  v_k          text;
  v_from       text;
  v_to         text;
  v_recovers   bigint;
  v_due        timestamptz;
  v_grace      timestamptz;
  v_pay_at     timestamptz;
  v_tx_created timestamptz;
  v_detail     jsonb := '{}'::jsonb;
  v_flags      text[] := ARRAY[]::text[];
  v_tx         record;
  v_opened     timestamptz;
  v_attempted  jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    r := NEW; v_old := NULL; v_new := public.goe_tracked(NEW);
    v_type := 'opened'; v_from := NULL; v_to := NEW.status;
  ELSIF TG_OP = 'UPDATE' THEN
    r := NEW; v_old := public.goe_tracked(OLD); v_new := public.goe_tracked(NEW);
    v_type := public.goe_classify(OLD, NEW);
    IF v_type IS NULL THEN RETURN NULL; END IF;   -- nothing tracked changed: no event
    v_from := OLD.status; v_to := NEW.status;
  ELSE
    r := OLD; v_old := public.goe_tracked(OLD); v_new := NULL;
    v_type := 'deleted'; v_from := OLD.status; v_to := NULL;
  END IF;

  FOR v_k IN SELECT jsonb_object_keys(COALESCE(v_new, v_old)) LOOP
    IF (v_old -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', v_old -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' AND v_changes = '{}'::jsonb THEN RETURN NULL; END IF;

  -- schedule clocks (copied at the time)
  SELECT gc.due_date, gc.grace_ends_at INTO v_due, v_grace
    FROM public.group_cycles gc WHERE gc.group_id = r.group_id AND gc.cycle_number = r.cycle_number;

  IF v_type IN ('paid','recovered','payment_claimed') AND r.transaction_id IS NOT NULL THEN
    SELECT t.status::text AS status, t.transaction_type AS ttype, t.initiated_by, t.metadata, t.created_at
      INTO v_tx FROM public.transactions t WHERE t.id = r.transaction_id;
    IF NOT FOUND THEN
      v_flags := array_append(v_flags, 'tx_missing');
    ELSE
      v_tx_created := v_tx.created_at;
      IF v_type IN ('paid','recovered') THEN
        IF v_tx.status IS DISTINCT FROM 'success' THEN v_flags := array_append(v_flags, 'tx_not_success'); END IF;
        IF v_tx.ttype IS DISTINCT FROM 'contribution' THEN v_flags := array_append(v_flags, 'tx_wrong_type'); END IF;
        IF v_tx.initiated_by IS DISTINCT FROM r.user_id THEN v_flags := array_append(v_flags, 'tx_wrong_user'); END IF;
        IF (v_tx.metadata ->> 'group_id') IS DISTINCT FROM r.group_id::text
           OR (v_tx.metadata ->> 'cycle') IS DISTINCT FROM r.cycle_number::text
           OR (v_tx.metadata ->> 'member_id') IS DISTINCT FROM r.member_id::text THEN
          v_flags := array_append(v_flags, 'tx_mismatch');
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_type IN ('paid','recovered') THEN
    IF r.transaction_id IS NULL THEN
      v_flags := array_append(v_flags, 'no_transaction');
    ELSE
      SELECT min(le.created_at) INTO v_pay_at FROM public.ledger_entries le WHERE le.transaction_id = r.transaction_id;
      IF v_pay_at IS NULL THEN v_flags := array_append(v_flags, 'ledger_missing'); END IF;
    END IF;
    IF v_pay_at IS NOT NULL AND r.paid_at IS NOT NULL THEN
      v_detail := v_detail || jsonb_build_object('skew_ms', round(extract(epoch FROM (r.paid_at - v_pay_at)) * 1000));
    END IF;
    IF v_pay_at IS NOT NULL AND v_pay_at > clock_timestamp() THEN v_flags := array_append(v_flags, 'payment_after_record'); END IF;
    SELECT e.occurred_at INTO v_opened FROM public.group_obligation_events e
      WHERE e.obligation_id = r.id AND e.event_type = 'opened' AND e.provenance = 'live' ORDER BY e.seq LIMIT 1;
    IF v_opened IS NULL THEN
      v_detail := v_detail || jsonb_build_object('opened_check', 'n/a');
    ELSIF v_pay_at IS NOT NULL AND v_pay_at < v_opened THEN
      v_flags := array_append(v_flags, 'payment_before_obligation_opened');
    END IF;
    v_detail := v_detail || jsonb_build_object('validation', to_jsonb(v_flags));
  END IF;

  IF v_type = 'recovered' THEN
    SELECT e.seq INTO v_recovers FROM public.group_obligation_events e
      WHERE e.obligation_id = r.id AND e.to_status = 'missed' AND e.from_status IS DISTINCT FROM 'missed'   -- a miss anchor = the status BECAME missed (a claim on a missed row is not a new miss)
        AND NOT EXISTS (SELECT 1 FROM public.group_obligation_events x WHERE x.recovers_seq = e.seq)
      ORDER BY e.seq DESC LIMIT 1;
    IF v_recovers IS NULL THEN v_detail := v_detail || jsonb_build_object('no_unrecovered_miss', true); END IF;
  END IF;
  IF v_type = 'missed' AND r.transaction_id IS NOT NULL THEN
    v_detail := v_detail || jsonb_build_object('claim_in_flight', true);
  END IF;
  IF v_type = 'deleted' THEN v_new := jsonb_build_object('deleted', true); END IF;
  v_detail := v_detail || jsonb_build_object('request_role', current_setting('role', true));

  v_attempted := jsonb_build_object(
    'obligation_id', r.id, 'event_type', v_type, 'provenance', 'live', 'from_status', v_from, 'to_status', v_to,
    'changes', v_changes, 'after', v_new, 'transaction_id', r.transaction_id, 'payment_at_ledger', v_pay_at, 'detail', v_detail);

  BEGIN
    INSERT INTO public.group_obligation_events
      (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, from_status, to_status, changes, after,
       transaction_id, due_at, grace_ends_at, payment_at_ledger, tx_created_at, row_paid_at, recorded_at, recovers_seq, detail)
    VALUES
      (r.id, r.group_id, r.cycle_number, r.member_id, r.user_id, v_type, 'live', v_from, v_to, v_changes, COALESCE(v_new, '{}'::jsonb),
       r.transaction_id, v_due, v_grace, v_pay_at, v_tx_created, r.paid_at, r.updated_at, v_recovers, v_detail);
  EXCEPTION
    WHEN lock_not_available OR deadlock_detected OR serialization_failure OR query_canceled THEN RAISE;
    WHEN OTHERS THEN
      PERFORM public.evidence_record_failure('group_cycle_contributions', r.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, false);
  END;
  RETURN NULL;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_goe_insert ON public.group_cycle_contributions;
CREATE TRIGGER trg_goe_insert AFTER INSERT ON public.group_cycle_contributions
  FOR EACH ROW EXECUTE FUNCTION public.goe_capture();
DROP TRIGGER IF EXISTS trg_goe_update ON public.group_cycle_contributions;
CREATE TRIGGER trg_goe_update AFTER UPDATE ON public.group_cycle_contributions
  FOR EACH ROW WHEN (
       OLD.status                 IS DISTINCT FROM NEW.status
    OR OLD.transaction_id         IS DISTINCT FROM NEW.transaction_id
    OR OLD.paid_at                IS DISTINCT FROM NEW.paid_at
    OR OLD.ef_coverage_claimed_at IS DISTINCT FROM NEW.ef_coverage_claimed_at
    OR OLD.group_id    IS DISTINCT FROM NEW.group_id
    OR OLD.cycle_number IS DISTINCT FROM NEW.cycle_number
    OR OLD.member_id   IS DISTINCT FROM NEW.member_id
    OR OLD.user_id     IS DISTINCT FROM NEW.user_id)
  EXECUTE FUNCTION public.goe_capture();
DROP TRIGGER IF EXISTS trg_goe_delete ON public.group_cycle_contributions;
CREATE TRIGGER trg_goe_delete AFTER DELETE ON public.group_cycle_contributions
  FOR EACH ROW EXECUTE FUNCTION public.goe_capture();

-- ── divergence check (obligations): ONE statement = ONE snapshot ─────────────
CREATE OR REPLACE FUNCTION public.evidence_check_obligations(p_run uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE v_n integer;
BEGIN
  WITH last_state AS (
    SELECT DISTINCT ON (e.obligation_id) e.obligation_id, e.seq, e.event_type, e.after, e.occurred_at
      FROM public.group_obligation_events e
     WHERE e.ef_debt_id IS NULL
     ORDER BY e.obligation_id, e.seq DESC),
  src AS (SELECT c.id, public.goe_tracked(c) AS tracked FROM public.group_cycle_contributions c),
  diffs AS (
    SELECT s.id::text AS pk, 'obligation_without_event_or_state_differs'::text AS why, l.after AS expected, s.tracked AS observed, l.seq AS last_seq, l.occurred_at AS last_at
      FROM src s LEFT JOIN last_state l ON l.obligation_id = s.id
     WHERE l.obligation_id IS NULL OR l.event_type = 'deleted' OR l.after IS DISTINCT FROM s.tracked
    UNION ALL
    SELECT l.obligation_id::text, 'event_without_source', l.after, NULL::jsonb, l.seq, l.occurred_at
      FROM last_state l
     WHERE l.event_type <> 'deleted' AND NOT EXISTS (SELECT 1 FROM public.group_cycle_contributions c WHERE c.id = l.obligation_id)),
  ins AS (
    INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed, last_event_seq, failure_id)
    SELECT p_run, 'group_cycle_contributions', d.pk,
           CASE WHEN d.why = 'event_without_source' THEN 'event_without_source'
                WHEN f.id IS NOT NULL THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
           d.expected, d.observed, d.last_seq, f.id
      FROM diffs d
      LEFT JOIN LATERAL (SELECT cf.id FROM public.evidence_capture_failures cf
                          WHERE cf.source_table = 'group_cycle_contributions' AND cf.source_pk = d.pk
                            AND (d.last_at IS NULL OR cf.failed_at >= d.last_at) ORDER BY cf.id DESC LIMIT 1) f ON true
    RETURNING 1)
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.run_evidence_divergence_check() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE v_run uuid := gen_random_uuid(); v_f text;
BEGIN
  PERFORM public.evidence_check_obligations(v_run);
  FOREACH v_f IN ARRAY ARRAY['evidence_check_debts','evidence_check_cycles','evidence_check_members'] LOOP
    IF to_regprocedure('public.' || v_f || '(uuid)') IS NOT NULL THEN
      EXECUTE format('SELECT public.%I($1)', v_f) USING v_run;
    END IF;
  END LOOP;
  RETURN v_run;
END;
$fn$;

-- ── reconciliation: record an UNEXPLAINED divergence honestly (design §8.7 case 8) ─────────────────────────────────────────────
-- Writes a 'divergence_noted' event (provenance 'reconciled') stating the state OBSERVED now, with the transition time unknown. It never
-- fabricates a live event and never changes the source row. The row is locked while the observation is taken.
CREATE OR REPLACE FUNCTION public.evidence_note_obligation_divergence(p_obligation uuid, p_note text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  c public.group_cycle_contributions; l record; v_seq bigint; v_new jsonb; v_changes jsonb := '{}'::jsonb; v_k text;
BEGIN
  SELECT * INTO c FROM public.group_cycle_contributions WHERE id = p_obligation FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'evidence: obligation % not found', p_obligation; END IF;
  SELECT e.seq, e.after INTO l FROM public.group_obligation_events e
   WHERE e.obligation_id = c.id AND e.ef_debt_id IS NULL ORDER BY e.seq DESC LIMIT 1;
  v_new := public.goe_tracked(c);
  FOR v_k IN SELECT jsonb_object_keys(v_new) LOOP
    IF (l.after -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', l.after -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  INSERT INTO public.group_obligation_events
    (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, from_status, to_status, changes, after,
     transaction_id, row_paid_at, recorded_at, detail)
  VALUES (c.id, c.group_id, c.cycle_number, c.member_id, c.user_id, 'divergence_noted', 'reconciled', l.after ->> 'status', c.status,
          v_changes, v_new, c.transaction_id, c.paid_at, c.updated_at,
          jsonb_build_object('note', p_note, 'transition_time', 'unknown', 'previous_event_seq', l.seq, 'observed_at', public.evidence_ts(now())))
  RETURNING seq INTO v_seq;
  RETURN v_seq;
END;
$fn$;

-- ── function privileges: nobody can call the capture machinery directly; only service_role may run the check ─
REVOKE ALL ON FUNCTION public.evidence_ts(timestamptz)                  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.evidence_block_mutation()                 FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.evidence_record_failure(text,text,text,text,text,jsonb,boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.goe_tracked(public.group_cycle_contributions)  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.goe_classify(public.group_cycle_contributions, public.group_cycle_contributions) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.goe_capture()                             FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.evidence_check_obligations(uuid)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.run_evidence_divergence_check()           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.evidence_note_obligation_divergence(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evidence_check_obligations(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.run_evidence_divergence_check()  TO service_role;
GRANT EXECUTE ON FUNCTION public.evidence_note_obligation_divergence(uuid, text) TO service_role;

-- ── baseline: a SNAPSHOT of the state found at installation, never a reconstruction (design §5.3) ─
-- ONE statement. Reads only: the locked table, group_cycles (static) and ledger_entries (immutable). NOT transactions.
-- Idempotent: a row that already has any event (for example after a rollback that kept the log) is not re-baselined.
INSERT INTO public.group_obligation_events
  (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, from_status, to_status, changes, after,
   transaction_id, due_at, grace_ends_at, payment_at_ledger, row_paid_at, recorded_at, detail)
SELECT c.id, c.group_id, c.cycle_number, c.member_id, c.user_id, 'baseline', 'baseline', NULL, c.status, '{}'::jsonb, public.goe_tracked(c),
       c.transaction_id, gc.due_date, gc.grace_ends_at, lp.paid_at, c.paid_at, c.updated_at,
       jsonb_build_object('installation_id', inst.id, 'installed_at', public.evidence_ts(now()), 'source', 'installation_snapshot',
                          'transition_time', 'unknown', 'validation', 'not_evaluated')
  FROM public.group_cycle_contributions c
  CROSS JOIN (SELECT gen_random_uuid() AS id) inst
  LEFT JOIN public.group_cycles gc ON gc.group_id = c.group_id AND gc.cycle_number = c.cycle_number
  LEFT JOIN LATERAL (SELECT min(le.created_at) AS paid_at FROM public.ledger_entries le WHERE le.transaction_id = c.transaction_id) lp ON true
 WHERE NOT EXISTS (SELECT 1 FROM public.group_obligation_events e WHERE e.obligation_id = c.id);

COMMIT;
