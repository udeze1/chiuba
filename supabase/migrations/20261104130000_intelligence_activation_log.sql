-- Stage 3B Task 7: append-only AUDIT TRAIL and single-writer state for the evidence-gated activation of the six obligation-intelligence consumers.
-- PREPARED, NOT APPLIED to Chiuba-dev. Needs a separate review and approval of this exact file and its rollback. Verified only on the disposable local engine (127.0.0.1:54350 / s3_verify).
-- Depends on: public.evidence_block_mutation() (20261030160000). Nothing else; no existing table is touched.
--
-- WHY: a consumer (removal, ranking, group_behavior, group_health, early_payout, promotion) may be switched on automatically only when ITS OWN evidence conditions are met
-- (lib/intelligenceActivation.ts). Every transition must be explainable and permanent: which consumer, why, over what evidence period, on what qualifying evidence, when, by which implementation version.
-- Rows are only ever APPENDED; the CURRENT state of a consumer is its latest row. Nothing here activates anything by itself: the mechanism that writes these rows is behind its own default-OFF switch.
--   decision               'activated' | 'deactivated'  (a consumer whose conditions stop holding is deactivated - fail closed)
--   conditions             every readiness condition with its result and detail at the time (the explanation)
--   qualifying_evidence    the facts that qualified it (counts, floors used, source of each) - references and counts, no personal data
--   evidence_period_*      the observation period of the dated evidence
--   evaluation_key         UNIQUE: consumer + decision + hash of the evidence. The same evaluation repeated (retry, concurrent request) is the SAME row.
--   previous_id            the row this decision followed (NULL for a consumer's first row). UNIQUE per consumer: only ONE successor can follow a given state (compare-and-set), so two concurrent
--                          evaluations that both see the same current state cannot both transition it; the loser gets a unique violation and simply re-reads.
-- ROLLBACK (safe: nothing depends on it): BEGIN; DROP TABLE public.intelligence_activation_log; DROP FUNCTION public.intelligence_activation_guard(); COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.intelligence_activation_log (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  consumer              text        NOT NULL CHECK (consumer IN ('removal','ranking','group_behavior','group_health','early_payout','promotion')),
  decision              text        NOT NULL CHECK (decision IN ('activated','deactivated')),
  reason                text        NOT NULL CHECK (length(btrim(reason)) > 0),
  conditions            jsonb       NOT NULL CHECK (jsonb_typeof(conditions) = 'array' AND jsonb_array_length(conditions) > 0),
  qualifying_evidence   jsonb       NOT NULL CHECK (jsonb_typeof(qualifying_evidence) = 'object'),
  evidence_period_start timestamptz,
  evidence_period_end   timestamptz,
  implementation_version text       NOT NULL CHECK (length(btrim(implementation_version)) > 0),
  evaluation_key        text        NOT NULL UNIQUE,
  previous_id           bigint,
  decided_at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ial_period_order CHECK (evidence_period_start IS NULL OR evidence_period_end IS NULL OR evidence_period_start <= evidence_period_end),
  CONSTRAINT ial_activation_needs_period CHECK (decision <> 'activated' OR (evidence_period_start IS NOT NULL AND evidence_period_end IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_ial_consumer ON public.intelligence_activation_log (consumer, id DESC);
-- single successor per state: a consumer has ONE first row, and each row has at most ONE successor
CREATE UNIQUE INDEX IF NOT EXISTS uq_ial_first ON public.intelligence_activation_log (consumer) WHERE previous_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_ial_successor ON public.intelligence_activation_log (consumer, previous_id) WHERE previous_id IS NOT NULL;

-- the predecessor must be THIS consumer's latest row at the moment of the insert (so a stale evaluator is refused, SQLSTATE 40001)
CREATE OR REPLACE FUNCTION public.intelligence_activation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE latest bigint;
BEGIN
  SELECT max(id) INTO latest FROM public.intelligence_activation_log WHERE consumer = NEW.consumer;
  IF latest IS DISTINCT FROM NEW.previous_id THEN
    RAISE EXCEPTION 'intelligence_activation_log: % has moved on (latest row %, you followed %); re-read and evaluate again', NEW.consumer, latest, NEW.previous_id USING ERRCODE = 'serialization_failure';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_ial_guard ON public.intelligence_activation_log;
CREATE TRIGGER trg_ial_guard BEFORE INSERT ON public.intelligence_activation_log FOR EACH ROW EXECUTE FUNCTION public.intelligence_activation_guard();

ALTER TABLE public.intelligence_activation_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.intelligence_activation_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.intelligence_activation_log TO service_role;
REVOKE ALL ON SEQUENCE public.intelligence_activation_log_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SEQUENCE public.intelligence_activation_log_id_seq TO service_role;

DROP TRIGGER IF EXISTS trg_ial_immutable_row ON public.intelligence_activation_log;
CREATE TRIGGER trg_ial_immutable_row BEFORE UPDATE OR DELETE ON public.intelligence_activation_log FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.intelligence_activation_log ENABLE ALWAYS TRIGGER trg_ial_immutable_row;
DROP TRIGGER IF EXISTS trg_ial_no_truncate ON public.intelligence_activation_log;
CREATE TRIGGER trg_ial_no_truncate BEFORE TRUNCATE ON public.intelligence_activation_log FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.intelligence_activation_log ENABLE ALWAYS TRIGGER trg_ial_no_truncate;

COMMIT;
