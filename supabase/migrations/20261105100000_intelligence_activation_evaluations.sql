-- Stage 3B Task 6: append-only record of every READINESS EVALUATION of the six obligation-intelligence consumers, including evaluations that led to no transition.
-- APPLIED to Chiuba-dev on 2026-11-06 (founder delegated the decision after an independent review of this exact file: dependencies, privileges, RLS, rollback, no activation). NOT applied to production.
-- Verified on a disposable in-process engine (PGlite) and on a real local PostgreSQL with truly parallel sessions: tests/intelligence/stage3b-activation-evaluations.isolated.test.ts and
-- localdb/stage3b-activation-evaluations.localdb.test.ts. NOTE: its version (…100000) sorts before 20261105110000, which was applied earlier the same day: harmless (independent objects), recorded for the history. Depends on: public.evidence_block_mutation() (20261030160000) and public.intelligence_activation_log (20261104130000).
--
-- WHY: intelligence_activation_log records only TRANSITIONS (activated / deactivated). Between transitions nothing is stored, so the founder cannot see that the system looked, what it found, and
-- why it did not act. This table closes that gap without widening the audited transition log, and without touching it.
--
-- WHAT IS STORED (counts and explanations ONLY; the CHECKs below refuse anything that carries a UUID, so no person, group, admin or transaction can be named here):
--   consumer, outcome ('ready' | 'not_ready'), the per-condition result and explanation, the qualifying counts, the evidence period, the implementation version,
--   whether the activation mechanism was on, and (if the evaluation led to a transition) the activation-log row it produced.
-- IDEMPOTENCY / VOLUME: evaluation_key = hash(consumer, result digest, UTC day). The same result for the same consumer on the same day is ONE row, however often it is evaluated (retries, the event hook
--   and the manual route all collapse). A consumer therefore produces at most one row per distinct result per day: 6 consumers x (typically 1) x 365 = about 2,200 rows a year in the quiet state,
--   each a few hundred bytes (well under 2 MB a year). A changing evidence base produces more rows only on days its result actually changes.
-- RETENTION / PRIVACY: aggregate counts only (no personal data, enforced by the UUID checks), so it can be kept as audit evidence of how activation decisions were reached. A retention period, if one is
--   ever set, is a founder / counsel decision; the table does not need erasure because it holds no personal data.
-- FAILURE / RETRY: the writer (lib/intelligenceActivation.ts recordEvaluation) is fail-soft and behind its own default-OFF switch (INTELLIGENCE_EVALUATION_LOG). A failed insert is logged and never changes
--   an evaluation, a transition or a decision; a retry is the same evaluation_key and so cannot duplicate.
-- ROLLBACK (safe: nothing depends on it): BEGIN; DROP TABLE public.intelligence_activation_evaluations; COMMIT;   (also in 20261105100000_intelligence_activation_evaluations.down.sql)

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.intelligence_activation_evaluations (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  consumer               text        NOT NULL CHECK (consumer IN ('removal','ranking','group_behavior','group_health','early_payout','promotion')),
  outcome                text        NOT NULL CHECK (outcome IN ('ready','not_ready')),
  mechanism_enabled      boolean     NOT NULL,
  conditions             jsonb       NOT NULL CHECK (jsonb_typeof(conditions) = 'array' AND jsonb_array_length(conditions) > 0),
  qualifying_counts      jsonb       NOT NULL CHECK (jsonb_typeof(qualifying_counts) = 'object'),
  evidence_period_start  timestamptz,
  evidence_period_end    timestamptz,
  implementation_version text        NOT NULL CHECK (length(btrim(implementation_version)) > 0),
  evaluation_key         text        NOT NULL UNIQUE,
  activation_log_id      bigint      REFERENCES public.intelligence_activation_log (id),
  evaluated_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT iae_period_order CHECK (evidence_period_start IS NULL OR evidence_period_end IS NULL OR evidence_period_start <= evidence_period_end),
  -- counts and explanations only: a UUID anywhere in either document means a person, group or record is being named, which this table must never do
  CONSTRAINT iae_no_identifiers_in_conditions CHECK (conditions::text !~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'),
  CONSTRAINT iae_no_identifiers_in_counts     CHECK (qualifying_counts::text !~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')
);
CREATE INDEX IF NOT EXISTS idx_iae_consumer_time ON public.intelligence_activation_evaluations (consumer, evaluated_at DESC);

ALTER TABLE public.intelligence_activation_evaluations ENABLE ROW LEVEL SECURITY;
-- Exact least privilege. Supabase's default privileges give service_role ALL (UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ...) on every new table, and a later GRANT does not remove them (found on the
-- existing activation log, 2026-11-06). The immutability triggers would refuse changes anyway, but the privilege itself should not exist: revoke everything, then grant only what is used.
REVOKE ALL ON TABLE public.intelligence_activation_evaluations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.intelligence_activation_evaluations TO service_role;
REVOKE ALL ON SEQUENCE public.intelligence_activation_evaluations_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SEQUENCE public.intelligence_activation_evaluations_id_seq TO service_role;

DROP TRIGGER IF EXISTS trg_iae_immutable_row ON public.intelligence_activation_evaluations;
CREATE TRIGGER trg_iae_immutable_row BEFORE UPDATE OR DELETE ON public.intelligence_activation_evaluations FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.intelligence_activation_evaluations ENABLE ALWAYS TRIGGER trg_iae_immutable_row;
DROP TRIGGER IF EXISTS trg_iae_no_truncate ON public.intelligence_activation_evaluations;
CREATE TRIGGER trg_iae_no_truncate BEFORE TRUNCATE ON public.intelligence_activation_evaluations FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.intelligence_activation_evaluations ENABLE ALWAYS TRIGGER trg_iae_no_truncate;

COMMIT;
