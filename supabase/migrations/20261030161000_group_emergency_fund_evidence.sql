-- Stage 1 / M1b: Emergency Fund coverage -> debt -> repayment evidence (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md §7, revision 2.1).
-- Depends on M1 (20261030160000): the shared log, failure ledger, helpers and protection.
-- Chiuba-dev only until a separate production decision. Rollback: supabase/proposed/20261030161000_group_emergency_fund_evidence.down.sql
--
-- WHAT: records, in the SAME log as the obligation (keyed by group_cycle_contributions.id, which every debt already carries), when a debt is
-- opened (naming the obligation and the disbursement transaction), when its link to the disbursement/amount/note is later overwritten by a
-- reconcile pass (the source column is overwritten; the first value is preserved here), when its status changes, and each repayment BY
-- REFERENCE to its transaction. No repayment amount is copied (the transaction/ledger is authoritative); the ONLY copied figure is the debt's
-- original_amount, because the source overwrites it.
--
-- FAILURE POLICY: fail-closed with EV001. These triggers run inside the atomic SQL functions process_group_payout_with_debt_repayment and
-- process_emergency_fund_debt_voluntary_repayment and the checked reconcile upsert; a failure rolls the whole function back (money and debt
-- rows together), which is consistent. A failed payout attempt is retried by the scheduler (design §8.6 J10, J11).
-- INSTALLATION: procedure P-A (one transaction, both tables locked; baseline = one INSERT ... SELECT over the locked table only).

BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.group_emergency_fund_debts, public.group_emergency_fund_debt_repayments IN SHARE ROW EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION public.goe_ef_tracked(d public.group_emergency_fund_debts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('status', d.status, 'disbursement_transaction_id', d.disbursement_transaction_id,
                            'original_amount', d.original_amount, 'reconciliation_note', d.reconciliation_note,
                            'group_cycle_contribution_id', d.group_cycle_contribution_id)
$$;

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
    WHEN lock_not_available OR deadlock_detected OR serialization_failure OR query_canceled THEN RAISE;
    WHEN OTHERS THEN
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
    WHEN lock_not_available OR deadlock_detected OR serialization_failure OR query_canceled THEN RAISE;
    WHEN OTHERS THEN
      PERFORM public.evidence_record_failure('group_emergency_fund_debt_repayments', NEW.id::text, TG_OP, SQLSTATE, SQLERRM, v_attempted, true);
  END;
  RETURN NULL;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_goe_ef_debt_insert ON public.group_emergency_fund_debts;
CREATE TRIGGER trg_goe_ef_debt_insert AFTER INSERT ON public.group_emergency_fund_debts
  FOR EACH ROW EXECUTE FUNCTION public.goe_ef_capture_debt();
DROP TRIGGER IF EXISTS trg_goe_ef_debt_update ON public.group_emergency_fund_debts;
CREATE TRIGGER trg_goe_ef_debt_update AFTER UPDATE ON public.group_emergency_fund_debts
  FOR EACH ROW WHEN (
       OLD.status                      IS DISTINCT FROM NEW.status
    OR OLD.disbursement_transaction_id IS DISTINCT FROM NEW.disbursement_transaction_id
    OR OLD.original_amount             IS DISTINCT FROM NEW.original_amount
    OR OLD.reconciliation_note         IS DISTINCT FROM NEW.reconciliation_note
    OR OLD.group_cycle_contribution_id IS DISTINCT FROM NEW.group_cycle_contribution_id)
  EXECUTE FUNCTION public.goe_ef_capture_debt();
DROP TRIGGER IF EXISTS trg_goe_ef_repayment_insert ON public.group_emergency_fund_debt_repayments;
CREATE TRIGGER trg_goe_ef_repayment_insert AFTER INSERT ON public.group_emergency_fund_debt_repayments
  FOR EACH ROW EXECUTE FUNCTION public.goe_ef_capture_repayment();

-- divergence check for debts and repayments (one statement = one snapshot each)
CREATE OR REPLACE FUNCTION public.evidence_check_debts(p_run uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE v_n integer; v_m integer; v_installed timestamptz;
BEGIN
  WITH last_state AS (
    SELECT DISTINCT ON (e.ef_debt_id) e.ef_debt_id, e.seq, e.after, e.occurred_at
      FROM public.group_obligation_events e
     WHERE e.ef_debt_id IS NOT NULL AND e.event_type IN ('baseline','ef_debt_opened','ef_debt_link_changed','ef_debt_status_changed')
     ORDER BY e.ef_debt_id, e.seq DESC),
  src AS (SELECT d.id, public.goe_ef_tracked(d) AS tracked FROM public.group_emergency_fund_debts d),
  diffs AS (
    SELECT s.id::text AS pk, l.after AS expected, s.tracked AS observed, l.seq AS last_seq, l.occurred_at AS last_at
      FROM src s LEFT JOIN last_state l ON l.ef_debt_id = s.id
     WHERE l.ef_debt_id IS NULL OR l.after IS DISTINCT FROM s.tracked),
  ins AS (
    INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed, last_event_seq, failure_id)
    SELECT p_run, 'group_emergency_fund_debts', d.pk, CASE WHEN f.id IS NOT NULL THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
           d.expected, d.observed, d.last_seq, f.id
      FROM diffs d
      LEFT JOIN LATERAL (SELECT cf.id FROM public.evidence_capture_failures cf
                          WHERE cf.source_table = 'group_emergency_fund_debts' AND cf.source_pk = d.pk
                            AND (d.last_at IS NULL OR cf.failed_at >= d.last_at) ORDER BY cf.id DESC LIMIT 1) f ON true
    RETURNING 1)
  SELECT count(*) INTO v_n FROM ins;

  -- repayments recorded after installation must each have an event naming their transaction
  SELECT min(e.occurred_at) INTO v_installed FROM public.group_obligation_events e WHERE e.provenance = 'baseline' AND e.ef_debt_id IS NOT NULL;
  IF v_installed IS NOT NULL THEN
    WITH missing AS (
      SELECT r.id::text AS pk FROM public.group_emergency_fund_debt_repayments r
       WHERE r.created_at > v_installed
         AND NOT EXISTS (SELECT 1 FROM public.group_obligation_events e
                          WHERE e.event_type = 'ef_repayment_recorded' AND e.ef_debt_id = r.debt_id AND e.ef_repayment_transaction_id = r.transaction_id)),
    ins2 AS (
      INSERT INTO public.evidence_divergence_findings (run_id, source_table, source_pk, kind, expected, observed)
      SELECT p_run, 'group_emergency_fund_debt_repayments', m.pk,
             CASE WHEN EXISTS (SELECT 1 FROM public.evidence_capture_failures cf WHERE cf.source_table = 'group_emergency_fund_debt_repayments' AND cf.source_pk = m.pk)
                  THEN 'known_capture_failure' ELSE 'unexplained_divergence' END,
             NULL, jsonb_build_object('repayment_without_event', true)
        FROM missing m RETURNING 1)
    SELECT count(*) INTO v_m FROM ins2;
    v_n := v_n + v_m;
  END IF;
  RETURN v_n;
END;
$fn$;

REVOKE ALL ON FUNCTION public.goe_ef_tracked(public.group_emergency_fund_debts) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.goe_ef_capture_debt()      FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.goe_ef_capture_repayment() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.evidence_check_debts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evidence_check_debts(uuid) TO service_role;

-- baseline: the debt state found at installation (one statement, locked table only). Repayments are not baselined: each repayment is
-- an immutable row of its own with a transaction; only repayments recorded after installation get events.
INSERT INTO public.group_obligation_events
  (obligation_id, group_id, cycle_number, member_id, user_id, event_type, provenance, changes, after, ef_debt_id,
   ef_disbursement_transaction_id, ef_original_amount, detail)
SELECT d.group_cycle_contribution_id, d.group_id, d.cycle_number, d.member_id, d.user_id, 'baseline', 'baseline', '{}'::jsonb, public.goe_ef_tracked(d), d.id,
       d.disbursement_transaction_id, d.original_amount,
       jsonb_build_object('installation_id', inst.id, 'installed_at', public.evidence_ts(now()), 'source', 'installation_snapshot',
                          'transition_time', 'unknown', 'debt_status_at_install', d.status)
  FROM public.group_emergency_fund_debts d
  CROSS JOIN (SELECT gen_random_uuid() AS id) inst
 WHERE NOT EXISTS (SELECT 1 FROM public.group_obligation_events e WHERE e.ef_debt_id = d.id);

COMMIT;
