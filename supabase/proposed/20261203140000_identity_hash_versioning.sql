-- KYC Stage 3, Batch 5 (D-S3-01 / D-S3-03 profile-hash column): versioned identity hashes, dual-lookup claims with a legacy-hash advisory lock, and protection of the profile hash columns.
-- ADDITIVE and DORMANT: nothing here changes any existing row's hash or behaviour. The backend keeps calling claim_identity (legacy, unkeyed SHA-256) until a production key exists and activation is approved.
-- No secret appears in this file. Rows already at version 1 stay matchable forever (the legacy path is never removed while any version-1 row exists).
--   * hash_version / bvn_hash_version / nin_hash_version smallint NOT NULL DEFAULT 1 (1 = legacy unkeyed SHA-256, 2+ = keyed HMAC versions)
--   * claim_identity_dual(): serialises every presenter of one number on a transaction advisory lock keyed on the LEGACY hash, looks up the current-version hash, then the legacy hash; a legacy claim held by the
--     SAME account is upgraded (claim, owner's profile hash, open conflict case) in ONE transaction; a legacy claim held by another account runs the existing conflict logic unchanged.
--   * record_identity_evidence(): the only writer of profiles.bvn_hash / nin_hash (plus bvn_checks / nin_checks evidence row), replacing the backend's direct profile update.
--   * profile_identity_hash_guard trigger: the four hash columns can change only inside a named writer (claim_identity_dual, record_identity_evidence, delete_user_account); anything else (including the service role) is refused.
--   * delete_user_account: unchanged except that it declares itself as a permitted writer before it clears the two hashes.
-- Requires: claim_identity(uuid,text,text,text) incl. the same-user race fix (20261202110000). Rollback: 20261203140000_identity_hash_versioning.down.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$ BEGIN IF to_regprocedure('public.claim_identity(uuid,text,text,text)') IS NULL OR to_regprocedure('public.delete_user_account(uuid,text)') IS NULL THEN RAISE EXCEPTION 'prerequisite missing: claim_identity / delete_user_account'; END IF; END $g$;

ALTER TABLE public.identity_claims         ADD COLUMN IF NOT EXISTS hash_version smallint NOT NULL DEFAULT 1;
ALTER TABLE public.identity_conflict_cases ADD COLUMN IF NOT EXISTS hash_version smallint NOT NULL DEFAULT 1;
ALTER TABLE public.profiles                ADD COLUMN IF NOT EXISTS bvn_hash_version smallint NOT NULL DEFAULT 1;
ALTER TABLE public.profiles                ADD COLUMN IF NOT EXISTS nin_hash_version smallint NOT NULL DEFAULT 1;

-- ── the profile hash columns can change only inside a named writer ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.profile_identity_hash_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
DECLARE w text := coalesce(current_setting('chiuba.identity_writer', true), '');
BEGIN
  IF w IN ('claim_identity_dual', 'record_identity_evidence', 'delete_user_account') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.bvn_hash IS NOT NULL OR NEW.nin_hash IS NOT NULL OR NEW.bvn_hash_version <> 1 OR NEW.nin_hash_version <> 1 THEN
      RAISE EXCEPTION 'profile_hash_protected: identity hashes are written only by the identity functions' USING ERRCODE = 'AU003';
    END IF;
  ELSIF NEW.bvn_hash IS DISTINCT FROM OLD.bvn_hash OR NEW.nin_hash IS DISTINCT FROM OLD.nin_hash
     OR NEW.bvn_hash_version IS DISTINCT FROM OLD.bvn_hash_version OR NEW.nin_hash_version IS DISTINCT FROM OLD.nin_hash_version THEN
    RAISE EXCEPTION 'profile_hash_protected: identity hashes are written only by the identity functions' USING ERRCODE = 'AU003';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_profile_identity_hash_guard ON public.profiles;
CREATE TRIGGER trg_profile_identity_hash_guard BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.profile_identity_hash_guard();

-- ── the only writer of the profile hash (and of the evidence row) ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.record_identity_evidence(p_user_id uuid, p_type text, p_hash text, p_version smallint, p_match_score numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
BEGIN
  IF p_user_id IS NULL OR p_type NOT IN ('BVN', 'NIN') OR p_hash IS NULL OR length(p_hash) <> 64 OR p_version IS NULL OR p_version < 1 THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;
  PERFORM set_config('chiuba.identity_writer', 'record_identity_evidence', true);
  IF p_type = 'BVN' THEN
    IF NOT EXISTS (SELECT 1 FROM public.bvn_checks WHERE user_id = p_user_id AND bvn_hash = p_hash) THEN
      INSERT INTO public.bvn_checks (user_id, bvn_hash, match_score, provider, status) VALUES (p_user_id, p_hash, p_match_score, 'vfd', 'verified');
    END IF;
    UPDATE public.profiles SET bvn_hash = p_hash, bvn_hash_version = p_version WHERE user_id = p_user_id;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.nin_checks WHERE user_id = p_user_id AND nin_hash = p_hash) THEN
      INSERT INTO public.nin_checks (user_id, nin_hash, match_score, provider, status) VALUES (p_user_id, p_hash, p_match_score, 'vfd', 'verified');
    END IF;
    UPDATE public.profiles SET nin_hash = p_hash, nin_hash_version = p_version WHERE user_id = p_user_id;
  END IF;
  PERFORM set_config('chiuba.identity_writer', '', true);
  RETURN jsonb_build_object('outcome', 'recorded');
END $f$;

-- ── dual-lookup claim with legacy upgrade ────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.claim_identity_dual(p_user_id uuid, p_type text, p_hash text, p_legacy_hash text, p_version smallint, p_source text DEFAULT 'verify_identity')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE c public.identity_claims%ROWTYPE; v_res jsonb;
BEGIN
  IF p_user_id IS NULL OR p_type NOT IN ('BVN', 'NIN') OR p_hash IS NULL OR length(p_hash) <> 64 OR p_legacy_hash IS NULL OR length(p_legacy_hash) <> 64 OR p_version IS NULL OR p_version < 1 THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;
  -- Every presenter of the same NUMBER is serialised, whichever hash version they compute (the legacy hash is always computable from the number). Without this a v1 claim being
  -- upgraded could race a fresh v2 claim by another account and leave two claims for one number.
  PERFORM pg_advisory_xact_lock(hashtextextended('identity:' || p_type || ':' || p_legacy_hash, 0));
  -- the legacy path is permanent: a version-1 request (or a key-less deployment) is exactly the old function
  IF p_version = 1 OR p_hash = p_legacy_hash THEN RETURN public.claim_identity(p_user_id, p_type, p_legacy_hash, p_source); END IF;

  SELECT * INTO c FROM public.identity_claims WHERE identifier_type = p_type AND identifier_hash = p_hash;
  IF FOUND THEN RETURN public.claim_identity(p_user_id, p_type, p_hash, p_source); END IF;

  SELECT * INTO c FROM public.identity_claims WHERE identifier_type = p_type AND identifier_hash = p_legacy_hash;
  IF FOUND THEN
    IF c.status = 'active' AND c.user_id = p_user_id THEN
      -- the SAME account presenting its own number again: upgrade in this one transaction (claim, owner's profile hash, open conflict cases for the number)
      UPDATE public.identity_claims SET identifier_hash = p_hash, hash_version = p_version WHERE id = c.id;
      UPDATE public.identity_conflict_cases SET identifier_hash = p_hash, hash_version = p_version WHERE identifier_type = p_type AND identifier_hash = p_legacy_hash AND status = 'open';
      PERFORM set_config('chiuba.identity_writer', 'claim_identity_dual', true);
      IF p_type = 'BVN' THEN UPDATE public.profiles SET bvn_hash = p_hash, bvn_hash_version = p_version WHERE user_id = p_user_id AND bvn_hash = p_legacy_hash;
      ELSE UPDATE public.profiles SET nin_hash = p_hash, nin_hash_version = p_version WHERE user_id = p_user_id AND nin_hash = p_legacy_hash; END IF;
      PERFORM set_config('chiuba.identity_writer', '', true);
      INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
      VALUES ('identity_hash_upgraded', p_user_id, c.id, 'identity_claim', jsonb_build_object('type', p_type, 'from_version', c.hash_version, 'to_version', p_version), now());
      RETURN jsonb_build_object('outcome', 'already_yours', 'upgraded', true);
    END IF;
    -- another account's claim, or a held (ownerless) claim: the existing conflict logic, against the legacy hash, unchanged
    RETURN public.claim_identity(p_user_id, p_type, p_legacy_hash, p_source);
  END IF;

  -- nobody has this number: a new claim at the current version
  v_res := public.claim_identity(p_user_id, p_type, p_hash, p_source);
  IF v_res->>'outcome' = 'claimed' THEN UPDATE public.identity_claims SET hash_version = p_version WHERE identifier_type = p_type AND identifier_hash = p_hash; END IF;
  RETURN v_res;
END $f$;

-- ── delete_user_account: identical to the installed body, plus the writer declaration ─────────────────────────
CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id uuid, p_tombstone_phone text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM set_config('chiuba.identity_writer', 'delete_user_account', true);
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
  PERFORM set_config('chiuba.identity_writer', '', true);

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

REVOKE ALL ON FUNCTION public.profile_identity_hash_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_identity_evidence(uuid, text, text, smallint, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_identity_dual(uuid, text, text, text, smallint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_identity_evidence(uuid, text, text, smallint, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_identity_dual(uuid, text, text, text, smallint, text) TO service_role;
COMMIT;
