-- PROPOSED, NOT APPLIED, NEVER EXECUTED (W46, finding G-W45-1): record the regulator filing reference ON the str_reports row, not only in the audit trail.
-- What it does: ONE additive nullable column, public.str_reports.submission_reference (text). Nothing is backfilled, rewritten or deleted; no existing row changes. It records what a PERSON typed when marking a report submitted; CHiUBA transmits nothing.
-- ORDERING (the reason this is a separate, guarded file): the PROPOSED FG-04 record protection (fg04_record_protection.sql, also unapplied) lets only the listed decision columns change on str_reports and enforces the STR lifecycle. As written it would REFUSE any write of this new column
-- (to_jsonb(NEW) minus the allowed list differs from OLD). So either (1) this is applied BEFORE FG-04 AND FG-04 is then revised to add submission_reference to the allowed list and to the lifecycle's submit transition (set once, with the submitter and time, never changed), or (2) FG-04 is revised first. This file REFUSES to run
-- when the FG-04 protection trigger already exists, so the wrong order cannot happen silently. The FG-04 revision needs the founder's approval; it is NOT made here.
-- The application route must NOT write the column until this is applied AND the FG-04 revision is settled (a write to a missing column fails the whole submission update). The route change is therefore NOT made in this pass.
-- Marker: the column comment 'strref:v1'. Exact-object collision refusal. NOT APPLIED to any database: needs a verified backup (M1), M2/M3 approval and a rehearsal on an authorised disposable database. Adding a nullable column takes a brief lock.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regclass('public.str_reports') IS NULL THEN RAISE EXCEPTION 'STR reference precheck: public.str_reports is missing'; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'str_reports' AND column_name = 'submission_reference') THEN RAISE EXCEPTION 'STR reference precheck: public.str_reports.submission_reference already exists'; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.str_reports'::regclass AND t.tgname IN ('trg_str_reports_protect', 'trg_str_reports_lifecycle') AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION 'STR reference precheck: the FG-04 record protection is already applied to str_reports and would refuse writes of this column; revise FG-04 first (founder approval), then re-issue this file';
  END IF;
END
$pre$;

ALTER TABLE public.str_reports ADD COLUMN submission_reference text;
COMMENT ON COLUMN public.str_reports.submission_reference IS 'strref:v1';
COMMIT;
