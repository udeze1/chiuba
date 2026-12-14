-- Stage 3B / D2 (F-DB-3): append-only WITHDRAWAL / CORRECTION of a member-responsibility finding that was later overturned.
-- WRITTEN, NOT APPLIED TO Chiuba-dev. Needs the founder's separate approval of this exact file and its rollback (it was not part of the two-migration authorisation of 2026-11-04).
-- Verified so far ONLY on the disposable local engine (127.0.0.1:54350 / s3_verify); see docs/stage3-review/STAGE3_FOLLOWUP_2026-11-03.md Part VII.
-- Depends on: public.failure_attributions (20261103100000), public.evidence_block_mutation() (20261030160000).
--
-- WHY: if a member finding (record + confirm in failure_attributions) is later found to be wrong, the ORIGINAL finding, its events and any signal it produced must stay exactly as they were
-- (reproducible audit). What changes is the EFFECTIVE assessment, and that change must itself be a permanent, attributed, timestamped record linked to the original. This table is that record.
-- It never edits or deletes anything, and it does not create a positive signal to "offset" a negative one: a withdrawn finding is simply no longer counted as current member conduct.
--   kind 'withdrawn'  the finding is overturned; it no longer counts as member conduct
--   kind 'corrected'  the finding is replaced by a different cause (new_cause) - the original remains
-- Rows may be added, never changed or removed (ALWAYS-mode triggers, every role, TRUNCATE included).
--
-- Rollback (safe: nothing else depends on it; no other table is altered):
--   BEGIN; DROP TABLE public.failure_attribution_corrections; DROP FUNCTION public.failure_attribution_correction_guard(); COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.failure_attribution_corrections (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attribution_id  bigint      NOT NULL,   -- the failure_attributions row being overturned (a member 'record' or 'confirm' row). Deliberately no foreign key (must outlive deletion); the guard checks it exists.
  kind            text        NOT NULL CHECK (kind IN ('withdrawn','corrected')),
  new_cause       text        CHECK (new_cause IN ('provider','platform','maintenance','account_restriction','admin_action','unresolved')),   -- never 'member': a correction cannot create a member finding
  reason          text        NOT NULL CHECK (length(btrim(reason)) > 0),
  evidence        jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- references to the evidence only: no identity numbers, no secrets
  signal_ref      text,                   -- informational: the event/signal that the original finding produced, so a reader can see "original signal" beside "overturned"
  supersedes_id   bigint,                 -- an earlier correction this one replaces (informational chain; the earlier row is untouched)
  recorded_by     uuid        NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  idempotency_key text        NOT NULL UNIQUE,
  CONSTRAINT fac_kind_cause CHECK ((kind = 'corrected') = (new_cause IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_fac_attribution ON public.failure_attribution_corrections (attribution_id, id);
-- a finding is withdrawn at most once (a duplicate or concurrent second withdrawal is refused by the database, not by a racy check)
CREATE UNIQUE INDEX IF NOT EXISTS uq_fac_one_withdrawal ON public.failure_attribution_corrections (attribution_id) WHERE kind = 'withdrawn';
-- two concurrent corrections cannot both supersede the same earlier correction
CREATE UNIQUE INDEX IF NOT EXISTS uq_fac_one_successor ON public.failure_attribution_corrections (supersedes_id) WHERE supersedes_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.failure_attribution_correction_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target public.failure_attributions%ROWTYPE; prev public.failure_attribution_corrections%ROWTYPE;
BEGIN
  SELECT * INTO target FROM public.failure_attributions WHERE id = NEW.attribution_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'failure_attribution_corrections: the finding being corrected does not exist'; END IF;
  IF target.cause <> 'member' OR target.action NOT IN ('record','confirm') THEN RAISE EXCEPTION 'failure_attribution_corrections: only a member-responsibility record or confirmation can be corrected'; END IF;
  -- only a finding that actually took effect (confirmed) is overturned this way; an unconfirmed member record never counted, so there is nothing to withdraw
  IF NOT EXISTS (SELECT 1 FROM public.failure_attributions c WHERE c.action = 'confirm' AND (c.id = NEW.attribution_id OR c.confirms_id = NEW.attribution_id)) THEN
    RAISE EXCEPTION 'failure_attribution_corrections: the member finding was never confirmed, so it has no effect to withdraw';
  END IF;
  IF NEW.supersedes_id IS NOT NULL THEN
    SELECT * INTO prev FROM public.failure_attribution_corrections WHERE id = NEW.supersedes_id;
    IF NOT FOUND OR prev.attribution_id <> NEW.attribution_id THEN RAISE EXCEPTION 'failure_attribution_corrections: supersedes_id must be an earlier correction of the same finding'; END IF;
  ELSIF EXISTS (SELECT 1 FROM public.failure_attribution_corrections p WHERE p.attribution_id = NEW.attribution_id AND p.kind = 'corrected') AND NEW.kind = 'corrected' THEN
    RAISE EXCEPTION 'failure_attribution_corrections: this finding already has a correction; supersede it explicitly';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_fac_guard ON public.failure_attribution_corrections;
CREATE TRIGGER trg_fac_guard BEFORE INSERT ON public.failure_attribution_corrections FOR EACH ROW EXECUTE FUNCTION public.failure_attribution_correction_guard();

ALTER TABLE public.failure_attribution_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.failure_attribution_corrections FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.failure_attribution_corrections TO service_role;
REVOKE ALL ON SEQUENCE public.failure_attribution_corrections_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SEQUENCE public.failure_attribution_corrections_id_seq TO service_role;

DROP TRIGGER IF EXISTS trg_fac_immutable_row ON public.failure_attribution_corrections;
CREATE TRIGGER trg_fac_immutable_row BEFORE UPDATE OR DELETE ON public.failure_attribution_corrections FOR EACH ROW EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.failure_attribution_corrections ENABLE ALWAYS TRIGGER trg_fac_immutable_row;
DROP TRIGGER IF EXISTS trg_fac_no_truncate ON public.failure_attribution_corrections;
CREATE TRIGGER trg_fac_no_truncate BEFORE TRUNCATE ON public.failure_attribution_corrections FOR EACH STATEMENT EXECUTE FUNCTION public.evidence_block_mutation();
ALTER TABLE public.failure_attribution_corrections ENABLE ALWAYS TRIGGER trg_fac_no_truncate;

COMMIT;
