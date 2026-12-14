-- Leadership-limit backstop (audit open item C + live-group rule). Applied to Chiuba-dev (pjvspgmciblnmmulkena) 2026-10-30; never to production.
-- Rollback: supabase/proposed/20261028150000_leadership_cap_guard.down.sql (kept OUTSIDE migrations/ on purpose: the CLI would treat a .sql file here as a migration to apply).
--
-- THE RULE (approved 2026-10-29): a person may lead at most 2 LIVE groups. A leader row (role = leader, status = active) consumes a
-- slot unless its group is DISSOLVED. Every other group status (forming, active, paused, completed) counts as before; no state is
-- added or redefined. Dissolving does not touch member rows (history is preserved): the group's status is what frees the slot. The
-- limit of 2 group MEMBERSHIPS per user is a separate rule (admit_member_atomic, lock seed 0) and is not touched. The application
-- counts the same way (backend/src/lib/groupLimits.ts countGroupsLed).
--
-- The problem: the limit is checked by the application (a count, then a write). Five database paths can make someone an active
-- leader -- create_group_with_pool, transfer_group_leadership_atomic, leave_group_with_succession_atomic,
-- remove_leader_with_succession_atomic, and the migration activation's direct role update -- and none lock the person being made
-- leader. Two hand-overs of two different groups to the same person, in the same instant, both see "leads 1" and both succeed.
-- Because dissolved groups do not count, a second way exists to raise someone's live-led count WITHOUT touching a member row:
-- turning a dissolved group live again. So there are two triggers, one shared per-person lock.
--
-- 1. enforce_leadership_cap (on group_members): fires when a row BECOMES (role = leader, status = active). If its group is dissolved
--    it consumes no slot and is allowed. Otherwise it takes the per-person advisory lock, counts the person's OTHER live leader rows,
--    and refuses at the limit. It first takes a SHARE lock on the group row, so it cannot race a revival of that group (see 2).
-- 2. enforce_leadership_cap_on_group_revival (on groups): fires only when a group moves OUT of 'dissolved'. For that group's active
--    leader(s) it takes the same per-person lock and refuses if they already lead the limit in other live groups.
--
-- Lock order everywhere: group row, then the person's advisory lock. The existing RPCs already lock the group row first
-- (PERFORM 1 FROM groups ... FOR UPDATE), and the advisory key (seed 1) differs from admission's (seed 0), so the two cannot wait on
-- each other. The lock is held to the end of the surrounding transaction, so the second of two simultaneous requests waits, then sees
-- the new count. A refusal rolls the whole calling function back (no half-done hand-over).
--
-- What it does NOT do: it edits no existing function, changes no data, and does not touch people already over the limit (it only
-- fires on a change INTO a live leader row, or a group coming back from dissolved). The limit is the trigger argument below; it must
-- equal GROUP_LIMITS.MAX_GROUPS_LED_BY_USER in backend/src/config/groupSavingsConfig.ts (currently 2). Changing it later is a new
-- migration plus the config change. The application keeps its friendly pre-check; this is the last-resort guarantee underneath it.

CREATE OR REPLACE FUNCTION public.enforce_leadership_cap()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_cap integer := TG_ARGV[0]::integer;
  v_other integer;
  v_group_status text;
BEGIN
  -- Already an active leader in this very row: nothing is changing about leadership.
  IF TG_OP = 'UPDATE' AND OLD.role::text = 'leader' AND OLD.status::text = 'active' THEN
    RETURN NEW;
  END IF;

  -- SHARE-lock the group row (same order as the RPCs) so this cannot race a revival of the group, and read its status.
  SELECT g.status::text INTO v_group_status FROM public.groups g WHERE g.id = NEW.group_id FOR SHARE;

  -- A dissolved group consumes no slot, so there is nothing to limit.
  IF v_group_status = 'dissolved' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 1));  -- seed 1: leadership (admission uses seed 0)

  SELECT count(*) INTO v_other
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id
   WHERE gm.user_id = NEW.user_id
     AND gm.role::text = 'leader'
     AND gm.status::text = 'active'
     AND gm.id <> NEW.id
     AND g.status::text <> 'dissolved';

  IF v_other >= v_cap THEN
    RAISE EXCEPTION 'leadership_limit: user % already leads % live group(s), the limit is %', NEW.user_id, v_other, v_cap
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_enforce_leadership_cap ON public.group_members;
CREATE TRIGGER trg_enforce_leadership_cap
  BEFORE INSERT OR UPDATE OF role, status ON public.group_members
  FOR EACH ROW
  WHEN (NEW.role::text = 'leader' AND NEW.status::text = 'active')
  EXECUTE FUNCTION public.enforce_leadership_cap(2);

CREATE OR REPLACE FUNCTION public.enforce_leadership_cap_on_group_revival()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_cap integer := TG_ARGV[0]::integer;
  v_leader record;
  v_other integer;
BEGIN
  -- The group is leaving 'dissolved' (the WHEN clause guarantees it), so its leader(s) go back on the live-led count.
  -- Locked in a fixed order (by user id) so two revivals touching the same people cannot deadlock each other.
  FOR v_leader IN
    SELECT DISTINCT gm.user_id
      FROM public.group_members gm
     WHERE gm.group_id = NEW.id AND gm.role::text = 'leader' AND gm.status::text = 'active'
     ORDER BY gm.user_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_leader.user_id::text, 1));  -- the same per-person lock as above

    SELECT count(*) INTO v_other
      FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id
     WHERE gm.user_id = v_leader.user_id
       AND gm.role::text = 'leader'
       AND gm.status::text = 'active'
       AND g.id <> NEW.id
       AND g.status::text <> 'dissolved';

    IF v_other >= v_cap THEN
      RAISE EXCEPTION 'leadership_limit: user % already leads % live group(s), the limit is %; group % cannot be reactivated',
        v_leader.user_id, v_other, v_cap, NEW.id
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_enforce_leadership_cap_on_group_revival ON public.groups;
CREATE TRIGGER trg_enforce_leadership_cap_on_group_revival
  BEFORE UPDATE OF status ON public.groups
  FOR EACH ROW
  WHEN (OLD.status::text = 'dissolved' AND NEW.status::text <> 'dissolved')
  EXECUTE FUNCTION public.enforce_leadership_cap_on_group_revival(2);
