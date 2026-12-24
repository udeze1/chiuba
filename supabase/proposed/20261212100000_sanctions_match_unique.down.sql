-- Rollback for the PROPOSED 20261212100000_sanctions_match_unique.sql. NOT APPLIED.
-- Drops ONLY the two unique indexes that migration created, and only when each exists under its exact name, carries the 'fg12d:v1' marker and has the expected shape (unique, on the expected table, two columns, one expression, a partial predicate naming the match key).
-- An expected index that exists but is unmarked or altered makes the rollback REFUSE and change nothing; an absent one is skipped with a notice. No table, row or evidence is changed, so the rollback loses nothing.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $down$
DECLARE
  c_marker CONSTANT text := 'fg12d:v1';
  v_problems text := '';
  r record;
BEGIN
  IF to_regclass('public.uq_aml_cases_sanctions_undecided_match') IS NULL AND to_regclass('public.uq_fraud_flags_sanctions_open_match') IS NULL THEN RAISE NOTICE 'FG-12 uniqueness down: neither index exists; nothing to roll back'; RETURN; END IF;
  FOR r IN SELECT * FROM (VALUES ('uq_aml_cases_sanctions_undecided_match', 'aml_cases'), ('uq_fraud_flags_sanctions_open_match', 'fraud_flags')) AS v(idx, tbl) LOOP
    IF to_regclass('public.' || r.idx) IS NULL THEN RAISE NOTICE 'FG-12 uniqueness down: % is absent; skipped', r.idx; CONTINUE; END IF;
    IF obj_description(to_regclass('public.' || r.idx), 'pg_class') IS DISTINCT FROM c_marker THEN v_problems := v_problems || ' ' || r.idx || ' has no ' || c_marker || ' marker;';
    ELSIF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = to_regclass('public.' || r.idx) AND i.indrelid = ('public.' || r.tbl)::regclass AND i.indisunique AND i.indnatts = 2 AND i.indexprs IS NOT NULL AND i.indpred IS NOT NULL
                          AND pg_get_expr(i.indpred, i.indrelid) LIKE '%matchKey%') THEN
      v_problems := v_problems || ' ' || r.idx || ' carries the marker but its definition is not the expected one;';
    END IF;
  END LOOP;
  IF v_problems <> '' THEN RAISE EXCEPTION 'FG-12 uniqueness down refused; nothing was dropped:%', v_problems; END IF;
  DROP INDEX IF EXISTS public.uq_aml_cases_sanctions_undecided_match;
  DROP INDEX IF EXISTS public.uq_fraud_flags_sanctions_open_match;
END
$down$;
COMMIT;
