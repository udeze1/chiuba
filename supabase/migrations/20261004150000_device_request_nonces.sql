-- Replay protection for device-signed requests and device proofs.
--
-- Every device signature (money-route request signing, device bind/OTP proofs)
-- is made over a server-issued challenge whose nonce may be used ONCE. The
-- first use inserts the nonce here; a second use hits the primary key and is
-- rejected as a replay. The database is the referee, so concurrent identical
-- requests can't both pass.
--
-- Rows only matter until the challenge itself expires (120s, enforced by an
-- HMAC-authenticated expiry inside the challenge); older rows are safe to
-- delete and are pruned opportunistically by the backend.
--
-- user_id is informational (no FK): a proof can legitimately be consumed
-- before the account's users row exists (new signup).

BEGIN;

CREATE TABLE IF NOT EXISTS public.device_request_nonces (
  nonce      text        PRIMARY KEY,
  user_id    uuid,
  purpose    text        NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_device_request_nonces_expires_at
  ON public.device_request_nonces (expires_at);

ALTER TABLE public.device_request_nonces ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS backend_service_role ON public.device_request_nonces;
CREATE POLICY backend_service_role ON public.device_request_nonces
  FOR ALL TO service_role USING (true) WITH CHECK (true);

REVOKE ALL ON TABLE public.device_request_nonces FROM anon, authenticated;

COMMIT;
