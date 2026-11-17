select jsonb_build_object(
  'findings', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'issue_type', m.issue_type, 'resolved', m.resolved, 'transaction_id', m.transaction_id, 'other_columns', to_jsonb(m) - 'description' - 'id' - 'issue_type' - 'resolved' - 'transaction_id') order by m.created_at), '[]'::jsonb)
               from public.reconciliation_mismatches m where m.id in ('4914d78a-53c3-4ae9-a790-27c0f55be1cb','12ac9b23-1506-4c60-b6d3-486fe8d87df9','eb014cf6-892a-485c-8af2-868ec9cdd5a2','ea447686-5764-4abe-bbc8-112594e539d8','93128a85-9f20-4560-90a4-1c360b65ab44','12fd791e-8b88-4c94-a5b7-6a7adb0ba837','289ff67f-abd5-4695-8b4c-30e349fa8ccd')),
  'transaction', (select jsonb_build_object('id', t.id, 'type', t.transaction_type, 'status', t.status::text, 'amount', t.total_amount, 'reference', t.reference, 'created', t.created_at, 'initiated_by', t.initiated_by, 'is_test_origin', t.is_test_origin, 'metadata', t.metadata,
                   'ledger_entries', (select count(*) from public.ledger_entries e where e.transaction_id = t.id),
                   'attempts', (select count(*) from public.transaction_attempts a where a.transaction_id = t.id),
                   'payment_references', (select coalesce(jsonb_agg(jsonb_build_object('provider_reference', p.provider_reference)), '[]'::jsonb) from public.payment_references p where p.transaction_id = t.id),
                   'owning_account_exists', (select count(*) from public.accounts a where a.id::text = t.metadata->>'account_id'),
                   'initiator_user_exists', (select count(*) from public.users u where u.id = t.initiated_by))
                   from public.transactions t where t.id = 'a895a19a-9fca-4db4-bbc2-17d0a8603a97'),
  'open_findings_of_these_two_types_now', (select count(*) from public.reconciliation_mismatches where not resolved and issue_type in ('success_without_ledger','unbalanced_transaction')),
  'orphan_like_today', jsonb_build_object(
     'success_deposits_without_ledger', (select count(*) from public.transactions t where t.transaction_type = 'deposit' and t.status::text = 'success' and not exists (select 1 from public.ledger_entries e where e.transaction_id = t.id)),
     'of_which_test_origin', (select count(*) from public.transactions t where t.transaction_type = 'deposit' and t.status::text = 'success' and t.is_test_origin and not exists (select 1 from public.ledger_entries e where e.transaction_id = t.id)),
     'of_which_non_test_origin', (select count(*) from public.transactions t where t.transaction_type = 'deposit' and t.status::text = 'success' and not t.is_test_origin and not exists (select 1 from public.ledger_entries e where e.transaction_id = t.id)),
     'transactions_pointing_at_a_missing_account', (select count(*) from public.transactions t where t.metadata ? 'account_id' and (t.metadata->>'account_id') ~ '^[0-9a-f-]{36}$' and not exists (select 1 from public.accounts a where a.id::text = t.metadata->>'account_id')),
     'ledger_entries_pointing_at_a_missing_account', (select count(*) from public.ledger_entries e where not exists (select 1 from public.accounts a where a.id = e.account_id))),
  'ledger_vs_balance_today', jsonb_build_object(
     'accounts_with_entries_whose_balance_differs_from_latest_balance_after', (select count(*) from public.accounts a where exists (select 1 from public.ledger_entries e where e.account_id = a.id) and a.balance <> (select e.balance_after from public.ledger_entries e where e.account_id = a.id order by e.created_at desc, e.id desc limit 1)),
     'accounts_with_nonzero_balance_and_no_ledger_entry', (select count(*) from public.accounts a where a.balance <> 0 and not exists (select 1 from public.ledger_entries e where e.account_id = a.id)),
     'sum_abs_difference_naira', (select coalesce(sum(abs(a.balance - l.last_after)),0) from public.accounts a join lateral (select e.balance_after as last_after from public.ledger_entries e where e.account_id = a.id order by e.created_at desc, e.id desc limit 1) l on true where a.balance <> l.last_after))
) as g7;
