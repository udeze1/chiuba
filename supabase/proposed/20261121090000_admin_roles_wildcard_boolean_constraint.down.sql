-- Rollback of 20261121090000_admin_roles_wildcard_boolean_constraint.sql. NOT APPLIED anywhere by Day 31.
-- WARNING: this removes the database guard, so a role can again be stored with a non-Boolean wildcard value ("*": "true", "*": "false", 1, null, ...). The wildcard INTERPRETATION is not changed by this file
-- (that is 20261121100000_wildcard_strict_boolean.sql and lib/security.ts): such a value would simply be inert under the strict rule, but under the OLD rule (if that migration is also rolled back) a key
-- merely EXISTING counts as an owner. If both are being rolled back, run 20261121100000_wildcard_strict_boolean.down.sql FIRST, then this file.
-- It changes no role, administrator or founder-seat data and converts no value. It is refused unless the operator acknowledges, in the same session, that the guard is being removed:
--   PGOPTIONS="-c chiuba.acknowledge_weaker_wildcard_rollback=yes"   (same acknowledgement as the function rollback).
BEGIN;
DO $ack$ BEGIN
  IF COALESCE(current_setting('chiuba.acknowledge_weaker_wildcard_rollback', true), '') <> 'yes' THEN
    RAISE EXCEPTION 'Refusing to remove admin_roles_wildcard_keys_boolean without chiuba.acknowledge_weaker_wildcard_rollback=yes (see the header of this file).' USING ERRCODE = 'P0001';
  END IF;
  RAISE WARNING 'Removing the database guard on wildcard values: non-Boolean "*"/"all" values can be stored again. No data is changed.';
END $ack$;
ALTER TABLE public.admin_roles DROP CONSTRAINT IF EXISTS admin_roles_wildcard_keys_boolean;
COMMIT;
