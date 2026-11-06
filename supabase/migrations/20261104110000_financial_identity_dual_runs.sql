-- Stage 3B E (FD-04, M-J09): persistent, append-only FINANCIAL IDENTITY DUAL-RUN records.
-- PREPARED, NOT APPLIED to Chiuba-dev or anywhere else. Needs the founder's separate approval of this exact file and its rollback.
-- Verified only on the disposable local engine (127.0.0.1:54350 / s3_verify) - see docs/stage3-review/STAGE3_FOLLOWUP_2026-11-03.md Part VIII.
-- Depends on: public.evidence_block_mutation() (20261030160000). Nothing else; no existing table is touched.
--
-- WHY: the four-part Financial Identity record is the primary, explainable view; the legacy composite is kept beside it for comparison. lib/identityDualRun.ts compares them on read. To make that
-- comparison REPRODUCIBLE and AUDITABLE over time (what did each say, on what evidence, and where did they differ?), each run is stored as an immutable row. A later run never replaces an earlier one;
-- an identical run (same evidence, same versions) is the same row (run_key), so retries and scheduled repeats do not multiply.
--   authoritative        always 'four_part' (CHECK): the legacy composite is stored for comparison and is NEVER a substitute for missing evidence
--   four_part            the assessments exactly as the record held them, including status 'unknown' (unknown stays unknown: never stored as 0 or as a default)
--   legacy               the legacy composite as it was at that time (value, class, label) - or present=false
--   observation          the window, as-of time, model version, confidence and evidence reference of EACH part (they differ on purpose; the composite states none)
--   differences          the detected differences and their causes
--   inputs_hash          sha256 of the canonical content compared (excluding the run time), so two runs can be shown to have used the same evidence
-- No identity numbers, hashes of identity numbers, documents or provider references are stored (the record already excludes them; the CHECKs below only guard the shape).
--
-- Rollback (safe: nothing depends on it): BEGIN; DROP TABLE public.financial_identity_dual_runs; COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.financial_identity_dual_runs (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id           uuid        NOT NULL,   -- deliberately no foreign key: the audit trail must outlive the account
  run_key           text        NOT NULL UNIQUE,   -- deterministic: same user + versions + inputs_hash => same key => the same row (idempotent)
  dual_run_version  text        NOT NULL CHECK (length(btrim(dual_run_version)) > 0),
  record_version    text        NOT NULL CHECK (length(btrim(record_version)) > 0),
  authoritative     text        NOT NULL DEFAULT 'four_part' CHECK (authoritative = 'four_part'),
  legacy_is_substitute boolean  NOT NULL DEFAULT false CHECK (legacy_is_substitute = false),
  comparable        boolean     NOT NULL,
  four_part         jsonb       NOT NULL CHECK (jsonb_typeof(four_part) = 'object' AND four_part ? 'assessed' AND four_part ? 'unknown'),
  legacy            jsonb       NOT NULL CHECK (jsonb_typeof(legacy) = 'object' AND legacy ? 'present'),
  observation       jsonb       NOT NULL CHECK (jsonb_typeof(observation) = 'object' AND observation ? 'assessments'),
  information       jsonb       NOT NULL CHECK (jsonb_typeof(information) = 'object'),
  differences       jsonb       NOT NULL CHECK (jsonb_typeof(differences) = 'array'),
  inputs_hash       text        NOT NULL CHECK (inputs_hash ~ '^[0-9a-f]{64}$'),
  record_generated_at timestamptz NOT NULL,   -- when the four-part record was built (the evidence as-of time)
  recorded_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  previous_run_id   bigint      -- informational chain to the user's previous run; the earlier row is untouched
);
CREATE INDEX IF NOT EXISTS idx_fidr_user ON public.financial_identity_dual_runs (user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_fidr_inputs ON public.financial_identity_dual_runs (user_id, inputs_hash);

ALTER TABLE public.financial_identity_dual_runs ENABLE ROW LEVEL SECURITY;
-- Exact least privilege (corrected 2026-11-06, before any application): Supabase's default privileges give service_role ALL on new tables and a later GRANT does not remove them, so revoke from it as well first.
REVOKE ALL ON TABLE public.financial_identity_dual_runs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.financial_identity_dual_runs TO service_role;
REVOKE ALL ON SEQUENCE public.financial_identity_dual_runs_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SEQUENCE public.financial_identity_dual_runs_id_seq TO service_role;

DROP TRIGGER IF EXISTS trg_fidr_immutable_row ON public.financial_identity_dual_runs;
CREATE TRIGGER trg_fidr_immutable_row BEFORE UPDATE OR DELETE ON public.financial_identity_dual_runs FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.financial_identity_dual_runs ENABLE ALWAYS TRIGGER trg_fidr_immutable_row;
DROP TRIGGER IF EXISTS trg_fidr_no_truncate ON public.financial_identity_dual_runs;
CREATE TRIGGER trg_fidr_no_truncate BEFORE TRUNCATE ON public.financial_identity_dual_runs FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.financial_identity_dual_runs ENABLE ALWAYS TRIGGER trg_fidr_no_truncate;

COMMIT;
