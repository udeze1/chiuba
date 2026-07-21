-- Layer 18 Security Architecture Verification — critical live finding.
--
-- public.users (282 real rows: id, phone_number, email, status,
-- identity_state, created_at, last_login_at, deleted_at) had RLS entirely
-- DISABLED (relrowsecurity=false), confirmed live via pg_class, despite
-- already having 3 correctly-written policies sitting dormant:
--   backend_service_role (ALL, service_role, true)
--   users_self_read       (SELECT, auth.uid() = id)
--   users_self_update     (UPDATE, auth.uid() = id)
-- With RLS off, Postgres ignores every policy on the table and falls back to
-- plain GRANT-based access — meaning any anon/authenticated PostgREST caller
-- (Supabase's REST API is exposed regardless of whether this app's own
-- mobile client happens to use it directly) could read or write every real
-- user's email/phone/identity_state. Same class of hole as the accounts-table
-- RLS gap found and fixed in the Wallet & Ledger pass. The three policies
-- above are already correct and were left untouched — only RLS enforcement
-- itself was missing.

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
