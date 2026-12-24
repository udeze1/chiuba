-- READ-ONLY (SELECT only). State of the test-origin marker (D-MF-25/26/27) on Chiuba-dev, for the founder-decision reconciliation of 2026-11-16.
select
  current_database() as db,
  (select allow_test_origin from public.test_origin_policy limit 1) as policy_allow_test_origin,
  (select count(*) from public.test_origin_policy) as policy_rows,
  (select count(*) from public.profiles where is_test_origin) as marked_profiles,
  (select count(*) from public.transactions where is_test_origin) as marked_transactions,
  (select count(*) from public.transactions where initiated_by is null) as transactions_without_initiator,
  (select count(*) from public.transactions) as transactions_total,
  (select count(*) from supabase_migrations.schema_migrations where version = '20261113110000') as marker_migration_in_history,
  (select count(*) from supabase_migrations.schema_migrations where version = '20261113120000') as operating_controls_migration_in_history,
  (select count(*) from pg_proc where proname = 'mark_account_test_origin') as mark_function_exists,
  (select count(*) from pg_proc where proname = 'test_origin_summary') as summary_function_exists,
  (select count(*) from pg_proc where proname like 'operating_%' or proname like '%funding_request%') as operating_funds_functions;
