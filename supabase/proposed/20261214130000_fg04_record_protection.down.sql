-- Rollback for the PROPOSED 20261214130000_fg04_record_protection.sql (revised 10 December 2026, founder-approved collision and ownership policy). NOT APPLIED.
-- Drops ONLY objects proven to belong to that migration: each of the ten expected objects must (a) exist under its exact identity, (b) carry the ownership marker 'fg04:v1', and (c) match its expected definition
-- (functions: language, return type, search_path setting and the md5 of the stored body with carriage returns removed; triggers: table, function, timing/level/events and argument list).
-- An expected object that EXISTS but has no marker or does not match makes the whole rollback REFUSE and change nothing. An expected object that is absent is skipped with a notice (so DOWN on a database where UP was never applied drops nothing).
-- No DROP ... IF EXISTS, no CASCADE. No record is touched; no privilege is changed (nothing is revoked from service_role); no unrelated trigger or function is touched.
-- REVISED 12 December 2026 (D2): the lifecycle body hash and the str_reports protection argument list include submission_reference, matching the revised UP file.
-- The body hashes below must change together with the function bodies in the UP file (a test enforces that).
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.risk_signals, public.fraud_flags, public.str_reports IN SHARE ROW EXCLUSIVE MODE;

DO $down$
DECLARE
  c_marker CONSTANT text := 'fg04:v1';
  f record; t record; v_oid oid; v_found int := 0; v_problems text := '';
BEGIN
  -- 1. verify every expected object BEFORE dropping anything
  FOR f IN SELECT * FROM (VALUES
      ('protect_risk_record',          '377c2f93ad7c19c7f27718631e2655e8'),
      ('protect_risk_record_truncate', '52d275805aaafd021009b14c6acadb91'),
      ('str_reports_lifecycle',        'bf663f8330c1bc14632be6a33ce3db04')) AS x(fname, body_md5) LOOP
    v_oid := to_regprocedure('public.' || f.fname || '()');
    IF v_oid IS NULL THEN RAISE NOTICE 'FG-04 down: function public.%() is absent; skipped', f.fname; CONTINUE; END IF;
    v_found := v_found + 1;
    IF obj_description(v_oid, 'pg_proc') IS DISTINCT FROM c_marker THEN v_problems := v_problems || format(' function %s() has no %s marker;', f.fname, c_marker); CONTINUE; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_oid AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql') AND p.prorettype = 'pg_catalog.trigger'::regtype
                      AND p.proconfig = ARRAY['search_path=pg_catalog'] AND md5(replace(p.prosrc, E'\r', '')) = f.body_md5) THEN
      v_problems := v_problems || format(' function %s() carries the marker but its definition is not the expected one;', f.fname);
    END IF;
  END LOOP;

  FOR t IN SELECT * FROM (VALUES
      ('risk_signals', 'trg_risk_signals_protect',      'protect_risk_record',          27, ''),
      ('risk_signals', 'trg_risk_signals_no_truncate',  'protect_risk_record_truncate', 34, ''),
      ('fraud_flags',  'trg_fraud_flags_protect',       'protect_risk_record',          27, 'status|updated_at'),
      ('fraud_flags',  'trg_fraud_flags_no_truncate',   'protect_risk_record_truncate', 34, ''),
      ('str_reports',  'trg_str_reports_protect',       'protect_risk_record',          27, 'status|reviewed_by|reviewed_at|review_notes|submitted_by|submitted_at|submission_reference|updated_at'),
      ('str_reports',  'trg_str_reports_lifecycle',     'str_reports_lifecycle',        19, ''),
      ('str_reports',  'trg_str_reports_no_truncate',   'protect_risk_record_truncate', 34, '')) AS x(tbl, trg, fname, tgtype, args) LOOP
    SELECT tr.oid INTO v_oid FROM pg_trigger tr WHERE tr.tgrelid = ('public.' || t.tbl)::regclass AND tr.tgname = t.trg AND NOT tr.tgisinternal;
    IF v_oid IS NULL THEN RAISE NOTICE 'FG-04 down: trigger %.% is absent; skipped', t.tbl, t.trg; CONTINUE; END IF;
    v_found := v_found + 1;
    IF obj_description(v_oid, 'pg_trigger') IS DISTINCT FROM c_marker THEN v_problems := v_problems || format(' trigger %s.%s has no %s marker;', t.tbl, t.trg, c_marker); CONTINUE; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger tr WHERE tr.oid = v_oid AND tr.tgfoid = to_regprocedure('public.' || t.fname || '()') AND tr.tgtype = t.tgtype
                      AND trim(both '|' from replace(encode(tr.tgargs, 'escape'), '\000', '|')) = t.args) THEN
      v_problems := v_problems || format(' trigger %s.%s carries the marker but its definition is not the expected one;', t.tbl, t.trg);
    END IF;
  END LOOP;

  IF v_problems <> '' THEN RAISE EXCEPTION 'FG-04 down refused; nothing was dropped:%', v_problems; END IF;
  IF v_found = 0 THEN RAISE NOTICE 'FG-04 down: none of the expected objects exist; nothing to roll back'; RETURN; END IF;

  -- 2. every object that exists is proven to belong to the migration: drop exactly those (triggers first, then functions)
  FOR t IN SELECT * FROM (VALUES
      ('risk_signals', 'trg_risk_signals_protect'), ('risk_signals', 'trg_risk_signals_no_truncate'), ('fraud_flags', 'trg_fraud_flags_protect'), ('fraud_flags', 'trg_fraud_flags_no_truncate'),
      ('str_reports', 'trg_str_reports_protect'), ('str_reports', 'trg_str_reports_lifecycle'), ('str_reports', 'trg_str_reports_no_truncate')) AS x(tbl, trg) LOOP
    IF EXISTS (SELECT 1 FROM pg_trigger tr WHERE tr.tgrelid = ('public.' || t.tbl)::regclass AND tr.tgname = t.trg AND NOT tr.tgisinternal) THEN EXECUTE format('DROP TRIGGER %I ON public.%I', t.trg, t.tbl); END IF;
  END LOOP;
  FOR f IN SELECT unnest(ARRAY['str_reports_lifecycle', 'protect_risk_record_truncate', 'protect_risk_record']) AS fname LOOP
    IF to_regprocedure('public.' || f.fname || '()') IS NOT NULL THEN EXECUTE format('DROP FUNCTION public.%I()', f.fname); END IF;
  END LOOP;
END
$down$;
COMMIT;
