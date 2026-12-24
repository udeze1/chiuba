-- Stage 1 / M3: capture-trigger derivation-query protection (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md section 14.7).
-- WHY: in the capture-first triggers every lookup that derives an event (schedule, transaction and ledger reads, classification) ran OUTSIDE the block that records a
-- capture failure, so an error there aborted the business statement with a raw error instead of being recorded. Now the whole derivation and the insert share ONE block.
-- A failure records one failure row (capture-first), or raises EV001 where that path is fail-closed. Cancellation, timeouts and other aborting conditions are re-raised,
-- never recorded. The business statement and its trigger writes still roll back or commit together. Functions replaced: evidence_record_failure, goe_capture,
-- gse_capture_cycle, gse_capture_member; added: evidence_is_abort_condition. The fail-closed EF debt/repayment functions are unchanged (an error there already aborts the statement).
-- Chiuba-dev only. Forward-only: it replaces function bodies and changes no table, row, trigger, mode or privilege. Rollback (supabase/proposed/) restores the earlier bodies.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.evidence_is_abort_condition(p_sqlstate text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  -- Conditions that must reach the caller instead of being recorded as an evidence-capture failure: query cancellation and statement timeout (57014),
  -- lock timeout (55P03), the whole transaction-rollback class (40: deadlock 40P01, serialization failure 40001), insufficient resources (53: out of memory,
  -- disk full), operator intervention / shutdown (57), idle-in-transaction and transaction timeouts (25P03, 25P04).
  SELECT p_sqlstate IN ('55P03', '25P03', '25P04') OR p_sqlstate LIKE '40%' OR p_sqlstate LIKE '53%' OR p_sqlstate LIKE '57%'
$$;
REVOKE ALL ON FUNCTION public.evidence_is_abort_condition(text) FROM PUBLIC, anon, authenticated, service_role;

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
    WHEN OTHERS THEN
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      RAISE WARNING 'evidence_capture_unrecorded: % on % pk % (capture error: %; failure-ledger error: %)', p_op, p_table, p_pk, p_message, SQLERRM;
  END;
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
  -- Only column reads happen out here. Every derivation query below runs INSIDE the block whose handler records the failure.
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  v_attempted := jsonb_build_object('obligation_id', r.id, 'provenance', 'live', 'detail', jsonb_build_object('stage', 'derivation_incomplete', 'tg_op', TG_OP));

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

    INSERT INTO public.group_obligation_events
      (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, from_status, to_status, changes, after,
       transaction_id, due_at, grace_ends_at, payment_at_ledger, tx_created_at, row_paid_at, recorded_at, recovers_seq, detail)
    VALUES
      (r.id, r.group_id, r.cycle_number, r.member_id, r.user_id, v_type, 'live', v_from, v_to, v_changes, COALESCE(v_new, '{}'::jsonb),
       r.transaction_id, v_due, v_grace, v_pay_at, v_tx_created, r.paid_at, r.updated_at, v_recovers, v_detail);
  EXCEPTION
    WHEN OTHERS THEN
      -- cancellations, timeouts and transaction-aborting conditions are never turned into a recorded failure
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      PERFORM public.evidence_record_failure('group_cycle_contributions', r.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, false);
  END;
  RETURN NULL;
END;
$fn$;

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
    v_old_rec := OLD.payout_recipient_user_id; v_old_pos := OLD.payout_position; v_old_due := OLD.due_date; v_old_grace := OLD.grace_ends_at; v_old_status := OLD.status;
  END IF;
  IF TG_OP <> 'DELETE' THEN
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

  v_fail_closed := (v_type <> 'cycle_status_changed');
  v_attempted := jsonb_build_object('event_type', v_type, 'entity_id', r.id, 'detail', jsonb_build_object('stage', 'derivation_incomplete', 'tg_op', TG_OP));

  BEGIN
  IF TG_OP <> 'INSERT' THEN v_old := public.gse_cycle_tracked(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN v_new := public.gse_cycle_tracked(NEW); END IF;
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
  v_attempted := jsonb_build_object('event_type', v_type, 'entity_id', r.id, 'changes', v_changes, 'after', v_new);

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
    WHEN OTHERS THEN
      -- cancellations, timeouts and transaction-aborting conditions are never turned into a recorded failure
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      PERFORM public.evidence_record_failure('group_cycles', r.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, v_fail_closed);
  END;
  RETURN NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.gse_capture_member() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_old jsonb; v_new jsonb;
  v_changes jsonb := '{}'::jsonb; v_k text; v_type text; v_rotation integer; v_detail jsonb := '{}'::jsonb; v_attempted jsonb; v_fail_closed boolean;
BEGIN
  IF OLD.payout_collected IS DISTINCT FROM NEW.payout_collected THEN
    v_type := CASE WHEN NEW.payout_collected THEN 'payout_recorded' ELSE 'payout_flags_cleared' END;
  ELSIF OLD.payout_position IS DISTINCT FROM NEW.payout_position THEN
    v_type := CASE WHEN NEW.payout_position IS NULL THEN 'position_cleared' ELSE 'position_assigned' END;
  ELSIF NEW.payout_collected IS NOT TRUE AND OLD.payout_collected IS NOT TRUE AND (NEW.payout_collected_at IS NULL AND NEW.payout_amount IS NULL) THEN
    v_type := 'payout_flags_cleared';
  ELSE
    v_type := 'payout_recorded';
  END IF;

  v_fail_closed := (v_type <> 'payout_recorded');
  v_attempted := jsonb_build_object('event_type', v_type, 'entity_id', NEW.id, 'detail', jsonb_build_object('stage', 'derivation_incomplete', 'tg_op', TG_OP));

  BEGIN
  v_old := public.gse_member_tracked(OLD); v_new := public.gse_member_tracked(NEW);
  FOR v_k IN SELECT jsonb_object_keys(v_new) LOOP
    IF (v_old -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', v_old -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  IF v_changes = '{}'::jsonb THEN RETURN NULL; END IF;

  SELECT gr.rotation_number INTO v_rotation FROM public.group_rotations gr WHERE gr.group_id = NEW.group_id ORDER BY gr.rotation_number DESC LIMIT 1;
  IF v_type = 'payout_flags_cleared' AND v_rotation IS NOT NULL THEN
    v_detail := v_detail || jsonb_build_object('cleared_belongs_to_rotation', v_rotation - 1, 'note', 'rotation_number is the rotation in force when the reset ran (a renewal inserts the new rotation first)');
  END IF;
  IF v_type = 'payout_recorded' THEN v_detail := v_detail || jsonb_build_object('payout_tx', 'deferred'); END IF;
  v_detail := v_detail || jsonb_build_object('request_role', current_setting('role', true));
  v_attempted := jsonb_build_object('event_type', v_type, 'entity_id', NEW.id, 'changes', v_changes, 'after', v_new);

    INSERT INTO public.group_schedule_events
      (entity, entity_id, group_id, user_id, rotation_number, event_type, provenance,
       old_payout_position, new_payout_position, old_payout_collected, new_payout_collected,
       old_payout_collected_at, new_payout_collected_at, old_payout_amount, new_payout_amount, recorded_at, changes, after, detail)
    VALUES
      ('member', NEW.id, NEW.group_id, NEW.user_id, v_rotation, v_type, 'live',
       OLD.payout_position, NEW.payout_position, OLD.payout_collected, NEW.payout_collected,
       OLD.payout_collected_at, NEW.payout_collected_at, OLD.payout_amount, NEW.payout_amount, NEW.updated_at, v_changes, v_new, v_detail);
  EXCEPTION
    WHEN OTHERS THEN
      -- cancellations, timeouts and transaction-aborting conditions are never turned into a recorded failure
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      PERFORM public.evidence_record_failure('group_members', NEW.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, v_fail_closed);
  END;
  RETURN NULL;
END;
$fn$;

REVOKE ALL ON FUNCTION public.evidence_record_failure(text, text, text, text, text, jsonb, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.goe_capture() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gse_capture_cycle() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gse_capture_member() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
