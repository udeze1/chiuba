-- Leader Succession for Automatic Removal (Final Production Closure, item 5)
--
-- Sibling to the existing, proven leave_group_with_succession_atomic
-- (20260813_group_savings_mvp_atomic_operations.sql) — same row-locked,
-- single-transaction, deadlock-safe shape, applied to the AUTOMATIC removal
-- path instead of the voluntary leave path. Deliberately NOT a modification
-- of that function (frozen-adjacent, proven, untouched) — a new, additive
-- sibling for the one case it doesn't cover: removeDefaultingMember()
-- (groupMembership.ts) has zero role-awareness today (see
-- docs/KNOWN_TECHNICAL_DEBT.md, "Leader removal can leave a group with no
-- leader").
--
-- Key difference from the voluntary-leave RPC: successor is NULLABLE.
-- A defaulting leader's removal must ALWAYS proceed regardless of whether a
-- successor exists — unlike a voluntary leave (which the existing RPC
-- correctly blocks without a valid successor), the system-driven removal is
-- punitive/mandatory and cannot be shielded by "no eligible successor."
-- If no successor is available, the group is left explicitly leaderless
-- (no role='leader' anywhere) rather than inventing one.
--
-- Removed member gets status='removed' (matching removeDefaultingMember's
-- existing semantics exactly — removed_at/removed_by=NULL/removal_reason),
-- never 'left' (that remains exclusively the voluntary-leave vocabulary).

CREATE OR REPLACE FUNCTION remove_leader_with_succession_atomic(
  p_group_id uuid, p_removed_member_id uuid, p_successor_member_id uuid, p_removal_reason text
)
RETURNS text -- 'ok' | 'not_found' | 'already_removed' | 'successor_not_eligible'
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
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
$$;
