-- Rollback for the PROPOSED 20261211100000_confirmed_outflow_evidence_guard.sql. NOT APPLIED.
-- Drops ONLY the two triggers and the function that migration created, and only when each (a) exists under its exact identity, (b) carries the 'fg30e:v1' marker and (c) matches the expected definition (function: language, return type, search_path setting and the md5 of its stored body with
-- carriage returns removed; triggers: function, timing and level). An expected object that exists but is unmarked or altered makes the rollback REFUSE and change nothing; an absent object is skipped with a notice. No DROP ... IF EXISTS, no CASCADE; no record, privilege or other object is touched.
-- The body hash below must change together with the function body in the UP file (a test enforces that). NOTE: after this rollback the evidence is unprotected again (see the UP file's finding).
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.transactions IN SHARE ROW EXCLUSIVE MODE;
DO $down$
DECLARE
  c_marker CONSTANT text := 'fg30e:v1'; c_body_md5 CONSTANT text := 'dbc089883ca07c4d07b48bf91c23e7db';
  v_fn oid; v_ins oid; v_upd oid; v_problems text := '';
BEGIN
  v_fn := to_regprocedure('public.guard_confirmed_outflow_evidence()');
  SELECT tr.oid INTO v_ins FROM pg_trigger tr WHERE tr.tgrelid = 'public.transactions'::regclass AND tr.tgname = 'trg_transactions_confirmed_outflow_evidence_insert' AND NOT tr.tgisinternal;
  SELECT tr.oid INTO v_upd FROM pg_trigger tr WHERE tr.tgrelid = 'public.transactions'::regclass AND tr.tgname = 'trg_transactions_confirmed_outflow_evidence_update' AND NOT tr.tgisinternal;
  IF v_fn IS NULL AND v_ins IS NULL AND v_upd IS NULL THEN RAISE NOTICE 'FG-30 evidence down: none of the expected objects exist; nothing to roll back'; RETURN; END IF;
  IF v_fn IS NOT NULL THEN
    IF obj_description(v_fn, 'pg_proc') IS DISTINCT FROM c_marker THEN v_problems := v_problems || ' function guard_confirmed_outflow_evidence() has no ' || c_marker || ' marker;';
    ELSIF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_fn AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql') AND p.prorettype = 'pg_catalog.trigger'::regtype AND p.proconfig = ARRAY['search_path=pg_catalog'] AND md5(replace(p.prosrc, E'\r', '')) = c_body_md5) THEN
      v_problems := v_problems || ' function guard_confirmed_outflow_evidence() carries the marker but its definition is not the expected one;';
    END IF;
  ELSE RAISE NOTICE 'FG-30 evidence down: function is absent; skipped'; END IF;
  IF v_ins IS NOT NULL THEN
    IF obj_description(v_ins, 'pg_trigger') IS DISTINCT FROM c_marker THEN v_problems := v_problems || ' insert trigger has no ' || c_marker || ' marker;';
    ELSIF NOT EXISTS (SELECT 1 FROM pg_trigger tr WHERE tr.oid = v_ins AND tr.tgfoid = v_fn AND tr.tgtype = 7 AND tr.tgnargs = 0) THEN v_problems := v_problems || ' insert trigger carries the marker but its definition is not the expected one;'; END IF;
  ELSE RAISE NOTICE 'FG-30 evidence down: insert trigger is absent; skipped'; END IF;
  IF v_upd IS NOT NULL THEN
    IF obj_description(v_upd, 'pg_trigger') IS DISTINCT FROM c_marker THEN v_problems := v_problems || ' update trigger has no ' || c_marker || ' marker;';
    ELSIF NOT EXISTS (SELECT 1 FROM pg_trigger tr WHERE tr.oid = v_upd AND tr.tgfoid = v_fn AND tr.tgtype = 19 AND tr.tgnargs = 0) THEN v_problems := v_problems || ' update trigger carries the marker but its definition is not the expected one;'; END IF;
  ELSE RAISE NOTICE 'FG-30 evidence down: update trigger is absent; skipped'; END IF;
  IF v_problems <> '' THEN RAISE EXCEPTION 'FG-30 evidence down refused; nothing was dropped:%', v_problems; END IF;
  IF v_upd IS NOT NULL THEN DROP TRIGGER trg_transactions_confirmed_outflow_evidence_update ON public.transactions; END IF;
  IF v_ins IS NOT NULL THEN DROP TRIGGER trg_transactions_confirmed_outflow_evidence_insert ON public.transactions; END IF;
  IF v_fn IS NOT NULL THEN DROP FUNCTION public.guard_confirmed_outflow_evidence(); END IF;
END
$down$;
COMMIT;
