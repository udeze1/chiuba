-- PROPOSED, NOT APPLIED, NEVER EXECUTED (FG-04, revised 10 December 2026). Protects fraud_flags, risk_signals and str_reports from being rewritten, deleted or truncated, and enforces the STR lifecycle in the database.
-- Needs before any apply: a verified restorable backup, a rehearsal on a restored disposable copy (including account deletion, which must still work), and the founder's approval.
-- Limits (stated, not hidden): a database OWNER can still disable triggers or drop them, and service_role holds all table privileges in the baseline; triggers are not access control. This protects against ordinary mistakes and application defects.
-- Retention for fraud_flags and risk_signals is a COUNSEL dependency and is not decided here. 'submitted' -> 'closed' is NOT authorised by this migration (awaiting FG-14); until then no row can leave 'submitted'.
-- STR lifecycle enforced here: draft -> pending_review | dismissed ; pending_review -> submitted ; nothing else. The reviewer, review time and review notes are set TOGETHER, once, from NULL; the submitter and submission time are set TOGETHER, once, from NULL;
-- afterwards neither group can change. The application's two writers (admin.ts review and submit) already follow exactly this.
-- COLLISION POLICY (founder-approved 10 December 2026): the migration refuses ONLY if one of the ten exact objects it creates already exists (three function signatures, seven trigger names on their own tables). It never uses CREATE OR REPLACE,
-- never adopts an existing object, and allows unrelated triggers and differently-named or differently-typed function overloads (it prints a NOTICE listing the unrelated triggers, because they can run before or after these ones).
-- Every object it creates carries the ownership marker 'fg04:v1' (COMMENT). ROLLBACK: 20261214130000_fg04_record_protection.down.sql drops only objects that carry the marker AND match the expected definition.
-- REVISION (founder decision D2, 12 December 2026): str_reports.submission_reference (added by 20261214120000_str_submission_reference, which MUST be applied first) may be set ONCE, from NULL to a non-blank value,
-- on a report that is ALREADY 'submitted', and can never be changed or cleared afterwards. It cannot be set in any other status or during a status transition. Nothing else about the lifecycle changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.str_reports IN SHARE ROW EXCLUSIVE MODE;

-- PRECHECK (inside the transaction, before any object is created). It REFUSES the migration if the existing data or schema is not what the protection assumes.
DO $pre$
DECLARE
  v_missing text; v_exists text; v_n int; r record;
BEGIN
  SELECT string_agg(c, ', ') INTO v_missing FROM unnest(ARRAY['status','reviewed_by','reviewed_at','review_notes','submitted_by','submitted_at']) AS c
   WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'str_reports' AND column_name = c);
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'FG-04 precheck: str_reports is missing the lifecycle columns: %', v_missing; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'str_reports' AND column_name = 'submission_reference') THEN
    RAISE EXCEPTION 'FG-04 precheck: str_reports.submission_reference is missing; apply 20261214120000_str_submission_reference first';
  END IF;

  -- exact-object collisions only: the three function signatures and the seven trigger names on their own tables
  SELECT string_agg(f, ', ') INTO v_exists FROM unnest(ARRAY['public.protect_risk_record()', 'public.protect_risk_record_truncate()', 'public.str_reports_lifecycle()']) AS f WHERE to_regprocedure(f) IS NOT NULL;
  IF v_exists IS NOT NULL THEN RAISE EXCEPTION 'FG-04 precheck: function(s) already exist: %', v_exists; END IF;
  SELECT string_agg(x.tbl || '.' || x.trg, ', ') INTO v_exists
    FROM (VALUES ('risk_signals', 'trg_risk_signals_protect'), ('risk_signals', 'trg_risk_signals_no_truncate'), ('fraud_flags', 'trg_fraud_flags_protect'), ('fraud_flags', 'trg_fraud_flags_no_truncate'),
                 ('str_reports', 'trg_str_reports_protect'), ('str_reports', 'trg_str_reports_lifecycle'), ('str_reports', 'trg_str_reports_no_truncate')) AS x(tbl, trg)
   WHERE EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = ('public.' || x.tbl)::regclass AND t.tgname = x.trg AND NOT t.tgisinternal);
  IF v_exists IS NOT NULL THEN RAISE EXCEPTION 'FG-04 precheck: trigger(s) already exist: %', v_exists; END IF;
  -- unrelated triggers are allowed, but they can run before or after the protection (order is by name), so say which exist
  SELECT string_agg(c.relname || '.' || t.tgname, ', ' ORDER BY c.relname, t.tgname) INTO v_exists FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname IN ('risk_signals', 'fraud_flags', 'str_reports') AND NOT t.tgisinternal;
  IF v_exists IS NOT NULL THEN RAISE NOTICE 'FG-04: unrelated triggers exist on the protected tables and are left alone; review their order against the protection triggers: %', v_exists; END IF;

  -- legacy provenance of str_reports, by status
  FOR r IN SELECT status, count(*) AS n FROM public.str_reports WHERE status IS NULL OR status NOT IN ('draft', 'pending_review', 'dismissed', 'submitted', 'closed') GROUP BY status LOOP
    RAISE EXCEPTION 'FG-04 precheck: % str_reports row(s) have an unknown status (%)', r.n, COALESCE(r.status, 'NULL');
  END LOOP;
  SELECT count(*) INTO v_n FROM public.str_reports WHERE submission_reference IS NOT NULL AND (status NOT IN ('submitted', 'closed') OR btrim(submission_reference) = '');
  IF v_n > 0 THEN RAISE EXCEPTION 'FG-04 precheck: % str_reports row(s) carry a blank submission_reference or one while not submitted', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.str_reports WHERE status = 'draft' AND (reviewed_by IS NOT NULL OR reviewed_at IS NOT NULL OR review_notes IS NOT NULL OR submitted_by IS NOT NULL OR submitted_at IS NOT NULL);
  IF v_n > 0 THEN RAISE EXCEPTION 'FG-04 precheck: % draft str_reports row(s) already carry review or submission fields', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.str_reports WHERE status IN ('pending_review', 'dismissed')
     AND (reviewed_by IS NULL OR reviewed_at IS NULL OR review_notes IS NULL OR submitted_by IS NOT NULL OR submitted_at IS NOT NULL);
  IF v_n > 0 THEN RAISE EXCEPTION 'FG-04 precheck: % pending_review/dismissed str_reports row(s) lack the complete review fields or carry submission fields', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.str_reports WHERE status IN ('submitted', 'closed')
     AND (reviewed_by IS NULL OR reviewed_at IS NULL OR review_notes IS NULL OR submitted_by IS NULL OR submitted_at IS NULL);
  IF v_n > 0 THEN RAISE EXCEPTION 'FG-04 precheck: % submitted/closed str_reports row(s) lack a complete review or submission record', v_n; END IF;
END
$pre$;

-- General protection: delete never; update only the named decision fields (a trigger created with no arguments has a NULL TG_ARGV, so the list is COALESCEd to empty).
CREATE FUNCTION public.protect_risk_record() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $f$
BEGIN
  IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION '% records are never removed', TG_TABLE_NAME; END IF;
  IF (to_jsonb(NEW) - COALESCE(TG_ARGV, ARRAY[]::text[])) IS DISTINCT FROM (to_jsonb(OLD) - COALESCE(TG_ARGV, ARRAY[]::text[])) THEN RAISE EXCEPTION 'only the decision fields of % may change', TG_TABLE_NAME; END IF;
  RETURN NEW;
END $f$;

CREATE FUNCTION public.protect_risk_record_truncate() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $f$
BEGIN
  RAISE EXCEPTION '% records are never removed (TRUNCATE refused)', TG_TABLE_NAME;
END $f$;

-- STR lifecycle. Fires before trg_str_reports_protect (same-event triggers run in name order).
CREATE FUNCTION public.str_reports_lifecycle() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $f$
DECLARE
  v_review_same boolean := (NEW.reviewed_by, NEW.reviewed_at, NEW.review_notes) IS NOT DISTINCT FROM (OLD.reviewed_by, OLD.reviewed_at, OLD.review_notes);
  v_submit_same boolean := (NEW.submitted_by, NEW.submitted_at) IS NOT DISTINCT FROM (OLD.submitted_by, OLD.submitted_at);
  v_ref_same boolean := NEW.submission_reference IS NOT DISTINCT FROM OLD.submission_reference;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    IF NOT (v_review_same AND v_submit_same) THEN RAISE EXCEPTION 'str_reports review and submission fields cannot change without a permitted status transition, and never once recorded'; END IF;
    IF NOT v_ref_same AND NOT (OLD.status = 'submitted' AND OLD.submission_reference IS NULL AND NEW.submission_reference IS NOT NULL AND btrim(NEW.submission_reference) <> '') THEN
      RAISE EXCEPTION 'str_reports submission_reference can be set once, on a submitted report, and never changed';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT v_ref_same THEN RAISE EXCEPTION 'str_reports submission_reference cannot change during a status transition'; END IF;
  IF OLD.status = 'draft' AND NEW.status IN ('pending_review', 'dismissed') THEN
    IF OLD.reviewed_by IS NOT NULL OR OLD.reviewed_at IS NOT NULL OR OLD.review_notes IS NOT NULL THEN RAISE EXCEPTION 'str_reports review fields are already recorded and cannot be set again'; END IF;
    IF NEW.reviewed_by IS NULL OR NEW.reviewed_at IS NULL OR NEW.review_notes IS NULL THEN RAISE EXCEPTION 'str_reports review requires the reviewer, the time and the notes together'; END IF;
    IF NOT v_submit_same OR NEW.submitted_by IS NOT NULL OR NEW.submitted_at IS NOT NULL THEN RAISE EXCEPTION 'str_reports submission fields cannot be set during review'; END IF;
    RETURN NEW;
  ELSIF OLD.status = 'pending_review' AND NEW.status = 'submitted' THEN
    IF NOT v_review_same THEN RAISE EXCEPTION 'str_reports review fields are recorded and cannot change'; END IF;
    IF OLD.submitted_by IS NOT NULL OR OLD.submitted_at IS NOT NULL THEN RAISE EXCEPTION 'str_reports submission fields are already recorded and cannot be set again'; END IF;
    IF NEW.submitted_by IS NULL OR NEW.submitted_at IS NULL THEN RAISE EXCEPTION 'str_reports submission requires the submitter and the time together'; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'str_reports status transition % -> % is not permitted', OLD.status, NEW.status;
END $f$;

CREATE TRIGGER trg_risk_signals_protect BEFORE UPDATE OR DELETE ON public.risk_signals FOR EACH ROW EXECUTE FUNCTION public.protect_risk_record();
CREATE TRIGGER trg_fraud_flags_protect BEFORE UPDATE OR DELETE ON public.fraud_flags FOR EACH ROW EXECUTE FUNCTION public.protect_risk_record('status', 'updated_at');
CREATE TRIGGER trg_str_reports_protect BEFORE UPDATE OR DELETE ON public.str_reports FOR EACH ROW
  EXECUTE FUNCTION public.protect_risk_record('status', 'reviewed_by', 'reviewed_at', 'review_notes', 'submitted_by', 'submitted_at', 'submission_reference', 'updated_at');
CREATE TRIGGER trg_str_reports_lifecycle BEFORE UPDATE ON public.str_reports FOR EACH ROW EXECUTE FUNCTION public.str_reports_lifecycle();
CREATE TRIGGER trg_risk_signals_no_truncate BEFORE TRUNCATE ON public.risk_signals FOR EACH STATEMENT EXECUTE FUNCTION public.protect_risk_record_truncate();
CREATE TRIGGER trg_fraud_flags_no_truncate BEFORE TRUNCATE ON public.fraud_flags FOR EACH STATEMENT EXECUTE FUNCTION public.protect_risk_record_truncate();
CREATE TRIGGER trg_str_reports_no_truncate BEFORE TRUNCATE ON public.str_reports FOR EACH STATEMENT EXECUTE FUNCTION public.protect_risk_record_truncate();
-- Ownership markers: DOWN drops an object only if it carries this marker and matches its expected definition.
COMMENT ON FUNCTION public.protect_risk_record() IS 'fg04:v1';
COMMENT ON FUNCTION public.protect_risk_record_truncate() IS 'fg04:v1';
COMMENT ON FUNCTION public.str_reports_lifecycle() IS 'fg04:v1';
COMMENT ON TRIGGER trg_risk_signals_protect ON public.risk_signals IS 'fg04:v1';
COMMENT ON TRIGGER trg_risk_signals_no_truncate ON public.risk_signals IS 'fg04:v1';
COMMENT ON TRIGGER trg_fraud_flags_protect ON public.fraud_flags IS 'fg04:v1';
COMMENT ON TRIGGER trg_fraud_flags_no_truncate ON public.fraud_flags IS 'fg04:v1';
COMMENT ON TRIGGER trg_str_reports_protect ON public.str_reports IS 'fg04:v1';
COMMENT ON TRIGGER trg_str_reports_lifecycle ON public.str_reports IS 'fg04:v1';
COMMENT ON TRIGGER trg_str_reports_no_truncate ON public.str_reports IS 'fg04:v1';
COMMIT;
