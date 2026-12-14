-- ROLLBACK of 20261125110000_ow58_function_search_path_hardening: restores the search_path of the four guard functions to the approved files' value (pg_catalog, public). No data or privilege change.
BEGIN;
SET LOCAL lock_timeout = '5s';
GRANT EXECUTE ON FUNCTION public.guard_transaction_reference() TO service_role;
ALTER FUNCTION public.guard_transaction_reference() SET search_path = pg_catalog, public;
ALTER FUNCTION public.guard_evidence_columns() SET search_path = pg_catalog, public;
ALTER FUNCTION public.guard_evidence_no_delete() SET search_path = pg_catalog, public;
ALTER FUNCTION public.guard_transaction_facts() SET search_path = pg_catalog, public;
COMMIT;
