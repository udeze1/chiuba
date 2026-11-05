CREATE OR REPLACE FUNCTION public.admit_member_atomic(p_member_id uuid, p_user_id uuid, p_max_active_groups integer, p_increment_count boolean DEFAULT true)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_group_id      uuid;
  v_member_status text;
  v_member_user   uuid;
  v_group_status  text;
  v_count         integer;
  v_max           integer;
  v_active        integer;
BEGIN
  SELECT group_id, status::text, user_id
    INTO v_group_id, v_member_status, v_member_user
  FROM public.group_members
  WHERE id = p_member_id;

  IF NOT FOUND OR v_member_user IS DISTINCT FROM p_user_id THEN
    RETURN 'not_found';
  END IF;

  -- Serialise every admission for this user, whichever group it is for.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  SELECT status::text, current_member_count, max_members
    INTO v_group_status, v_count, v_max
  FROM public.groups
  WHERE id = v_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  -- Re-read under the locks: another request may have just changed it.
  SELECT status::text INTO v_member_status
  FROM public.group_members
  WHERE id = p_member_id
  FOR UPDATE;

  IF v_member_status NOT IN ('invited', 'requested') THEN
    RETURN 'not_pending';
  END IF;

  -- Members join before a rotation starts. Admission after activation would hand
  -- someone a place with no payout slot and must not silently change the
  -- committed schedule.
  IF v_group_status <> 'forming' THEN
    RETURN 'not_accepting';
  END IF;

  IF p_increment_count AND COALESCE(v_count, 0) >= v_max THEN
    RETURN 'full';
  END IF;

  SELECT count(*) INTO v_active
  FROM public.group_members
  WHERE user_id = p_user_id AND status::text = 'active';

  IF v_active >= p_max_active_groups THEN
    RETURN 'group_limit';
  END IF;

  UPDATE public.group_members
  SET status = 'active', joined_at = NOW()
  WHERE id = p_member_id;

  IF p_increment_count THEN
    UPDATE public.groups
    SET current_member_count = COALESCE(current_member_count, 0) + 1
    WHERE id = v_group_id;
  END IF;

  RETURN 'ok';
END;
$function$

;
CREATE OR REPLACE FUNCTION public.create_group_with_pool(p_group_id uuid, p_name text, p_created_by uuid, p_contribution_amount numeric, p_frequency text, p_max_members integer, p_start_date text, p_pool_account_number text, p_invite_code text, p_visibility text DEFAULT 'private'::text, p_location text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  INSERT INTO public.groups (
    id, name, location, created_by, contribution_amount, contribution_frequency,
    max_members, start_date, invite_code, visibility, status, current_member_count,
    total_cycles_planned
  ) VALUES (
    p_group_id, p_name, p_location, p_created_by,
    p_contribution_amount, p_frequency::public.contribution_frequency,
    p_max_members, p_start_date::date, p_invite_code,
    p_visibility::public.group_visibility, 'forming', 1,
    p_max_members
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    p_pool_account_number, 'group_pool', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Pool'
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    'EF' || p_pool_account_number, 'group_emergency_fund', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Emergency Fund'
  );

  INSERT INTO public.group_members (
    group_id, user_id, role, status, joined_at
  ) VALUES (
    p_group_id, p_created_by, 'leader', 'active', NOW()
  );
END;
$function$

;
CREATE OR REPLACE FUNCTION public.leave_group_with_succession_atomic(p_group_id uuid, p_leaving_member_id uuid, p_successor_member_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_leaving_role public.group_members.role%TYPE;
  v_leaving_status public.group_members.status%TYPE;
  v_successor_group public.group_members.group_id%TYPE;
  v_successor_status public.group_members.status%TYPE;
  v_current_count public.groups.current_member_count%TYPE;
BEGIN
  SELECT current_member_count INTO v_current_count
  FROM public.groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT role, status INTO v_leaving_role, v_leaving_status
  FROM public.group_members WHERE id = p_leaving_member_id FOR UPDATE;

  IF NOT FOUND OR v_leaving_role::text <> 'leader' OR v_leaving_status::text <> 'active' THEN
    RETURN 'leaving_not_leader';
  END IF;

  SELECT group_id, status INTO v_successor_group, v_successor_status
  FROM public.group_members WHERE id = p_successor_member_id FOR UPDATE;

  IF NOT FOUND OR v_successor_group <> p_group_id
     OR v_successor_status::text <> 'active'
     OR p_successor_member_id = p_leaving_member_id THEN
    RETURN 'successor_not_eligible';
  END IF;

  UPDATE public.group_members SET role = 'leader' WHERE id = p_successor_member_id;
  UPDATE public.group_members
    SET status = 'left', role = 'member', left_at = NOW()
    WHERE id = p_leaving_member_id;

  UPDATE public.groups
    SET current_member_count = GREATEST(COALESCE(v_current_count, 1) - 1, 0)
    WHERE id = p_group_id;

  RETURN 'ok';
END;
$function$

;
CREATE OR REPLACE FUNCTION public.remove_leader_with_succession_atomic(p_group_id uuid, p_removed_member_id uuid, p_successor_member_id uuid, p_removal_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_removed_status public.group_members.status%TYPE;
  v_current_count public.groups.current_member_count%TYPE;
  v_total_defaults public.groups.total_defaults%TYPE;
  v_successor_group public.group_members.group_id%TYPE;
  v_successor_status public.group_members.status%TYPE;
BEGIN
  SELECT current_member_count, total_defaults INTO v_current_count, v_total_defaults
  FROM public.groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT status INTO v_removed_status
  FROM public.group_members WHERE id = p_removed_member_id FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  -- Idempotent replay: already removed by an earlier/concurrent call — safe no-op.
  IF v_removed_status::text <> 'active' THEN
    RETURN 'already_removed';
  END IF;

  IF p_successor_member_id IS NOT NULL THEN
    SELECT group_id, status INTO v_successor_group, v_successor_status
    FROM public.group_members WHERE id = p_successor_member_id FOR UPDATE;

    IF NOT FOUND OR v_successor_group <> p_group_id
       OR v_successor_status::text <> 'active'
       OR p_successor_member_id = p_removed_member_id THEN
      RETURN 'successor_not_eligible';
    END IF;

    UPDATE public.group_members SET role = 'leader' WHERE id = p_successor_member_id;
  END IF;
  -- p_successor_member_id NULL => no eligible successor (caller's own
  -- rankPayoutOrder() already determined this) — group becomes explicitly
  -- leaderless, never invented.

  UPDATE public.group_members
    SET status = 'removed', role = 'member', removed_at = NOW(), removed_by = NULL, removal_reason = p_removal_reason
    WHERE id = p_removed_member_id;

  UPDATE public.groups
    SET current_member_count = GREATEST(COALESCE(v_current_count, 1) - 1, 0),
        total_defaults = COALESCE(v_total_defaults, 0) + 1
    WHERE id = p_group_id;

  RETURN 'ok';
END;
$function$

;
CREATE OR REPLACE FUNCTION public.transfer_group_leadership_atomic(p_group_id uuid, p_from_member_id uuid, p_to_member_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_from_role public.group_members.role%TYPE;
  v_from_status public.group_members.status%TYPE;
  v_to_status public.group_members.status%TYPE;
  v_to_group public.group_members.group_id%TYPE;
BEGIN
  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT role, status INTO v_from_role, v_from_status
  FROM public.group_members WHERE id = p_from_member_id FOR UPDATE;

  IF NOT FOUND OR v_from_role::text <> 'leader' OR v_from_status::text <> 'active' THEN
    RETURN 'from_not_leader';
  END IF;

  SELECT group_id, status INTO v_to_group, v_to_status
  FROM public.group_members WHERE id = p_to_member_id FOR UPDATE;

  IF NOT FOUND OR v_to_group <> p_group_id OR v_to_status::text <> 'active' THEN
    RETURN 'to_not_eligible';
  END IF;

  UPDATE public.group_members SET role = 'member' WHERE id = p_from_member_id;
  UPDATE public.group_members SET role = 'leader' WHERE id = p_to_member_id;

  RETURN 'ok';
END;
$function$

;
