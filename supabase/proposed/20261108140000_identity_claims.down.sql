-- Rollback of 20261108140000_identity_claims.sql. profiles / identity_verification / bvn_checks / nin_checks were never changed, so nothing there needs restoring. audit_logs rows are kept.
BEGIN;
DROP FUNCTION IF EXISTS public.resolve_identity_conflict(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.claim_identity(uuid, text, text, text);
DROP TABLE IF EXISTS public.identity_conflict_cases;
DROP TABLE IF EXISTS public.identity_claims;
COMMIT;
