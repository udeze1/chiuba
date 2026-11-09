-- Rollback of 20261109110000_transaction_authorisation.sql. Drops the Transaction PIN, biometric-key and authorisation tables and functions (customers would have to create a Transaction PIN again)
-- and restores the earlier recovery-case kinds. audit_logs rows written by these functions are kept (history). Refuses if a 'forgot_transaction_pin' case exists.
BEGIN;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.account_recovery_cases WHERE kind = 'forgot_transaction_pin') THEN RAISE EXCEPTION 'forgot_transaction_pin cases exist; resolve or archive them first'; END IF; END $$;
DROP FUNCTION IF EXISTS public.revoke_transaction_biometric_keys(uuid, uuid, uuid, text);
DROP FUNCTION IF EXISTS public.register_transaction_biometric_key(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.invalidate_transaction_authorisations(uuid);
DROP FUNCTION IF EXISTS public.consume_transaction_authorisation(uuid, uuid, uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.mark_transaction_authorised(uuid, uuid, uuid, uuid, text, integer);
DROP FUNCTION IF EXISTS public.begin_transaction_authorisation(uuid, uuid, uuid, text, text, text, text);
DROP TABLE IF EXISTS public.transaction_authorisations;
DROP TABLE IF EXISTS public.transaction_biometric_keys;
DROP TABLE IF EXISTS public.account_transaction_pins;
ALTER TABLE public.account_recovery_cases DROP CONSTRAINT IF EXISTS account_recovery_cases_kind_check;
ALTER TABLE public.account_recovery_cases ADD CONSTRAINT account_recovery_cases_kind_check CHECK (kind IN ('forgot_pin', 'lost_number'));
-- restore the previous open_account_recovery_case (kinds forgot_pin / lost_number only): see 20261108150000_lost_number_recovery.sql
CREATE OR REPLACE FUNCTION public.open_account_recovery_case(p_user_id uuid, p_kind text, p_session_id uuid, p_device_id uuid, p_established boolean, p_admin uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.account_recovery_cases%ROWTYPE; v_new uuid;
BEGIN
  IF p_kind NOT IN ('forgot_pin', 'lost_number') THEN RETURN jsonb_build_object('outcome', 'invalid_kind'); END IF;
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
COMMIT;
