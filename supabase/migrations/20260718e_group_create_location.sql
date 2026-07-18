-- Bug fix found during Create Group screen verification: POST /groups/create
-- never accepted or persisted `location` at all — groups.location (a real,
-- already-editable column via PATCH /:groupId's cosmeticFields) was always
-- NULL for every group ever created through this endpoint. Not a business
-- logic change — location carries no financial/trust/payout meaning, it's
-- purely descriptive metadata already supported everywhere else (PATCH,
-- discover search, public-preview).
CREATE OR REPLACE FUNCTION create_group_with_pool(
  p_group_id uuid, p_name text, p_created_by uuid, p_contribution_amount numeric,
  p_frequency text, p_max_members integer, p_start_date text,
  p_pool_account_number text, p_invite_code text, p_visibility text DEFAULT 'private'::text,
  p_location text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO public.groups (
    id, name, location, created_by, contribution_amount, contribution_frequency,
    max_members, start_date, invite_code, visibility, status, current_member_count,
    total_cycles_planned
  ) VALUES (
    p_group_id, p_name, p_location, p_created_by,
    p_contribution_amount, p_frequency::public.contribution_frequency,
    p_max_members, p_start_date::date, p_invite_code,
    p_visibility::public.group_visibility, 'forming', 1,
    p_max_members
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

  INSERT INTO public.group_members (
    group_id, user_id, role, status, joined_at
  ) VALUES (
    p_group_id, p_created_by, 'leader', 'active', NOW()
  );
END;
$$;
