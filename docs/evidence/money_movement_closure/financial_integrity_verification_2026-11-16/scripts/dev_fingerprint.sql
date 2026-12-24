select jsonb_build_object(
  'accounts', (select jsonb_build_object('rows', count(*), 'md5', md5(string_agg(id::text || ':' || balance::text || ':' || account_status::text, '|' order by id)), 'sum_balance', coalesce(sum(balance), 0)) from public.accounts),
  'ledger_entries', (select jsonb_build_object('rows', count(*), 'md5', md5(string_agg(id::text || ':' || account_id::text || ':' || entry_type || ':' || amount::text || ':' || balance_after::text || ':' || coalesce(entry_hash, ''), '|' order by id))) from public.ledger_entries),
  'transactions', (select jsonb_build_object('rows', count(*), 'md5', md5(string_agg(id::text || ':' || status::text || ':' || total_amount::text, '|' order by id))) from public.transactions),
  'audit_logs', (select jsonb_build_object('rows', count(*)) from public.audit_logs),
  'taken_at', now()
) as fingerprint;
