-- KYC Stage 5 (KYC-08, A3 Option C): kyc_provider_interactions: APPEND-ONLY record of every KYC / sanctions PROVIDER CALL ATTEMPT. FOR REVIEW: NOT APPLIED to any hosted database (founder approval of the exact design and of the
-- request-hash treatment is outstanding). Scratch-tested only. ADDITIVE: no existing object or row is changed; payment evidence (provider_interactions) is NOT touched.
--
-- What it holds: provider identity, operation, mode, timings, attempt number, outcome, a Chiuba-derived decision, the necessary score, the provider's reference and short coded values. Nothing else.
-- What it can NEVER hold (no column exists for it): names, dates of birth, identity numbers, images, templates, document numbers, raw request/response bodies, provider messages, any hash of an identity number or image.
--   * NO request hash column: an unkeyed hash of an 11-digit number is reversible by enumeration and an envelope hash repeats columns already stored. If the founder wants one it can be ADDED later (nullable, additive);
--     leaving it out now is the reversible choice.
--   * rejected_input is CHIUBA-SIDE validation (no provider call happened), so it is NOT a provider interaction and cannot be stored here; it belongs to the audit trail.
--   * No foreign key to users (same as identity_liveness_evidence / profile_corrections): account deletion and anonymisation never collide with append-only, and the rows hold only the subject's uuid, codes and scores.
--   * LOGICAL REQUEST versus PROVIDER ATTEMPT (Revision 2): idempotency_key is an OPAQUE random identifier of ONE customer-initiated submission (a logical request); it is minted by Chiuba (a random uuid) and is derived from NOTHING the
--     customer supplied. Each provider ATTEMPT inside it has an attempt_number and is written as TWO append-only rows: a STARTED row before the call (so an interrupted call leaves a trace and is never silently repeated)
--     and a FINISHED row after it (completed, pending, unavailable or ambiguous). Unique: (operation, idempotency_key, attempt_number, phase). At most ONE completed row per logical request (operation, idempotency_key).
--     Retries after a definite failure are new attempts of the SAME logical request and are never rejected; a duplicate completed result is impossible; a corrected resubmission after a definitive negative is a NEW logical request.
--   * Privileges are explicit: RLS on, no policy, ALL revoked from PUBLIC/anon/authenticated/service_role, then ONLY SELECT and INSERT granted to service_role. UPDATE/DELETE/TRUNCATE are also blocked by trigger
--     (AU001), for ordinary roles; the table owner and a superuser can still alter the table (organisational control, not a database guarantee).
--   * NO deletion or expiry path exists in this migration. Retention periods are undecided (a label row is added with NO period); an eventual expiry needs its own approved migration, must respect legal_holds and the erasure framework.
-- Requires: audit_block_mutation() (existing), data_retention_policies (existing). Rollback: 20261203180000_kyc_provider_interactions.down.sql (refuses while any row exists).
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$ BEGIN
  IF to_regprocedure('public.audit_block_mutation()') IS NULL THEN RAISE EXCEPTION 'prerequisite missing: audit_block_mutation()'; END IF;
  IF to_regclass('public.data_retention_policies') IS NULL THEN RAISE EXCEPTION 'prerequisite missing: data_retention_policies'; END IF;
END $g$;

CREATE TABLE public.kyc_provider_interactions (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_version       text        NOT NULL CHECK (contract_version = 'kyc.v1'),
  operation              text        NOT NULL CHECK (operation IN ('identity_lookup', 'liveness', 'image_match', 'sanctions_screen')),
  id_type                text        CHECK (id_type IN ('bvn', 'nin')),
  subject_user_id        uuid        NOT NULL,
  provider               text        NOT NULL CHECK (provider ~ '^[a-z0-9_]{2,40}$'),
  mode                   text        NOT NULL CHECK (mode IN ('mock', 'live')),
  correlation_id         uuid        NOT NULL,
  idempotency_key        text        NOT NULL CHECK (idempotency_key ~ '^kyc1:(identity_lookup|liveness|image_match|sanctions_screen):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  attempt_number         integer     NOT NULL CHECK (attempt_number >= 1),          -- the upper bound is a D-K9 decision (deferred): none is invented here
  phase                  text        NOT NULL CHECK (phase IN ('started', 'finished')),
  requested_at           timestamptz NOT NULL,
  responded_at           timestamptz,
  latency_ms             integer     CHECK (latency_ms >= 0),
  timed_out              boolean     NOT NULL DEFAULT false,
  kyc_outcome            text        NOT NULL CHECK (kyc_outcome IN ('completed', 'pending', 'unavailable', 'ambiguous')),
  failure_class          text        CHECK (failure_class IN ('timeout', 'network', 'provider_error', 'provider_refused', 'invalid_response', 'auth_or_config', 'rate_limited', 'duplicate_request', 'internal')),
  decision               text        NOT NULL CHECK (decision IN ('positive', 'negative', 'review', 'none')),
  match_strength         text        CHECK (match_strength IN ('potential', 'confirmed')),
  score                  numeric,
  score_scale_min        numeric,
  score_scale_max        numeric,
  score_direction        text        CHECK (score_direction IN ('higher_is_better', 'lower_is_better')),
  provider_reference     text        CHECK (provider_reference ~ '^[A-Za-z0-9._:-]{1,128}$' AND provider_reference !~ '^[0-9]{10,12}$'),
  provider_status_code   text        CHECK (provider_status_code ~ '^[A-Za-z0-9._:-]{1,32}$' AND provider_status_code !~ '[0-9]{9,}'),
  lists_screened_version text        CHECK (lists_screened_version ~ '^[A-Za-z0-9._:-]{1,64}$'),
  error_code             text        CHECK (error_code ~ '^[A-Za-z0-9._:-]{1,48}$' AND error_code !~ '[0-9]{9,}'),
  created_at             timestamptz NOT NULL DEFAULT now(),
  -- the idempotency key names the same operation as the row
  CONSTRAINT kpi_key_operation_matches CHECK (split_part(idempotency_key, ':', 2) = operation),
  -- id_type exists exactly for identity lookups
  CONSTRAINT kpi_id_type_for_lookup CHECK ((operation = 'identity_lookup') = (id_type IS NOT NULL)),
  -- only a COMPLETED result carries a decision; a completed result carries no failure class; unavailable and ambiguous need one
  CONSTRAINT kpi_decision_iff_completed CHECK ((kyc_outcome = 'completed') = (decision <> 'none')),
  CONSTRAINT kpi_completed_no_failure CHECK (kyc_outcome <> 'completed' OR failure_class IS NULL),
  CONSTRAINT kpi_failure_needs_class CHECK (kyc_outcome NOT IN ('unavailable', 'ambiguous') OR failure_class IS NOT NULL),
  -- a review decision and match grading belong to sanctions screening only
  CONSTRAINT kpi_review_only_sanctions CHECK (decision <> 'review' OR operation = 'sanctions_screen'),
  CONSTRAINT kpi_match_strength_only_sanctions CHECK (match_strength IS NULL OR operation = 'sanctions_screen'),
  CONSTRAINT kpi_lists_only_sanctions CHECK (lists_screened_version IS NULL OR operation = 'sanctions_screen'),
  -- a score exists only for liveness and image match, always with its confirmed scale, and lies within it
  CONSTRAINT kpi_score_operation CHECK (score IS NULL OR operation IN ('liveness', 'image_match')),
  CONSTRAINT kpi_score_scale_complete CHECK ((score IS NULL AND score_scale_min IS NULL AND score_scale_max IS NULL AND score_direction IS NULL)
                                          OR (score IS NOT NULL AND score_scale_min IS NOT NULL AND score_scale_max IS NOT NULL AND score_direction IS NOT NULL AND score_scale_min < score_scale_max AND score BETWEEN score_scale_min AND score_scale_max)),
  CONSTRAINT kpi_responded_after_requested CHECK (responded_at IS NULL OR responded_at >= requested_at),
  -- a STARTED row records only that a call began: pending, no answer, no timing, no timeout, no failure
  CONSTRAINT kpi_started_shape CHECK (phase <> 'started' OR (kyc_outcome = 'pending' AND responded_at IS NULL AND latency_ms IS NULL AND NOT timed_out AND failure_class IS NULL))
);

-- idempotency: the same attempt of the same logical request is stored once; at most one COMPLETED result per logical request
CREATE UNIQUE INDEX kpi_attempt_uniq     ON public.kyc_provider_interactions (operation, idempotency_key, attempt_number, phase);
CREATE UNIQUE INDEX kpi_one_completed    ON public.kyc_provider_interactions (operation, idempotency_key) WHERE kyc_outcome = 'completed';
CREATE INDEX        kpi_subject_idx      ON public.kyc_provider_interactions (subject_user_id, requested_at DESC);
CREATE INDEX        kpi_correlation_idx  ON public.kyc_provider_interactions (correlation_id);
CREATE INDEX        kpi_provider_ref_idx ON public.kyc_provider_interactions (provider, provider_reference) WHERE provider_reference IS NOT NULL;

-- access: explicit, never the PostgreSQL defaults
ALTER TABLE public.kyc_provider_interactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.kyc_provider_interactions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.kyc_provider_interactions TO service_role;

-- append-only, with the existing shared function (ERRCODE AU001)
CREATE TRIGGER trg_kyc_provider_interactions_append_only BEFORE UPDATE OR DELETE ON public.kyc_provider_interactions FOR EACH ROW EXECUTE FUNCTION public.audit_block_mutation();
CREATE TRIGGER trg_kyc_provider_interactions_no_truncate BEFORE TRUNCATE ON public.kyc_provider_interactions FOR EACH STATEMENT EXECUTE FUNCTION public.audit_block_mutation();

-- a retention LABEL with NO period (nothing is decided; no code applies any period): provisional and unconfirmed, like every other row
INSERT INTO public.data_retention_policies (data_type, retention_period_days, minimum_retention_days, action_on_expiry, data_class, provisional, legal_review_status, personal_data, notes)
SELECT 'kyc_provider_interactions', NULL, NULL, 'retain_until_reviewed', 'audit_evidence', true, 'unconfirmed', true,
       'KYC/sanctions provider call history (pseudonymous: subject uuid, codes, scores). NO period decided (B2-01; counsel Q18, Q19, Q23). Append-only; no deletion path exists.'
WHERE NOT EXISTS (SELECT 1 FROM public.data_retention_policies WHERE data_type = 'kyc_provider_interactions');
COMMIT;
