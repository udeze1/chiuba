-- Layer 18 Security Architecture Verification — second live RLS finding,
-- same class as users (20260723_users_rls_enable.sql).
--
-- identity_verification (user_id, phone/bvn/nin/selfie/address verified
-- flags, liveness_score, verification_status/level, provider details) had
-- RLS disabled (relrowsecurity=false) despite two already-correct dormant
-- policies:
--   backend_service_role (ALL, service_role, true)
--   kyc_self_read         (SELECT, auth.uid() = user_id)
-- Same fix: enable enforcement, policies already correct and untouched.

ALTER TABLE identity_verification ENABLE ROW LEVEL SECURITY;
