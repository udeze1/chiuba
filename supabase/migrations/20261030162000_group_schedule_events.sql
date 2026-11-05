-- Stage 1 / M2a: schedule, payout-recipient and promotion history for group_cycles (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §6, revision 2.1).
-- Depends on M1 (20261030160000). Chiuba-dev only until a separate production decision. Rollback: supabase/proposed/20261030162000_group_schedule_events.down.sql
--
-- WHAT: every change to a group_cycles row is recorded ONCE as an immutable event with previous and new values: the payout recipient and
-- position (a promotion swap is two row updates, so it appears as two events, and an undo as the reverse pair), the cycle status
-- (collecting -> completed), and the due and grace dates. The table is shared with M2b (membership payout fields).
--
-- FAILURE POLICY (by event type, design §8.6): recipient/position changes, schedule creation and deletion are FAIL-CLOSED with EV001 (their
-- callers check errors: activation, the promotion swap with its undo). A cycle's `completed` status is written by an unchecked statement inside
-- the payout bookkeeping, so that one event is CAPTURE-FIRST (a failure is recorded in evidence_capture_failures; the payout is never blocked).
-- INSTALLATION: procedure P-A: one transaction, group_cycles locked, baseline = one INSERT ... SELECT over the locked table only.
-- Not tracked: migration_checkpoint_id (set only when a migrated schedule is inserted).

BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.group_cycles IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS public.group_schedule_events (
  seq             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity          text    NOT NULL CHECK (entity IN ('cycle','member')),
  entity_id       uuid    NOT NULL,           -- group_cycles.id or group_members.id; no foreign key (must outlive deletion)
  group_id        uuid    NOT NULL,
  cycle_number    integer,                    -- cycles
  user_id         uuid,                       -- members
  rotation_number integer,                    -- latest group_rotations.rotation_number at the time (the NEW rotation at a renewal reset)
  event_type      text    NOT NULL CHECK (event_type IN
                    ('baseline','scheduled','recipient_changed','cycle_status_changed','cycle_dates_changed','cycle_deleted',
                     'position_assigned','position_cleared','payout_recorded','payout_flags_cleared')),
  provenance      text    NOT NULL DEFAULT 'live' CHECK (provenance IN ('live','baseline','reconciled')),
  old_recipient_user_id uuid, new_recipient_user_id uuid,
  old_payout_position integer, new_payout_position integer,
  old_due_date timestamptz, new_due_date timestamptz,
  old_grace_ends_at timestamptz, new_grace_ends_at timestamptz,
  old_status text, new_status text,
  old_payout_collected boolean, new_payout_collected boolean,
  old_payout_collected_at timestamptz, new_payout_collected_at timestamptz,
  old_payout_amount bigint, new_payout_amount bigint,     -- REPORTED cache values; the authoritative amount is the payout transaction
  payout_transaction_id uuid,                              -- resolved only where deterministic (idempotency key); otherwise NULL (deferred)
  recorded_at     timestamptz,                             -- the row's updated_at as REPORTED
  occurred_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  statement_at    timestamptz NOT NULL DEFAULT statement_timestamp(),
  db_txid         bigint  NOT NULL DEFAULT txid_current(),
  changes         jsonb   NOT NULL,
  after           jsonb   NOT NULL,
  detail          jsonb   NOT NULL DEFAULT '{}',
  CHECK (event_type = 'baseline' OR (
        (entity = 'cycle'  AND event_type IN ('scheduled','recipient_changed','cycle_status_changed','cycle_dates_changed','cycle_deleted'))
     OR (entity = 'member' AND event_type IN ('position_assigned','position_cleared','payout_recorded','payout_flags_cleared')))),
  CHECK ((event_type = 'baseline') = (provenance = 'baseline'))
);
CREATE INDEX IF NOT EXISTS idx_gse_entity ON public.group_schedule_events (entity, entity_id, seq);
CREATE INDEX IF NOT EXISTS idx_gse_group  ON public.group_schedule_events (group_id, cycle_number);

DROP TRIGGER IF EXISTS trg_gse_immutable_row ON public.group_schedule_events;
CREATE TRIGGER trg_gse_immutable_row BEFORE UPDATE OR DELETE ON public.group_schedule_events
  FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation();
DROP TRIGGER IF EXISTS trg_gse_no_truncate ON public.group_schedule_events;
CREATE TRIGGER trg_gse_no_truncate BEFORE TRUNCATE ON public.group_schedule_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.group_schedule_events ENABLE ALWAYS TRIGGER trg_gse_immutable_row;
ALTER TABLE public.group_schedule_events ENABLE ALWAYS TRIGGER trg_gse_no_truncate;
ALTER TABLE public.group_schedule_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.group_schedule_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.group_schedule_events TO service_role;
REVOKE ALL ON SEQUENCE public.group_schedule_events_seq_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gse_cycle_tracked(c public.group_cycles) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('payout_recipient_user_id', c.payout_recipient_user_id, 'payout_position', c.payout_position, 'status', c.status,
                            'due_date', public.evidence_ts(c.due_date), 'grace_ends_at', public.evidence_ts(c.grace_ends_at))
$$;

CREATE OR REPLACE FUNCTION public.gse_capture_cycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  r public.group_cycles;
  v_type text; v_old jsonb; v_new jsonb; v_changes jsonb := '{}'::jsonb; v_k text;
  v_rotation integer; v_payout_tx uuid; v_detail jsonb := '{}'::jsonb; v_fail_closed boolean; v_attempted jsonb;
  v_old_rec uuid; v_new_rec uuid; v_old_pos integer; v_new_pos integer;
  v_old_due timestamptz; v_new_due timestamptz; v_old_grace timestamptz; v_new_grace timestamptz;
  v_old_status text; v_new_status text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    v_old := public.gse_cycle_tracked(OLD);
    v_old_rec := OLD.payout_recipient_user_id; v_old_pos := OLD.payout_position; v_old_due := OLD.due_date; v_old_grace := OLD.grace_ends_at; v_old_status := OLD.status;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_new := public.gse_cycle_tracked(NEW);
    v_new_rec := NEW.payout_recipient_user_id; v_new_pos := NEW.payout_position; v_new_due := NEW.due_date; v_new_grace := NEW.grace_ends_at; v_new_status := NEW.status;
  END IF;

  IF TG_OP = 'INSERT' THEN
    r := NEW; v_type := 'scheduled';
  ELSIF TG_OP = 'DELETE' THEN
    r := OLD; v_type := 'cycle_deleted';
  ELSE
    r := NEW;
    IF OLD.payout_recipient_user_id IS DISTINCT FROM NEW.payout_recipient_user_id OR OLD.payout_position IS DISTINCT FROM NEW.payout_position THEN
      v_type := 'recipient_changed';
    ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
      v_type := 'cycle_status_changed';
    ELSIF OLD.due_date IS DISTINCT FROM NEW.due_date OR OLD.grace_ends_at IS DISTINCT FROM NEW.grace_ends_at THEN
      v_type := 'cycle_dates_changed';
    ELSE
      RETURN NULL;   -- nothing tracked changed
    END IF;
  END IF;

  FOR v_k IN SELECT jsonb_object_keys(COALESCE(v_new, v_old)) LOOP
    IF (v_old -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', v_old -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' AND v_changes = '{}'::jsonb THEN RETURN NULL; END IF;

  SELECT gr.rotation_number INTO v_rotation FROM public.group_rotations gr WHERE gr.group_id = r.group_id ORDER BY gr.rotation_number DESC LIMIT 1;
  IF v_type = 'cycle_status_changed' AND v_new_status = 'completed' THEN
    SELECT t.id INTO v_payout_tx FROM public.transactions t WHERE t.idempotency_key = 'group-payout-' || r.group_id::text || '-cycle-' || r.cycle_number::text;
    IF v_payout_tx IS NULL THEN v_detail := v_detail || jsonb_build_object('payout_tx', 'deferred'); END IF;
  END IF;
  v_detail := v_detail || jsonb_build_object('request_role', current_setting('role', true));
  v_fail_closed := (v_type <> 'cycle_status_changed');
  v_attempted := jsonb_build_object('event_type', v_type, 'entity_id', r.id, 'changes', v_changes, 'after', v_new);

  BEGIN
    INSERT INTO public.group_schedule_events
      (entity, entity_id, group_id, cycle_number, rotation_number, event_type, provenance,
       old_recipient_user_id, new_recipient_user_id, old_payout_position, new_payout_position,
       old_due_date, new_due_date, old_grace_ends_at, new_grace_ends_at, old_status, new_status,
       payout_transaction_id, recorded_at, changes, after, detail)
    VALUES
      ('cycle', r.id, r.group_id, r.cycle_number, v_rotation, v_type, 'live',
       v_old_rec, v_new_rec, v_old_pos, v_new_pos, v_old_due, v_new_due, v_old_grace, v_new_grace, v_old_status, v_new_status,
       v_payout_tx, r.updated_at, v_changes, COALESCE(v_new, jsonb_build_object('deleted', true)), v_detail);
  EXCEPTION
    WHEN lock_not_available OR deadlock_detected OR serialization_failure OR query_canceled THEN RAISE;
    WHEN OTHERS THEN
      PERFORM public.evidence_record_failure('group_cycles', r.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, v_fail_closed);
  END;
  RETURN NULL;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_gse_cycle_insert ON public.group_cycles;
CREATE TRIGGER trg_gse_cycle_insert AFTER INSERT ON public.group_cycles
  FOR EACH ROW EXECUTE FUNCTION public.gse_capture_cycle();
DROP TRIGGER IF EXISTS trg_gse_cycle_update ON public.group_cycles;
CREATE TRIGGER trg_gse_cycle_update AFTER UPDATE ON public.group_cycles
  FOR EACH ROW WHEN (
       OLD.payout_recipient_user_id IS DISTINCT FROM NEW.payout_recipient_user_id
    OR OLD.payout_position          IS DISTINCT FROM NEW.payout_position
    OR OLD.status                   IS DISTINCT FROM NEW.status
    OR OLD.due_date                 IS DISTINCT FROM NEW.due_date
    OR OLD.grace_ends_at            IS DISTINCT FROM NEW.grace_ends_at)
  EXECUTE FUNCTION public.gse_capture_cycle();
DROP TRIGGER IF EXISTS trg_gse_cycle_delete ON public.group_cycles;
CREATE TRIGGER trg_gse_cycle_delete AFTER DELETE ON public.group_cycles
  FOR EACH ROW EXECUTE FUNCTION public.gse_capture_cycle();

-- divergence check: every cycle's current tracked state must equal its latest event's `after`
CREATE OR REPLACE FUNCTION public.evidence_check_cycles(p_run uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE v_n integer;
BEGIN
  WITH last_state AS (
    SELECT DISTINCT ON (e.entity_id) e.entity_id, e.seq, e.event_type, e.after, e.occurred_at
      FROM public.group_schedule_events e WHERE e.entity = 'cycle' ORDER BY e.entity_id, e.seq DESC),
  src AS (SELECT c.id, public.gse_cycle_tracked(c) AS tracked FROM public.group_cycles c),
  diffs AS (
    SELECT s.id::text AS pk, 'state'::text AS why, l.after AS expected, s.tracked AS observed, l.seq AS last_seq, l.occurred_at AS last_at
      FROM src s LEFT JOIN last_state l ON l.entity_id = s.id
     WHERE l.entity_id IS NULL OR l.event_type = 'cycle_deleted' OR l.after IS DISTINCT FROM s.tracked
    UNION ALL
    SELECT l.entity_id::text, 'event_without_source', l.after, NULL::jsonb, l.seq, l.occurred_at
      FROM last_state l WHERE l.event_type <> 'cycle_deleted' AND NOT EXISTS (SELECT 1 FROM public.group_cycles c WHERE c.id = l.entity_id)),
  ins AS (
    INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed, last_event_seq, failure_id)
    SELECT p_run, 'group_cycles', d.pk,
           CASE WHEN d.why = 'event_without_source' THEN 'event_without_source' WHEN f.id IS NOT NULL THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
           d.expected, d.observed, d.last_seq, f.id
      FROM diffs d
      LEFT JOIN LATERAL (SELECT cf.id FROM public.evidence_capture_failures cf
                          WHERE cf.source_table = 'group_cycles' AND cf.source_pk = d.pk
                            AND (d.last_at IS NULL OR cf.failed_at >= d.last_at) ORDER BY cf.id DESC LIMIT 1) f ON true
    RETURNING 1)
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END;
$fn$;

REVOKE ALL ON FUNCTION public.gse_cycle_tracked(public.group_cycles) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gse_capture_cycle()                    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.evidence_check_cycles(uuid)            FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evidence_check_cycles(uuid) TO service_role;

-- baseline: the schedule found at installation. ONE statement over the locked table. Reads no other table: rotation_number and
-- payout_transaction_id are left NULL and resolved at read time.
INSERT INTO public.group_schedule_events
  (entity, entity_id, group_id, cycle_number, event_type, provenance,
   new_recipient_user_id, new_payout_position, new_due_date, new_grace_ends_at, new_status, recorded_at, changes, after, detail)
SELECT 'cycle', c.id, c.group_id, c.cycle_number, 'baseline', 'baseline',
       c.payout_recipient_user_id, c.payout_position, c.due_date, c.grace_ends_at, c.status, c.updated_at, '{}'::jsonb, public.gse_cycle_tracked(c),
       jsonb_build_object('installation_id', inst.id, 'installed_at', public.evidence_ts(now()), 'source', 'installation_snapshot', 'transition_time', 'unknown')
  FROM public.group_cycles c
  CROSS JOIN (SELECT gen_random_uuid() AS id) inst
 WHERE NOT EXISTS (SELECT 1 FROM public.group_schedule_events e WHERE e.entity = 'cycle' AND e.entity_id = c.id);

COMMIT;
