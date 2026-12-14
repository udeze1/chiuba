-- Rollback for the PROPOSED 20261214100000_responsibility_assignments.sql. NOT APPLIED.
-- Drops the table, its trigger function and triggers ONLY when each carries the 'ra:v1' marker AND the table holds NO rows. If any assignment history exists the rollback REFUSES and changes nothing: history is evidence and must be archived by a person, never silently deleted.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.responsibility_assignments IN ACCESS EXCLUSIVE MODE;
DO $down$
DECLARE v_rows bigint; v_fn oid := to_regprocedure('public.responsibility_assignments_append_only()'); v_tbl oid := to_regclass('public.responsibility_assignments'); v_problems text := ''; t text;
BEGIN
  IF v_tbl IS NULL AND v_fn IS NULL THEN RAISE NOTICE 'responsibility down: nothing to roll back'; RETURN; END IF;
  IF v_tbl IS NOT NULL AND obj_description(v_tbl, 'pg_class') IS DISTINCT FROM 'ra:v1' THEN v_problems := v_problems || ' table has no ra:v1 marker;'; END IF;
  IF v_fn IS NOT NULL AND obj_description(v_fn, 'pg_proc') IS DISTINCT FROM 'ra:v1' THEN v_problems := v_problems || ' function has no ra:v1 marker;'; END IF;
  IF v_tbl IS NOT NULL THEN
    FOREACH t IN ARRAY ARRAY['trg_responsibility_assignments_no_change', 'trg_responsibility_assignments_no_truncate'] LOOP
      IF EXISTS (SELECT 1 FROM pg_trigger tr WHERE tr.tgrelid = v_tbl AND tr.tgname = t AND NOT tr.tgisinternal AND obj_description(tr.oid, 'pg_trigger') IS DISTINCT FROM 'ra:v1') THEN v_problems := v_problems || ' trigger ' || t || ' has no ra:v1 marker;'; END IF;
    END LOOP;
    SELECT count(*) INTO v_rows FROM public.responsibility_assignments;
    IF v_rows > 0 THEN v_problems := v_problems || ' the table holds ' || v_rows || ' history row(s) that must be archived first;'; END IF;
  END IF;
  IF v_problems <> '' THEN RAISE EXCEPTION 'responsibility down refused; nothing was dropped:%', v_problems; END IF;
  IF v_tbl IS NOT NULL THEN DROP TABLE public.responsibility_assignments; END IF;
  IF v_fn IS NOT NULL THEN DROP FUNCTION public.responsibility_assignments_append_only(); END IF;
END
$down$;
COMMIT;
