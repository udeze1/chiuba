-- Phase 2 follow-up: live-group membership rule, membership history, and a safe rejoin. Never to production.
-- Rollback: supabase/proposed/20261030150000_live_group_membership_and_rejoin.down.sql (kept OUTSIDE migrations/ on purpose).
--
-- 1. LIVE-GROUP RULE (founder, 2026-10-30). A membership consumes one of a person's 2 slots only while its group's rotation is not
--    finished: a group that is 'completed' or 'dissolved' consumes no slot. forming, active and paused still count (a forming group
--    has a seat reserved for a rotation that is about to run; if it did not count, a person could hold unlimited seats and exceed 2
--    the moment those groups activate). When a completed group is renewed (completed -> forming, members re-admitted through
--    admit_member_atomic) the members count again. Historical rows are never changed: this only changes what is COUNTED.
--    Replaced: enforce_membership_limit, enforce_membership_limit_on_group_revival (now also fires on completed -> not completed),
--    and the count inside admit_member_atomic. The leadership guard is not touched.
--
-- 2. MEMBERSHIP HISTORY. Re-using a person's single (group, person) row on rejoin used to overwrite left_at / removed_at, losing the
--    record that they left. group_member_status_history is an append-only log written by a trigger on every membership insert and
--    every status change. It has no foreign keys (history must outlive anything it describes) and cannot be updated or deleted.
--
-- 3. REJOIN. join_group_atomic inserted a second row for someone who had 'left' and hit the unique (group, person) constraint. It now
--    re-uses that row (status left -> active, joined_at renewed) like the invitation and request paths already do. Before any join or
--    rejoin it checks, under the person lock and the group-row lock: the group exists; it is still 'forming' (a group that is active,
--    paused or completed has passed its activation boundary and is never reopened -- the old function also admitted into 'active'
--    groups, which hands someone a place with no payout slot); it has a genuinely free seat (the larger of the stored count and the
--    real number of active rows must be below max_members, so a seat someone else filled, or 10/10, is refused even if the
--    person's earlier membership is recent). The membership-limit trigger then applies as for any admission. Only a person whose
--    row says 'left' may rejoin by code; 'removed' people go through the leader as before. No time window is enforced: none exists
--    in the product today (the only 24-hour rule is the invitation link's lifetime), and none is invented here.

-- ── 2. history ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.group_member_status_history (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id      uuid        NOT NULL,
  group_id       uuid        NOT NULL,
  user_id        uuid        NOT NULL,
  from_status    text,
  to_status      text        NOT NULL,
  role           text,
  joined_at      timestamptz,
  left_at        timestamptz,
  removed_at     timestamptz,
  removal_reason text,
  recorded_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gmsh_member ON public.group_member_status_history (member_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_gmsh_user ON public.group_member_status_history (user_id, recorded_at);
ALTER TABLE public.group_member_status_history ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.record_group_member_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status::text IS NOT DISTINCT FROM NEW.status::text THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.group_member_status_history
    (member_id, group_id, user_id, from_status, to_status, role, joined_at, left_at, removed_at, removal_reason)
  VALUES
    (NEW.id, NEW.group_id, NEW.user_id,
     CASE WHEN TG_OP = 'UPDATE' THEN OLD.status::text END, NEW.status::text, NEW.role::text,
     NEW.joined_at, NEW.left_at, NEW.removed_at, NEW.removal_reason);
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_record_group_member_status ON public.group_members;
CREATE TRIGGER trg_record_group_member_status
  AFTER INSERT OR UPDATE OF status ON public.group_members
  FOR EACH ROW EXECUTE FUNCTION public.record_group_member_status();

CREATE OR REPLACE FUNCTION public.block_group_member_history_change()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  RAISE EXCEPTION 'group_member_status_history is append-only' USING ERRCODE = 'check_violation';
END;
$fn$;

DROP TRIGGER IF EXISTS trg_group_member_history_immutable ON public.group_member_status_history;
CREATE TRIGGER trg_group_member_history_immutable
  BEFORE UPDATE OR DELETE ON public.group_member_status_history
  FOR EACH ROW EXECUTE FUNCTION public.block_group_member_history_change();

-- ── 1. live-group rule ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.enforce_membership_limit()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_cap integer := TG_ARGV[0]::integer;
  v_other integer;
  v_group_status text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status::text = 'active' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 0));

  SELECT g.status::text INTO v_group_status FROM public.groups g WHERE g.id = NEW.group_id FOR SHARE;
  IF v_group_status IN ('dissolved', 'completed') THEN
    RETURN NEW;  -- a finished or dissolved group consumes no slot
  END IF;

  SELECT count(*) INTO v_other
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id
   WHERE gm.user_id = NEW.user_id
     AND gm.status::text = 'active'
     AND gm.id <> NEW.id
     AND g.status::text NOT IN ('dissolved', 'completed');

  IF v_other >= v_cap THEN
    RAISE EXCEPTION 'membership_limit: user % is already in % live group(s), the limit is %', NEW.user_id, v_other, v_cap
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.enforce_membership_limit_on_group_revival()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_cap integer := TG_ARGV[0]::integer;
  v_member record;
  v_other integer;
BEGIN
  FOR v_member IN
    SELECT DISTINCT gm.user_id
      FROM public.group_members gm
     WHERE gm.group_id = NEW.id AND gm.status::text = 'active'
     ORDER BY gm.user_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_member.user_id::text, 0));

    SELECT count(*) INTO v_other
      FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id
     WHERE gm.user_id = v_member.user_id
       AND gm.status::text = 'active'
       AND g.id <> NEW.id
       AND g.status::text NOT IN ('dissolved', 'completed');

    IF v_other >= v_cap THEN
      RAISE EXCEPTION 'membership_limit: user % is already in % live group(s), the limit is %; group % cannot be reactivated',
        v_member.user_id, v_other, v_cap, NEW.id
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_enforce_group_limit_membership_on_revival ON public.groups;
CREATE TRIGGER trg_enforce_group_limit_membership_on_revival
  BEFORE UPDATE OF status ON public.groups
  FOR EACH ROW
  WHEN (OLD.status::text IN ('dissolved', 'completed') AND NEW.status::text NOT IN ('dissolved', 'completed'))
  EXECUTE FUNCTION public.enforce_membership_limit_on_group_revival(2);

CREATE OR REPLACE FUNCTION public.admit_member_atomic(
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

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  SELECT status::text, current_member_count, max_members
    INTO v_group_status, v_count, v_max
  FROM public.groups
  WHERE id = v_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT status::text INTO v_member_status
  FROM public.group_members
  WHERE id = p_member_id
  FOR UPDATE;

  IF v_member_status NOT IN ('invited', 'requested') THEN
    RETURN 'not_pending';
  END IF;

  IF v_group_status <> 'forming' THEN
    RETURN 'not_accepting';
  END IF;

  IF p_increment_count AND COALESCE(v_count, 0) >= v_max THEN
    RETURN 'full';
  END IF;

  SELECT count(*) INTO v_active
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  WHERE gm.user_id = p_user_id AND gm.status::text = 'active' AND g.status::text NOT IN ('dissolved', 'completed');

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

-- ── 3. rejoin ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.join_group_atomic(p_group_id uuid, p_user_id uuid, p_member_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_status public.groups.status%TYPE;
  v_current_count public.groups.current_member_count%TYPE;
  v_max_members public.groups.max_members%TYPE;
  v_existing_id uuid;
  v_existing_status text;
  v_active_rows integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  SELECT status, current_member_count, max_members
    INTO v_status, v_current_count, v_max_members
  FROM public.groups
  WHERE id = p_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  -- Past the activation boundary (or finished / dissolved): never reopened, for a first join or a rejoin.
  IF v_status::text IN ('active', 'paused', 'completed') THEN
    RETURN 'already_started';
  END IF;
  IF v_status::text <> 'forming' THEN
    RETURN 'not_accepting';
  END IF;

  -- A genuinely free seat: the stored count and the real rows must both be below the target.
  SELECT count(*) INTO v_active_rows
  FROM public.group_members
  WHERE group_id = p_group_id AND status::text = 'active';

  IF GREATEST(COALESCE(v_current_count, 0), v_active_rows) >= v_max_members THEN
    RETURN 'full';
  END IF;

  SELECT id, status::text INTO v_existing_id, v_existing_status
  FROM public.group_members
  WHERE group_id = p_group_id AND user_id = p_user_id
  LIMIT 1;

  IF FOUND AND v_existing_status <> 'left' THEN
    RETURN 'already_member';
  END IF;

  IF FOUND THEN
    UPDATE public.group_members
    SET status = 'active', role = 'member', joined_at = NOW(), left_at = NULL
    WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.group_members (id, group_id, user_id, role, status, joined_at)
    VALUES (p_member_id, p_group_id, p_user_id, 'member', 'active', NOW());
  END IF;

  UPDATE public.groups
  SET current_member_count = COALESCE(current_member_count, 0) + 1
  WHERE id = p_group_id;

  RETURN 'ok';
END;
$function$;
