-- Stage 1 / M4: the fail-closed Emergency Fund capture functions re-raise aborting conditions with their own error (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md section 14.8).
-- WHY: M1b's handlers listed only lock timeout, deadlock, serialization and cancellation, so an out-of-memory (53) or shutdown (57) error inside the capture was relabelled EV001 'evidence capture failed'.
-- The statement was still aborted and rolled back (fail-closed), but the caller could no longer tell a resource problem from an evidence problem. Uses evidence_is_abort_condition() from M3.
-- Chiuba-dev only. Forward-only: replaces two function bodies; no table, row, trigger, mode, owner or privilege changes.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.goe_ef_capture_debt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_type text; v_old jsonb; v_new jsonb := public.goe_ef_tracked(NEW); v_changes jsonb := '{}'::jsonb; v_k text; v_attempted jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_type := 'ef_debt_opened'; v_old := NULL;
  ELSE
    v_old := public.goe_ef_tracked(OLD);
    IF OLD.disbursement_transaction_id IS DISTINCT FROM NEW.disbursement_transaction_id
       OR OLD.original_amount IS DISTINCT FROM NEW.original_amount
       OR OLD.reconciliation_note IS DISTINCT FROM NEW.reconciliation_note
       OR OLD.group_cycle_contribution_id IS DISTINCT FROM NEW.group_cycle_contribution_id THEN
      v_type := 'ef_debt_link_changed';
    ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
      v_type := 'ef_debt_status_changed';
    ELSE
      RETURN NULL;   -- nothing tracked changed (repaid_amount / remaining_amount / reminder timestamps are caches)
    END IF;
  END IF;
  FOR v_k IN SELECT jsonb_object_keys(v_new) LOOP
    IF (v_old -> v_k) IS DISTINCT FROM (v_new -> v_k) THEN
      v_changes := v_changes || jsonb_build_object(v_k, jsonb_build_object('old', v_old -> v_k, 'new', v_new -> v_k));
    END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' AND v_changes = '{}'::jsonb THEN RETURN NULL; END IF;

  v_attempted := jsonb_build_object('event_type', v_type, 'ef_debt_id', NEW.id, 'obligation_id', NEW.group_cycle_contribution_id, 'changes', v_changes, 'after', v_new);
  BEGIN
    INSERT INTO public.group_obligation_events
      (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, changes, after, ef_debt_id,
       ef_disbursement_transaction_id, ef_original_amount, detail)
    VALUES
      (NEW.group_cycle_contribution_id, NEW.group_id, NEW.cycle_number, NEW.member_id, NEW.user_id, v_type, 'live', v_changes, v_new, NEW.id,
       NEW.disbursement_transaction_id,
       CASE WHEN v_type IN ('ef_debt_opened','ef_debt_link_changed') THEN NEW.original_amount END,
       jsonb_build_object('request_role', current_setting('role', true)));
  EXCEPTION
    WHEN OTHERS THEN
      -- cancellations, timeouts, resource and shutdown conditions keep their own error; only ordinary failures become EV001
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      PERFORM public.evidence_record_failure('group_emergency_fund_debts', NEW.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, true);
  END;
  RETURN NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.goe_ef_capture_repayment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE d public.group_emergency_fund_debts; v_after jsonb; v_attempted jsonb;
BEGIN
  SELECT * INTO d FROM public.group_emergency_fund_debts WHERE id = NEW.debt_id;
  v_after := jsonb_build_object('repayment_id', NEW.id, 'transaction_id', NEW.transaction_id, 'repayment_type', NEW.repayment_type);
  v_attempted := jsonb_build_object('event_type', 'ef_repayment_recorded', 'ef_debt_id', NEW.debt_id, 'after', v_after);
  BEGIN
    IF NOT FOUND THEN RAISE EXCEPTION 'repayment % references a debt that does not exist', NEW.id; END IF;
    INSERT INTO public.group_obligation_events
      (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, changes, after, ef_debt_id,
       ef_disbursement_transaction_id, ef_repayment_transaction_id, transaction_id, detail)
    VALUES
      (d.group_cycle_contribution_id, d.group_id, d.cycle_number, d.member_id, d.user_id, 'ef_repayment_recorded', 'live', v_after, v_after, NEW.debt_id,
       d.disbursement_transaction_id, NEW.transaction_id, NEW.transaction_id,
       jsonb_build_object('repayment_type', NEW.repayment_type, 'repayment_id', NEW.id, 'request_role', current_setting('role', true)));
  EXCEPTION
    WHEN OTHERS THEN
      -- cancellations, timeouts, resource and shutdown conditions keep their own error; only ordinary failures become EV001
      IF public.evidence_is_abort_condition(SQLSTATE) THEN RAISE; END IF;
      PERFORM public.evidence_record_failure('group_emergency_fund_debt_repayments', NEW.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, true);
  END;
  RETURN NULL;
END;
$fn$;

REVOKE ALL ON FUNCTION public.goe_ef_capture_debt() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.goe_ef_capture_repayment() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
