-- Group Savings MVP business-rule pass — atomic operations backing:
--   - POST /groups/join (fixes the read-then-write member-count race:
--     two concurrent joiners near capacity could both pass the "not full"
--     check and both increment current_member_count from the same stale
--     value — lost update, possible overfill past max_members)
--   - POST /:groupId/transfer-leadership (fixes two unguarded, independent
--     UPDATEs — a failure between them could leave a group with zero
--     leaders)
--   - the new leader-leaves-with-auto-succession path on POST
--     /:groupId/leave (same all-or-nothing requirement as the plain
--     transfer above, plus marking the leaving leader 'left' and
--     decrementing current_member_count)
--
-- All three use `SELECT ... FOR UPDATE` to lock the group row for the
-- duration of the transaction, so concurrent callers serialize instead of
-- racing. Each returns a short status string rather than raising for
-- expected business outcomes (full, not found, wrong role, etc.) — callers
-- map that status to a normal 400/403/404, not a generic 500.
--
-- role/status variables use `%TYPE` (not a guessed `text`) — groups.ts's
-- create_group_with_pool casts frequency/visibility to explicit enum types
-- on write, which means group_members.role/status are quite possibly real
-- Postgres enums rather than plain text, and the base tables aren't in a
-- tracked migration to confirm either way. %TYPE always matches whatever
-- the live column actually is, so this works regardless.

-- ── 1. join_group_atomic ───────────────────────────────────────────────────
-- Mirrors the exact insert shape POST /groups/join already used (id,
-- group_id, user_id, role='member', status='active', joined_at) — this is
-- an atomicity fix, not a behavior change to what gets written.
CREATE OR REPLACE FUNCTION join_group_atomic(
  p_group_id uuid, p_user_id uuid, p_member_id uuid
)
RETURNS text -- 'ok' | 'not_found' | 'not_accepting' | 'full' | 'already_member'
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_status public.groups.status%TYPE;
  v_current_count public.groups.current_member_count%TYPE;
  v_max_members public.groups.max_members%TYPE;
  v_existing_status public.group_members.status%TYPE;
BEGIN
  SELECT status, current_member_count, max_members
    INTO v_status, v_current_count, v_max_members
  FROM public.groups
  WHERE id = p_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  IF v_status::text NOT IN ('forming', 'active') THEN
    RETURN 'not_accepting';
  END IF;

  IF COALESCE(v_current_count, 0) >= v_max_members THEN
    RETURN 'full';
  END IF;

  SELECT status INTO v_existing_status
  FROM public.group_members
  WHERE group_id = p_group_id AND user_id = p_user_id
  LIMIT 1;

  IF FOUND AND v_existing_status::text <> 'left' THEN
    RETURN 'already_member';
  END IF;

  INSERT INTO public.group_members (id, group_id, user_id, role, status, joined_at)
  VALUES (p_member_id, p_group_id, p_user_id, 'member', 'active', NOW());

  UPDATE public.groups
  SET current_member_count = COALESCE(current_member_count, 0) + 1
  WHERE id = p_group_id;

  RETURN 'ok';
END;
$$;

-- ── 2. transfer_group_leadership_atomic ────────────────────────────────────
-- Used by the plain, voluntary "hand off leadership" route — the outgoing
-- leader stays an active member, just demoted to role='member'.
CREATE OR REPLACE FUNCTION transfer_group_leadership_atomic(
  p_group_id uuid, p_from_member_id uuid, p_to_member_id uuid
)
RETURNS text -- 'ok' | 'not_found' | 'from_not_leader' | 'to_not_eligible'
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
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
$$;

-- ── 3. leave_group_with_succession_atomic ──────────────────────────────────
-- Used when a LEADER leaves a forming-or-active group. The successor is
-- chosen in application code (via the same trust/behavior ranking
-- rankPayoutOrder already uses) — this function only performs the atomic
-- write once a valid successor is known, and never dissolves the group.
CREATE OR REPLACE FUNCTION leave_group_with_succession_atomic(
  p_group_id uuid, p_leaving_member_id uuid, p_successor_member_id uuid
)
RETURNS text -- 'ok' | 'not_found' | 'leaving_not_leader' | 'successor_not_eligible'
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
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
$$;
