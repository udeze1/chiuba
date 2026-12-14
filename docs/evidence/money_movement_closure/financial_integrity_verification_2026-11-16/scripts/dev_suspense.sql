select jsonb_build_object(
  'identity', jsonb_build_object('db', current_database(), 'session_user', session_user),
  'platform_accounts', (select coalesce(jsonb_agg(jsonb_build_object('account_number', account_number, 'type', account_type::text, 'owner_type', owner_type::text, 'owner_id_is_null', owner_id is null, 'status', account_status::text, 'currency', currency, 'label', label, 'balance', balance, 'created_at', created_at, 'ledger_entries', (select count(*) from public.ledger_entries e where e.account_id = a.id)) order by account_number), '[]'::jsonb) from public.accounts a where account_type in ('suspense', 'chiuba_operating', 'mfb_mirror')),
  'suspense_all_statuses', (select jsonb_agg(jsonb_build_object('id', id, 'status', account_status::text, 'balance', balance)) from public.accounts where account_type = 'suspense'),
  'suspense_credit_transactions', (select coalesce(jsonb_object_agg(coalesce(metadata->>'resolutionStatus', '(none)') || '/' || status::text, n), '{}'::jsonb) from (select metadata, status, count(*) n from public.transactions where transaction_type = 'suspense_credit' group by metadata->>'resolutionStatus', metadata, status) s),
  'account_type_enum', (select jsonb_agg(enumlabel order by enumsortorder) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'account_type'),
  'owner_type_enum', (select jsonb_agg(enumlabel order by enumsortorder) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'owner_type'),
  'unique_constraints_and_indexes_on_accounts', (select jsonb_agg(indexdef) from pg_indexes where schemaname = 'public' and tablename = 'accounts'),
  'check_constraints_on_accounts', (select jsonb_agg(pg_get_constraintdef(oid)) from pg_constraint where conrelid = 'public.accounts'::regclass and contype = 'c'),
  'ledger_segregation_rules_mentioning_suspense', (select count(*) from pg_proc where proname = 'enforce_ledger_fund_segregation' and prosrc like '%suspense%'),
  'other_accounts_with_number_0000000001', (select count(*) from public.accounts where account_number = '0000000001' and account_type <> 'suspense')
) as inspection;
