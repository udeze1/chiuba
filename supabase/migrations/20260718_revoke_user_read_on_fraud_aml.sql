-- Revoke user-facing SELECT access to fraud/AML detection tables
--
-- risk_signals, risk_profiles, fraud_flags, and aml_cases each carry a
-- "Users can view own X" policy (auth.uid() = user_id) that lets an
-- authenticated user read their own fraud-detection records directly via
-- the Supabase client — completely bypassing the backend API.
--
-- This is a real AML "tipping-off" risk, not a style preference: if a user
-- has an open aml_cases row (possibly pending an STR filing to the
-- regulator) or a fraud_flags row for e.g. "structuring" (transactions kept
-- just under the CBN ₦50k reporting threshold), letting them read that row
-- directly warns them they're under investigation — before compliance has
-- reviewed or reported anything. Many AML regimes treat tipping off a
-- subject as its own offense, separate from the underlying suspicious
-- activity. It also leaks detection methodology (exact signal_type/
-- flag_type strings, severity scoring) to the person being watched,
-- letting sophisticated actors calibrate around it.
--
-- No legitimate feature depends on this: the frontend never talks to
-- Supabase directly (grep confirms zero @supabase/supabase-js usage in
-- src/) — everything goes through the Express backend, which already uses
-- the service_role key and bypasses RLS entirely. str_reports, audit_logs,
-- consent_records, compliance_tracking, and data_retention_policies never
-- had a user-facing SELECT policy in the first place — this migration just
-- brings these four tables in line with that same, correct pattern.

DROP POLICY IF EXISTS "Users can view own risk signals" ON risk_signals;
DROP POLICY IF EXISTS "Users can view own risk profile" ON risk_profiles;
DROP POLICY IF EXISTS "Users can view own fraud flags" ON fraud_flags;
DROP POLICY IF EXISTS "Users can view own AML cases" ON aml_cases;
