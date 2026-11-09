-- Transaction PIN and per-transaction authorisation. STATUS: written for review; NOT applied to any database.
--
-- Two independent credentials. account_pins stays the LOGIN credential. This file adds:
--   account_transaction_pins     the 4-digit TRANSACTION PIN verifier (own verifier, own pin_version; hashed with a different domain so identical digits never give related hashes)
--   transaction_biometric_keys   public keys of biometric-gated signing keys held in a phone's secure hardware (the private key never leaves the phone); one active key per (user, device)
--   transaction_authorisations   one row per payment authorisation: bound to user, session, device, purpose and a hash of the exact payment (amount, payee, idempotency key); short-lived;
--                                single use. The backend consumes it before a money route runs.
--   consume / mark / invalidate / register / revoke functions: the ONLY ways to change them (service role only).
-- It also lets the existing recovery framework carry a 'forgot_transaction_pin' case (same two-person-capable review, one approver by default).
-- Nothing here touches ledger, balance, transaction, account, group or identity tables, and no PIN, signature or payment detail is stored in readable form.
-- ROLLBACK: supabase/proposed/20261109110000_transaction_authorisation.down.sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.account_transaction_pins (
  user_id        uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  verifier       text NOT NULL CHECK (verifier ~ '^scrypt\$[0-9]+\$[0-9]+\$[0-9]+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$'),
  pepper_version smallint NOT NULL CHECK (pepper_version > 0),
  pin_version    integer  NOT NULL DEFAULT 1 CHECK (pin_version > 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.transaction_biometric_keys (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_id   uuid NOT NULL,
  public_key  text NOT NULL CHECK (length(public_key) BETWEEN 80 AND 400),          -- base64 SubjectPublicKeyInfo of a P-256 key
  platform    text NOT NULL CHECK (platform IN ('ios', 'android')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz,
  revoked_reason text
);
CREATE UNIQUE INDEX IF NOT EXISTS transaction_biometric_one_active ON public.transaction_biometric_keys (user_id, device_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.transaction_authorisations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  session_id       uuid NOT NULL,
  device_id        uuid NOT NULL,
  purpose          text NOT NULL CHECK (purpose IN ('transfer', 'withdraw', 'airtime', 'data', 'bill', 'airtime_schedule')),
  payload_hash     text NOT NULL CHECK (length(payload_hash) = 64),               -- sha256 of {purpose, amount, payee fields, idempotency key, user, session, device}
  idempotency_key  text NOT NULL,
  challenge        text NOT NULL,
  status           text NOT NULL DEFAULT 'challenge' CHECK (status IN ('challenge', 'authorised', 'consumed', 'expired')),
  method           text CHECK (method IN ('pin', 'biometric')),
  tx_pin_version   integer,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  authorised_at    timestamptz,
  consumed_at      timestamptz
);
CREATE INDEX IF NOT EXISTS transaction_authorisations_user_idx ON public.transaction_authorisations (user_id, status);
ALTER TABLE public.account_transaction_pins    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_biometric_keys  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_authorisations  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_transaction_pins, public.transaction_biometric_keys, public.transaction_authorisations FROM PUBLIC, anon, authenticated;

-- A customer starts an authorisation: the backend has already computed the payment hash. Any earlier unfinished authorisation for the same user and idempotency key is expired first.
CREATE OR REPLACE FUNCTION public.begin_transaction_authorisation(p_user_id uuid, p_session_id uuid, p_device_id uuid, p_purpose text, p_payload_hash text, p_idempotency_key text, p_challenge text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v_id uuid; v_exp timestamptz := now() + interval '120 seconds';
BEGIN
  UPDATE public.transaction_authorisations SET status = 'expired' WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key AND status IN ('challenge', 'authorised');
  INSERT INTO public.transaction_authorisations (user_id, session_id, device_id, purpose, payload_hash, idempotency_key, challenge, expires_at)
  VALUES (p_user_id, p_session_id, p_device_id, p_purpose, p_payload_hash, p_idempotency_key, p_challenge, v_exp) RETURNING id INTO v_id;
  RETURN jsonb_build_object('outcome', 'started', 'id', v_id, 'expires_at', v_exp);
END;
$$;

-- The backend proved the PIN or the biometric signature: only a live 'challenge' row of the same user/session/device can become 'authorised'.
CREATE OR REPLACE FUNCTION public.mark_transaction_authorised(p_auth_id uuid, p_user_id uuid, p_session_id uuid, p_device_id uuid, p_method text, p_tx_pin_version integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.transaction_authorisations%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.transaction_authorisations WHERE id = p_auth_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.session_id <> p_session_id OR r.device_id <> p_device_id THEN RETURN jsonb_build_object('outcome', 'wrong_context'); END IF;
  IF r.status <> 'challenge' THEN RETURN jsonb_build_object('outcome', 'not_pending', 'status', r.status); END IF;
  IF r.expires_at < now() THEN UPDATE public.transaction_authorisations SET status = 'expired' WHERE id = r.id; RETURN jsonb_build_object('outcome', 'expired'); END IF;
  UPDATE public.transaction_authorisations SET status = 'authorised', method = p_method, tx_pin_version = p_tx_pin_version, authorised_at = now(), expires_at = now() + interval '120 seconds' WHERE id = r.id;
  RETURN jsonb_build_object('outcome', 'authorised', 'expires_at', now() + interval '120 seconds');
END;
$$;

-- A money route consumes the authorisation. Atomic under the row lock: exactly one caller can consume it. A repeat of the SAME request (same payment hash, same idempotency key) within
-- 10 minutes of consumption is accepted again so a network retry reaches the route's own idempotency replay; anything else is refused. The caller sends the hash it computed from the
-- request it is actually about to process, so a changed amount, recipient or key can never match.
CREATE OR REPLACE FUNCTION public.consume_transaction_authorisation(p_auth_id uuid, p_user_id uuid, p_session_id uuid, p_device_id uuid, p_payload_hash text, p_idempotency_key text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.transaction_authorisations%ROWTYPE; v_tx_pin integer;
BEGIN
  SELECT * INTO r FROM public.transaction_authorisations WHERE id = p_auth_id FOR UPDATE;
  IF NOT FOUND OR r.user_id <> p_user_id THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF r.session_id <> p_session_id OR r.device_id <> p_device_id THEN RETURN jsonb_build_object('outcome', 'wrong_context'); END IF;
  IF r.payload_hash <> p_payload_hash OR r.idempotency_key <> p_idempotency_key THEN RETURN jsonb_build_object('outcome', 'mismatch'); END IF;
  IF r.status = 'consumed' THEN
    IF r.consumed_at > now() - interval '10 minutes' THEN RETURN jsonb_build_object('outcome', 'replay_of_same_request'); END IF;
    RETURN jsonb_build_object('outcome', 'already_consumed');
  END IF;
  IF r.status <> 'authorised' THEN RETURN jsonb_build_object('outcome', 'not_authorised', 'status', r.status); END IF;
  IF r.expires_at < now() THEN UPDATE public.transaction_authorisations SET status = 'expired' WHERE id = r.id; RETURN jsonb_build_object('outcome', 'expired'); END IF;
  -- the Transaction PIN may have been changed or reset since: a PIN authorisation made under an older version is void
  IF r.method = 'pin' THEN
    SELECT pin_version INTO v_tx_pin FROM public.account_transaction_pins WHERE user_id = r.user_id;
    IF v_tx_pin IS NULL OR v_tx_pin <> r.tx_pin_version THEN UPDATE public.transaction_authorisations SET status = 'expired' WHERE id = r.id; RETURN jsonb_build_object('outcome', 'credential_changed'); END IF;
  END IF;
  UPDATE public.transaction_authorisations SET status = 'consumed', consumed_at = now() WHERE id = r.id;
  RETURN jsonb_build_object('outcome', 'consumed', 'method', r.method);
END;
$$;

-- After a credential or recovery change, or a device change: nothing already authorised may be used.
CREATE OR REPLACE FUNCTION public.invalidate_transaction_authorisations(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE n integer;
BEGIN
  UPDATE public.transaction_authorisations SET status = 'expired' WHERE user_id = p_user_id AND status IN ('challenge', 'authorised');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_transaction_biometric_key(p_user_id uuid, p_device_id uuid, p_public_key text, p_platform text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v_id uuid;
BEGIN
  UPDATE public.transaction_biometric_keys SET revoked_at = now(), revoked_reason = 'replaced_by_new_registration' WHERE user_id = p_user_id AND device_id = p_device_id AND revoked_at IS NULL;
  INSERT INTO public.transaction_biometric_keys (user_id, device_id, public_key, platform) VALUES (p_user_id, p_device_id, p_public_key, p_platform) RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at) VALUES ('transaction_biometric_enabled', p_user_id, v_id, 'transaction_biometric_key', jsonb_build_object('platform', p_platform), now());
  RETURN jsonb_build_object('outcome', 'registered', 'id', v_id);
END;
$$;

-- Revoke the biometric key(s): p_device_id NULL = every device of this user, p_except_device_id keeps one (used when a device is replaced).
CREATE OR REPLACE FUNCTION public.revoke_transaction_biometric_keys(p_user_id uuid, p_device_id uuid, p_except_device_id uuid, p_reason text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE n integer;
BEGIN
  UPDATE public.transaction_biometric_keys SET revoked_at = now(), revoked_reason = p_reason
   WHERE user_id = p_user_id AND revoked_at IS NULL AND (p_device_id IS NULL OR device_id = p_device_id) AND (p_except_device_id IS NULL OR device_id <> p_except_device_id);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at) VALUES ('transaction_biometric_revoked', p_user_id, p_user_id, 'user', jsonb_build_object('count', n, 'reason', p_reason), now()); END IF;
  RETURN n;
END;
$$;

-- The recovery framework may now carry a Transaction PIN reset (one approver; the same safeguards as a forgotten Login PIN).
ALTER TABLE public.account_recovery_cases DROP CONSTRAINT IF EXISTS account_recovery_cases_kind_check;
ALTER TABLE public.account_recovery_cases ADD CONSTRAINT account_recovery_cases_kind_check CHECK (kind IN ('forgot_pin', 'lost_number', 'forgot_transaction_pin'));
CREATE OR REPLACE FUNCTION public.open_account_recovery_case(p_user_id uuid, p_kind text, p_session_id uuid, p_device_id uuid, p_established boolean, p_admin uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.account_recovery_cases%ROWTYPE; v_new uuid;
BEGIN
  IF p_kind NOT IN ('forgot_pin', 'lost_number', 'forgot_transaction_pin') THEN RETURN jsonb_build_object('outcome', 'invalid_kind'); END IF;
  UPDATE public.account_recovery_cases SET status = 'expired' WHERE user_id = p_user_id AND kind = p_kind AND status = 'pending' AND expires_at < now();
  UPDATE public.account_recovery_cases SET status = 'expired' WHERE user_id = p_user_id AND kind = p_kind AND status = 'approved' AND approval_valid_until < now();
  SELECT * INTO r FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = p_kind AND status IN ('pending', 'approved');
  IF FOUND THEN RETURN jsonb_build_object('outcome', 'existing', 'case_id', r.id, 'status', r.status); END IF;
  IF EXISTS (SELECT 1 FROM public.account_recovery_cases WHERE user_id = p_user_id AND kind = p_kind AND status = 'rejected' AND decided_at > now() - interval '24 hours') THEN
    RETURN jsonb_build_object('outcome', 'recently_rejected');
  END IF;
  INSERT INTO public.account_recovery_cases (user_id, kind, opened_by_admin, session_id, device_id, device_established_in_session, required_approvals, expires_at, phone_at_open)
  VALUES (p_user_id, p_kind, p_admin, p_session_id, p_device_id, COALESCE(p_established, false), CASE WHEN p_kind = 'lost_number' THEN 2 ELSE 1 END, now() + interval '7 days',
          (SELECT phone_number FROM public.users WHERE id = p_user_id))
  RETURNING id INTO v_new;
  INSERT INTO public.audit_logs (action, user_id, entity_id, entity_type, metadata, created_at)
  VALUES ('account_recovery_opened', p_user_id, v_new, 'account_recovery_case', jsonb_build_object('kind', p_kind, 'by_admin', p_admin, 'device_established_in_session', COALESCE(p_established, false)), now());
  RETURN jsonb_build_object('outcome', 'opened', 'case_id', v_new, 'status', 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.begin_transaction_authorisation(uuid, uuid, uuid, text, text, text, text), public.mark_transaction_authorised(uuid, uuid, uuid, uuid, text, integer),
  public.consume_transaction_authorisation(uuid, uuid, uuid, uuid, text, text), public.invalidate_transaction_authorisations(uuid), public.register_transaction_biometric_key(uuid, uuid, text, text),
  public.revoke_transaction_biometric_keys(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_transaction_authorisation(uuid, uuid, uuid, text, text, text, text), public.mark_transaction_authorised(uuid, uuid, uuid, uuid, text, integer),
  public.consume_transaction_authorisation(uuid, uuid, uuid, uuid, text, text), public.invalidate_transaction_authorisations(uuid), public.register_transaction_biometric_key(uuid, uuid, text, text),
  public.revoke_transaction_biometric_keys(uuid, uuid, uuid, text) TO service_role;

COMMIT;
