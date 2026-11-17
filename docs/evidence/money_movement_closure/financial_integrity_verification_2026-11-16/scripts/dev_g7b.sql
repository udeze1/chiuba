with d as (
  select t.id, t.total_amount, t.created_at, t.initiated_by, t.metadata, t.reference,
         (select count(*) from public.payment_references p where p.transaction_id = t.id and p.provider_reference like 'VFD-DEP-MOCK-%') as mock_refs,
         (select count(*) from public.payment_references p where p.transaction_id = t.id) as any_refs,
         (select count(*) from public.transaction_attempts a where a.transaction_id = t.id) as attempts,
         case when t.initiated_by is null then 'no initiator'
              when not exists (select 1 from public.users u where u.id = t.initiated_by) then 'initiator user missing'
              when exists (select 1 from public.profiles p where p.user_id = t.initiated_by and p.full_name ilike 'ZZ%') then 'ZZ_TEST-named user'
              else 'other existing user' end as initiator_class,
         (case when t.metadata ? 'account_id' and (t.metadata->>'account_id') ~ '^[0-9a-f-]{36}$' then (select count(*) from public.accounts a where a.id::text = t.metadata->>'account_id') else null end) as owning_account_exists
  from public.transactions t where t.transaction_type = 'deposit' and t.status::text = 'success' and not exists (select 1 from public.ledger_entries e where e.transaction_id = t.id))
select jsonb_build_object(
  'total', (select count(*) from d),
  'by_initiator_class', (select jsonb_object_agg(initiator_class, n) from (select initiator_class, count(*) n from d group by 1) s),
  'with_mock_provider_reference', (select count(*) from d where mock_refs > 0),
  'with_any_payment_reference', (select count(*) from d where any_refs > 0),
  'with_attempts', (select count(*) from d where attempts > 0),
  'owning_account_exists_distribution', (select jsonb_object_agg(coalesce(owning_account_exists::text, 'no account_id in metadata'), n) from (select owning_account_exists, count(*) n from d group by 1) s),
  'created_range', (select jsonb_build_object('min', min(created_at), 'max', max(created_at)) from d),
  'sum_amount_naira', (select coalesce(sum(total_amount), 0) from d),
  'metadata_source_values', (select coalesce(jsonb_object_agg(coalesce(metadata->>'source', '(none)'), n), '{}'::jsonb) from (select metadata, count(*) n from d group by metadata->>'source', metadata) s2),
  'any_created_after_2026_08_01', (select count(*) from d where created_at >= '2026-08-01'),
  'any_with_data_integrity_note', (select count(*) from d where metadata ? 'data_integrity_note')
) as g7b;
