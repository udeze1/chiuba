-- Mirror of the live tables the Stage 1 evidence migrations read or watch. Columns, types, defaults, NOT NULLs, CHECKs and UNIQUEs
-- were read from the Chiuba-dev catalog on 2026-10-30 (pg_attribute / pg_constraint). Foreign keys to auth.users and
-- group_migration_checkpoints are omitted (those tables are not part of the fixture). Load AFTER ledger/schema.sql and groups/schema.sql.
-- group_members in groups/schema.sql is a reduced mirror: the payout/bookkeeping columns the live table has are added here.
ALTER TABLE group_members
  ADD COLUMN IF NOT EXISTS payout_collected boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payout_collected_at timestamptz,
  ADD COLUMN IF NOT EXISTS payout_amount bigint,
  ADD COLUMN IF NOT EXISTS position_assigned_at timestamptz,
  ADD COLUMN IF NOT EXISTS position_assigned_by uuid,
  ADD COLUMN IF NOT EXISTS total_contributions_made integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

CREATE TABLE group_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id),
  cycle_number integer NOT NULL,
  due_date timestamptz NOT NULL,
  grace_ends_at timestamptz NOT NULL,
  payout_recipient_user_id uuid,
  payout_position integer,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','collecting','ready','completed')),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  migration_checkpoint_id uuid,
  UNIQUE (group_id, cycle_number)
);

CREATE TABLE group_cycle_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id),
  cycle_number integer NOT NULL,
  member_id uuid NOT NULL REFERENCES group_members(id),
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid_early','paid_on_time','paid_late','missed','recovered')),
  paid_at timestamptz,
  transaction_id uuid REFERENCES transactions(id),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  ef_coverage_claimed_at timestamptz,
  UNIQUE (group_id, cycle_number, member_id)
);

CREATE TABLE group_rotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id),
  rotation_number integer NOT NULL CHECK (rotation_number >= 1),
  start_cycle integer NOT NULL CHECK (start_cycle >= 1),
  planned_cycles integer CHECK (planned_cycles IS NULL OR planned_cycles >= 1),
  status text NOT NULL CHECK (status IN ('forming','active','completed')),
  kind text NOT NULL CHECK (kind IN ('initial','migrated_initial','renewal')),
  started_at timestamptz,
  completed_at timestamptz,
  evidence jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (group_id, rotation_number)
);
