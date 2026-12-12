-- PROPOSED (2026-11-29), Pillar 5 / FI-048: NOT applied to Chiuba-dev or production. Rollback: 20261201100000_remove_member_atomic.down.sql.
-- WHY: removing a NON-leader member was two unguarded application writes (an unconditional member update, then a read-modify-write of groups.current_member_count and groups.total_defaults). Measured on a
-- disposable database: two different members removed at the same moment lost a group-count update in 6 of 6 attempts, and three overlapping removals of the same member announced the removal three times.
-- WHAT: one function, the same shape and guarantees as remove_leader_with_succession_atomic (20260923): it locks the group row, then the member row, so concurrent removals are serialised; an already removed
-- member is a safe no-op ('already_removed'); a leader is refused ('is_leader': the leader path with succession stays the only way to remove a leader); the member change and BOTH group counters happen in ONE transaction.
-- NO table, column, index, constraint or policy change; no data is touched. Executable by service_role only.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.remove_member_atomic(p_group_id uuid, p_member_id uuid, p_removal_reason text)
RETURNS text   -- 'ok' | 'not_found' | 'already_removed' | 'is_leader'
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_status text; v_role text; v_group uuid; v_count integer; v_defaults integer;
BEGIN
  SELECT current_member_count, total_defaults INTO v_count, v_defaults FROM public.groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  SELECT status::text, role::text, group_id INTO v_status, v_role, v_group FROM public.group_members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND OR v_group <> p_group_id THEN RETURN 'not_found'; END IF;
  IF v_status <> 'active' THEN RETURN 'already_removed'; END IF;
  IF v_role = 'leader' THEN RETURN 'is_leader'; END IF;
  UPDATE public.group_members SET status = 'removed', removed_at = now(), removed_by = NULL, removal_reason = p_removal_reason WHERE id = p_member_id;
  UPDATE public.groups SET current_member_count = GREATEST(COALESCE(v_count, 1) - 1, 0), total_defaults = COALESCE(v_defaults, 0) + 1 WHERE id = p_group_id;
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.remove_member_atomic(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_member_atomic(uuid, uuid, text) TO service_role;
COMMIT;
