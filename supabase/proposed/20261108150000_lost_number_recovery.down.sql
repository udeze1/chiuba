-- Rollback of 20261108150000_lost_number_recovery.sql: removes the lost-number functions and columns and restores the earlier open_account_recovery_case. Cases and audit rows already written stay (history).
BEGIN;
DROP FUNCTION IF EXISTS public.abort_lost_number_completion(uuid, uuid);
DROP FUNCTION IF EXISTS public.finish_lost_number_completion(uuid, uuid);
DROP FUNCTION IF EXISTS public.begin_lost_number_completion(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.open_lost_number_request(uuid, text, boolean);
DROP FUNCTION IF EXISTS public.find_auth_user_by_phone(text);
CREATE OR REPLACE FUNCTION public.open_account_recovery_case(p_user_id uuid, p_kind text, p_session_id uuid, p_device_id uuid, p_established boolean, p_admin uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.account_recovery_cases%ROWTYPE; v_new uuid;
BEGIN
  IF p_kind NOT IN ('forgot_pin', 'lost_number') THEN RETURN jsonb_build_object('outcome', 'invalid_kind'); END IF;
  -- lapse old open cases first
  UPDATE public.account_recovery_cases SET status = 'expired'
   WHERE user_id = p_user_id AND kind = p_kind AND status = 'pending' AND expires_at < now();
  UPDATE public.account_recovery_cases SET status = 'expired'
   WHERE user_id = p_user_id AND kind = p_kind AND status = 'approved' AND approval_valid_until < now();

  SELECT * INTO r FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = p_kind AND status IN ('pending', 'approved');
  IF FOUND THEN RETURN jsonb_build_object('outcome', 'existing', 'case_id', r.id, 'status', r.status); END IF;

  IF EXISTS (SELECT 1 FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = p_kind AND status = 'rejected' AND decided_at > now() - interval '24 hours') THEN
    RETURN jsonb_build_object('outcome', 'recently_rejected');
  END IF;

  INSERT INTO public.account_recovery_cases (user_id, kind, opened_by_admin, session_id, device_id, device_established_in_session, required_approvals, expires_at)
  VALUES (p_user_id, p_kind, p_admin, p_session_id, p_device_id, COALESCE(p_established, false), CASE WHEN p_kind = 'lost_number' THEN 2 ELSE 1 END, now() + interval '7 days')
  RETURNING id INTO v_new;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('account_recovery_opened', p_user_id, v_new, 'account_recovery_case', jsonb_build_object('kind', p_kind, 'by_admin', p_admin, 'device_established_in_session', COALESCE(p_established, false)), now());
  RETURN jsonb_build_object('outcome', 'opened', 'case_id', v_new, 'status', 'pending');
END;
$$;
ALTER TABLE public.account_recovery_cases DROP COLUMN IF EXISTS phone_at_open, DROP COLUMN IF EXISTS replacement_phone, DROP COLUMN IF EXISTS replacement_verified_at, DROP COLUMN IF EXISTS completion_state, DROP COLUMN IF EXISTS completing_started_at, DROP COLUMN IF EXISTS applied_at, DROP COLUMN IF EXISTS phone_after;
COMMIT;
