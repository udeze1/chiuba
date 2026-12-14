-- complete_phone_change() must only complete a request whose codes were ALREADY confirmed by the backend (status = 'confirmed'). The first version also accepted 'pending',
-- which meant that a bug or a direct call could change a number without the code to the new number having been checked. Defence in depth: the database now refuses it itself.
-- Behaviour is otherwise identical to 20261108100000.
CREATE OR REPLACE FUNCTION public.complete_phone_change(p_request_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  r public.phone_change_requests%ROWTYPE;
  v_taken boolean;
  v_recent timestamptz;
BEGIN
  SELECT * INTO r FROM public.phone_change_requests WHERE id = p_request_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('outcome', 'already_completed', 'phone', r.new_phone); END IF;
  IF r.status = 'pending' THEN RETURN jsonb_build_object('outcome', 'not_confirmed'); END IF;
  IF r.status <> 'confirmed' THEN RETURN jsonb_build_object('outcome', 'not_pending'); END IF;
  IF r.expires_at < now() THEN
    UPDATE public.phone_change_requests SET status = 'expired' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;

  SELECT max(completed_at) INTO v_recent FROM public.phone_change_requests WHERE user_id = p_user_id AND status = 'completed' AND id <> r.id;
  IF v_recent IS NOT NULL AND v_recent > now() - interval '24 hours' THEN
    RETURN jsonb_build_object('outcome', 'cooldown', 'retry_after', v_recent + interval '24 hours');
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.users WHERE phone_number = r.new_phone AND id <> p_user_id) INTO v_taken;
  IF v_taken THEN
    UPDATE public.phone_change_requests SET status = 'cancelled' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;

  UPDATE public.users    SET phone_number = r.new_phone WHERE id = p_user_id;
  UPDATE public.profiles SET phone_number = r.new_phone WHERE user_id = p_user_id;
  UPDATE public.devices SET activation_kind = 'replacement', activated_at = now() WHERE user_id = p_user_id AND is_bound;
  UPDATE public.phone_change_requests SET status = 'completed', completed_at = now(), confirmed_at = COALESCE(confirmed_at, now()) WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('phone_number_changed', p_user_id, p_user_id, 'user', jsonb_build_object('request_id', r.id, 'via', r.via, 'outflow_restriction_hours', 24, 'cooldown_hours', 24), now());
  RETURN jsonb_build_object('outcome', 'completed', 'phone', r.new_phone, 'old_phone', r.old_phone);
END;
$$;
REVOKE ALL ON FUNCTION public.complete_phone_change(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_phone_change(uuid, uuid) TO service_role;
