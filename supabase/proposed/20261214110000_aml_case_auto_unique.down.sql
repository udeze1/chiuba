-- Rollback for the PROPOSED 20261214110000_aml_case_auto_unique.sql. NOT APPLIED.
-- Drops ONLY uq_aml_cases_auto_undecided_key, and only when it carries the 'aml1:v1' marker and the expected shape (unique, on aml_cases, two columns, one expression, a partial predicate naming amlKey).
-- An index that exists but is unmarked or altered makes the rollback REFUSE and change nothing; an absent one is skipped with a notice. No table, row or evidence is changed, so the rollback loses nothing.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $down$
DECLARE
  c_marker CONSTANT text := 'aml1:v1';
BEGIN
  IF to_regclass('public.uq_aml_cases_auto_undecided_key') IS NULL THEN RAISE NOTICE 'AML uniqueness down: the index does not exist; nothing to roll back'; RETURN; END IF;
  IF obj_description(to_regclass('public.uq_aml_cases_auto_undecided_key'), 'pg_class') IS DISTINCT FROM c_marker THEN RAISE EXCEPTION 'AML uniqueness down refused; nothing was dropped: uq_aml_cases_auto_undecided_key has no % marker', c_marker; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = to_regclass('public.uq_aml_cases_auto_undecided_key') AND i.indrelid = 'public.aml_cases'::regclass AND i.indisunique AND i.indnatts = 2 AND i.indexprs IS NOT NULL AND i.indpred IS NOT NULL
                 AND pg_get_expr(i.indpred, i.indrelid) LIKE '%amlKey%') THEN
    RAISE EXCEPTION 'AML uniqueness down refused; nothing was dropped: uq_aml_cases_auto_undecided_key carries the marker but its definition is not the expected one';
  END IF;
  DROP INDEX IF EXISTS public.uq_aml_cases_auto_undecided_key;
END
$down$;
COMMIT;
