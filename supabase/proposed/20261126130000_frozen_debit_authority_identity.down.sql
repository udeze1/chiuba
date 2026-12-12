-- Rolls back 20261126130000_frozen_debit_authority_identity (Day 90 version): restores the BODY of authorise_restricted_account_debit as in the amended 20261117160000 and drops the holder helper, but does NOT re-grant it to service_role (the original down did, which would restore the identity-less direct-authorisation window). Refuses while the W7 request migration is installed.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$ BEGIN
  IF to_regclass('public.frozen_debit_requests') IS NOT NULL OR to_regprocedure('public.frozen_debit_request_decide(uuid,uuid,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'roll back 20261126140000_frozen_debit_requests first: its functions depend on the holder helper' USING ERRCODE = 'CG056';
  END IF;
END $g$;
CREATE OR REPLACE FUNCTION public.authorise_restricted_account_debit(p_transaction_id uuid, p_account_id uuid, p_max_amount numeric, p_requester_id uuid, p_approver_id uuid, p_reason text, p_evidence_reference text, p_valid_minutes integer DEFAULT 60)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE v_status text; v_type text; v_tx_status text; v_id uuid;
BEGIN
  PERFORM public.assert_whole_naira(p_max_amount, 'max_amount');
  IF p_requester_id IS NULL OR p_approver_id IS NULL THEN RAISE EXCEPTION 'a requester and an approver are required' USING ERRCODE = '22023'; END IF;
  IF p_requester_id = p_approver_id THEN RAISE EXCEPTION 'the requester and the approver must be different people' USING ERRCODE = '22023'; END IF;
  IF p_valid_minutes IS NULL OR p_valid_minutes < 1 OR p_valid_minutes > 1440 THEN RAISE EXCEPTION 'validity must be 1 to 1440 minutes' USING ERRCODE = '22023'; END IF;
  SELECT account_status::text, account_type::text INTO v_status, v_type FROM public.accounts WHERE id = p_account_id;
  IF v_status IS NULL THEN RAISE EXCEPTION 'account not found' USING ERRCODE = '22023'; END IF;
  IF v_type <> 'user_main' THEN RAISE EXCEPTION 'only a customer wallet (user_main) can be restricted, so only it can be authorised' USING ERRCODE = '22023'; END IF;
  IF v_status = 'active' THEN RAISE EXCEPTION 'the account is active: no authorisation is needed or recorded' USING ERRCODE = '22023'; END IF;
  SELECT status::text INTO v_tx_status FROM public.transactions WHERE id = p_transaction_id;
  IF v_tx_status IS NULL OR v_tx_status NOT IN ('pending', 'processing') THEN RAISE EXCEPTION 'the transaction must exist and be pending or processing' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.account_restriction_overrides (transaction_id, account_id, max_amount, requester_id, approver_id, reason, evidence_reference, expires_at)
  VALUES (p_transaction_id, p_account_id, p_max_amount, p_requester_id, p_approver_id, p_reason, p_evidence_reference, now() + make_interval(mins => p_valid_minutes)) RETURNING id INTO v_id;
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
-- Day 90: NO re-grant to service_role. The pre-A3 interim function had no identity verification; handing it back to the service role would restore the direct-authorisation window. After this rollback the function can be called only by its owner.
REVOKE ALL ON FUNCTION public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer) FROM service_role;
DROP FUNCTION IF EXISTS public.frozen_debit_holders();
COMMIT;
