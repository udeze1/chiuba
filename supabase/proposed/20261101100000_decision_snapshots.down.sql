-- Rollback of 20261101100000_decision_snapshots.sql.
-- GUARDED: dropping the tables DESTROYS the preserved decision history (the immutability triggers do not stop DROP TABLE). This script therefore REFUSES to run while any
-- snapshot, link or failure row exists, unless the session first sets  SET chiuba.allow_snapshot_drop = 'yes';  (export the rows first). To stop capturing WITHOUT
-- losing history use the non-destructive form instead:  ALTER TABLE public.trust_engine DISABLE TRIGGER trg_trust_engine_decision_snapshot;  and leave ENABLE_DECISION_SNAPSHOTS unset.
BEGIN;
DO $$ BEGIN
  IF to_regclass('public.decision_snapshots') IS NOT NULL
     AND ((SELECT count(*) FROM public.decision_snapshots) + (SELECT count(*) FROM public.decision_snapshot_links) + (SELECT count(*) FROM public.decision_snapshot_failures)) > 0
     AND coalesce(current_setting('chiuba.allow_snapshot_drop', true), '') <> 'yes' THEN
    RAISE EXCEPTION 'decision snapshot rollback refused: recorded decisions exist. Export them, then SET chiuba.allow_snapshot_drop = ''yes'', or disable the Trust trigger instead.' USING ERRCODE = 'DS403';
  END IF;
END $$;
DROP TRIGGER IF EXISTS trg_trust_engine_decision_snapshot ON public.trust_engine;
DROP FUNCTION IF EXISTS public.capture_trust_change_snapshot();
DROP FUNCTION IF EXISTS public.reconcile_trust_snapshot_gap(uuid, text);
DROP FUNCTION IF EXISTS public.report_decision_snapshot_gaps(timestamptz);
DROP FUNCTION IF EXISTS public.decision_payout_ranking_inputs(uuid);
DROP FUNCTION IF EXISTS public.link_decision_snapshots(uuid, uuid, text, text, uuid);
DROP FUNCTION IF EXISTS public.record_decision_snapshot(jsonb, jsonb);
DROP TABLE IF EXISTS public.decision_snapshot_failures;
DROP TABLE IF EXISTS public.decision_snapshot_links;
DROP TABLE IF EXISTS public.decision_snapshot_candidates;
DROP TABLE IF EXISTS public.decision_snapshots;
DROP FUNCTION IF EXISTS public.decision_snapshot_immutable();
COMMIT;
