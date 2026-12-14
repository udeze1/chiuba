-- Rollback for the PROPOSED 20261214120000_str_submission_reference.sql. NOT APPLIED.
-- Drops ONLY public.str_reports.submission_reference, and only when it carries the 'strref:v1' marker, is nullable text, and holds NO recorded value. A filing reference is regulatory evidence: if ANY row has one, the rollback REFUSES and changes nothing (copy the references somewhere preserved first).
-- An absent column is a no-op with a notice. An unmarked or altered column makes the rollback REFUSE.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $down$
DECLARE
  v_recorded bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'str_reports' AND column_name = 'submission_reference') THEN RAISE NOTICE 'STR reference down: the column does not exist; nothing to roll back'; RETURN; END IF;
  IF col_description('public.str_reports'::regclass, (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.str_reports'::regclass AND attname = 'submission_reference')) IS DISTINCT FROM 'strref:v1' THEN RAISE EXCEPTION 'STR reference down refused; nothing was dropped: submission_reference has no strref:v1 marker'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'str_reports' AND column_name = 'submission_reference' AND data_type = 'text' AND is_nullable = 'YES') THEN RAISE EXCEPTION 'STR reference down refused; nothing was dropped: the column is not the expected nullable text'; END IF;
  EXECUTE 'SELECT count(*) FROM public.str_reports WHERE submission_reference IS NOT NULL' INTO v_recorded;
  IF v_recorded > 0 THEN RAISE EXCEPTION 'STR reference down refused; nothing was dropped: % report(s) hold a recorded filing reference (regulatory evidence)', v_recorded; END IF;
  ALTER TABLE public.str_reports DROP COLUMN submission_reference;
END
$down$;
COMMIT;
