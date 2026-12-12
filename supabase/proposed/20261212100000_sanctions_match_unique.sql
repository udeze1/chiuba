-- PROPOSED, NOT APPLIED, NEVER EXECUTED (FG-12 cross-server duplicate prevention, founder-accepted 11 December 2026): two partial unique indexes so that two server instances screening the same customer at the same moment cannot both record the same match.
-- Identity: metadata.matchKey, computed and stored by the APPLICATION (lib/sanctionsScreening.ts sanctionsMatchKey); SQL never recomputes it. One undecided sanctions case per (customer, matchKey); one open sanctions flag per (customer, matchKey).
-- Undecided = open, investigating, escalated (the statuses the admin routes treat as undecided). A decided case leaves the index, so a later match opens a new case. A different matchKey is a different entry.
-- Historical rows WITHOUT a matchKey are outside the predicate: they are never blocked and never changed (no backfill: that would edit stored evidence). The application still recognises them from their evidence text.
-- The application must treat a unique violation (23505) as "already recorded" BEFORE this is applied (it does: sanctionsScreening.ts). Objects are marked 'fg12d:v1'; exact-object collision refusal; DOWN verifies marker and shape and drops only these two indexes (no data changes).
-- NOT APPLIED to any database; needs a verified backup and a rehearsal on an authorised disposable database. Index build takes a short lock on each table.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'aml_cases' AND column_name = 'metadata' AND udt_name = 'jsonb') THEN RAISE EXCEPTION 'FG-12 uniqueness precheck: public.aml_cases.metadata (jsonb) is missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'aml_cases' AND column_name = 'case_status') THEN RAISE EXCEPTION 'FG-12 uniqueness precheck: public.aml_cases.case_status is missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'fraud_flags' AND column_name = 'metadata' AND udt_name = 'jsonb') THEN RAISE EXCEPTION 'FG-12 uniqueness precheck: public.fraud_flags.metadata (jsonb) is missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'fraud_flags' AND column_name = 'status') THEN RAISE EXCEPTION 'FG-12 uniqueness precheck: public.fraud_flags.status is missing'; END IF;
  IF to_regclass('public.uq_aml_cases_sanctions_undecided_match') IS NOT NULL THEN RAISE EXCEPTION 'FG-12 uniqueness precheck: relation uq_aml_cases_sanctions_undecided_match already exists'; END IF;
  IF to_regclass('public.uq_fraud_flags_sanctions_open_match') IS NOT NULL THEN RAISE EXCEPTION 'FG-12 uniqueness precheck: relation uq_fraud_flags_sanctions_open_match already exists'; END IF;
  IF EXISTS (SELECT 1 FROM public.aml_cases WHERE metadata ->> 'source' = 'sanctions_screening' AND metadata ->> 'matchKey' IS NOT NULL AND case_status::text IN ('open', 'investigating', 'escalated') GROUP BY user_id, metadata ->> 'matchKey' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'FG-12 uniqueness precheck: duplicate undecided keyed sanctions cases already exist (two instances raced before this index); a person must decide which to keep first';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fraud_flags WHERE flag_type = 'sanctions_match' AND metadata ->> 'matchKey' IS NOT NULL AND status::text = 'open' GROUP BY user_id, metadata ->> 'matchKey' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'FG-12 uniqueness precheck: duplicate open keyed sanctions flags already exist; a person must decide which to keep first';
  END IF;
END
$pre$;

CREATE UNIQUE INDEX uq_aml_cases_sanctions_undecided_match ON public.aml_cases (user_id, (metadata ->> 'matchKey'))
  WHERE metadata ->> 'source' = 'sanctions_screening' AND metadata ->> 'matchKey' IS NOT NULL AND case_status::text IN ('open', 'investigating', 'escalated');
CREATE UNIQUE INDEX uq_fraud_flags_sanctions_open_match ON public.fraud_flags (user_id, (metadata ->> 'matchKey'))
  WHERE flag_type = 'sanctions_match' AND metadata ->> 'matchKey' IS NOT NULL AND status::text = 'open';

COMMENT ON INDEX public.uq_aml_cases_sanctions_undecided_match IS 'fg12d:v1';
COMMENT ON INDEX public.uq_fraud_flags_sanctions_open_match IS 'fg12d:v1';
COMMIT;
