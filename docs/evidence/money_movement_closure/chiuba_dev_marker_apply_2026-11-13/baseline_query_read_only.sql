-- READ ONLY baseline of Chiuba-dev for D-MF-25 (before/after comparison). One SELECT, one jsonb result. Nothing here writes.
WITH
acc AS (SELECT count(*) n, COALESCE(sum(balance),0) bal, md5(string_agg(id::text || ':' || balance::text || ':' || account_type || ':' || account_status, '|' ORDER BY id)) h FROM public.accounts),
led AS (SELECT count(*) n, COALESCE(sum(amount),0) amt, md5(string_agg(id::text || ':' || entry_type || ':' || amount::text || ':' || COALESCE(entry_hash,'') || ':' || COALESCE(previous_hash,''), '|' ORDER BY id)) h FROM public.ledger_entries),
tx AS (SELECT count(*) n, COALESCE(sum(total_amount),0) amt, md5(string_agg(id::text || ':' || status::text || ':' || transaction_type || ':' || total_amount::text || ':' || COALESCE(initiated_by::text,''), '|' ORDER BY id)) h FROM public.transactions),
aud AS (SELECT count(*) n, md5(string_agg(id::text, '|' ORDER BY id)) h FROM public.audit_logs),
prof AS (SELECT count(*) n, count(*) FILTER (WHERE full_name ILIKE 'ZZ_TEST%') zz, md5(string_agg(user_id::text || ':' || COALESCE(full_name,''), '|' ORDER BY user_id)) h FROM public.profiles),
pend AS (SELECT count(*) n, COALESCE(sum(total_amount),0) amt FROM public.transactions WHERE status::text IN ('pending','processing')),
byst AS (SELECT jsonb_object_agg(status::text, c) j FROM (SELECT status, count(*) c FROM public.transactions GROUP BY status) s),
op AS (SELECT balance FROM public.accounts WHERE account_type = 'chiuba_operating' AND account_status = 'active'),
noinit AS (SELECT count(*) n FROM public.transactions WHERE initiated_by IS NULL),
mig AS (SELECT count(*) n, max(version) latest, bool_or(version = '20261113110000') has_marker, bool_or(version = '20261113120000') has_opctl FROM supabase_migrations.schema_migrations),
objs AS (SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND column_name='is_test_origin') marker_columns,
  (SELECT to_regclass('public.test_origin_policy') IS NOT NULL) policy_table,
  (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('test_origin_allowed','mark_account_test_origin','test_origin_summary','guard_profile_test_origin','guard_transaction_test_origin','guard_test_origin_policy')) marker_functions,
  (SELECT to_regclass('public.operating_policy') IS NOT NULL) opctl_table),
fns AS (SELECT jsonb_object_agg(proname, md5(pg_get_functiondef(oid))) j, count(*) n FROM pg_proc WHERE pronamespace='public'::regnamespace AND prokind='f' AND prosrc LIKE '%full_name ILIKE ''ZZ_TEST%''%'),
trg AS (SELECT count(*) n FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relname IN ('profiles','transactions') AND NOT t.tgisinternal),
rec AS (SELECT (SELECT count(*) FROM public.reconciliation_mismatches) mism, (SELECT count(*) FROM public.audit_discrepancies) disc),
outs AS (SELECT jsonb_build_object(
  'ops_balances', public.ops_balances(),
  'ops_money_summary', public.ops_money_summary('2026-01-01T00:00:00Z','2026-12-31T00:00:00Z'),
  'ops_growth', public.ops_growth('2026-01-01T00:00:00Z','2026-12-31T00:00:00Z','2025-01-01T00:00:00Z'),
  'ops_repeat_activity', public.ops_repeat_activity('2026-01-01T00:00:00Z','2026-12-31T00:00:00Z'),
  'ops_revenue', public.ops_revenue('2026-01-01T00:00:00Z','2026-12-31T00:00:00Z'),
  'ops_trust_summary', public.ops_trust_summary('2026-01-01T00:00:00Z'),
  'ops_user_activity', public.ops_user_activity('2026-11-13T00:00:00Z'),
  'ops_retention', public.ops_retention(30,'2026-11-13T00:00:00Z'),
  'ops_cohort_matrix', public.ops_cohort_matrix(6),
  'ops_daily_series', public.ops_daily_series('2026-10-01','2026-11-13'),
  'money_integrity_report_all', public.money_integrity_report(60,10,false),
  'money_integrity_report_excl', public.money_integrity_report(60,10,true)) j)
SELECT jsonb_pretty(jsonb_build_object(
  'database', current_database(), 'server_version', current_setting('server_version'), 'timezone', current_setting('TimeZone'),
  'accounts', to_jsonb(acc), 'ledger', to_jsonb(led), 'transactions', to_jsonb(tx), 'audit', to_jsonb(aud), 'profiles', to_jsonb(prof),
  'pending', to_jsonb(pend), 'by_status', byst.j, 'operating_balance', (SELECT balance FROM op), 'no_initiator', (SELECT n FROM noinit),
  'migrations', to_jsonb(mig), 'objects', to_jsonb(objs), 'metric_function_fingerprints', fns.j, 'metric_function_count', fns.n,
  'profile_transaction_trigger_count', (SELECT n FROM trg), 'reconciliation', to_jsonb(rec),
  'output_md5', (SELECT jsonb_object_agg(k, md5(v::text)) FROM outs, jsonb_each(outs.j) AS e(k, v)),
  'outputs', outs.j))
FROM acc, led, tx, aud, prof, pend, byst, mig, objs, fns, rec, outs;
