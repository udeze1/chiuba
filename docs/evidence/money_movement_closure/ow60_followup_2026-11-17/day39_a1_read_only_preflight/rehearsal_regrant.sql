-- DAY 39 REHEARSAL ONLY (local disposable database opfund_verify_d39). The inverse of rehearsal_revoke.sql. NEVER run against Chiuba-dev or production.
BEGIN;
GRANT EXECUTE ON FUNCTION public.staff_revoke_member(uuid, text) TO authenticated;
COMMIT;
