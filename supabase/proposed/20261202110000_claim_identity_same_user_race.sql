-- PROPOSED (2026-11-30, KYC Stage 2, A-9 finding KYC-28): NOT applied to Chiuba-dev. Rollback: 20261202110000_claim_identity_same_user_race.down.sql. Requires 20261108140000.
-- DEFECT (found by the A-9 real-route run on Chiuba-dev): five simultaneous verify-identity requests by ONE new account made claim_identity() open a false 'second_identifier_for_account'
--   conflict case for that account although every request carried the same identifier. The losing request failed on identity_claims_one_active_per_type_per_user instead of the named arbiter.
-- FIX: in the unique_violation handler, if the identifier is already this account's own claim, answer already_yours. Nothing else changes: same signature, same outcomes, same grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.claim_identity(p_user_id uuid, p_type text, p_hash text, p_source text DEFAULT 'verify_identity')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE c public.identity_claims%ROWTYPE; v_id uuid; v_kind text;
BEGIN
  IF p_type NOT IN ('BVN', 'NIN') OR p_hash IS NULL OR length(p_hash) <> 64 OR p_user_id IS NULL THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;

  -- this account already holds a DIFFERENT identifier of this type -> review (never silently replaced)
  IF EXISTS (SELECT 1 FROM public.identity_claims WHERE user_id = p_user_id AND identifier_type = p_type AND status = 'active' AND identifier_hash <> p_hash) THEN
    v_kind := 'second_identifier_for_account';
  ELSE
    BEGIN
      INSERT INTO public.identity_claims (identifier_type, identifier_hash, user_id, status, source)
      VALUES (p_type, p_hash, p_user_id, 'active', p_source)
      ON CONFLICT ON CONSTRAINT identity_claims_one_owner_per_identifier DO NOTHING
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      -- Two simultaneous requests by the SAME account for the SAME identifier: the loser can fail on the one-active-claim-per-account index before the
      -- named arbiter above applies. That is a repeat by the owner, not a second identifier: re-read the claim and answer already_yours.
      SELECT * INTO c FROM public.identity_claims WHERE identifier_type = p_type AND identifier_hash = p_hash;
      IF FOUND AND c.user_id = p_user_id THEN RETURN jsonb_build_object('outcome', 'already_yours'); END IF;
      v_id := NULL; v_kind := 'second_identifier_for_account';             -- a concurrent request gave this account a DIFFERENT identifier of this type
    END;
    IF v_id IS NULL AND v_kind IS NOT NULL THEN NULL;
    ELSIF v_id IS NOT NULL THEN
      INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
      VALUES ('identity_claimed', p_user_id, v_id, 'identity_claim', jsonb_build_object('type', p_type, 'source', p_source), now());
      RETURN jsonb_build_object('outcome', 'claimed');
    END IF;
    IF v_kind IS NULL THEN
      SELECT * INTO c FROM public.identity_claims WHERE identifier_type = p_type AND identifier_hash = p_hash;
      IF c.user_id = p_user_id THEN RETURN jsonb_build_object('outcome', 'already_yours'); END IF;
      v_kind := CASE WHEN c.status = 'held_for_review' THEN 'held_legacy_duplicate' ELSE 'already_claimed' END;
    END IF;
  END IF;

  INSERT INTO public.identity_conflict_cases (identifier_type, identifier_hash, claimant_user_id, kind)
  VALUES (p_type, p_hash, p_user_id, v_kind) ON CONFLICT DO NOTHING;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('identity_conflict_opened', p_user_id, p_user_id, 'user', jsonb_build_object('type', p_type, 'kind', v_kind), now());
  RETURN jsonb_build_object('outcome', 'conflict', 'kind', v_kind);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_identity(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_identity(uuid, text, text, text) TO service_role;
COMMIT;
