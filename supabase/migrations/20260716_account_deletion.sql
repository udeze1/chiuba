-- Account Deletion
--
-- No delete-account feature existed before this: no soft-delete column, no
-- anonymization path. CLAUDE.md requires the ledger stay immutable, so
-- deletion must never touch accounts.balance, ledger_entries, transactions,
-- or group_members — only PII in profiles/users, and the account is closed
-- (not deleted) so its ledger history stays attached to a real row.
--
-- delete_user_account mirrors create_user_onboarding's pattern: one Postgres
-- function so the profile/users/accounts writes commit atomically together.

ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION delete_user_account(
  p_user_id UUID,
  p_tombstone_phone TEXT
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE profiles
  SET
    full_name         = 'Deleted User',
    bvn_hash          = NULL,
    nin_hash          = NULL,
    address           = NULL,
    date_of_birth     = NULL,
    occupation        = NULL,
    profile_image_url = NULL,
    updated_at        = now()
  WHERE user_id = p_user_id;

  UPDATE users
  SET
    email        = NULL,
    phone_number = p_tombstone_phone,
    status       = 'deleted',
    deleted_at   = now()
  WHERE id = p_user_id;

  UPDATE accounts
  SET
    account_status = 'closed',
    updated_at     = now()
  WHERE owner_id = p_user_id;
END;
$$;
