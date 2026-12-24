-- Two-PIN Security, final amendment (2026-11-09): the first Transaction PIN is created WITHOUT asking for the Login PIN again, yet it still may not equal or sit inside the Login PIN.
-- The stored Login PIN is a slow one-way hash and cannot be searched, so at the moment the Login PIN is checked for a session the server also stores, on THAT session's proof row only, keyed hashes
-- (HMAC with the server-side PIN pepper, salted with session and customer id) of the Login PIN's contiguous 4-digit portions (see backend/src/lib/loginPinGuard.ts). They expire after 30 minutes in
-- code, are deleted when the Transaction PIN is created, are meaningless without the pepper (never stored in the database), and are never the PIN itself.
-- Additive: one nullable column on an operational table (auth_session_proofs: per-session proof of phone code and PIN). No financial, identity or ledger table is touched. Until this is applied the code
-- behaves safely: first Transaction PIN creation asks the app to run the normal Login PIN check instead of proceeding (fail closed).
-- ROLLBACK: supabase/proposed/20261109130000_login_pin_guard.down.sql
BEGIN;
ALTER TABLE public.auth_session_proofs ADD COLUMN IF NOT EXISTS login_pin_guard jsonb;
COMMENT ON COLUMN public.auth_session_proofs.login_pin_guard IS 'Keyed, session-bound fingerprint of the Login PIN''s 4-digit portions, used only to keep the Transaction PIN different from it. Not the PIN. Expires in code after 30 minutes.';
COMMIT;
