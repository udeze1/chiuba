-- ROLLBACK for 20261203130000_audit_reliability.sql. The fallback table is dropped ONLY if it holds no unreplayed rows (evidence is never silently destroyed);
-- the idempotency index is dropped; the nullable admin_actions.idempotency_key column is left in place (harmless, and rows may already use it).
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$ BEGIN IF to_regclass('public.admin_audit_fallback') IS NOT NULL AND EXISTS (SELECT 1 FROM public.admin_audit_fallback WHERE replayed_at IS NULL) THEN RAISE EXCEPTION 'unreplayed audit fallback rows exist; replay them before rolling back'; END IF; END $g$;
DROP TRIGGER IF EXISTS trg_admin_audit_fallback_no_hard_delete ON public.admin_audit_fallback;
DROP TRIGGER IF EXISTS trg_admin_audit_fallback_no_truncate ON public.admin_audit_fallback;
DROP TABLE IF EXISTS public.admin_audit_fallback;
DROP FUNCTION IF EXISTS public.admin_audit_fallback_replay_only();
DROP INDEX IF EXISTS public.admin_actions_idempotency_key_uniq;
COMMIT;
