-- Stage 3 completion / Area C and FD-06 (maker-checker): append-only attribution of WHO caused a failure (member, provider, platform, maintenance, account restriction, admin action, unresolved).
-- WRITTEN BUT NOT APPLIED. Do not run this against any database until it has been reviewed and verified (local engine, then Chiuba-dev under the migration protocol; never production).
-- NOT VERIFIED on any engine: the constraints and the guard trigger below have only been checked by reading them and by isolated tests of the equivalent TypeScript rules.
-- Depends on 20261030160000 (public.evidence_block_mutation, the same append-only guard used by group_obligation_events and group_obligation_exemptions).
--
-- WHY: a failed or unpaid transaction is not by itself a personal default. The original failure and its evidence are never edited; "whose cause was it" is a separate, attributed,
-- timestamped, append-only record with three kinds of row:
--   record   a suspected or established cause (any authorised recorder)
--   confirm  a DIFFERENT authorised person confirms a MEMBER-responsibility record, with the required evidence (maker-checker)
--   resolve  a senior reviewer decides between conflicting causes, with a written reason
-- A member cause takes effect only through record + confirm by two different people; the TypeScript derivation (lib/failureAttribution.ts deriveAttribution) applies the same rule on read.
-- Rollback: DROP TABLE public.failure_attributions; DROP FUNCTION public.failure_attribution_guard(); (nothing else depends on them).

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.failure_attributions (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id  uuid        NOT NULL,   -- the SUBJECT id (a transaction id; a risk-flag id or frozen user id for the other subject types). Deliberately NO foreign key (must outlive deletion).
  subject_type    text        NOT NULL DEFAULT 'transaction' CHECK (subject_type IN ('transaction','risk_flag','account_freeze')),
  action          text        NOT NULL DEFAULT 'record' CHECK (action IN ('record','confirm','resolve')),
  confirms_id     bigint,                 -- a confirm row points at the record it confirms
  cause           text        NOT NULL CHECK (cause IN ('member','provider','platform','maintenance','account_restriction','admin_action','unresolved')),
  basis           text        NOT NULL CHECK (length(btrim(basis)) > 0),
  reason          text,                   -- required for a resolve row
  evidence        jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- facts only: no BVN/NIN/identity numbers, no secrets; references to the evidence, not the evidence itself
  recorded_by     uuid,                   -- the responsible actor; NULL only for an 'unresolved' system record
  recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  supersedes_id   bigint,                 -- informational; the earlier row is untouched
  idempotency_key text        NOT NULL UNIQUE,
  CONSTRAINT failure_attributions_actor CHECK (cause = 'unresolved' OR recorded_by IS NOT NULL),
  CONSTRAINT failure_attributions_member_evidence CHECK (cause <> 'member' OR (evidence ? 'independent_fact' AND evidence ? 'fact_source')),
  CONSTRAINT failure_attributions_confirm_link CHECK ((action = 'confirm') = (confirms_id IS NOT NULL)),
  CONSTRAINT failure_attributions_resolve_reason CHECK (action <> 'resolve' OR (reason IS NOT NULL AND length(btrim(reason)) > 0 AND recorded_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_failure_attributions_subject ON public.failure_attributions (subject_type, transaction_id, id);
-- a record can be confirmed at most once
CREATE UNIQUE INDEX IF NOT EXISTS uq_failure_attributions_one_confirm ON public.failure_attributions (confirms_id) WHERE action = 'confirm';

-- The maker-checker guard: the database refuses a self-confirmation, a confirmation of the wrong row/cause/subject, and a resolution by someone who took part in a member finding.
CREATE OR REPLACE FUNCTION public.failure_attribution_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target public.failure_attributions%ROWTYPE;
BEGIN
  IF NEW.action = 'confirm' THEN
    SELECT * INTO target FROM public.failure_attributions WHERE id = NEW.confirms_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'failure_attributions: the record being confirmed does not exist'; END IF;
    IF target.action <> 'record' OR target.cause <> 'member' OR NEW.cause <> 'member' THEN RAISE EXCEPTION 'failure_attributions: only a member-responsibility record can be confirmed, as member'; END IF;
    IF target.transaction_id <> NEW.transaction_id OR target.subject_type <> NEW.subject_type THEN RAISE EXCEPTION 'failure_attributions: a confirmation must concern the same subject'; END IF;
    IF NEW.recorded_by IS NULL OR NEW.recorded_by = target.recorded_by THEN RAISE EXCEPTION 'failure_attributions: a member finding cannot be confirmed by the person who recorded it'; END IF;
  ELSIF NEW.action = 'resolve' AND NEW.cause = 'member' THEN
    IF EXISTS (SELECT 1 FROM public.failure_attributions f WHERE f.transaction_id = NEW.transaction_id AND f.subject_type = NEW.subject_type AND f.cause = 'member' AND f.action IN ('record','confirm') AND f.recorded_by = NEW.recorded_by) THEN
      RAISE EXCEPTION 'failure_attributions: a reviewer who took part in the member finding cannot resolve it to member';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_fa_guard ON public.failure_attributions;
CREATE TRIGGER trg_fa_guard BEFORE INSERT ON public.failure_attributions FOR EACH ROW EXECUTE FUNCTION public.failure_attribution_guard();

ALTER TABLE public.failure_attributions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.failure_attributions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.failure_attributions TO service_role;
REVOKE ALL ON SEQUENCE public.failure_attributions_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SEQUENCE public.failure_attributions_id_seq TO service_role;

DROP TRIGGER IF EXISTS trg_fa_immutable_row ON public.failure_attributions;
CREATE TRIGGER trg_fa_immutable_row BEFORE UPDATE OR DELETE ON public.failure_attributions
  FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.failure_attributions ENABLE ALWAYS TRIGGER trg_fa_immutable_row;
DROP TRIGGER IF EXISTS trg_fa_no_truncate ON public.failure_attributions;
CREATE TRIGGER trg_fa_no_truncate BEFORE TRUNCATE ON public.failure_attributions
  FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.failure_attributions ENABLE ALWAYS TRIGGER trg_fa_no_truncate;

COMMIT;
