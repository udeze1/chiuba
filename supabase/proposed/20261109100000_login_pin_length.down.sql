-- Rollback of 20261109100000_login_pin_length.sql. Only safe while NO account has pin_length = 6 (those customers would have a PIN the old code cannot verify; they would need a PIN reset first).
BEGIN;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.account_pins WHERE pin_length = 6) THEN RAISE EXCEPTION 'accounts with 6-digit Login PINs exist; refusing to drop pin_length'; END IF; END $$;
ALTER TABLE public.account_pins DROP COLUMN IF EXISTS pin_length;
COMMIT;
