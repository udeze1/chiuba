-- Roadmap continuation, Feature 2 of 9 — SR-09/SR-11/SR-12/SR-16 (device
-- management + new-device/new-location login). Same discovery as
-- identity_documents (20260822): `devices` and `public.sessions` already
-- existed live — pre-provisioned, named in CHIUBA_ARCHITECTURE.md's Layer 1
-- core systems list ("sessions, devices"), FK'd to users(id), RLS enabled
-- with self-insert/self-read + backend_service_role policies, 0 rows,
-- confirmed via a full repo grep to have zero application-code callers.
-- This closes the "no session/device revocation" carry-forward flagged in
-- the frozen Security Architecture (Layer 18) review — the bookkeeping side
-- of it, not full per-request session-kill enforcement in authMiddleware,
-- which is a separate, larger change tracked in docs/RECOMMENDATIONS.md.

ALTER TABLE devices ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE devices ALTER COLUMN device_fingerprint SET NOT NULL;

ALTER TABLE devices
  ADD CONSTRAINT devices_device_type_check
  CHECK (device_type IS NULL OR device_type IN ('ios', 'android'));

-- One row per (user, physical device) — a returning device on the same
-- fingerprint updates last_seen/trusted in place rather than growing an
-- unbounded history, matching device_tokens' existing per-token uniqueness.
ALTER TABLE devices
  ADD CONSTRAINT devices_user_fingerprint_unique
  UNIQUE (user_id, device_fingerprint);

ALTER TABLE public.sessions ALTER COLUMN user_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sessions_user_login_time
  ON public.sessions (user_id, login_time DESC);

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'device_registered';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'device_removed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'new_device_login';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'login_new_location';
