-- Existing-Group Migration — additive state (Phase 1).
--
-- Purely additive: two new tables plus three nullable, FK-only columns on
-- existing tables. No existing column, CHECK constraint, or enum is
-- altered. See docs/MIGRATION_ARCHITECTURE.md §2 for why: group_cycles.status
-- and group_cycle_contributions.status both carry hard CHECK constraints
-- that would reject an invented status value, and group_members.status is a
-- real Postgres enum — none of those are touched here. Historical cycles
-- reuse the existing 'completed' status (group_cycles) distinguished by the
-- new migration_checkpoint_id column; linked-but-unconfirmed members reuse
-- the existing 'invited' enum value (group_members) — both decided in
-- docs/MIGRATION_ARCHITECTURE.md, not invented here.
--
-- group_migration_checkpoints is the parent record for one group's
-- migration attempt — never money, an evidence/state record that a later,
-- separate, explicitly-authorized backend phase reads to seed the group's
-- real (organic, unmodified) creation/activation RPC path. See
-- docs/MIGRATION_HISTORICAL_BOUNDARY.md — nothing in this table or its
-- child ever becomes a ledger entry, transaction, or Emergency Fund debt.
--
-- group_migration_members is the per-real-world-member claim: their
-- historical rotation position and payout status, and their own
-- independent confirmation/dispute state. UNIQUE(checkpoint_id,
-- assigned_payout_position) is a structural, database-enforced guard
-- against two people claiming the same historical payout slot — not just
-- an application-level check.

CREATE TABLE group_migration_checkpoints (
  id                              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id                        uuid REFERENCES groups(id),
  status                          text NOT NULL DEFAULT 'draft'
                                     CHECK (status IN ('draft', 'pending_member_confirmation', 'confirmed', 'activated', 'rejected', 'expired')),
  evidence_source                 text NOT NULL DEFAULT 'leader_attestation_only'
                                     CHECK (evidence_source IN ('leader_attestation_only', 'leader_attestation_plus_member_confirmation', 'bank_reference_attached')),
  name                            text NOT NULL,
  contribution_amount             numeric NOT NULL CHECK (contribution_amount > 0),
  contribution_frequency          text NOT NULL CHECK (contribution_frequency IN ('daily', 'weekly', 'biweekly', 'monthly')),
  external_start_date             date,
  external_cycle_count_completed  integer NOT NULL DEFAULT 0 CHECK (external_cycle_count_completed >= 0),
  total_members                   integer NOT NULL CHECK (total_members > 0),
  designated_leader_user_id       uuid REFERENCES auth.users(id),
  initiated_by_admin_id           uuid NOT NULL REFERENCES auth.users(id),
  idempotency_key                 text NOT NULL UNIQUE,
  created_at                      timestamptz NOT NULL DEFAULT now(),
  updated_at                      timestamptz NOT NULL DEFAULT now(),
  confirmed_at                    timestamptz,
  activated_at                    timestamptz,
  expires_at                      timestamptz NOT NULL DEFAULT (now() + interval '14 days'),
  rejected_at                     timestamptz,
  rejection_reason                text,
  UNIQUE (group_id)
);

CREATE INDEX idx_group_migration_checkpoints_status ON group_migration_checkpoints(status);

ALTER TABLE group_migration_checkpoints ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON group_migration_checkpoints
  FOR ALL TO service_role USING (true);

-- Deliberately no self-read policy on the checkpoint itself — it carries
-- every member's claims and admin metadata. An ordinary authenticated user
-- (including the designated leader) reads only their own row on the child
-- table below, never the checkpoint as a whole.

CREATE TABLE group_migration_members (
  id                             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkpoint_id                  uuid NOT NULL REFERENCES group_migration_checkpoints(id),
  user_id                        uuid REFERENCES auth.users(id),
  phone                          text NOT NULL,
  display_name                   text,
  assigned_payout_position       integer NOT NULL CHECK (assigned_payout_position > 0),
  claimed_contributions_made     integer NOT NULL DEFAULT 0 CHECK (claimed_contributions_made >= 0),
  claimed_contributions_missed   integer NOT NULL DEFAULT 0 CHECK (claimed_contributions_missed >= 0),
  claimed_payout_received        boolean NOT NULL DEFAULT false,
  claimed_payout_cycle           integer CHECK (claimed_payout_cycle IS NULL OR claimed_payout_cycle > 0),
  claimed_payout_amount          numeric CHECK (claimed_payout_amount IS NULL OR claimed_payout_amount > 0),
  member_confirmed                boolean NOT NULL DEFAULT false,
  member_confirmed_at            timestamptz,
  dispute_flag                   boolean NOT NULL DEFAULT false,
  dispute_note                   text,
  excluded                       boolean NOT NULL DEFAULT false,
  excluded_at                    timestamptz,
  excluded_reason                text,
  created_at                     timestamptz NOT NULL DEFAULT now(),
  updated_at                     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (checkpoint_id, assigned_payout_position),
  UNIQUE (checkpoint_id, phone)
);

CREATE INDEX idx_group_migration_members_checkpoint ON group_migration_members(checkpoint_id);
CREATE INDEX idx_group_migration_members_user       ON group_migration_members(user_id) WHERE user_id IS NOT NULL;

ALTER TABLE group_migration_members ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON group_migration_members
  FOR ALL TO service_role USING (true);

-- The one member-facing read path this whole feature needs: a member may
-- read only the row that is their own claim. Mirrors group_emergency_fund_debts'
-- ef_debts_self_read policy shape exactly (20260904_emergency_fund_debt_tables.sql).
CREATE POLICY group_migration_members_self_read ON group_migration_members
  FOR SELECT USING (auth.uid() = user_id);

-- Additive, nullable-only linkage columns on existing (frozen) tables.
-- NULL for every pre-existing and every future non-migrated row — zero
-- behavior change for any existing query, route, or RPC that doesn't
-- explicitly select these columns.
ALTER TABLE groups        ADD COLUMN migration_checkpoint_id uuid REFERENCES group_migration_checkpoints(id);
ALTER TABLE group_members ADD COLUMN migration_checkpoint_id uuid REFERENCES group_migration_checkpoints(id);
ALTER TABLE group_cycles  ADD COLUMN migration_checkpoint_id uuid REFERENCES group_migration_checkpoints(id);

CREATE INDEX idx_groups_migration_checkpoint        ON groups(migration_checkpoint_id)        WHERE migration_checkpoint_id IS NOT NULL;
CREATE INDEX idx_group_members_migration_checkpoint ON group_members(migration_checkpoint_id) WHERE migration_checkpoint_id IS NOT NULL;
CREATE INDEX idx_group_cycles_migration_checkpoint  ON group_cycles(migration_checkpoint_id)  WHERE migration_checkpoint_id IS NOT NULL;

-- group_cycle_contributions is deliberately NOT touched — no historical
-- rows are ever created there (docs/MIGRATION_ARCHITECTURE.md, Correction 2:
-- openCycle() is only ever called for the cycle about to start collecting,
-- never retroactively for a past cycle).
