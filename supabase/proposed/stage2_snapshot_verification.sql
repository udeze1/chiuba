-- Stage 2 decision-snapshot verification (READ-ONLY). Run after the migration 20261101100000_decision_snapshots.sql on a database: every row must say PASS.
-- psql -At -f supabase/proposed/stage2_snapshot_verification.sql   (or: supabase db query --linked -f ...). It changes nothing.
WITH t(name) AS (VALUES ('decision_snapshots'), ('decision_snapshot_candidates'), ('decision_snapshot_links'), ('decision_snapshot_failures'))
SELECT 'table exists: ' || t.name AS check_name, CASE WHEN to_regclass('public.' || t.name) IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result, '' AS detail FROM t
UNION ALL
SELECT 'immutability triggers ALWAYS (row + truncate): ' || t.name, CASE WHEN (SELECT count(*) FROM pg_trigger g WHERE g.tgrelid = to_regclass('public.' || t.name) AND NOT g.tgisinternal AND g.tgenabled = 'A') = 2 THEN 'PASS' ELSE 'FAIL' END, ''
  FROM t
UNION ALL
SELECT 'RLS enabled: ' || t.name, CASE WHEN coalesce((SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = to_regclass('public.' || t.name)), false) THEN 'PASS' ELSE 'FAIL' END, '' FROM t
UNION ALL
SELECT 'API roles hold no privilege: ' || t.name, CASE WHEN NOT (has_table_privilege('anon', to_regclass('public.' || t.name), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('authenticated', to_regclass('public.' || t.name), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')) THEN 'PASS' ELSE 'FAIL' END, '' FROM t
UNION ALL
SELECT 'backend role can only SELECT: ' || t.name, CASE WHEN has_table_privilege('service_role', to_regclass('public.' || t.name), 'SELECT') AND NOT has_table_privilege('service_role', to_regclass('public.' || t.name), 'INSERT,UPDATE,DELETE,TRUNCATE') THEN 'PASS' ELSE 'FAIL' END, '' FROM t
UNION ALL
SELECT 'function hardened (definer, fixed search_path, owner postgres, API roles cannot execute): ' || f.proname,
       CASE WHEN f.prosecdef AND coalesce(array_to_string(f.proconfig, ','), '') LIKE 'search_path=pg_catalog, public%' AND pg_get_userbyid(f.proowner) = 'postgres'
             AND NOT has_function_privilege('anon', f.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', f.oid, 'EXECUTE') THEN 'PASS' ELSE 'FAIL' END, ''
  FROM pg_proc f WHERE f.pronamespace = 'public'::regnamespace AND f.proname IN ('record_decision_snapshot', 'link_decision_snapshots', 'decision_payout_ranking_inputs', 'capture_trust_change_snapshot', 'report_decision_snapshot_gaps', 'reconcile_trust_snapshot_gap')
UNION ALL
SELECT 'all six functions present', CASE WHEN (SELECT count(*) FROM pg_proc f WHERE f.pronamespace = 'public'::regnamespace AND f.proname IN ('record_decision_snapshot', 'link_decision_snapshots', 'decision_payout_ranking_inputs', 'capture_trust_change_snapshot', 'report_decision_snapshot_gaps', 'reconcile_trust_snapshot_gap')) = 6 THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL
SELECT 'Trust capture trigger installed and enabled', CASE WHEN EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgname = 'trg_trust_engine_decision_snapshot' AND NOT g.tgisinternal AND g.tgenabled <> 'D') THEN 'PASS' ELSE 'FAIL' END, ''
UNION ALL
SELECT 'no recorded capture failures', CASE WHEN to_regclass('public.decision_snapshot_failures') IS NOT NULL AND (SELECT count(*) FROM public.decision_snapshot_failures) = 0 THEN 'PASS' ELSE 'FAIL' END, coalesce((SELECT count(*)::text || ' failure(s)' FROM public.decision_snapshot_failures), 'table missing')
ORDER BY 1;
