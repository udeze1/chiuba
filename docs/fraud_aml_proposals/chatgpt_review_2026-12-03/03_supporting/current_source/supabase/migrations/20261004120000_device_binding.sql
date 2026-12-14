-- CBN device binding (instant-payment guidelines): one bound mobile device per
-- user at a time, and a ₦20,000 cumulative external-outflow cap for the first
-- 24 hours after a *replacement* activation. Purely additive on top of the
-- existing `devices` / `sessions` tables (20260823_devices_sessions_hardening.sql).
--
-- Identity model: devices.device_fingerprint = SHA-256 of the device's public
-- key (P-256, generated on the phone, private half never leaves it). No IMEI,
-- MAC or any hardware identifier is stored. `public_key` is the raw
-- uncompressed point (130 hex chars).
--
-- Rows created by the older /login tracking path (arbitrary fingerprint, no key)
-- keep is_bound=false / activated_at IS NULL and are ignored by binding logic.

BEGIN;

ALTER TABLE public.devices
  ADD COLUMN IF NOT EXISTS public_key      text,
  ADD COLUMN IF NOT EXISTS is_bound        boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS activated_at    timestamptz,
  ADD COLUMN IF NOT EXISTS activation_kind text,
  ADD COLUMN IF NOT EXISTS unbound_at      timestamptz;

ALTER TABLE public.devices
  ADD CONSTRAINT devices_activation_kind_check
    CHECK (activation_kind IS NULL OR activation_kind IN ('first', 'replacement')),
  ADD CONSTRAINT devices_bound_requires_activation_check
    CHECK (NOT is_bound OR (activated_at IS NOT NULL AND public_key IS NOT NULL AND activation_kind IS NOT NULL));

-- At most one bound device per user — the database is the referee for the
-- one-device-at-a-time rule, whatever the application does.
CREATE UNIQUE INDEX IF NOT EXISTS devices_one_bound_per_user
  ON public.devices (user_id) WHERE is_bound;

-- The pre-existing self-insert policy would let a client holding only their own
-- JWT insert a row claiming to be a bound device. Binding state may be written
-- by the backend (service role) only.
ALTER POLICY devices_self_insert ON public.devices
  WITH CHECK (
    auth.uid() = user_id
    AND NOT is_bound
    AND public_key IS NULL
    AND activated_at IS NULL
    AND activation_kind IS NULL
    AND unbound_at IS NULL
  );

-- Atomic activation. Serialised per user by locking the user's row. Returns:
--   outcome: 'unchanged' | 'bound_first' | 'replaced' | 'verification_required' | 'user_not_found'
-- 'verification_required' = a different device than the bound one, and the
-- caller did not pass p_allow_replacement (i.e. no fresh OTP was verified).
CREATE OR REPLACE FUNCTION public.activate_user_device(
  p_user_id           uuid,
  p_fingerprint       text,
  p_public_key        text,
  p_device_type       text,
  p_os_version        text,
  p_session_id        uuid,
  p_session_expires   timestamptz,
  p_ip                text,
  p_location          text,
  p_allow_replacement boolean
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_bound      public.devices%ROWTYPE;
  v_existing   public.devices%ROWTYPE;
  v_ever       boolean;
  v_kind       text;
  v_outcome    text;
  v_device_id  uuid;
  v_previous   uuid;
  v_activated  timestamptz;
BEGIN
  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'user_not_found');
  END IF;

  SELECT * INTO v_bound    FROM public.devices WHERE user_id = p_user_id AND is_bound;
  SELECT * INTO v_existing FROM public.devices WHERE user_id = p_user_id AND device_fingerprint = p_fingerprint;

  IF v_bound.device_id IS NOT NULL AND v_bound.device_fingerprint = p_fingerprint THEN
    UPDATE public.devices SET last_seen = now() WHERE device_id = v_bound.device_id;
    v_device_id := v_bound.device_id;
    v_kind      := v_bound.activation_kind;
    v_activated := v_bound.activated_at;
    v_outcome   := 'unchanged';
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM public.devices WHERE user_id = p_user_id AND activated_at IS NOT NULL
    ) INTO v_ever;

    IF NOT v_ever THEN
      v_kind := 'first';
      v_outcome := 'bound_first';
    ELSE
      IF NOT p_allow_replacement THEN
        RETURN jsonb_build_object('outcome', 'verification_required');
      END IF;
      v_kind := 'replacement';
      v_outcome := 'replaced';
    END IF;

    IF v_bound.device_id IS NOT NULL THEN
      UPDATE public.devices SET is_bound = false, unbound_at = now() WHERE device_id = v_bound.device_id;
      v_previous := v_bound.device_id;
    END IF;

    v_activated := now();
    IF v_existing.device_id IS NOT NULL THEN
      UPDATE public.devices
         SET public_key = p_public_key, is_bound = true, activated_at = v_activated,
             activation_kind = v_kind, unbound_at = NULL, last_seen = now(), trusted = true,
             device_type = COALESCE(p_device_type, device_type),
             os_version  = COALESCE(p_os_version, os_version)
       WHERE device_id = v_existing.device_id
      RETURNING device_id INTO v_device_id;
    ELSE
      INSERT INTO public.devices
        (user_id, device_fingerprint, public_key, device_type, os_version, trusted,
         is_bound, activated_at, activation_kind)
      VALUES
        (p_user_id, p_fingerprint, p_public_key, p_device_type, p_os_version, true,
         true, v_activated, v_kind)
      RETURNING device_id INTO v_device_id;
    END IF;

    -- One device at a time: on a REPLACEMENT, every other tracked session of this
    -- user ends now — except the session being activated right now (it may
    -- already have a row from login tracking, and must survive).
    IF v_kind = 'replacement' THEN
      UPDATE public.sessions
         SET is_active = false
       WHERE user_id = p_user_id AND is_active
         AND device_id IS DISTINCT FROM v_device_id
         AND session_id IS DISTINCT FROM p_session_id;
    END IF;
  END IF;

  IF p_session_id IS NOT NULL THEN
    INSERT INTO public.sessions (session_id, user_id, device_id, ip_address, location, expiry_time, is_active)
    VALUES (p_session_id, p_user_id, v_device_id, p_ip, p_location, p_session_expires, true)
    ON CONFLICT (session_id) DO UPDATE
       SET device_id = EXCLUDED.device_id
     WHERE public.sessions.user_id = EXCLUDED.user_id AND public.sessions.is_active;
  END IF;

  RETURN jsonb_build_object(
    'outcome',            v_outcome,
    'device_id',          v_device_id,
    'activation_kind',    v_kind,
    'activated_at',       v_activated,
    'previous_device_id', v_previous
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_user_device(uuid, text, text, text, text, uuid, timestamptz, text, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_user_device(uuid, text, text, text, text, uuid, timestamptz, text, text, boolean)
  TO service_role;

-- rule_execution_log.rule_id is a FK to rule_definitions; without a row here,
-- a blocked attempt would still be blocked but its log write would fail.
INSERT INTO public.rule_definitions
  (id, event_type, outcome_status, scope, priority, risk_severity, signal_core, signal_value, description, is_active, version)
VALUES
  ('b1c2d3e4-0021-0000-0000-000000000021', 'transfer_completed', 'failed', 'all', 3, 'high', 'compliance_gate', 0,
   'CBN new-device rule — cumulative external outflow (withdrawal/airtime/data/bill) capped at ₦20,000 for 24 hours after a replacement device activation; internal CHiUBA movements and group contributions are exempt', true, 1)
ON CONFLICT (id) DO NOTHING;

COMMIT;
