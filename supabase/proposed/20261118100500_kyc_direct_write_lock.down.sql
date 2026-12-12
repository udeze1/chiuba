-- ROLLBACK of 20261118100500_kyc_direct_write_lock: gives service_role back EXACTLY the table-level privileges it had (the baseline default). The table-level REVOKE first removes the per-column UPDATE grants the lock created, so no column-level ACL is left behind.
BEGIN;
SET LOCAL lock_timeout = '5s';
REVOKE UPDATE ON public.profiles FROM service_role;
GRANT UPDATE ON public.profiles TO service_role;
REVOKE INSERT, UPDATE, DELETE ON public.kyc_profiles FROM service_role;
GRANT INSERT, UPDATE, DELETE ON public.kyc_profiles TO service_role;
COMMIT;
