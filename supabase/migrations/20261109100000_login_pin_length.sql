-- Login PIN becomes 6 digits. Existing credentials are 4 digits and must keep working until the customer upgrades; nothing is reinterpreted or re-hashed.
-- pin_length records how long THIS customer's current Login PIN is (4 = legacy, 6 = current). The server only accepts a PIN of exactly that length for that account, and a new Login PIN
-- (create, change, reset, upgrade) must be 6 digits. pin_version and every lockout/session rule are unchanged.
-- STATUS: written for review; NOT applied to any database (founder instruction: no development-database migration without approval and verification).
-- ROLLBACK: supabase/proposed/20261109100000_login_pin_length.down.sql (only safe while no account has pin_length = 6; otherwise those customers would need a PIN reset).
BEGIN;
ALTER TABLE public.account_pins ADD COLUMN IF NOT EXISTS pin_length smallint NOT NULL DEFAULT 4 CHECK (pin_length IN (4, 6));
COMMIT;
