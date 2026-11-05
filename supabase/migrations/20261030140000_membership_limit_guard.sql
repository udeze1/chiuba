-- Membership-limit backstop (Phase 2). Never to production.
-- Rollback: supabase/proposed/20261030140000_membership_limit_guard.down.sql (kept OUTSIDE migrations/ on purpose).
--
-- THE RULE (founder, 2026-10-30): a person may hold at most 2 LIVE group memberships. A membership row (status = active) consumes a
-- slot unless its group is DISSOLVED. forming, active, paused and completed groups are live. Reviving a dissolved group puts its
-- active members back on their counts, so it is held to the same limit. This mirrors the leadership guard
-- (20261028150000_leadership_cap_guard.sql) for the other limit.
--
-- The problem this closes: admit_member_atomic checked the limit under a per-person lock, but other database paths make a person an
-- ACTIVE member with no check at all: create_group_with_pool (the creator), join_group_atomic (join by invite code; unreachable while
-- ENABLE_PUBLIC_GROUP_JOINING=false but still callable), and any group coming back from 'dissolved'. Two simultaneous group creations
-- by one person both saw "in 1" and both succeeded. Also, every count so far included dissolved groups, wrongly holding people back.
--
-- 1. enforce_membership_limit (on group_members): fires when a row BECOMES status = active (insert, or a status change). A dissolved
--    group consumes no slot. Otherwise it takes the per-person advisory lock (seed 0, the SAME key admit_member_atomic uses, so every
--    path serialises on one lock), counts the person's OTHER live active memberships, and refuses at the limit.
-- 2. enforce_membership_limit_on_group_revival (on groups): fires only when a group leaves 'dissolved'; every active member of it is
--    checked in user-id order under the same lock.
-- 3. admit_member_atomic: identical to the tracked version except its count now excludes dissolved groups. Its friendly 'group_limit'
--    answer is kept; the trigger is the last-resort guarantee underneath it.
-- 4. join_group_atomic: identical except it takes the per-person lock FIRST (before locking the group row), the same order as
--    admission, so a join and an admission for one person cannot deadlock. The trigger refuses a join over the limit.
--
-- Lock order: person lock (seed 0), then the group row. Trigger names sort BEFORE the leadership trigger's, so when a row is both a
-- new membership and a new leader (group creation) the order is always seed 0 then seed 1. A refusal rolls the whole calling function
-- back. A very rare revival racing an admission can still be picked as a deadlock victim by PostgreSQL; that is a clean rollback.
--
-- No existing row is changed, nobody already over the limit is touched (it fires only on a change INTO live active). The limit is the
-- trigger argument and must equal GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER (currently 2).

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
    RETURN NEW;  -- already an active member of this group: membership is not changing
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 0));  -- seed 0: same key as admit_member_atomic

  SELECT g.status::text INTO v_group_status FROM public.groups g WHERE g.id = NEW.group_id FOR SHARE;
  IF v_group_status = 'dissolved' THEN
    RETURN NEW;  -- a dissolved group consumes no slot
  END IF;

  SELECT count(*) INTO v_other
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id
   WHERE gm.user_id = NEW.user_id
     AND gm.status::text = 'active'
     AND gm.id <> NEW.id
     AND g.status::text <> 'dissolved';

  IF v_other >= v_cap THEN
    RAISE EXCEPTION 'membership_limit: user % is already in % live group(s), the limit is %', NEW.user_id, v_other, v_cap
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_enforce_group_limit_membership ON public.group_members;
CREATE TRIGGER trg_enforce_group_limit_membership
  BEFORE INSERT OR UPDATE OF status ON public.group_members
  FOR EACH ROW
  WHEN (NEW.status::text = 'active')
  EXECUTE FUNCTION public.enforce_membership_limit(2);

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
       AND g.status::text <> 'dissolved';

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
  WHEN (OLD.status::text = 'dissolved' AND NEW.status::text <> 'dissolved')
  EXECUTE FUNCTION public.enforce_membership_limit_on_group_revival(2);

-- 3. admit_member_atomic: only the count changes (dissolved groups no longer count).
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
  WHERE gm.user_id = p_user_id AND gm.status::text = 'active' AND g.status::text <> 'dissolved';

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

-- 4. join_group_atomic: only change is the person lock taken first (same order as admission).
CREATE OR REPLACE FUNCTION public.join_group_atomic(p_group_id uuid, p_user_id uuid, p_member_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_status public.groups.status%TYPE;
  v_current_count public.groups.current_member_count%TYPE;
  v_max_members public.groups.max_members%TYPE;
  v_existing_status public.group_members.status%TYPE;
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
$function$;
