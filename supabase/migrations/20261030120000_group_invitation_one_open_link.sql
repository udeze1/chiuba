-- One open invitation link per group, as a DATABASE guarantee.
--
-- Why: a group has exactly one invitation link at a time (lib/groupInvitationLinks.ts). The application retires the group's earlier links
-- before it inserts a new one, but two requests at the same moment could each pass that step and each insert, leaving two live links. A
-- partial unique index makes the second insert fail (SQLSTATE 23505), which the application reports as a clear "a newer link was just
-- generated" answer. This is the safeguard recorded as R-048.
--
-- "Open" here means not revoked. An EXPIRED link that was never revoked still counts as open until the leader generates a replacement,
-- which retires every unrevoked link of the group first (expired ones included) - so the index never blocks a legitimate regeneration.
--
-- Safety: changes no data. If a group already has more than one unrevoked link the migration STOPS with an error instead of choosing
-- which to revoke (the table is empty on Chiuba-dev; this is a guard, not an expected path). Idempotent (IF NOT EXISTS), so an accidental
-- re-run does nothing. Existing columns, token hashing and admit_member_atomic are untouched. Rollback: 20261030120000_group_invitation_one_open_link.down.sql
-- (kept in supabase/proposed/, outside migrations/, because the CLI applies any .sql file in migrations/).

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.group_invitation_links
     WHERE revoked_at IS NULL
     GROUP BY group_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'group_invitation_links: at least one group already has more than one unrevoked link. Resolve that deliberately first; this migration changes no data.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_group_invitation_links_one_open_per_group
  ON public.group_invitation_links (group_id)
  WHERE revoked_at IS NULL;
