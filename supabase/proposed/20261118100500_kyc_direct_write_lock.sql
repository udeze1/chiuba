-- PROPOSED (2026-11-18, Day 4), OW-69 phase 2: NOT applied anywhere but disposable databases. Rollback: 20261118100500_kyc_direct_write_lock.down.sql. Requires 20261118100000.
-- APPLY ONLY TOGETHER WITH the backend route change (auth.ts verify and sanctions branches, admin.ts approve and reject call apply_kyc_decision). After this, service_role can no longer change the KYC tier or status directly: the ONLY way is the atomic,
-- audited, idempotent function. Applied BEFORE the routes change, the current routes would fail (their errors are ignored today, so SILENTLY): never apply it first.
-- Mechanism: a column-level REVOKE does not remove a table-level privilege, so the table-level UPDATE is revoked and UPDATE is re-granted on every OTHER profiles column. TRAP: a column added to profiles later is NOT writable by the backend until it is granted explicitly.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$
DECLARE v_cols text;
BEGIN
  IF to_regprocedure('public.apply_kyc_decision(uuid,text,integer,uuid,uuid,text,text)') IS NULL THEN RAISE EXCEPTION 'prerequisite missing: 20261118100000'; END IF;
  REVOKE UPDATE ON public.profiles FROM service_role;
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO v_cols FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name NOT IN ('kyc_tier', 'kyc_status', 'user_id', 'created_at');
  EXECUTE format('GRANT UPDATE (%s) ON public.profiles TO service_role', v_cols);
  REVOKE INSERT, UPDATE, DELETE ON public.kyc_profiles FROM service_role;
END $g$;
COMMIT;
