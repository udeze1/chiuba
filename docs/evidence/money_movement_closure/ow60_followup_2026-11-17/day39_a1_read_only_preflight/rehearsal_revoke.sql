-- DAY 39 REHEARSAL ONLY (local disposable database opfund_verify_d39). NEVER run against Chiuba-dev or production.
BEGIN;
REVOKE EXECUTE ON FUNCTION public.staff_revoke_member(uuid, text) FROM authenticated;
COMMIT;
