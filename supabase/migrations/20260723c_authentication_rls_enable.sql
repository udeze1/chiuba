-- Layer 18 Security Architecture Verification — third live RLS finding, same
-- class as users and identity_verification (20260723/20260723b).
--
-- public.authentication (282 rows, one per user, created alongside users)
-- had RLS disabled. password_hash is currently always NULL for every real
-- row (actual password auth is handled by Supabase Auth/GoTrue separately,
-- confirmed live — this table is not the real credential store), but
-- otp_enabled is genuinely populated (true for all 282 rows) and
-- recovery_email/recovery_phone are real, live-writable columns — this is
-- not dead schema. Already-correct dormant policies existed:
--   backend_service_role (ALL, service_role, true)
--   auth_self_read         (SELECT, auth.uid() = user_id)
--   auth_self_update       (UPDATE, auth.uid() = user_id)
-- Same fix: enable enforcement only.

ALTER TABLE authentication ENABLE ROW LEVEL SECURITY;
