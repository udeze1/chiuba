-- Rollback for 20261030140000_membership_limit_guard.sql. Removes the two triggers/functions and restores the previous
-- admit_member_atomic (count includes dissolved groups) and join_group_atomic (no person lock). No data is touched.
DROP TRIGGER IF EXISTS trg_enforce_group_limit_membership_on_revival ON public.groups;
DROP FUNCTION IF EXISTS public.enforce_membership_limit_on_group_revival();
DROP TRIGGER IF EXISTS trg_enforce_group_limit_membership ON public.group_members;
DROP FUNCTION IF EXISTS public.enforce_membership_limit();

CREATE OR REPLACE FUNCTION public.admit_member_atomic(p_member_id uuid, p_user_id uuid, p_max_active_groups integer, p_increment_count boolean DEFAULT true)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_group_id uuid; v_member_status text; v_member_user uuid; v_group_status text; v_count integer; v_max integer; v_active integer;
BEGIN
  SELECT group_id, status::text, user_id INTO v_group_id, v_member_status, v_member_user FROM public.group_members WHERE id = p_member_id;
  IF NOT FOUND OR v_member_user IS DISTINCT FROM p_user_id THEN RETURN 'not_found'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  SELECT status::text, current_member_count, max_members INTO v_group_status, v_count, v_max FROM public.groups WHERE id = v_group_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  SELECT status::text INTO v_member_status FROM public.group_members WHERE id = p_member_id FOR UPDATE;
  IF v_member_status NOT IN ('invited', 'requested') THEN RETURN 'not_pending'; END IF;
  IF v_group_status <> 'forming' THEN RETURN 'not_accepting'; END IF;
  IF p_increment_count AND COALESCE(v_count, 0) >= v_max THEN RETURN 'full'; END IF;
  SELECT count(*) INTO v_active FROM public.group_members WHERE user_id = p_user_id AND status::text = 'active';
  IF v_active >= p_max_active_groups THEN RETURN 'group_limit'; END IF;
  UPDATE public.group_members SET status = 'active', joined_at = NOW() WHERE id = p_member_id;
  IF p_increment_count THEN UPDATE public.groups SET current_member_count = COALESCE(current_member_count, 0) + 1 WHERE id = v_group_id; END IF;
  RETURN 'ok';
END;
$$;

CREATE OR REPLACE FUNCTION public.join_group_atomic(p_group_id uuid, p_user_id uuid, p_member_id uuid)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $function$
DECLARE
  v_status public.groups.status%TYPE; v_current_count public.groups.current_member_count%TYPE; v_max_members public.groups.max_members%TYPE; v_existing_status public.group_members.status%TYPE;
BEGIN
  SELECT status, current_member_count, max_members INTO v_status, v_current_count, v_max_members FROM public.groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_status::text NOT IN ('forming', 'active') THEN RETURN 'not_accepting'; END IF;
  IF COALESCE(v_current_count, 0) >= v_max_members THEN RETURN 'full'; END IF;
  SELECT status INTO v_existing_status FROM public.group_members WHERE group_id = p_group_id AND user_id = p_user_id LIMIT 1;
  IF FOUND AND v_existing_status::text <> 'left' THEN RETURN 'already_member'; END IF;
  INSERT INTO public.group_members (id, group_id, user_id, role, status, joined_at) VALUES (p_member_id, p_group_id, p_user_id, 'member', 'active', NOW());
  UPDATE public.groups SET current_member_count = COALESCE(current_member_count, 0) + 1 WHERE id = p_group_id;
  RETURN 'ok';
END;
$function$;
