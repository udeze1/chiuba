-- Rollback for the PROPOSED 20261031120000_restrict_function_execute.sql: restores every function's previous grants and search_path EXACTLY from
-- ops_function_acl_snapshot (written by that migration), and the previous default privileges. The snapshot table is kept as evidence of what changed.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $do$
DECLARE
  r record;
  a record;
BEGIN
  FOR r IN SELECT function_sig, old_acl, old_config, secdef FROM public.ops_function_acl_snapshot
            WHERE migration = '20261031120000_restrict_function_execute' LOOP
    CONTINUE WHEN to_regprocedure(r.function_sig) IS NULL;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', r.function_sig);
    IF r.old_acl IS NULL THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC', r.function_sig);                           -- NULL meant the defaults: EXECUTE for PUBLIC and the owner
    ELSE
      FOR a IN SELECT x.grantee, x.privilege_type FROM aclexplode(r.old_acl::aclitem[]) x LOOP
        EXECUTE format('GRANT %s ON FUNCTION %s TO %s', a.privilege_type, r.function_sig, CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END);
      END LOOP;
    END IF;
    IF r.old_config IS NULL OR NOT (array_to_string(r.old_config, ',') ~ 'search_path') THEN
      EXECUTE format('ALTER FUNCTION %s RESET search_path', r.function_sig);
    END IF;
  END LOOP;
END
$do$;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC, anon, authenticated;

COMMIT;
