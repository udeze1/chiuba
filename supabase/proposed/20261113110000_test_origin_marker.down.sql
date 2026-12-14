-- Rollback for the PROPOSED test-origin marker (never applied outside the local disposable database).
-- WARNING: dropping the columns discards the markers themselves. Export first if any account was marked:
--   COPY (SELECT user_id FROM public.profiles WHERE is_test_origin) TO STDOUT;
-- The metric functions are restored to the pure name-prefix filter; with no marked accounts nothing changes in their output.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $do$
DECLARE r record; v_old text; v_new text;
BEGIN
  FOR r IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.prosrc LIKE '%(full_name ILIKE ''ZZ_TEST%'' OR is_test_origin)%' LOOP
    v_old := pg_get_functiondef(r.oid);
    v_new := replace(v_old, $a$(full_name ILIKE 'ZZ_TEST%' OR is_test_origin)$a$, $b$full_name ILIKE 'ZZ_TEST%'$b$);
    IF v_new <> v_old THEN EXECUTE v_new; END IF;
  END LOOP;
END $do$;
DROP FUNCTION IF EXISTS public.test_origin_summary();
DROP FUNCTION IF EXISTS public.mark_account_test_origin(uuid, text);
DROP TRIGGER IF EXISTS trg_transaction_test_origin ON public.transactions;
DROP TRIGGER IF EXISTS trg_profile_test_origin ON public.profiles;
DROP FUNCTION IF EXISTS public.guard_transaction_test_origin();
DROP FUNCTION IF EXISTS public.guard_profile_test_origin();
ALTER TABLE public.transactions DROP COLUMN IF EXISTS is_test_origin;
ALTER TABLE public.profiles DROP COLUMN IF EXISTS is_test_origin;
DROP FUNCTION IF EXISTS public.test_origin_allowed();
DROP TRIGGER IF EXISTS trg_test_origin_policy_no_truncate ON public.test_origin_policy;
DROP TRIGGER IF EXISTS trg_test_origin_policy_no_delete ON public.test_origin_policy;
DROP TRIGGER IF EXISTS trg_test_origin_policy_update ON public.test_origin_policy;
DROP TABLE IF EXISTS public.test_origin_policy;
DROP FUNCTION IF EXISTS public.guard_test_origin_policy();
COMMIT;
