-- Lost-number account recovery: the missing final operation, plus the customer intake. Builds on 20261108130000_account_recovery_cases.sql (two-person approval already exists).
--
-- The account (user id, wallet, ledger, groups, PIN, history) is NEVER replaced: only the phone number it is reached by is changed, after
--   (1) the requester proved control of the REPLACEMENT number (a code, checked by the backend; this file only records the fact),
--   (2) two different authorised reviewers approved (existing decide_account_recovery_case),
--   (3) the approval is unexpired, unused, for THIS account and for the number the requester verified,
--   (4) the account's number is still the one it had when the case was opened (a stale case cannot be used after the account changed).
-- Supabase Auth is a separate service, so the change cannot be a single SQL transaction. It is split into three database functions around one idempotent Auth call:
--   begin_lost_number_completion()  claims the case (completion_state 'completing'); refuses replays, concurrent claims and stale / mismatched cases
--   (backend)                       updates auth phone + email + both auth identities together (verified on Chiuba-dev: all four fields move together)
--   finish_lost_number_completion() ONE transaction: users + profiles phone, session proofs reset, pending phone changes cancelled, case completed, audit
--   abort_lost_number_completion()  releases the claim if the Auth step fails, so the same approval can be retried (it is still single-use: a completed case can never run again)
-- Nothing here touches account_pins, accounts, ledger_entries, transactions, group tables or any financial table.
-- ROLLBACK: supabase/proposed/20261108150000_lost_number_recovery.down.sql
BEGIN;

ALTER TABLE public.account_recovery_cases
  ADD COLUMN IF NOT EXISTS phone_at_open            text,
  ADD COLUMN IF NOT EXISTS replacement_phone        text CHECK (replacement_phone IS NULL OR replacement_phone ~ '^\+234[0-9]{10}$'),
  ADD COLUMN IF NOT EXISTS replacement_verified_at  timestamptz,
  ADD COLUMN IF NOT EXISTS completion_state         text CHECK (completion_state IS NULL OR completion_state IN ('completing', 'applied')),
  ADD COLUMN IF NOT EXISTS completing_started_at    timestamptz,
  ADD COLUMN IF NOT EXISTS applied_at               timestamptz,
  ADD COLUMN IF NOT EXISTS phone_after              text;

-- keep the existing open function, now also remembering the account's number at the time the case was opened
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

-- Which Auth user holds a number (either spelling). The backend uses this instead of paging through every Auth user.
CREATE OR REPLACE FUNCTION public.find_auth_user_by_phone(p_phone text)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, auth
AS $$
DECLARE v uuid;
BEGIN
  SELECT id INTO v FROM auth.users WHERE phone IN (p_phone, replace(p_phone, '+', '')) LIMIT 1;
  RETURN v;
END;
$$;

-- The customer's request (replacement number already verified by the backend). Only called after the identity check matched; the backend answers every request the same way.
CREATE OR REPLACE FUNCTION public.open_lost_number_request(p_user_id uuid, p_replacement text, p_identity_match boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.account_recovery_cases%ROWTYPE; v_id uuid; v_phone text; v_open jsonb; v_recent integer;
BEGIN
  IF p_replacement IS NULL OR p_replacement !~ '^\+234[0-9]{10}$' THEN RETURN jsonb_build_object('outcome', 'invalid_replacement'); END IF;
  SELECT phone_number INTO v_phone FROM public.users WHERE id = p_user_id;
  IF v_phone IS NULL THEN RETURN jsonb_build_object('outcome', 'no_account'); END IF;
  IF v_phone = p_replacement THEN RETURN jsonb_build_object('outcome', 'same_number'); END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE phone_number IN (p_replacement, replace(p_replacement, '+', '')) AND id <> p_user_id)
     OR EXISTS (SELECT 1 FROM public.profiles WHERE phone_number IN (p_replacement, replace(p_replacement, '+', '')) AND user_id <> p_user_id) THEN
    RETURN jsonb_build_object('outcome', 'replacement_in_use');
  END IF;
  SELECT count(*) INTO v_recent FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = 'lost_number' AND opened_by_admin IS NULL AND opened_at > now() - interval '24 hours';
  SELECT * INTO r FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = 'lost_number' AND status IN ('pending', 'approved') FOR UPDATE;
  IF FOUND THEN
    IF r.status = 'pending' AND jsonb_array_length(r.approvals) = 0 AND r.completion_state IS NULL THEN
      UPDATE public.account_recovery_cases SET replacement_phone = p_replacement, replacement_verified_at = now(), checks = checks || jsonb_build_object('identity_number_matches', COALESCE(p_identity_match, false)) WHERE id = r.id;
    ELSIF r.replacement_phone IS NULL AND r.completion_state IS NULL THEN
      UPDATE public.account_recovery_cases SET replacement_phone = p_replacement, replacement_verified_at = now() WHERE id = r.id;     -- a staff-opened case learns the verified number
    END IF;
    RETURN jsonb_build_object('outcome', 'existing', 'case_id', r.id, 'status', r.status);
  END IF;
  IF v_recent >= 3 THEN RETURN jsonb_build_object('outcome', 'rate_limited'); END IF;
  IF EXISTS (SELECT 1 FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = 'lost_number' AND status = 'rejected' AND decided_at > now() - interval '24 hours') THEN
    RETURN jsonb_build_object('outcome', 'recently_rejected');
  END IF;
  v_open := public.open_account_recovery_case(p_user_id, 'lost_number', NULL, NULL, false, NULL);
  v_id := (v_open->>'case_id')::uuid;
  UPDATE public.account_recovery_cases SET replacement_phone = p_replacement, replacement_verified_at = now(), checks = checks || jsonb_build_object('identity_number_matches', COALESCE(p_identity_match, false)) WHERE id = v_id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('lost_number_requested', p_user_id, v_id, 'account_recovery_case', jsonb_build_object('replacement_masked', left(p_replacement, 4) || '******' || right(p_replacement, 3), 'identity_number_matches', COALESCE(p_identity_match, false)), now());
  RETURN jsonb_build_object('outcome', 'opened', 'case_id', v_id, 'status', 'pending');
END;
$$;

CREATE OR REPLACE FUNCTION public.begin_lost_number_completion(p_case_id uuid, p_user_id uuid, p_replacement text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.account_recovery_cases%ROWTYPE; v_phone text;
BEGIN
  SELECT * INTO r FROM public.account_recovery_cases WHERE id = p_case_id AND user_id = p_user_id AND kind = 'lost_number' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('outcome', 'already_completed'); END IF;
  IF r.status <> 'approved' THEN RETURN jsonb_build_object('outcome', 'not_approved', 'status', r.status); END IF;
  IF jsonb_array_length(r.approvals) < 2 OR r.required_approvals < 2 THEN RETURN jsonb_build_object('outcome', 'not_approved'); END IF;                 -- belt and braces: two people, always
  IF r.approval_valid_until IS NULL OR r.approval_valid_until < now() THEN
    UPDATE public.account_recovery_cases SET status = 'expired' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;
  IF r.completion_state = 'completing' AND r.completing_started_at > now() - interval '10 minutes' THEN RETURN jsonb_build_object('outcome', 'in_progress'); END IF;
  IF p_replacement IS NULL OR p_replacement !~ '^\+234[0-9]{10}$' THEN RETURN jsonb_build_object('outcome', 'invalid_replacement'); END IF;
  IF r.replacement_phone IS NOT NULL AND r.replacement_phone <> p_replacement THEN RETURN jsonb_build_object('outcome', 'replacement_mismatch'); END IF;
  SELECT phone_number INTO v_phone FROM public.users WHERE id = p_user_id;
  IF v_phone IS NULL THEN RETURN jsonb_build_object('outcome', 'no_account'); END IF;
  IF r.phone_at_open IS NOT NULL AND r.phone_at_open <> v_phone AND v_phone <> p_replacement THEN RETURN jsonb_build_object('outcome', 'stale'); END IF;  -- the account's number changed since the case was opened
  IF v_phone = p_replacement THEN RETURN jsonb_build_object('outcome', 'same_number'); END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE phone_number IN (p_replacement, replace(p_replacement, '+', '')) AND id <> p_user_id)
     OR EXISTS (SELECT 1 FROM public.profiles WHERE phone_number IN (p_replacement, replace(p_replacement, '+', '')) AND user_id <> p_user_id) THEN
    RETURN jsonb_build_object('outcome', 'replacement_in_use');
  END IF;
  UPDATE public.account_recovery_cases SET completion_state = 'completing', completing_started_at = now(), replacement_phone = p_replacement, phone_at_open = COALESCE(phone_at_open, v_phone) WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('lost_number_completion_started', p_user_id, r.id, 'account_recovery_case', jsonb_build_object('old_masked', left(v_phone, 4) || '******' || right(v_phone, 3), 'new_masked', left(p_replacement, 4) || '******' || right(p_replacement, 3)), now());
  RETURN jsonb_build_object('outcome', 'ready', 'old_phone', v_phone, 'replacement', p_replacement);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_lost_number_completion(p_case_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.account_recovery_cases%ROWTYPE; v_old text; v_rows integer;
BEGIN
  SELECT * INTO r FROM public.account_recovery_cases WHERE id = p_case_id AND user_id = p_user_id AND kind = 'lost_number' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('outcome', 'already_completed'); END IF;
  IF r.status <> 'approved' OR r.completion_state IS DISTINCT FROM 'completing' OR r.replacement_phone IS NULL THEN RETURN jsonb_build_object('outcome', 'not_completing'); END IF;
  SELECT phone_number INTO v_old FROM public.users WHERE id = p_user_id FOR UPDATE;
  UPDATE public.users SET phone_number = r.replacement_phone WHERE id = p_user_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN RAISE EXCEPTION 'LOST_NUMBER_USER_NOT_UPDATED'; END IF;
  UPDATE public.profiles SET phone_number = r.replacement_phone WHERE user_id = p_user_id;
  -- every sign-in session of this account must prove itself again (code + PIN); the PIN itself is untouched
  UPDATE public.auth_session_proofs SET pin_verified_at = NULL, pin_version = NULL, otp_verified_at = NULL, updated_at = now() WHERE user_id = p_user_id;
  UPDATE public.phone_change_requests SET status = 'cancelled' WHERE user_id = p_user_id AND status IN ('pending', 'confirmed');
  UPDATE public.account_recovery_cases SET status = 'completed', completed_at = now(), completion_state = 'applied', applied_at = now(), phone_after = r.replacement_phone WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('lost_number_recovery_completed', p_user_id, r.id, 'account_recovery_case',
          jsonb_build_object('old_masked', left(v_old, 4) || '******' || right(v_old, 3), 'new_masked', left(r.replacement_phone, 4) || '******' || right(r.replacement_phone, 3), 'approvals', r.approvals), now());
  RETURN jsonb_build_object('outcome', 'completed', 'old_phone', v_old, 'new_phone', r.replacement_phone);
END;
$$;

CREATE OR REPLACE FUNCTION public.abort_lost_number_completion(p_case_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE n integer;
BEGIN
  UPDATE public.account_recovery_cases SET completion_state = NULL, completing_started_at = NULL WHERE id = p_case_id AND user_id = p_user_id AND status = 'approved' AND completion_state = 'completing';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN
    INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at) VALUES ('lost_number_completion_aborted', p_user_id, p_case_id, 'account_recovery_case', '{}'::jsonb, now());
  END IF;
  RETURN jsonb_build_object('outcome', CASE WHEN n = 1 THEN 'released' ELSE 'nothing_to_release' END);
END;
$$;

REVOKE ALL ON FUNCTION public.find_auth_user_by_phone(text), public.open_lost_number_request(uuid, text, boolean), public.begin_lost_number_completion(uuid, uuid, text),
  public.finish_lost_number_completion(uuid, uuid), public.abort_lost_number_completion(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_auth_user_by_phone(text), public.open_lost_number_request(uuid, text, boolean), public.begin_lost_number_completion(uuid, uuid, text),
  public.finish_lost_number_completion(uuid, uuid), public.abort_lost_number_completion(uuid, uuid) TO service_role;

COMMIT;
