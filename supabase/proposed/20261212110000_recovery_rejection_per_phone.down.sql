-- Rollback for the PROPOSED 20261212110000_recovery_rejection_per_phone.sql. NOT APPLIED.
-- Restores the previous function body (the per-customer-and-kind cooldown) only when the function exists, carries the 'g4:v1' marker and its body is exactly the corrected one (md5 below). Otherwise it REFUSES and changes nothing. No table or row is changed.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $pre$
DECLARE v_fn oid := to_regprocedure('public.open_account_recovery_case(uuid, text, uuid, uuid, boolean, uuid)'); c_new CONSTANT text := '8ce106cd5b1fbde0709532c605cf53cb';
BEGIN
  IF v_fn IS NULL THEN RAISE EXCEPTION 'G4 down refused: the function does not exist'; END IF;
  IF obj_description(v_fn, 'pg_proc') IS DISTINCT FROM 'g4:v1' THEN RAISE EXCEPTION 'G4 down refused: the function has no g4:v1 marker; nothing was changed'; END IF;
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = v_fn) IS DISTINCT FROM c_new THEN RAISE EXCEPTION 'G4 down refused: the marked function body is not the expected corrected one; nothing was changed'; END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.open_account_recovery_case(p_user_id uuid, p_kind text, p_session_id uuid, p_device_id uuid, p_established boolean, p_admin uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.account_recovery_cases%ROWTYPE; v_new uuid;
BEGIN
  IF p_kind NOT IN ('forgot_pin', 'lost_number', 'forgot_transaction_pin') THEN RETURN jsonb_build_object('outcome', 'invalid_kind'); END IF;
  UPDATE public.account_recovery_cases SET status = 'expired' WHERE user_id = p_user_id AND kind = p_kind AND status = 'pending' AND expires_at < now();
  UPDATE public.account_recovery_cases SET status = 'expired' WHERE user_id = p_user_id AND kind = p_kind AND status = 'approved' AND approval_valid_until < now();
  SELECT * INTO r FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = p_kind AND status IN ('pending', 'approved');
  IF FOUND THEN RETURN jsonb_build_object('outcome', 'existing', 'case_id', r.id, 'status', r.status); END IF;
  IF EXISTS (SELECT 1 FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = p_kind AND status = 'rejected' AND decided_at > now() - interval '24 hours') THEN
    RETURN jsonb_build_object('outcome', 'recently_rejected');
  END IF;
  INSERT INTO public.account_recovery_cases (user_id, kind, opened_by_admin, session_id, device_id, device_established_in_session, required_approvals, expires_at, phone_at_open)
  VALUES (p_user_id, p_kind, p_admin, p_session_id, p_device_id, COALESCE(p_established, false), CASE WHEN p_kind = 'lost_number' THEN 2 ELSE 1 END, now() + interval '7 days',
          (SELECT phone_number FROM public.users WHERE id = p_user_id))
  RETURNING id INTO v_new;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('account_recovery_opened', p_user_id, v_new, 'account_recovery_case', jsonb_build_object('kind', p_kind, 'by_admin', p_admin, 'device_established_in_session', COALESCE(p_established, false)), now());
  RETURN jsonb_build_object('outcome', 'opened', 'case_id', v_new, 'status', 'pending');
END;
$$;

COMMENT ON FUNCTION public.open_account_recovery_case(uuid, text, uuid, uuid, boolean, uuid) IS NULL;
COMMIT;
