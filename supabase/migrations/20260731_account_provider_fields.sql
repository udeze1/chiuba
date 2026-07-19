-- Transfers & Payments production build: accounts had no way to record which
-- external payment provider (if any) issued the account number, or that
-- provider's own reference for it. Every real user account is about to start
-- carrying a real (mock-mode-for-now) VFD virtual account number instead of
-- the synthetic generateAccountNumber() placeholder — these columns are
-- where that gets recorded. NULL for accounts that were never provider-backed
-- (group pools, group emergency funds, treasury-adjacent accounts).

ALTER TABLE accounts
  ADD COLUMN provider text,
  ADD COLUMN provider_reference text;

-- create_user_onboarding predates the migrations folder (created directly
-- against the live DB, per the same pre-migration-era pattern as
-- create_group_with_pool before its own 20260718e extension). Live definition
-- fetched via pg_get_functiondef before this change — CREATE OR REPLACE below
-- preserves every existing INSERT unchanged, only adding two new optional
-- trailing params (default NULL, so every existing caller keeps working
-- unmodified) and writing them onto the new accounts columns above.
CREATE OR REPLACE FUNCTION public.create_user_onboarding(
  p_user_id uuid,
  p_phone text,
  p_email text,
  p_full_name text,
  p_account_number text,
  p_referral_code text,
  p_provider text DEFAULT NULL,
  p_provider_reference text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
BEGIN
  -- All of this is one transaction. Any failure = full rollback.

  INSERT INTO public.users (id, phone_number, email, status, identity_state)
  VALUES (p_user_id, p_phone, p_email, 'active', 'unverified');

  INSERT INTO public.profiles (user_id, full_name, phone_number, onboarding_completed, pin_set, referral_code)
  VALUES (p_user_id, p_full_name, p_phone, false, false, p_referral_code);

  INSERT INTO public.accounts (owner_id, owner_type, account_type, account_number, balance, currency, account_status, label, provider, provider_reference)
  VALUES (p_user_id, 'user', 'user_main', p_account_number, 0, 'NGN', 'active', 'Main Wallet', p_provider, p_provider_reference);

  INSERT INTO public.kyc_profiles (user_id, kyc_tier, kyc_status)
  VALUES (p_user_id, 0, 'not_started');

  INSERT INTO public.identity_verification (user_id, verification_level, verification_status, bvn_verified, nin_verified, phone_verified)
  VALUES (p_user_id, 0, 'pending', false, false, false);

  INSERT INTO public.authentication (user_id, biometric_enabled, otp_enabled)
  VALUES (p_user_id, false, true);

END;
$function$;
