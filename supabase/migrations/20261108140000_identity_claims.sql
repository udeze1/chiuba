-- BVN / NIN uniqueness (founder-approved rule): one verified BVN and one verified NIN may belong to only ONE Chiuba account; both identifiers of one customer belong to the same account;
-- a conflict is NEVER resolved automatically (no merge, no overwrite) and never reveals the other holder: it goes to controlled manual review.
--
-- WHY A CLAIM REGISTRY AND NOT A UNIQUE INDEX ON profiles.bvn_hash: Chiuba-dev already holds historical duplicates (2 BVN hashes shared by 7 profiles, all created in July and September 2026
-- by repeated test sign-ups with the same number). A unique index on profiles would fail on them, and the instruction is to preserve identity history, so profiles is NOT changed.
-- Instead every identifier gets exactly one row in identity_claims, protected by a real UNIQUE constraint (race-safe: two simultaneous claims cannot both win). Existing, unambiguous
-- profile hashes are back-filled as 'active' claims; each historical duplicate is registered as 'held_for_review' (no owner) with an open review case per affected account, so nobody
-- else can claim it until a person decides. Null / empty identifiers are never claimed.
--
--  * identity_claims          : UNIQUE (identifier_type, identifier_hash) ; at most one ACTIVE claim of each type per account.
--  * identity_conflict_cases  : the review queue (service-role only). The claimant's case never contains the other holder's details in anything the customer or the app can read.
--  * claim_identity()         : atomic; outcomes claimed / already_yours / conflict.
--  * resolve_identity_conflict(): two outcomes only: keep_existing (claimant stays blocked) or assign_held_to_claimant (a held legacy identifier is assigned to the reviewed customer).
-- No account is merged, no identity row is edited or deleted, no financial table is touched.
-- ROLLBACK: supabase/proposed/20261108140000_identity_claims.down.sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.identity_claims (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier_type  text NOT NULL CHECK (identifier_type IN ('BVN', 'NIN')),
  identifier_hash  text NOT NULL CHECK (length(identifier_hash) = 64),
  user_id          uuid REFERENCES auth.users(id) ON DELETE CASCADE,            -- null only while status = 'held_for_review'
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'held_for_review')),
  source           text NOT NULL,
  claimed_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT identity_claims_owner_matches_status CHECK ((status = 'active' AND user_id IS NOT NULL) OR (status = 'held_for_review' AND user_id IS NULL)),
  CONSTRAINT identity_claims_one_owner_per_identifier UNIQUE (identifier_type, identifier_hash)
);
CREATE UNIQUE INDEX IF NOT EXISTS identity_claims_one_active_per_type_per_user ON public.identity_claims (user_id, identifier_type) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.identity_conflict_cases (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier_type  text NOT NULL CHECK (identifier_type IN ('BVN', 'NIN')),
  identifier_hash  text NOT NULL,
  claimant_user_id uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('already_claimed', 'held_legacy_duplicate', 'second_identifier_for_account')),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  outcome          text CHECK (outcome IN ('keep_existing', 'assign_held_to_claimant')),
  opened_at        timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz,
  resolved_by      uuid,
  resolution_reason text
);
CREATE UNIQUE INDEX IF NOT EXISTS identity_conflict_one_open ON public.identity_conflict_cases (claimant_user_id, identifier_type, identifier_hash) WHERE status = 'open';

ALTER TABLE public.identity_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.identity_conflict_cases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.identity_claims, public.identity_conflict_cases FROM PUBLIC, anon, authenticated;

-- Back-fill from the existing evidence, without changing it.
INSERT INTO public.identity_claims (identifier_type, identifier_hash, user_id, status, source)
SELECT 'BVN', p.bvn_hash, p.user_id, 'active', 'backfill_from_profiles'
  FROM public.profiles p
 WHERE p.bvn_hash IS NOT NULL AND length(p.bvn_hash) = 64 AND EXISTS (SELECT 1 FROM auth.users a WHERE a.id = p.user_id)
   AND (SELECT count(*) FROM public.profiles q WHERE q.bvn_hash = p.bvn_hash) = 1
ON CONFLICT DO NOTHING;
INSERT INTO public.identity_claims (identifier_type, identifier_hash, user_id, status, source)
SELECT 'NIN', p.nin_hash, p.user_id, 'active', 'backfill_from_profiles'
  FROM public.profiles p
 WHERE p.nin_hash IS NOT NULL AND length(p.nin_hash) = 64 AND EXISTS (SELECT 1 FROM auth.users a WHERE a.id = p.user_id)
   AND (SELECT count(*) FROM public.profiles q WHERE q.nin_hash = p.nin_hash) = 1
ON CONFLICT DO NOTHING;
-- Historical duplicates: held for review, owned by nobody, one open case per affected account.
INSERT INTO public.identity_claims (identifier_type, identifier_hash, user_id, status, source)
SELECT DISTINCT 'BVN', p.bvn_hash, NULL::uuid, 'held_for_review', 'backfill_historical_duplicate_or_ownerless'
  FROM public.profiles p WHERE p.bvn_hash IS NOT NULL AND length(p.bvn_hash) = 64
   AND ((SELECT count(*) FROM public.profiles q WHERE q.bvn_hash = p.bvn_hash) > 1 OR NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id = p.user_id))
ON CONFLICT DO NOTHING;
INSERT INTO public.identity_claims (identifier_type, identifier_hash, user_id, status, source)
SELECT DISTINCT 'NIN', p.nin_hash, NULL::uuid, 'held_for_review', 'backfill_historical_duplicate_or_ownerless'
  FROM public.profiles p WHERE p.nin_hash IS NOT NULL AND length(p.nin_hash) = 64
   AND ((SELECT count(*) FROM public.profiles q WHERE q.nin_hash = p.nin_hash) > 1 OR NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id = p.user_id))
ON CONFLICT DO NOTHING;
INSERT INTO public.identity_conflict_cases (identifier_type, identifier_hash, claimant_user_id, kind)
SELECT 'BVN', p.bvn_hash, p.user_id, 'held_legacy_duplicate'
  FROM public.profiles p WHERE p.bvn_hash IS NOT NULL AND length(p.bvn_hash) = 64 AND (SELECT count(*) FROM public.profiles q WHERE q.bvn_hash = p.bvn_hash) > 1
ON CONFLICT DO NOTHING;
INSERT INTO public.identity_conflict_cases (identifier_type, identifier_hash, claimant_user_id, kind)
SELECT 'NIN', p.nin_hash, p.user_id, 'held_legacy_duplicate'
  FROM public.profiles p WHERE p.nin_hash IS NOT NULL AND length(p.nin_hash) = 64 AND (SELECT count(*) FROM public.profiles q WHERE q.nin_hash = p.nin_hash) > 1
ON CONFLICT DO NOTHING;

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
      v_id := NULL; v_kind := 'second_identifier_for_account';             -- a concurrent request gave this account a different identifier of this type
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

CREATE OR REPLACE FUNCTION public.resolve_identity_conflict(p_case_id uuid, p_reviewer uuid, p_outcome text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE k public.identity_conflict_cases%ROWTYPE; c public.identity_claims%ROWTYPE;
BEGIN
  IF p_outcome NOT IN ('keep_existing', 'assign_held_to_claimant') THEN RETURN jsonb_build_object('outcome', 'invalid_outcome'); END IF;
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

REVOKE ALL ON FUNCTION public.claim_identity(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolve_identity_conflict(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_identity(uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.resolve_identity_conflict(uuid, uuid, text, text) TO service_role;

COMMIT;
