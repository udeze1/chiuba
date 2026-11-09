-- Account-level PIN (one PIN across devices) and verified phone change. Additive only: three new tables and one function. Nothing existing is altered
-- (public.sessions, public.devices and activate_user_device are NOT touched).
--
-- Why a separate session table: public.sessions rows are created only when a device is bound (activate_user_device), so a brand-new customer's session has no row until
-- after the PIN step. Proof state is therefore keyed by the Supabase session id (the "session_id" claim of the access token, which stays the same across token refreshes).
--
--  * account_pins: ONE server-side verifier per customer: scrypt over HMAC-SHA256(server pepper, PIN) with a random salt. The pepper is NOT in the database (backend secret manager,
--    versioned); the verifier string carries its own scrypt parameters. pin_version goes up on every change/reset, which invalidates every earlier verification.
--  * auth_session_proofs: per session, when the phone code was accepted (otp_verified_at) and when the PIN was verified on the server (pin_verified_at), for which PIN version and
--    which bound device. A proof is valid only if the PIN version still matches and the bound device is still the same.
--  * phone_change_requests: one row per requested change of phone number; one pending request per customer and per new number.
--  * complete_phone_change(): the only way the stored phone changes: atomic, audited, re-arms the existing 24-hour new-device outflow restriction, and enforces the 24-hour cooldown.
-- No customer-facing API role can read or write any of this (RLS on, privileges revoked); only the backend (service_role) can.

CREATE TABLE IF NOT EXISTS public.account_pins (
  user_id        uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  verifier       text NOT NULL CHECK (verifier ~ '^scrypt\$[0-9]+\$[0-9]+\$[0-9]+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$'),
  pepper_version smallint NOT NULL CHECK (pepper_version > 0),
  pin_version    integer  NOT NULL DEFAULT 1 CHECK (pin_version > 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.auth_session_proofs (
  session_id      uuid PRIMARY KEY,
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  otp_verified_at timestamptz,
  pin_verified_at timestamptz,
  pin_version     integer,
  device_id       uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_session_proofs_user_idx ON public.auth_session_proofs (user_id);

CREATE TABLE IF NOT EXISTS public.phone_change_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  old_phone    text NOT NULL,
  new_phone    text NOT NULL CHECK (new_phone ~ '^\+[1-9][0-9]{7,14}$'),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'completed', 'expired', 'cancelled')),
  via          text NOT NULL CHECK (via IN ('supabase', 'mock')),
  session_id   uuid,
  attempts     integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  confirmed_at timestamptz,
  completed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS phone_change_one_pending_per_user  ON public.phone_change_requests (user_id)   WHERE status IN ('pending', 'confirmed');
CREATE UNIQUE INDEX IF NOT EXISTS phone_change_one_pending_per_phone ON public.phone_change_requests (new_phone) WHERE status IN ('pending', 'confirmed');

ALTER TABLE public.account_pins          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_session_proofs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.phone_change_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_pins, public.auth_session_proofs, public.phone_change_requests FROM PUBLIC, anon, authenticated;

-- Completes a verified phone change in ONE transaction. The caller (backend) has already proven both phone codes and the PIN; this function re-checks everything that can be
-- checked in the database: the request is the customer's own and still valid, the cooldown has passed, nobody else holds the number, and it writes the audit record.
CREATE OR REPLACE FUNCTION public.complete_phone_change(p_request_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  r public.phone_change_requests%ROWTYPE;
  v_taken boolean;
  v_recent timestamptz;
BEGIN
  SELECT * INTO r FROM public.phone_change_requests WHERE id = p_request_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('outcome', 'already_completed', 'phone', r.new_phone); END IF;
  IF r.status NOT IN ('pending', 'confirmed') THEN RETURN jsonb_build_object('outcome', 'not_pending'); END IF;
  IF r.expires_at < now() THEN
    UPDATE public.phone_change_requests SET status = 'expired' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;

  SELECT max(completed_at) INTO v_recent FROM public.phone_change_requests WHERE user_id = p_user_id AND status = 'completed' AND id <> r.id;
  IF v_recent IS NOT NULL AND v_recent > now() - interval '24 hours' THEN
    RETURN jsonb_build_object('outcome', 'cooldown', 'retry_after', v_recent + interval '24 hours');
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.users WHERE phone_number = r.new_phone AND id <> p_user_id) INTO v_taken;
  IF v_taken THEN
    UPDATE public.phone_change_requests SET status = 'cancelled' WHERE id = r.id;
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;

  UPDATE public.users    SET phone_number = r.new_phone WHERE id = p_user_id;
  UPDATE public.profiles SET phone_number = r.new_phone WHERE user_id = p_user_id;
  -- re-arm the EXISTING 24-hour new-device outflow restriction (rules.ts reads activation_kind = 'replacement' within 24 h of activated_at on the bound device)
  UPDATE public.devices SET activation_kind = 'replacement', activated_at = now() WHERE user_id = p_user_id AND is_bound;
  UPDATE public.phone_change_requests SET status = 'completed', completed_at = now(), confirmed_at = COALESCE(confirmed_at, now()) WHERE id = r.id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('phone_number_changed', p_user_id, p_user_id, 'user', jsonb_build_object('request_id', r.id, 'via', r.via, 'outflow_restriction_hours', 24, 'cooldown_hours', 24), now());
  RETURN jsonb_build_object('outcome', 'completed', 'phone', r.new_phone, 'old_phone', r.old_phone);
END;
$$;
REVOKE ALL ON FUNCTION public.complete_phone_change(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_phone_change(uuid, uuid) TO service_role;
