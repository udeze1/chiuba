-- ROLLBACK for 20261203150000_kyc_verification_quality.sql.
-- REFUSES to run while any liveness evidence row or any recorded correction exists (that is evidence; dropping the tables would destroy it). The two added identity_verification columns stay (harmless).
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM public.identity_liveness_evidence) OR EXISTS (SELECT 1 FROM public.profile_corrections) THEN
    RAISE EXCEPTION 'liveness evidence or profile corrections exist; they are kept. Drop only the triggers manually if protection must be lifted.';
  END IF;
END $g$;
DROP TRIGGER IF EXISTS trg_profiles_verified_identity_guard ON public.profiles;
DROP FUNCTION IF EXISTS public.profiles_verified_identity_guard();
DROP TRIGGER IF EXISTS trg_kyc_tier_evidence_guard ON public.kyc_profiles;
DROP FUNCTION IF EXISTS public.kyc_tier_evidence_guard();
DROP FUNCTION IF EXISTS public.correct_verified_identity(uuid, text, text, uuid, text, text, text);
DROP TABLE IF EXISTS public.profile_corrections;
DROP TABLE IF EXISTS public.identity_liveness_evidence;
DROP FUNCTION IF EXISTS public.stage4_append_only();
COMMIT;
