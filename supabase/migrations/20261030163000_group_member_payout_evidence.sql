-- Stage 1 / M2b (phase 1 of 2, DDL only): history of membership payout fields on group_members (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §6, §10.2 P-B).
-- Depends on M2a (20261030162000: the group_schedule_events table). Chiuba-dev only until a separate production decision.
-- Rollback: supabase/proposed/20261030163000_group_member_payout_evidence.down.sql
--
-- WHY A SEPARATE, DDL-ONLY MIGRATION: creating a trigger on group_members takes SHARE ROW EXCLUSIVE on the table until commit, which blocks
-- EVERY member write (admissions, leaves, removals, and the counter update of every contribution). This migration therefore does nothing
-- but create the function and the triggers, so the lock lasts milliseconds and no data is scanned. The baseline is a separate, idempotent,
-- row-locked migration (20261030164000) that never takes a table lock.
--
-- WHAT: records changes to payout_position, payout_collected, payout_collected_at and payout_amount: position_assigned, position_cleared,
-- payout_recorded (the payout bookkeeping), payout_flags_cleared (a renewal/activation-rollback reset, with the cleared values preserved and
-- the rotation in force). The payout fact itself stays in the transaction and ledger; payout_amount here is a REPORTED cache.
-- The trigger is declared AFTER UPDATE OF those four columns and gated by IS DISTINCT FROM, so the counter updates written on every payment
-- never evaluate it and unchanged re-writes (a renewal undo restoring identical values) produce no event.
--
-- FAILURE POLICY (by event type): payout_recorded is written by an unchecked statement in the payout bookkeeping -> CAPTURE-FIRST; position
-- assignment/clearing and flag clearing are written by checked statements (activation, renewal, rollback) -> FAIL-CLOSED with EV001.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.gse_member_tracked(m public.group_members) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('payout_position', m.payout_position, 'payout_collected', m.payout_collected,
                            'payout_collected_at', public.evidence_ts(m.payout_collected_at), 'payout_amount', m.payout_amount)
$$;

CREATE OR REPLACE FUNCTION public.gse_capture_member() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_old jsonb := public.gse_member_tracked(OLD); v_new jsonb := public.gse_member_tracked(NEW);
  v_changes jsonb := '{}'::jsonb; v_k text; v_type text; v_rotation integer; v_detail jsonb := '{}'::jsonb; v_attempted jsonb; v_fail_closed boolean;
BEGIN
  FOR v_k IN SELECT jsonb_object_keys(v_new) LOOP
    IF (v_old -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', v_old -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  IF v_changes = '{}'::jsonb THEN RETURN NULL; END IF;

  IF OLD.payout_collected IS DISTINCT FROM NEW.payout_collected THEN
    v_type := CASE WHEN NEW.payout_collected THEN 'payout_recorded' ELSE 'payout_flags_cleared' END;
  ELSIF OLD.payout_position IS DISTINCT FROM NEW.payout_position THEN
    v_type := CASE WHEN NEW.payout_position IS NULL THEN 'position_cleared' ELSE 'position_assigned' END;
  ELSIF NEW.payout_collected IS NOT TRUE AND OLD.payout_collected IS NOT TRUE AND (NEW.payout_collected_at IS NULL AND NEW.payout_amount IS NULL) THEN
    v_type := 'payout_flags_cleared';
  ELSE
    v_type := 'payout_recorded';
  END IF;

  SELECT gr.rotation_number INTO v_rotation FROM public.group_rotations gr WHERE gr.group_id = NEW.group_id ORDER BY gr.rotation_number DESC LIMIT 1;
  IF v_type = 'payout_flags_cleared' AND v_rotation IS NOT NULL THEN
    v_detail := v_detail || jsonb_build_object('cleared_belongs_to_rotation', v_rotation - 1, 'note', 'rotation_number is the rotation in force when the reset ran (a renewal inserts the new rotation first)');
  END IF;
  IF v_type = 'payout_recorded' THEN v_detail := v_detail || jsonb_build_object('payout_tx', 'deferred'); END IF;
  v_detail := v_detail || jsonb_build_object('request_role', current_setting('role', true));
  v_fail_closed := (v_type <> 'payout_recorded');
  v_attempted := jsonb_build_object('event_type', v_type, 'entity_id', NEW.id, 'changes', v_changes, 'after', v_new);

  BEGIN
    INSERT INTO public.group_schedule_events
      (entity, entity_id, group_id, user_id, rotation_number, event_type, provenance,
       old_payout_position, new_payout_position, old_payout_collected, new_payout_collected,
       old_payout_collected_at, new_payout_collected_at, old_payout_amount, new_payout_amount, recorded_at, changes, after, detail)
    VALUES
      ('member', NEW.id, NEW.group_id, NEW.user_id, v_rotation, v_type, 'live',
       OLD.payout_position, NEW.payout_position, OLD.payout_collected, NEW.payout_collected,
       OLD.payout_collected_at, NEW.payout_collected_at, OLD.payout_amount, NEW.payout_amount, NEW.updated_at, v_changes, v_new, v_detail);
  EXCEPTION
    WHEN lock_not_available OR deadlock_detected OR serialization_failure OR query_canceled THEN RAISE;
    WHEN OTHERS THEN
      PERFORM public.evidence_record_failure('group_members', NEW.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, v_fail_closed);
  END;
  RETURN NULL;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_gse_member_payout ON public.group_members;
CREATE TRIGGER trg_gse_member_payout AFTER UPDATE OF payout_position, payout_collected, payout_collected_at, payout_amount ON public.group_members
  FOR EACH ROW WHEN (
       OLD.payout_position     IS DISTINCT FROM NEW.payout_position
    OR OLD.payout_collected    IS DISTINCT FROM NEW.payout_collected
    OR OLD.payout_collected_at IS DISTINCT FROM NEW.payout_collected_at
    OR OLD.payout_amount       IS DISTINCT FROM NEW.payout_amount)
  EXECUTE FUNCTION public.gse_capture_member();

-- divergence check: a member with NO event is expected to be in the default state (no position, nothing collected); anyone else must equal
-- their latest event's `after`.
CREATE OR REPLACE FUNCTION public.evidence_check_members(p_run uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE v_n integer;
BEGIN
  WITH last_state AS (
    SELECT DISTINCT ON (e.entity_id) e.entity_id, e.seq, e.after, e.occurred_at
      FROM public.group_schedule_events e WHERE e.entity = 'member' ORDER BY e.entity_id, e.seq DESC),
  diffs AS (
    SELECT m.id::text AS pk,
           COALESCE(l.after, jsonb_build_object('payout_position', NULL, 'payout_collected', false, 'payout_collected_at', NULL, 'payout_amount', NULL)) AS expected,
           public.gse_member_tracked(m) AS observed, l.seq AS last_seq, l.occurred_at AS last_at
      FROM public.group_members m LEFT JOIN last_state l ON l.entity_id = m.id
     WHERE COALESCE(l.after, jsonb_build_object('payout_position', NULL, 'payout_collected', false, 'payout_collected_at', NULL, 'payout_amount', NULL))
           IS DISTINCT FROM public.gse_member_tracked(m)),
  ins AS (
    INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed, last_event_seq, failure_id)
    SELECT p_run, 'group_members', d.pk, CASE WHEN f.id IS NOT NULL THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
           d.expected, d.observed, d.last_seq, f.id
      FROM diffs d
      LEFT JOIN LATERAL (SELECT cf.id FROM public.evidence_capture_failures cf
                          WHERE cf.source_table = 'group_members' AND cf.source_pk = d.pk
                            AND (d.last_at IS NULL OR cf.failed_at >= d.last_at) ORDER BY cf.id DESC LIMIT 1) f ON true
    RETURNING 1)
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END;
$fn$;

REVOKE ALL ON FUNCTION public.gse_member_tracked(public.group_members) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gse_capture_member()                     FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.evidence_check_members(uuid)             FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evidence_check_members(uuid) TO service_role;

COMMIT;
