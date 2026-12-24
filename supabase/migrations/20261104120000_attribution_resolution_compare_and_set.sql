-- Stage 3B Task 1: database-enforced compare-and-set for resolving an attribution CONFLICT.
-- PREPARED, NOT APPLIED to Chiuba-dev. Approved in principle by the founder; application needs a separate review of this exact file and its rollback.
-- Verified only on the disposable local engine (127.0.0.1:54350 / s3_verify); see docs/stage3-review/STAGE3_FOLLOWUP_2026-11-03.md Part IX.
-- Depends on: public.failure_attributions and public.failure_attribution_guard() (20261103100000), public.evidence_block_mutation() (20261030160000).
--
-- DEFECT: three truly parallel sessions each inserted a 'resolve' row for the same conflicted subject and ALL were accepted (the application checks "is it still a conflict?" and the database had no
-- guard), so a later resolver silently overrode an earlier one. The derived result was deterministic (last row wins) and every row was kept, but reviewers did not know they were overridden.
--
-- FIX (compare-and-set): every NEW 'resolve' row must state, in conflict_basis_id, the id of the LATEST row of that subject that the reviewer had seen. The guard trigger rejects the row unless that
-- is still the latest row of the subject (so a reviewer who did not see another reviewer's resolution, or a new record, is refused: SQLSTATE 40001), and a UNIQUE index on
-- (subject_type, transaction_id, conflict_basis_id) for resolve rows lets exactly ONE of two simultaneous resolutions against the same state commit (the loser gets 23505 once the winner commits).
-- Nothing is edited or removed: the table stays append-only (the existing ALWAYS-mode triggers are untouched); the losing attempt is rejected, and the application records it in the admin audit log.
-- Rows written before this migration keep conflict_basis_id NULL (the CHECK is NOT VALID, so it applies to new rows only); they are not rewritten.
--
-- ROLLBACK (restores the exact earlier guard; the conflict_basis_id values of any resolutions written meanwhile are lost with the column, the resolution rows themselves stay):
--   BEGIN;
--   DROP INDEX IF EXISTS public.uq_fa_one_resolve_per_state;
--   ALTER TABLE public.failure_attributions DROP CONSTRAINT IF EXISTS fa_resolve_basis;
--   ALTER TABLE public.failure_attributions DROP COLUMN IF EXISTS conflict_basis_id;
--   CREATE OR REPLACE FUNCTION public.failure_attribution_guard() RETURNS trigger LANGUAGE plpgsql AS $f$
--   DECLARE target public.failure_attributions%ROWTYPE;
--   BEGIN
--     IF NEW.action = 'confirm' THEN
--       SELECT * INTO target FROM public.failure_attributions WHERE id = NEW.confirms_id;
--       IF NOT FOUND THEN RAISE EXCEPTION 'failure_attributions: the record being confirmed does not exist'; END IF;
--       IF target.action <> 'record' OR target.cause <> 'member' OR NEW.cause <> 'member' THEN RAISE EXCEPTION 'failure_attributions: only a member-responsibility record can be confirmed, as member'; END IF;
--       IF target.transaction_id <> NEW.transaction_id OR target.subject_type <> NEW.subject_type THEN RAISE EXCEPTION 'failure_attributions: a confirmation must concern the same subject'; END IF;
--       IF NEW.recorded_by IS NULL OR NEW.recorded_by = target.recorded_by THEN RAISE EXCEPTION 'failure_attributions: a member finding cannot be confirmed by the person who recorded it'; END IF;
--     ELSIF NEW.action = 'resolve' AND NEW.cause = 'member' THEN
--       IF EXISTS (SELECT 1 FROM public.failure_attributions f WHERE f.transaction_id = NEW.transaction_id AND f.subject_type = NEW.subject_type AND f.cause = 'member' AND f.action IN ('record','confirm') AND f.recorded_by = NEW.recorded_by) THEN
--         RAISE EXCEPTION 'failure_attributions: a reviewer who took part in the member finding cannot resolve it to member';
--       END IF;
--     END IF;
--     RETURN NEW;
--   END $f$;
--   COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.failure_attributions ADD COLUMN IF NOT EXISTS conflict_basis_id bigint;   -- for a 'resolve' row: the latest row id of this subject the reviewer had seen

-- new resolutions must carry it (NOT VALID: existing rows are not checked and not rewritten)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.failure_attributions'::regclass AND conname = 'fa_resolve_basis') THEN
    ALTER TABLE public.failure_attributions ADD CONSTRAINT fa_resolve_basis CHECK (action <> 'resolve' OR conflict_basis_id IS NOT NULL) NOT VALID;
  END IF;
END $$;

-- one resolution per conflict state: two resolutions against the same state cannot both commit
CREATE UNIQUE INDEX IF NOT EXISTS uq_fa_one_resolve_per_state ON public.failure_attributions (subject_type, transaction_id, conflict_basis_id) WHERE action = 'resolve' AND conflict_basis_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.failure_attribution_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target public.failure_attributions%ROWTYPE; latest bigint;
BEGIN
  IF NEW.action = 'confirm' THEN
    SELECT * INTO target FROM public.failure_attributions WHERE id = NEW.confirms_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'failure_attributions: the record being confirmed does not exist'; END IF;
    IF target.action <> 'record' OR target.cause <> 'member' OR NEW.cause <> 'member' THEN RAISE EXCEPTION 'failure_attributions: only a member-responsibility record can be confirmed, as member'; END IF;
    IF target.transaction_id <> NEW.transaction_id OR target.subject_type <> NEW.subject_type THEN RAISE EXCEPTION 'failure_attributions: a confirmation must concern the same subject'; END IF;
    IF NEW.recorded_by IS NULL OR NEW.recorded_by = target.recorded_by THEN RAISE EXCEPTION 'failure_attributions: a member finding cannot be confirmed by the person who recorded it'; END IF;
  ELSIF NEW.action = 'resolve' THEN
    IF NEW.cause = 'member' AND EXISTS (SELECT 1 FROM public.failure_attributions f WHERE f.transaction_id = NEW.transaction_id AND f.subject_type = NEW.subject_type AND f.cause = 'member' AND f.action IN ('record','confirm') AND f.recorded_by = NEW.recorded_by) THEN
      RAISE EXCEPTION 'failure_attributions: a reviewer who took part in the member finding cannot resolve it to member';
    END IF;
    IF NEW.conflict_basis_id IS NULL THEN RAISE EXCEPTION 'failure_attributions: a resolution must state the latest state it saw (conflict_basis_id)'; END IF;
    SELECT max(id) INTO latest FROM public.failure_attributions WHERE transaction_id = NEW.transaction_id AND subject_type = NEW.subject_type;
    IF latest IS DISTINCT FROM NEW.conflict_basis_id THEN
      RAISE EXCEPTION 'failure_attributions: the attribution changed since you looked (latest row %, you saw %); reload and decide again', latest, NEW.conflict_basis_id USING ERRCODE = 'serialization_failure';
    END IF;
  END IF;
  RETURN NEW;
END $$;

COMMIT;
