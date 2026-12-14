-- Day 31: enforce the strict wildcard rule AT THE DATABASE BOUNDARY.
-- Invariant: in admin_roles.permissions the key "*" and the key "all", IF PRESENT, must hold a JSON Boolean (true or false). Either key may be absent; both may coexist (both Boolean). Nothing else about
-- the permission object is constrained, so every other (explicit) permission behaves exactly as before. A string "true"/"false", a number, JSON null, "", an array or an object is refused for either key,
-- whichever path writes it (API, RPC, script, SQL console, service role).
-- ORDER: apply this file BEFORE 20261121100000_wildcard_strict_boolean.sql. Its precondition below then also guarantees that migration cannot silently demote anyone (a role with a malformed wildcard
-- would count as an owner under the old rule and not under the new one). The two files are independent otherwise and either can be applied alone.
-- PRECONDITION: if ANY existing role already holds a malformed wildcard value, this migration REFUSES to run: it raises an exception naming every offending role id and changes nothing. It never converts a
-- value (a string "true" is NOT quietly turned into true: whether that role was ever meant to be a wildcard is a human decision).
-- NOT APPLIED to any database by this change. Rollback: 20261121090000_admin_roles_wildcard_boolean_constraint.down.sql (needs explicit acknowledgement; it removes the guard only, no data is touched).
BEGIN;

DO $pre$
DECLARE bad uuid[];
BEGIN
  SELECT array_agg(id ORDER BY id) INTO bad
  FROM public.admin_roles
  WHERE jsonb_typeof(permissions) = 'object'
    AND ((permissions ? '*' AND jsonb_typeof(permissions -> '*') <> 'boolean') OR (permissions ? 'all' AND jsonb_typeof(permissions -> 'all') <> 'boolean'));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Refusing to add admin_roles_wildcard_keys_boolean: % role(s) hold a non-Boolean "*" or "all" permission value. Offending role ids: %. Nothing was changed and no value was converted. Correct each role deliberately, then run this again.', cardinality(bad), bad
      USING ERRCODE = 'P0001';
  END IF;
END
$pre$;

ALTER TABLE public.admin_roles
  ADD CONSTRAINT admin_roles_wildcard_keys_boolean CHECK (
    jsonb_typeof(permissions) IS DISTINCT FROM 'object'
    OR (
      (NOT permissions ? '*'   OR jsonb_typeof(permissions -> '*')   = 'boolean')
      AND (NOT permissions ? 'all' OR jsonb_typeof(permissions -> 'all') = 'boolean')
    )
  );

COMMENT ON CONSTRAINT admin_roles_wildcard_keys_boolean ON public.admin_roles IS
  'Day 31: the wildcard keys "*" and "all" may only hold a JSON Boolean. Only Boolean true grants wildcard authority (public.is_wildcard_permissions / lib/security.ts grantsWildcard).';

COMMIT;
