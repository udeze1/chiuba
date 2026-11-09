-- Rollback of 20261109130000_login_pin_guard.sql: drops the per-session Login PIN portion fingerprints. Safe at any time (they are re-created at the next Login PIN check);
-- until the column exists again, creating a first Transaction PIN asks for the normal Login PIN check first (fail closed).
BEGIN;
ALTER TABLE public.auth_session_proofs DROP COLUMN IF EXISTS login_pin_guard;
COMMIT;
