-- KYC Stage 3, Batch 2 (founder Decision 3): Tier 2 and Tier 3 approvals and the assignment of a disputed identity stay DISABLED until a genuine independent reviewer exists. Enforced in the database so no caller can bypass the route.
--   apply_kyc_decision: 'approve' accepts Tier 1 only; Tier 2 or 3 raises tier_not_enabled (22023). Everything else is byte-for-byte the installed function.
--   resolve_identity_conflict: outcome assign_held_to_claimant returns independent_review_required for every caller; keep_existing is unchanged.
-- Re-enabling is a deliberate new migration (not a setting), made only when independent two-person review is operating and verified.
-- Rollback: 20261203110000_kyc_tier23_and_assignment_guards.down.sql (restores the installed definitions).
BEGIN;
SET LOCAL lock_timeout = '5s';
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
  IF p_action = 'approve' AND p_tier IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'tier_not_enabled: approving Tier 2 or Tier 3 is disabled until independent two-person review exists' USING ERRCODE = '22023'; END IF;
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
CREATE OR REPLACE FUNCTION public.resolve_identity_conflict(p_case_id uuid, p_reviewer uuid, p_outcome text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE k public.identity_conflict_cases%ROWTYPE; c public.identity_claims%ROWTYPE;
BEGIN
  IF p_outcome NOT IN ('keep_existing', 'assign_held_to_claimant') THEN RETURN jsonb_build_object('outcome', 'invalid_outcome'); END IF;
  IF p_outcome = 'assign_held_to_claimant' THEN RETURN jsonb_build_object('outcome', 'independent_review_required'); END IF;   -- assigning a disputed identity needs an independent reviewer; none exists, so it is refused for every caller
  IF p_reviewer IS NULL THEN RETURN jsonb_build_object('outcome', 'reviewer_required'); END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  SELECT * INTO k FROM public.identity_conflict_cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF k.status <> 'open' THEN RETURN jsonb_build_object('outcome', 'already_resolved'); END IF;                    -- replay-safe
  IF p_reviewer = k.claimant_user_id THEN RETURN jsonb_build_object('outcome', 'self_review_forbidden'); END IF;

  IF p_outcome = 'assign_held_to_claimant' THEN
    SELECT * INTO c FROM public.identity_claims WHERE identifier_type = k.identifier_type AND identifier_hash = k.identifier_hash FOR UPDATE;
    IF NOT FOUND OR c.status <> 'held_for_review' THEN RETURN jsonb_build_object('outcome', 'not_held'); END IF;      -- only an unowned held identifier can be assigned; an owned one is never moved
    IF EXISTS (SELECT 1 FROM public.identity_claims WHERE user_id = k.claimant_user_id AND identifier_type = k.identifier_type AND status = 'active') THEN RETURN jsonb_build_object('outcome', 'claimant_already_has_one'); END IF;
    UPDATE public.identity_claims SET user_id = k.claimant_user_id, status = 'active', source = 'reviewed_assignment' WHERE id = c.id;
  END IF;
  UPDATE public.identity_conflict_cases SET status = 'resolved', outcome = p_outcome, resolved_at = now(), resolved_by = p_reviewer, resolution_reason = p_reason WHERE id = k.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('identity_conflict_resolved', k.claimant_user_id, k.id, 'identity_conflict_case', jsonb_build_object('reviewer', p_reviewer, 'outcome', p_outcome, 'reason', p_reason, 'type', k.identifier_type), now());
  RETURN jsonb_build_object('outcome', 'resolved', 'applied', p_outcome);
END;
$$;
REVOKE ALL ON FUNCTION public.apply_kyc_decision(uuid, text, integer, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_kyc_decision(uuid, text, integer, uuid, uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.resolve_identity_conflict(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_identity_conflict(uuid, uuid, text, text) TO service_role;
COMMIT;
