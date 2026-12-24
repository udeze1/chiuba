-- group_rotations / group_rotation_members: same-group renewal.
--
-- WHAT IT ADDS. Two new tables. Nothing existing is altered: no column, constraint,
-- index, trigger or function of any existing table (groups, group_members,
-- group_cycles, group_cycle_contributions, transactions, ledger_entries ...) is
-- touched, so the frozen financial and group tables are unchanged.
--
-- WHY THIS SHAPE. group_cycles has UNIQUE(group_id, cycle_number) and
-- group_cycle_contributions has UNIQUE(group_id, cycle_number, member_id). Rather
-- than change those keys (and every query that reads them: payouts, missed-
-- contribution detection, reminders, Emergency Fund debt, reconciliation,
-- analytics, statements, the ops dashboard), a renewed rotation CONTINUES the
-- group's cycle numbers (rotation 1 = cycles 1..N, rotation 2 = N+1..2N). The
-- current rotation, and where it starts, is read from group_rotations. A group with
-- no row here is rotation 1 starting at cycle 1: exactly how every existing group
-- behaves, so no backfill is needed and nothing changes until a group renews.
--
-- group_rotation_members is the permanent record of who completed each rotation.
-- Renewal returns each member's membership to a fresh state, so their completed
-- circle is kept here and counted from here (backend/src/lib/rotationCredit.ts).
-- credit_eligible is false for a migrated group's initial rotation, whose earlier
-- cycles are only attested.
--
-- DUPLICATE PROTECTION. UNIQUE(group_id, rotation_number) stops two renewals
-- creating the same rotation; the partial unique index allows at most one
-- unfinished (forming or active) rotation per group, so a group cannot be renewed
-- twice at once.
--
-- ROLLBACK. DROP TABLE group_rotation_members; DROP TABLE group_rotations;
-- (the application treats a missing table as "every group is rotation 1").
--
-- RLS is enabled with no policies: only the backend (service role) can read or
-- write, like the platform's other internal tables.
--
-- NOT yet executed against a database by the author (none was available). Apply to
-- a TEST database first.

CREATE TABLE IF NOT EXISTS group_rotations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id             uuid NOT NULL REFERENCES groups(id),
  rotation_number      integer NOT NULL CHECK (rotation_number >= 1),
  start_cycle          integer NOT NULL CHECK (start_cycle >= 1),
  planned_cycles       integer CHECK (planned_cycles IS NULL OR planned_cycles >= 1),
  status               text NOT NULL CHECK (status IN ('forming', 'active', 'completed')),
  kind                 text NOT NULL CHECK (kind IN ('initial', 'migrated_initial', 'renewal')),
  started_at           timestamptz,
  completed_at         timestamptz,
  evidence             jsonb,
  created_by           uuid REFERENCES auth.users(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (group_id, rotation_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS one_open_rotation_per_group
  ON group_rotations (group_id) WHERE status IN ('forming', 'active');

CREATE TABLE IF NOT EXISTS group_rotation_members (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rotation_id      uuid NOT NULL REFERENCES group_rotations(id),
  group_id         uuid NOT NULL REFERENCES groups(id),
  user_id          uuid NOT NULL REFERENCES auth.users(id),
  outcome          text NOT NULL CHECK (outcome IN ('completed', 'left', 'removed', 'defaulted')),
  credit_eligible  boolean NOT NULL DEFAULT true,
  turn_cycle       integer,
  turn_verified    boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rotation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_group_rotation_members_user ON group_rotation_members (user_id);

ALTER TABLE group_rotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE group_rotation_members ENABLE ROW LEVEL SECURITY;
