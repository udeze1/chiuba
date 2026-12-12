-- KYC Stage 4 (KYC-02, KYC-03, KYC-04, KYC-06, KYC-12): verification quality and tier enforcement, database side. ADDITIVE: no existing row is changed.
--   * identity_verification.match_score / liveness_provider_mode: the selfie-to-ID match score and the provider mode are kept (they were discarded before).
--   * identity_liveness_evidence: APPEND-ONLY record of every liveness / image-match attempt (passed or not), with the thresholds in force. Retries and later attempts add rows; nothing is overwritten.
--   * kyc_tier_evidence_guard: a customer's tier can only RISE to 1 or more if the verification record shows a verified BVN/NIN AND a verified selfie. Applies to every writer (including the service role).
--   * profiles_verified_identity_guard: once a BVN/NIN is verified, full_name and date_of_birth cannot be changed to another value by an ordinary update. Clearing to NULL stays possible so account
--     deletion and the erasure framework keep working. The only way to change them is correct_verified_identity().
--   * profile_corrections (append-only) and correct_verified_identity(): the controlled correction: reason, evidence reference and an acting administrator are required and the before/after values are kept.
-- Requires: identity_verification, kyc_profiles, profiles (existing). Rollback: 20261203150000_kyc_verification_quality.down.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$ BEGIN IF to_regclass('public.identity_verification') IS NULL OR to_regclass('public.kyc_profiles') IS NULL OR to_regclass('public.profiles') IS NULL THEN RAISE EXCEPTION 'prerequisite missing'; END IF; END $g$;

ALTER TABLE public.identity_verification ADD COLUMN IF NOT EXISTS match_score numeric;
ALTER TABLE public.identity_verification ADD COLUMN IF NOT EXISTS liveness_provider_mode text;

CREATE OR REPLACE FUNCTION public.stage4_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'AU001'; END $f$;

-- ── every liveness / image-match attempt ───────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.identity_liveness_evidence (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL,
  provider           text NOT NULL DEFAULT 'vfd',
  provider_reference text,
  provider_mode      text NOT NULL CHECK (provider_mode IN ('mock', 'live')),
  liveness_score     numeric,
  match_score        numeric,
  passed             boolean NOT NULL,
  reason             text,
  min_liveness       numeric,
  min_match          numeric,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS identity_liveness_evidence_user_idx ON public.identity_liveness_evidence (user_id, created_at);
ALTER TABLE public.identity_liveness_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.identity_liveness_evidence FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.identity_liveness_evidence TO service_role;
DROP TRIGGER IF EXISTS trg_identity_liveness_evidence_append_only ON public.identity_liveness_evidence;
CREATE TRIGGER trg_identity_liveness_evidence_append_only BEFORE UPDATE OR DELETE ON public.identity_liveness_evidence FOR EACH ROW EXECUTE FUNCTION public.stage4_append_only();

-- ── no tier of 1 or more without verified identity AND a verified selfie ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.kyc_tier_evidence_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN
  IF coalesce(NEW.kyc_tier, 0) >= 1 AND coalesce(NEW.kyc_tier, 0) > coalesce(OLD.kyc_tier, 0) THEN
    IF NOT EXISTS (SELECT 1 FROM public.identity_verification iv WHERE iv.user_id = NEW.user_id AND (iv.bvn_verified IS TRUE OR iv.nin_verified IS TRUE) AND iv.selfie_verified IS TRUE) THEN
      RAISE EXCEPTION 'tier_evidence_required: a tier of 1 or more needs a verified BVN or NIN and a verified selfie' USING ERRCODE = 'AU004';
    END IF;
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_kyc_tier_evidence_guard ON public.kyc_profiles;
CREATE TRIGGER trg_kyc_tier_evidence_guard BEFORE UPDATE OF kyc_tier ON public.kyc_profiles FOR EACH ROW EXECUTE FUNCTION public.kyc_tier_evidence_guard();

-- ── verified name and date of birth change only through the correction function ───────────────────────────────
CREATE OR REPLACE FUNCTION public.profiles_verified_identity_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $f$
BEGIN
  IF (NEW.full_name IS DISTINCT FROM OLD.full_name AND NEW.full_name IS NOT NULL) OR (NEW.date_of_birth IS DISTINCT FROM OLD.date_of_birth AND NEW.date_of_birth IS NOT NULL) THEN
    IF coalesce(current_setting('chiuba.identity_writer', true), '') NOT IN ('correct_verified_identity', 'delete_user_account')
       AND EXISTS (SELECT 1 FROM public.identity_verification iv WHERE iv.user_id = OLD.user_id AND (iv.bvn_verified IS TRUE OR iv.nin_verified IS TRUE)) THEN
      RAISE EXCEPTION 'verified_identity_protected: the verified name and date of birth change only through a recorded correction' USING ERRCODE = 'AU005';
    END IF;
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_profiles_verified_identity_guard ON public.profiles;
CREATE TRIGGER trg_profiles_verified_identity_guard BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.profiles_verified_identity_guard();

-- ── the correction history and the only function that may change a verified name / date of birth ───────────────
CREATE TABLE IF NOT EXISTS public.profile_corrections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL,
  field_name      text NOT NULL CHECK (field_name IN ('full_name', 'date_of_birth')),
  old_value       text,
  new_value       text NOT NULL,
  reason          text NOT NULL CHECK (length(btrim(reason)) >= 10),
  evidence_ref    text NOT NULL CHECK (length(btrim(evidence_ref)) >= 4),
  actor_id        uuid NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS profile_corrections_user_idx ON public.profile_corrections (user_id, created_at);
ALTER TABLE public.profile_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profile_corrections FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.profile_corrections TO service_role;
DROP TRIGGER IF EXISTS trg_profile_corrections_append_only ON public.profile_corrections;
CREATE TRIGGER trg_profile_corrections_append_only BEFORE UPDATE OR DELETE ON public.profile_corrections FOR EACH ROW EXECUTE FUNCTION public.stage4_append_only();

CREATE OR REPLACE FUNCTION public.correct_verified_identity(p_user_id uuid, p_field text, p_new_value text, p_actor uuid, p_reason text, p_evidence_ref text, p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE old_v text; prior record;
BEGIN
  IF p_field NOT IN ('full_name', 'date_of_birth') THEN RAISE EXCEPTION 'unsupported_field' USING ERRCODE = '22023'; END IF;
  IF p_actor IS NULL OR p_actor = p_user_id THEN RAISE EXCEPTION 'a customer cannot correct their own verified identity' USING ERRCODE = '22023'; END IF;
  IF p_new_value IS NULL OR length(btrim(p_new_value)) = 0 THEN RAISE EXCEPTION 'new_value_required' USING ERRCODE = '22023'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 OR p_evidence_ref IS NULL OR length(btrim(p_evidence_ref)) < 4 OR p_key IS NULL OR length(p_key) < 8 THEN RAISE EXCEPTION 'reason_evidence_and_key_required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO prior FROM public.profile_corrections WHERE idempotency_key = p_key;
  IF FOUND THEN
    IF prior.user_id <> p_user_id OR prior.field_name <> p_field OR prior.new_value <> btrim(p_new_value) THEN RAISE EXCEPTION 'idempotency_key_reused' USING ERRCODE = '22023'; END IF;
    RETURN jsonb_build_object('outcome', 'replayed', 'correction_id', prior.id);
  END IF;
  IF p_field = 'full_name' THEN SELECT full_name INTO old_v FROM public.profiles WHERE user_id = p_user_id FOR UPDATE; ELSE SELECT date_of_birth::text INTO old_v FROM public.profiles WHERE user_id = p_user_id FOR UPDATE; END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_not_found' USING ERRCODE = '22023'; END IF;
  IF old_v IS NOT DISTINCT FROM btrim(p_new_value) THEN RETURN jsonb_build_object('outcome', 'unchanged'); END IF;
  PERFORM set_config('chiuba.identity_writer', 'correct_verified_identity', true);
  IF p_field = 'full_name' THEN UPDATE public.profiles SET full_name = btrim(p_new_value), updated_at = now() WHERE user_id = p_user_id;
  ELSE UPDATE public.profiles SET date_of_birth = btrim(p_new_value)::date, updated_at = now() WHERE user_id = p_user_id; END IF;
  PERFORM set_config('chiuba.identity_writer', '', true);
  INSERT INTO public.profile_corrections (user_id, field_name, old_value, new_value, reason, evidence_ref, actor_id, idempotency_key)
  VALUES (p_user_id, p_field, old_v, btrim(p_new_value), btrim(p_reason), btrim(p_evidence_ref), p_actor, p_key);
  RETURN jsonb_build_object('outcome', 'corrected');
END $f$;
REVOKE ALL ON FUNCTION public.correct_verified_identity(uuid, text, text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_verified_identity(uuid, text, text, uuid, text, text, text) TO service_role;
COMMIT;
