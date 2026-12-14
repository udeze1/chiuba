-- Minimal mirror of the live group tables, for isolated tests of the group functions. Types, enum values, defaults and the two
-- unique keys were read from the live project's catalog on 2026-10-28 (information_schema / pg_constraint). Only the columns the
-- live functions in live_group_rpcs.sql touch are included. Load tests/fixtures/ledger/schema.sql first (the accounts table).
CREATE TYPE contribution_frequency AS ENUM ('weekly','biweekly','monthly','daily');
CREATE TYPE group_visibility AS ENUM ('private','public');
CREATE TYPE group_status AS ENUM ('forming','active','paused','completed','dissolved');
CREATE TYPE member_role AS ENUM ('leader','member');
CREATE TYPE member_status AS ENUM ('invited','active','defaulted','removed','left','completed','requested');

CREATE TABLE groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  location text,
  created_by uuid NOT NULL,
  contribution_amount bigint NOT NULL,
  contribution_frequency contribution_frequency NOT NULL,
  max_members integer NOT NULL DEFAULT 10,
  current_member_count integer DEFAULT 0,
  start_date date NOT NULL,
  total_cycles_planned integer,
  visibility group_visibility NOT NULL DEFAULT 'private',
  status group_status NOT NULL DEFAULT 'forming',
  invite_code text,
  total_defaults integer DEFAULT 0
);

CREATE TABLE group_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups(id),
  user_id uuid NOT NULL,
  role member_role NOT NULL DEFAULT 'member',
  payout_position integer,
  status member_status NOT NULL DEFAULT 'invited',
  joined_at timestamptz DEFAULT now(),
  left_at timestamptz,
  removed_at timestamptz,
  removed_by uuid,
  removal_reason text,
  CONSTRAINT group_members_group_id_user_id_key UNIQUE (group_id, user_id),
  CONSTRAINT unique_position_per_group UNIQUE (group_id, payout_position)
);
