-- Rolls back 20261126140000_frozen_debit_requests (Day 90 version): drops the request functions, the internal helpers and the request and permitted-use tables. It does NOT restore service_role EXECUTE on authorise_restricted_account_debit (the Day 89 version did, which reopened the bypass): the function stays unreachable by every API role, so after rollback nobody but the database owner can create an authorisation.
-- FORWARD RECOVERY if W7 must be withdrawn while requests or permitted uses exist: do not roll back; cancel/reject open requests or let them expire, revoke the permitted use (revoked_at), keep the tables as the record.
-- REFUSES to run when any request or any permitted use exists (those tables are the records; the admin_actions audit rows remain regardless, they are append-only).
BEGIN;
DO $g$ BEGIN
  IF (SELECT count(*) FROM public.frozen_debit_requests) > 0 OR (SELECT count(*) FROM public.frozen_debit_permitted_uses) > 0 THEN
    RAISE EXCEPTION 'rollback refused: a frozen-debit request or permitted use exists; keep the tables as the record and recover forward (cancel, reject or let requests expire; revoke the permitted use)' USING ERRCODE = 'CG056';
  END IF;
END $g$;
DROP FUNCTION IF EXISTS public.frozen_debit_request_sync(uuid, uuid);
DROP FUNCTION IF EXISTS public.frozen_debit_request_cancel(uuid, uuid);
DROP FUNCTION IF EXISTS public.frozen_debit_request_decide(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.frozen_debit_request_create(uuid, uuid, uuid, numeric, text, text, text, uuid, integer, uuid);
DROP FUNCTION IF EXISTS public._frozen_debit_permitted_use(text);
DROP FUNCTION IF EXISTS public._frozen_debit_require_holder(uuid, text);
DROP FUNCTION IF EXISTS public._frozen_debit_require_active_holder(uuid, text);
DROP FUNCTION IF EXISTS public._frozen_debit_audit(uuid, text, public.frozen_debit_requests, text, text);
DROP TABLE IF EXISTS public.frozen_debit_requests;
DROP TABLE IF EXISTS public.frozen_debit_permitted_uses;
DROP FUNCTION IF EXISTS public.guard_frozen_debit_request_rows();
DROP FUNCTION IF EXISTS public.guard_frozen_debit_permitted_use_rows();
-- Day 90: NEVER re-grant the authorisation function to service_role: that would reopen the direct-authorisation bypass the up file closed. The privilege stays revoked from every API role after rollback (idempotent restatement):
REVOKE ALL ON FUNCTION public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer) FROM PUBLIC, anon, authenticated, service_role;
DO $chk$ BEGIN
  IF has_function_privilege('service_role', 'public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer)', 'EXECUTE') OR has_function_privilege('anon', 'public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer)', 'EXECUTE') OR has_function_privilege('public', 'public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'rollback check failed: an API role can execute authorise_restricted_account_debit' USING ERRCODE = 'CG057';
  END IF;
END $chk$;
NOTIFY pgrst, 'reload schema';
COMMIT;
