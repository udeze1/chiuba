-- Onboarding Stage F2: one canonical stored phone format (E.164 with the plus), enforced by the database.
-- Founder decision: Chiuba stores +2348012345678; Nigerian local input is converted by the application (backend/src/lib/phone.ts).
--
-- What this does (identity tables only; ledger, transactions, audit logs, event payloads and every other table are untouched):
--   1. records every phone value it is about to change in phone_canonicalization_log (old value kept, so the change is reversible and explainable),
--   2. refuses to run (RAISE) if converting any row would collide with another customer's number: accounts are NEVER merged by phone match,
--   3. converts the two legacy spellings (234XXXXXXXXXX and 0XXXXXXXXXX) to +234XXXXXXXXXX in users and profiles,
--   4. adds a CHECK so only canonical E.164 (or the deleted-account placeholder, or NULL) can be stored from now on. Together with the existing UNIQUE(phone_number)
--      this makes "one canonical number = one customer" a database guarantee, whatever code writes the row.
-- Dry-run 2026-11-07 on Chiuba-dev inside a rolled-back transaction: 30 rows in each table, 0 collisions, 0 rows left violating. Production does not exist yet; it is
-- built from the baseline that already contains this migration.

CREATE TABLE IF NOT EXISTS public.phone_canonicalization_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name  text NOT NULL CHECK (table_name IN ('users', 'profiles')),
  row_id      uuid NOT NULL,
  old_value   text NOT NULL,
  new_value   text NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.phone_canonicalization_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.phone_canonicalization_log FROM anon, authenticated;
COMMENT ON TABLE public.phone_canonicalization_log IS 'Old phone spellings replaced by the canonical E.164 migration (20261107100000). Evidence only; nothing reads it to decide anything.';

DO $$
DECLARE v_collisions integer;
BEGIN
  SELECT count(*) INTO v_collisions
  FROM public.users a
  JOIN public.users b ON b.id <> a.id
   AND b.phone_number = CASE WHEN a.phone_number ~ '^234[0-9]{10}$' THEN '+' || a.phone_number
                             WHEN a.phone_number ~ '^0[7-9][0-9]{9}$' THEN '+234' || substr(a.phone_number, 2) END;
  IF v_collisions > 0 THEN
    RAISE EXCEPTION 'canonical phone migration refused: % identity collision(s) in users need manual review (no automatic merge)', v_collisions;
  END IF;
  SELECT count(*) INTO v_collisions
  FROM public.profiles a
  JOIN public.profiles b ON b.user_id <> a.user_id
   AND b.phone_number = CASE WHEN a.phone_number ~ '^234[0-9]{10}$' THEN '+' || a.phone_number
                             WHEN a.phone_number ~ '^0[7-9][0-9]{9}$' THEN '+234' || substr(a.phone_number, 2) END;
  IF v_collisions > 0 THEN
    RAISE EXCEPTION 'canonical phone migration refused: % identity collision(s) in profiles need manual review (no automatic merge)', v_collisions;
  END IF;
END $$;

INSERT INTO public.phone_canonicalization_log (table_name, row_id, old_value, new_value)
SELECT 'users', id, phone_number,
       CASE WHEN phone_number ~ '^234[0-9]{10}$' THEN '+' || phone_number ELSE '+234' || substr(phone_number, 2) END
FROM public.users WHERE phone_number ~ '^234[0-9]{10}$' OR phone_number ~ '^0[7-9][0-9]{9}$';
INSERT INTO public.phone_canonicalization_log (table_name, row_id, old_value, new_value)
SELECT 'profiles', user_id, phone_number,
       CASE WHEN phone_number ~ '^234[0-9]{10}$' THEN '+' || phone_number ELSE '+234' || substr(phone_number, 2) END
FROM public.profiles WHERE phone_number ~ '^234[0-9]{10}$' OR phone_number ~ '^0[7-9][0-9]{9}$';

UPDATE public.users    SET phone_number = '+' || phone_number               WHERE phone_number ~ '^234[0-9]{10}$';
UPDATE public.users    SET phone_number = '+234' || substr(phone_number, 2) WHERE phone_number ~ '^0[7-9][0-9]{9}$';
UPDATE public.profiles SET phone_number = '+' || phone_number               WHERE phone_number ~ '^234[0-9]{10}$';
UPDATE public.profiles SET phone_number = '+234' || substr(phone_number, 2) WHERE phone_number ~ '^0[7-9][0-9]{9}$';

ALTER TABLE public.users    ADD CONSTRAINT users_phone_e164_check
  CHECK (phone_number IS NULL OR phone_number ~ '^\+[1-9][0-9]{7,14}$' OR phone_number ~ '^deleted-');
ALTER TABLE public.profiles ADD CONSTRAINT profiles_phone_e164_check
  CHECK (phone_number IS NULL OR phone_number ~ '^\+[1-9][0-9]{7,14}$' OR phone_number ~ '^deleted-');
