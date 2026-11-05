-- admit_member_atomic: the single, race-safe step that turns a PENDING membership
-- (an accepted invitation, an approved join request, or a confirmed migration
-- claim) into an ACTIVE one.
--
-- Why it exists: the invitation-accept, join-request-approve and migration-confirm
-- paths each used to flip status to 'active' and bump groups.current_member_count
-- as separate read-then-write calls, with no capacity, group-status or
-- membership-limit check. Two simultaneous requests could both pass any check made
-- before the write. This function does the checks and the write in one transaction
-- under two locks:
--   1. a per-USER advisory lock, so a person's admissions into different groups are
--      serialised and the "no more than N active groups" limit cannot be beaten by
--      two parallel requests;
--   2. the group row FOR UPDATE (same lock join_group_atomic takes), so capacity
--      cannot be oversold.
--
-- The limit is a PARAMETER (p_max_active_groups), passed from GROUP_LIMITS in
-- backend/src/config/groupSavingsConfig.ts. The number is not hard-coded here, so
-- the configuration stays the one source of truth.
--
-- Additive and safe: creates one new function; touches no table, column,
-- constraint or existing function. Existing paths keep working until the
-- application starts calling it. Rolling back = DROP FUNCTION admit_member_atomic.
--
-- Returns one of:
--   'ok' | 'not_found' | 'not_pending' | 'not_accepting' | 'full' | 'group_limit'
--
-- p_increment_count: true for invitation accept and join-request approve (the count
-- only rises when a person becomes active). false for a migration claim, whose
-- count was already raised when the member was linked.
--
-- NOT yet executed against a database by the author (no database engine was
-- available when it was written). It must be applied to a TEST database and
-- exercised (including two parallel calls for one user) before production.

CREATE OR REPLACE FUNCTION admit_member_atomic(
  p_member_id         uuid,
  p_user_id           uuid,
  p_max_active_groups integer,
  p_increment_count   boolean DEFAULT true
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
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
$$;
