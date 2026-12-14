-- KYC Stage 3, Batch 3 (founder Decision 5): audit reliability infrastructure. ADDITIVE only; no existing row or behaviour changes.
--   admin_actions.idempotency_key (nullable text) + a unique partial index: an audit write that is retried (intent, completion, or a replayed fallback) cannot create a duplicate row.
--   admin_audit_fallback: the durable fallback for Tier B/C audit failures and for Tier A failure records. Append-only except replay bookkeeping (replayed_at, replay_attempts).
-- Requires 20261203100000 (identity_block_hard_delete). Rollback: 20261203130000_audit_reliability.down.sql (drops the fallback table and the index; the nullable column stays, harmless).
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$ BEGIN IF to_regprocedure('public.identity_block_hard_delete()') IS NULL THEN RAISE EXCEPTION 'prerequisite missing: 20261203100000'; END IF; END $g$;

ALTER TABLE public.admin_actions ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS admin_actions_idempotency_key_uniq ON public.admin_actions (idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.admin_audit_fallback (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  tier            text NOT NULL CHECK (tier IN ('A_FAILURE', 'B', 'C')),
  action_type     text NOT NULL,
  actor_id        uuid,
  idempotency_key text,
  payload         jsonb NOT NULL,
  failure         text,
  replayed_at     timestamptz,
  replay_attempts integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_audit_fallback_key_uniq ON public.admin_audit_fallback (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS admin_audit_fallback_unreplayed ON public.admin_audit_fallback (created_at) WHERE replayed_at IS NULL;
ALTER TABLE public.admin_audit_fallback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_audit_fallback FROM PUBLIC, anon, authenticated, service_role;   -- service_role gets default ALL privileges; narrowed to exactly what the backend needs below
GRANT SELECT, INSERT ON public.admin_audit_fallback TO service_role;
GRANT UPDATE (replayed_at, replay_attempts) ON public.admin_audit_fallback TO service_role;
DROP POLICY IF EXISTS backend_service_role ON public.admin_audit_fallback;
CREATE POLICY backend_service_role ON public.admin_audit_fallback FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.admin_audit_fallback_replay_only() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN
  IF (to_jsonb(NEW) - 'replayed_at' - 'replay_attempts') IS DISTINCT FROM (to_jsonb(OLD) - 'replayed_at' - 'replay_attempts') OR (OLD.replayed_at IS NOT NULL AND NEW.replayed_at IS DISTINCT FROM OLD.replayed_at) THEN
    RAISE EXCEPTION 'audit_fallback_protected: only replay bookkeeping can change, and replayed_at is set once' USING ERRCODE = 'AU002';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_admin_audit_fallback_replay_only ON public.admin_audit_fallback;
CREATE TRIGGER trg_admin_audit_fallback_replay_only BEFORE UPDATE ON public.admin_audit_fallback FOR EACH ROW EXECUTE FUNCTION public.admin_audit_fallback_replay_only();
DROP TRIGGER IF EXISTS trg_admin_audit_fallback_no_hard_delete ON public.admin_audit_fallback;
CREATE TRIGGER trg_admin_audit_fallback_no_hard_delete BEFORE DELETE ON public.admin_audit_fallback FOR EACH ROW EXECUTE FUNCTION public.identity_block_hard_delete();
DROP TRIGGER IF EXISTS trg_admin_audit_fallback_no_truncate ON public.admin_audit_fallback;
CREATE TRIGGER trg_admin_audit_fallback_no_truncate BEFORE TRUNCATE ON public.admin_audit_fallback FOR EACH STATEMENT EXECUTE FUNCTION public.identity_block_hard_delete();
COMMIT;
