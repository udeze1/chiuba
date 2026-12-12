-- PROPOSED (2026-11-22, Day 73, W0-B), OW-58 HARDENING: NOT applied to Chiuba-dev or production; installed ONLY on the local disposable database opfund_verify_v. Rollback: 20261125110000_ow58_function_search_path_hardening.down.sql.
-- WHAT: adds pg_temp (last) to the pinned search_path of the four guard functions created by 20261119110000 and 20261119115000, following the repository convention `pg_catalog, public, pg_temp`. The two approved files are NOT edited (their hashes a84b417a... and 1839209f... stay valid);
--   this file is applied AFTER both. guard_transaction_reference is SECURITY DEFINER (it reads payment_references and provider_interactions); the other three run as the invoking role. Every relation inside them is already schema-qualified, so the practical risk was low; this removes it.
-- ALSO (found by the W0-B test): 20261119115000 revoked guard_transaction_reference from PUBLIC, anon and authenticated but NOT from service_role (the platform default grants it EXECUTE), while the three guards of 20261119110000 are revoked from all four. A trigger function needs no EXECUTE privilege at fire time (the other three prove it), so service_role is revoked here as well: minimum privilege, consistent with its siblings.
-- NO DATA, TRIGGER OR LOGIC CHANGE: ALTER FUNCTION ... SET search_path and one REVOKE only. Order: after 20261119110000 and 20261119115000; fails with a clear message if either has not been applied.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $guard$ BEGIN
  IF to_regprocedure('public.guard_transaction_facts()') IS NULL OR to_regprocedure('public.guard_evidence_no_delete()') IS NULL OR to_regprocedure('public.guard_evidence_columns()') IS NULL THEN
    RAISE EXCEPTION 'prerequisite missing: apply 20261119110000_transaction_facts_and_evidence_protection first; nothing was changed';
  END IF;
  IF to_regprocedure('public.guard_transaction_reference()') IS NULL THEN
    RAISE EXCEPTION 'prerequisite missing: apply 20261119115000_transaction_reference_submitted_guard first; nothing was changed';
  END IF;
END $guard$;
ALTER FUNCTION public.guard_transaction_facts() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.guard_evidence_no_delete() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.guard_evidence_columns() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.guard_transaction_reference() SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.guard_transaction_reference() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
