-- PROPOSED (2026-11-18, Day 4), OW-69: NOT applied to Chiuba-dev or production; applied only to LOCAL DISPOSABLE databases. Rollback: 20261118100000_kyc_atomic_decision.down.sql. Additive: it changes no existing behaviour until the routes call it.
-- THE DEFECT (verified from code, 2026-11-18): every KYC write path updates kyc_profiles and the denormalised profiles.kyc_tier/kyc_status as TWO independent statements inside Promise.all, and never reads the returned {error}
--   (auth.ts:341-348 and :375-376; admin.ts approve 528-545 and reject 623-640, which also insert a kyc_actions audit row). A failed write is silent. The self-serve retry condition reads ONLY kyc_profiles ("tier < 1"), so once kyc_profiles says tier 1
--   a retry skips the block and the profiles copy is NEVER repaired: the real shape on Chiuba-dev (3 users verified in kyc_profiles, tier 0 / pending in profiles). kyc_actions has 0 rows on Chiuba-dev.
-- THIS FUNCTION: one database transaction that locks both rows, validates the action, writes both tables and the audit row, is idempotent by key, never downgrades on a self-serve verification, and reports a divergence instead of claiming success.
--   actions: verify_cleared (self-serve, tier 1 only, no-op when already verified) | sanctions_hold (status only, tier untouched) | approve (admin, tier 1-3, actor required) | reject (admin, actor and notes required, tier untouched)
--            | sync_profile (repair: copies the verification RECORD (kyc_profiles) to the profiles copy, never the other way; actor and notes required; used for the 3 real divergent users only after founder approval).
-- EXECUTE: service_role only. The database cannot prove WHO the actor is: the route must check the existing review_kyc permission first (unchanged). p_org_id is a uuid parameter, so a non-UUID organisation id fails LOUDLY instead of silently dropping the audit row.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.kyc_actions ADD COLUMN IF NOT EXISTS idempotency_key text, ADD COLUMN IF NOT EXISTS tier_before integer, ADD COLUMN IF NOT EXISTS tier_after integer, ADD COLUMN IF NOT EXISTS status_before text, ADD COLUMN IF NOT EXISTS status_after text;
CREATE UNIQUE INDEX IF NOT EXISTS kyc_actions_idempotency_key_uniq ON public.kyc_actions (idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.apply_kyc_decision(p_user_id uuid, p_action text, p_tier integer, p_actor uuid, p_org_id uuid, p_notes text, p_idempotency_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE
  v_prev jsonb; v_p_tier integer; v_p_status text; v_k_tier integer; v_k_status text; v_new_tier integer; v_new_status text; v_changed boolean := false; v_diverged boolean;
  v_result jsonb;
BEGIN
  IF p_idempotency_key IS NULL OR length(btrim(p_idempotency_key)) < 8 THEN RAISE EXCEPTION 'an idempotency key of at least 8 characters is required' USING ERRCODE = '22023'; END IF;
  IF p_org_id IS NULL THEN RAISE EXCEPTION 'an organisation id is required' USING ERRCODE = '22023'; END IF;
  IF p_action NOT IN ('verify_cleared', 'sanctions_hold', 'approve', 'reject', 'sync_profile') THEN RAISE EXCEPTION 'unknown KYC action %', p_action USING ERRCODE = '22023'; END IF;
  IF p_action IN ('approve', 'reject', 'sync_profile') AND p_actor IS NULL THEN RAISE EXCEPTION 'action % needs an actor', p_action USING ERRCODE = '22023'; END IF;
  IF p_action IN ('reject', 'sync_profile') AND (p_notes IS NULL OR length(btrim(p_notes)) < 5) THEN RAISE EXCEPTION 'action % needs written notes', p_action USING ERRCODE = '22023'; END IF;
  IF p_action = 'approve' AND (p_tier IS NULL OR p_tier NOT IN (1, 2, 3)) THEN RAISE EXCEPTION 'approve needs a tier of 1, 2 or 3' USING ERRCODE = '22023'; END IF;
  IF p_action = 'verify_cleared' AND p_tier IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'a self-serve verification is tier 1 only' USING ERRCODE = '22023'; END IF;
  -- replay: the stored outcome of the same key is returned and nothing is written again
  SELECT jsonb_build_object('replayed', true, 'action', a.action_type, 'tier_after', a.tier_after, 'status_after', a.status_after) INTO v_prev FROM public.kyc_actions a WHERE a.idempotency_key = p_idempotency_key;
  IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
  -- lock both rows in a fixed order (profiles, then kyc_profiles): concurrent decisions serialise
  SELECT kyc_tier, kyc_status INTO v_p_tier, v_p_status FROM public.profiles WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile not found' USING ERRCODE = '22023'; END IF;
  SELECT kyc_tier, kyc_status INTO v_k_tier, v_k_status FROM public.kyc_profiles WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.kyc_profiles (user_id, kyc_tier, kyc_status) VALUES (p_user_id, coalesce(v_p_tier, 0), coalesce(v_p_status, 'not_started')) ON CONFLICT (user_id) DO NOTHING;
    SELECT kyc_tier, kyc_status INTO v_k_tier, v_k_status FROM public.kyc_profiles WHERE user_id = p_user_id FOR UPDATE;
  END IF;
  v_diverged := (v_p_tier IS DISTINCT FROM v_k_tier) OR (v_p_status IS DISTINCT FROM v_k_status);
  v_new_tier := v_k_tier; v_new_status := v_k_status;
  IF p_action = 'verify_cleared' THEN
    IF coalesce(v_k_tier, 0) >= 1 THEN
      -- already verified: never a downgrade, never a silent success over a divergence
      RETURN jsonb_build_object('replayed', false, 'changed', false, 'outcome', CASE WHEN v_diverged THEN 'diverged_needs_sync' ELSE 'already_verified' END, 'tier_after', v_k_tier, 'status_after', v_k_status, 'profiles_tier', v_p_tier, 'profiles_status', v_p_status);
    END IF;
    v_new_tier := 1; v_new_status := 'tier1_verified'; v_changed := true;
    UPDATE public.kyc_profiles SET kyc_tier = 1, kyc_status = 'tier1_verified', submitted_at = coalesce(submitted_at, now()), approved_at = now(), updated_at = now() WHERE user_id = p_user_id;
    UPDATE public.profiles SET kyc_tier = 1, kyc_status = 'tier1_verified' WHERE user_id = p_user_id;
  ELSIF p_action = 'sanctions_hold' THEN
    v_new_status := 'sanctions_review'; v_changed := v_k_status IS DISTINCT FROM v_new_status OR v_diverged;
    UPDATE public.kyc_profiles SET kyc_status = v_new_status, submitted_at = coalesce(submitted_at, now()), updated_at = now() WHERE user_id = p_user_id;
    UPDATE public.profiles SET kyc_status = v_new_status WHERE user_id = p_user_id;
  ELSIF p_action = 'approve' THEN
    v_new_tier := p_tier; v_new_status := 'approved'; v_changed := true;
    UPDATE public.kyc_profiles SET kyc_tier = p_tier, kyc_status = 'approved', approved_at = now(), updated_at = now() WHERE user_id = p_user_id;
    UPDATE public.profiles SET kyc_tier = p_tier, kyc_status = 'approved' WHERE user_id = p_user_id;
  ELSIF p_action = 'reject' THEN
    v_new_status := 'rejected'; v_changed := true;
    UPDATE public.kyc_profiles SET kyc_status = 'rejected', rejected_at = now(), rejection_reason = p_notes, updated_at = now() WHERE user_id = p_user_id;
    UPDATE public.profiles SET kyc_status = 'rejected' WHERE user_id = p_user_id;
  ELSE -- sync_profile: the verification RECORD is the source; the profiles copy follows it
    IF NOT v_diverged THEN RETURN jsonb_build_object('replayed', false, 'changed', false, 'outcome', 'already_in_sync', 'tier_after', v_k_tier, 'status_after', v_k_status); END IF;
    v_changed := true;
    UPDATE public.profiles SET kyc_tier = v_k_tier, kyc_status = v_k_status WHERE user_id = p_user_id;
  END IF;
  IF v_changed THEN
    INSERT INTO public.kyc_actions (kyc_id, org_id, action_type, actor_id, notes, idempotency_key, tier_before, tier_after, status_before, status_after)
    VALUES (p_user_id, p_org_id, p_action, p_actor, p_notes, p_idempotency_key, v_p_tier, v_new_tier, v_p_status, v_new_status);
  END IF;
  v_result := jsonb_build_object('replayed', false, 'changed', v_changed, 'outcome', 'applied', 'action', p_action, 'tier_after', v_new_tier, 'status_after', v_new_status);
  RETURN v_result;
END $fn$;
REVOKE ALL ON FUNCTION public.apply_kyc_decision(uuid, text, integer, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_kyc_decision(uuid, text, integer, uuid, uuid, text, text) TO service_role;
COMMIT;
