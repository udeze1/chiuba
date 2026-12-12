-- PROPOSED, NOT APPLIED, NEVER EXECUTED (W44, AML duplicate protection across server instances): one partial unique index so that two server instances evaluating the same customer at the same moment cannot both open the same fraud-detection AML case.
-- Identity: metadata.amlKey, computed and stored by the APPLICATION (lib/fraud.ts evaluateForAml: the sorted pattern set plus '|p<priority>'); SQL never recomputes it. One undecided fraud-detection case per (customer, amlKey).
-- Because the priority is part of the key, a HIGHER priority for the same patterns is a different key and still opens its own case (the application already decides that); the application lookup remains the first line and decides the "same or higher priority" rule, this index is the backstop for the race.
-- Undecided = open, investigating, escalated. A decided case leaves the index, so a later detection opens a new case. Sanctions cases are a different source and are covered by uq_aml_cases_sanctions_undecided_match (fg12d:v1), not this index.
-- Historical rows WITHOUT an amlKey are outside the predicate: never blocked, never changed (no backfill: that would edit stored evidence). The application still recognises them from metadata.patterns.
-- The application treats a unique violation (23505) as "already recorded" BEFORE this is applied (it does: lib/fraud.ts). Marker 'aml1:v1'; exact-object collision refusal; the DOWN file verifies marker and shape and drops only this index.
-- NOT APPLIED to any database: needs a verified backup (M1), M2/M3 approval and a rehearsal on an authorised disposable database. The index build takes a short lock on aml_cases.
-- If the precheck reports duplicates, a person must decide which to keep first; this file never deletes or merges cases.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'aml_cases' AND column_name = 'metadata' AND udt_name = 'jsonb') THEN RAISE EXCEPTION 'AML uniqueness precheck: public.aml_cases.metadata (jsonb) is missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'aml_cases' AND column_name = 'case_status') THEN RAISE EXCEPTION 'AML uniqueness precheck: public.aml_cases.case_status is missing'; END IF;
  IF to_regclass('public.uq_aml_cases_auto_undecided_key') IS NOT NULL THEN RAISE EXCEPTION 'AML uniqueness precheck: relation uq_aml_cases_auto_undecided_key already exists'; END IF;
  IF EXISTS (SELECT 1 FROM public.aml_cases WHERE metadata ->> 'source' = 'fraud_detection' AND metadata ->> 'amlKey' IS NOT NULL AND case_status::text IN ('open', 'investigating', 'escalated') GROUP BY user_id, metadata ->> 'amlKey' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'AML uniqueness precheck: duplicate undecided keyed fraud-detection cases already exist (two instances raced before this index); a person must decide which to keep first';
  END IF;
END
$pre$;

CREATE UNIQUE INDEX uq_aml_cases_auto_undecided_key ON public.aml_cases (user_id, (metadata ->> 'amlKey'))
  WHERE metadata ->> 'source' = 'fraud_detection' AND metadata ->> 'amlKey' IS NOT NULL AND case_status::text IN ('open', 'investigating', 'escalated');

COMMENT ON INDEX public.uq_aml_cases_auto_undecided_key IS 'aml1:v1';
COMMIT;
