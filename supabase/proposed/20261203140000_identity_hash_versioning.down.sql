-- ROLLBACK for 20261203140000_identity_hash_versioning.sql.
-- REFUSES to run while any row has been upgraded to a keyed hash version (> 1): those rows cannot be turned back (the number is needed), and removing the dual-lookup function would
-- make them unmatchable. In that case the correct rollback is "stop creating new keyed rows and keep claim_identity_dual", i.e. do NOT run this file.
-- With every row still at version 1 it removes the protection trigger and the three new functions, and restores delete_user_account to its previous body. The four version columns stay (harmless, default 1).
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM public.identity_claims WHERE hash_version > 1) OR EXISTS (SELECT 1 FROM public.profiles WHERE bvn_hash_version > 1 OR nin_hash_version > 1) THEN
    RAISE EXCEPTION 'keyed identity hashes exist (version > 1); they cannot be rolled back. Stop creating keyed rows instead and keep claim_identity_dual.';
  END IF;
END $g$;
DROP TRIGGER IF EXISTS trg_profile_identity_hash_guard ON public.profiles;
DROP FUNCTION IF EXISTS public.profile_identity_hash_guard();
DROP FUNCTION IF EXISTS public.claim_identity_dual(uuid, text, text, text, smallint, text);
DROP FUNCTION IF EXISTS public.record_identity_evidence(uuid, text, text, smallint, numeric);
CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id uuid, p_tombstone_phone text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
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
$function$;
COMMIT;
