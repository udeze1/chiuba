-- Rollback for 20261107100000_canonical_phone_numbers.sql.
-- Drops the E.164 CHECK constraints. The converted phone values are NOT turned back automatically: phone_canonicalization_log holds every old value if a
-- specific row ever has to be restored by hand (and only with approval; the canonical form is the supported one).
ALTER TABLE public.users    DROP CONSTRAINT IF EXISTS users_phone_e164_check;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_phone_e164_check;
-- DROP TABLE public.phone_canonicalization_log;   -- only when the evidence is no longer needed
