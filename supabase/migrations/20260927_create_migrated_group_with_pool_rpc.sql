-- Existing-Group Migration — atomic migrated-group creation RPC (Phase 2).
--
-- Sibling of create_group_with_pool (20260718f_group_savings_production_
-- foundation.sql:187-231), not a modification of it — every existing caller
-- of create_group_with_pool (POST /groups/create, POST /admin/groups/
-- create-seeded) is byte-for-byte unaffected; this is a new function.
--
-- Same all-or-nothing shape: group + pool account + Emergency Fund account,
-- in one transaction. Three differences from the original, all required by
-- the migration model, each found by checking the live schema before
-- writing this (groups.created_by is NOT NULL — confirmed live):
--   1. Sets groups.migration_checkpoint_id, linking this group to its
--      checkpoint.
--   2. p_created_by must be the checkpoint's real, already-registered,
--      already-KYC-verified designated_leader_user_id — never the admin,
--      never NULL, never a placeholder. This RPC is therefore only called
--      once the leader is resolved (see docs/MIGRATION_MEMBER_WORKFLOW.md),
--      not at checkpoint-draft time.
--   3. Does NOT insert a leader group_members row — unlike organic group
--      creation, the migrated leader still goes through the same
--      member-linking + independent confirmation path as every other
--      migrated member (docs/MIGRATION_STATE_MACHINE.md §2). Starts with
--      current_member_count=0; each member-link increments it, exactly
--      mirroring join_group_atomic's existing increment pattern.
--   4. invite_code is left NULL (nullable on groups) — migrated groups are
--      never joined via the public invite-code path; membership is
--      entirely admin/checkpoint-mediated.
CREATE OR REPLACE FUNCTION create_migrated_group_with_pool(
  p_group_id uuid, p_checkpoint_id uuid, p_created_by uuid, p_name text,
  p_contribution_amount numeric, p_frequency text, p_max_members integer,
  p_start_date text, p_pool_account_number text, p_visibility text DEFAULT 'private'::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO public.groups (
    id, name, created_by, contribution_amount, contribution_frequency,
    max_members, start_date, invite_code, visibility, status, current_member_count,
    total_cycles_planned, migration_checkpoint_id
  ) VALUES (
    p_group_id, p_name, p_created_by,
    p_contribution_amount, p_frequency::public.contribution_frequency,
    p_max_members, p_start_date::date, NULL,
    p_visibility::public.group_visibility, 'forming', 0,
    p_max_members, p_checkpoint_id
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    p_pool_account_number, 'group_pool', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Pool'
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    'EF' || p_pool_account_number, 'group_emergency_fund', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Emergency Fund'
  );

  UPDATE public.group_migration_checkpoints
  SET group_id = p_group_id, updated_at = now()
  WHERE id = p_checkpoint_id;
END;
$$;
