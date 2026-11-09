-- Controlled account recovery (forgotten PIN / lost number). Founder-approved rule: a phone code alone must never reset the PIN of an account whose device was established by that same
-- phone code. Such a request becomes a RECOVERY CASE that only an authorised, different person can approve; no approval = no PIN reset.
--
--  * account_recovery_cases : one row per request. At most ONE open (pending/approved) case per customer and kind. Service-role only (RLS on, no API-role privileges).
--  * open_account_recovery_case()      : idempotent open; a recently rejected request cannot be re-opened for 24 hours (no spamming staff).
--  * decide_account_recovery_case()    : the only way a case is approved/rejected. Atomic and replay-safe: it refuses the customer reviewing their own case, the same reviewer twice, the
--                                        person who opened a staff-opened case, an expired or already-decided case, and an empty reason. Every decision writes an audit_logs row.
--                                        'lost_number' cases need TWO different approvers.
--  * complete_account_recovery_case()  : consumes an approved case exactly once, only on the device that requested it, only within 24 hours of the final approval.
-- Nothing here touches money, ledgers, balances or any financial table.
-- ROLLBACK: supabase/proposed/20261108130000_account_recovery_cases.down.sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.account_recovery_cases (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind                        text NOT NULL CHECK (kind IN ('forgot_pin', 'lost_number')),
  status                      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'completed', 'expired', 'cancelled')),
  opened_by_admin             uuid,                                   -- the staff member's user id when staff opened the case (lost_number); null when the customer did
  opened_at                   timestamptz NOT NULL DEFAULT now(),
  session_id                  uuid,
  device_id                   uuid,
  device_established_in_session boolean NOT NULL DEFAULT false,
  required_approvals          integer NOT NULL DEFAULT 1 CHECK (required_approvals IN (1, 2)),
  approvals                   jsonb NOT NULL DEFAULT '[]'::jsonb,     -- [{reviewer, at, reason}] ; never any identity document or number
  checks                      jsonb NOT NULL DEFAULT '{}'::jsonb,     -- booleans the reviewer attested (identity_details_match, selfie_compared, ownership_proof, ...)
  decided_at                  timestamptz,
  decided_by                  uuid,
  decision_reason             text,
  expires_at                  timestamptz NOT NULL,                   -- a pending case lapses
  approval_valid_until        timestamptz,                            -- an approved case must be used by then
  completed_at                timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS account_recovery_one_open_per_kind ON public.account_recovery_cases (user_id, kind) WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS account_recovery_status_idx ON public.account_recovery_cases (status, opened_at);
ALTER TABLE public.account_recovery_cases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_recovery_cases FROM PUBLIC, anon, authenticated;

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

CREATE OR REPLACE FUNCTION public.decide_account_recovery_case(p_case_id uuid, p_reviewer uuid, p_decision text, p_reason text, p_checks jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.account_recovery_cases%ROWTYPE; v_count integer;
BEGIN
  IF p_decision NOT IN ('approve', 'reject') THEN RETURN jsonb_build_object('outcome', 'invalid_decision'); END IF;
  IF p_reviewer IS NULL THEN RETURN jsonb_build_object('outcome', 'reviewer_required'); END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;

  SELECT * INTO r FROM public.account_recovery_cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status <> 'pending' THEN RETURN jsonb_build_object('outcome', 'not_pending', 'status', r.status); END IF;      -- also stops a replayed decision
  IF r.expires_at < now() THEN
    UPDATE public.account_recovery_cases SET status = 'expired' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;
  IF p_reviewer = r.user_id THEN RETURN jsonb_build_object('outcome', 'self_review_forbidden'); END IF;
  IF r.opened_by_admin IS NOT NULL AND p_reviewer = r.opened_by_admin THEN RETURN jsonb_build_object('outcome', 'opener_cannot_review'); END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r.approvals) a WHERE (a->>'reviewer')::uuid = p_reviewer) THEN RETURN jsonb_build_object('outcome', 'duplicate_review'); END IF;

  IF p_decision = 'reject' THEN
    UPDATE public.account_recovery_cases SET status = 'rejected', decided_at = now(), decided_by = p_reviewer, decision_reason = p_reason, checks = COALESCE(p_checks, '{}'::jsonb) WHERE id = r.id;
    INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
    VALUES ('account_recovery_rejected', r.user_id, r.id, 'account_recovery_case', jsonb_build_object('reviewer', p_reviewer, 'reason', p_reason, 'kind', r.kind), now());
    RETURN jsonb_build_object('outcome', 'rejected');
  END IF;

  v_count := jsonb_array_length(r.approvals) + 1;
  IF v_count >= r.required_approvals THEN
    UPDATE public.account_recovery_cases
       SET approvals = approvals || jsonb_build_array(jsonb_build_object('reviewer', p_reviewer, 'at', now(), 'reason', p_reason)),
           checks = checks || COALESCE(p_checks, '{}'::jsonb), status = 'approved', decided_at = now(), decided_by = p_reviewer, decision_reason = p_reason,
           approval_valid_until = now() + interval '24 hours'
     WHERE id = r.id;
    INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
    VALUES ('account_recovery_approved', r.user_id, r.id, 'account_recovery_case', jsonb_build_object('reviewer', p_reviewer, 'reason', p_reason, 'kind', r.kind, 'approvals', v_count), now());
    RETURN jsonb_build_object('outcome', 'approved');
  END IF;

  UPDATE public.account_recovery_cases
     SET approvals = approvals || jsonb_build_array(jsonb_build_object('reviewer', p_reviewer, 'at', now(), 'reason', p_reason)), checks = checks || COALESCE(p_checks, '{}'::jsonb)
   WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('account_recovery_first_approval', r.user_id, r.id, 'account_recovery_case', jsonb_build_object('reviewer', p_reviewer, 'reason', p_reason, 'kind', r.kind), now());
  RETURN jsonb_build_object('outcome', 'approved_partial', 'approvals', v_count, 'required', r.required_approvals);
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_account_recovery_case(p_case_id uuid, p_user_id uuid, p_device_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.account_recovery_cases%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.account_recovery_cases WHERE id = p_case_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('outcome', 'already_completed'); END IF;
  IF r.status <> 'approved' THEN RETURN jsonb_build_object('outcome', 'not_approved', 'status', r.status); END IF;
  IF r.approval_valid_until < now() THEN
    UPDATE public.account_recovery_cases SET status = 'expired' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;
  IF r.device_id IS DISTINCT FROM p_device_id THEN RETURN jsonb_build_object('outcome', 'wrong_device'); END IF;
  UPDATE public.account_recovery_cases SET status = 'completed', completed_at = now() WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('account_recovery_completed', r.user_id, r.id, 'account_recovery_case', jsonb_build_object('kind', r.kind), now());
  RETURN jsonb_build_object('outcome', 'completed');
END;
$$;

REVOKE ALL ON FUNCTION public.open_account_recovery_case(uuid, text, uuid, uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.decide_account_recovery_case(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_account_recovery_case(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.open_account_recovery_case(uuid, text, uuid, uuid, boolean, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.decide_account_recovery_case(uuid, uuid, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_account_recovery_case(uuid, uuid, uuid) TO service_role;

COMMIT;
