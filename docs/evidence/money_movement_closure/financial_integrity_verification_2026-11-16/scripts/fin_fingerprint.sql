\pset tuples_only on
\pset format unaligned
select 'accounts: ' || count(*) || ' rows | balances+status md5=' || md5(string_agg(id::text || ':' || balance::text || ':' || account_status::text, '|' order by id)) || ' | sum(balance)=' || coalesce(sum(balance),0) from public.accounts;
select 'ledger_entries: ' || count(*) || ' rows | md5=' || coalesce(md5(string_agg(id::text || ':' || account_id::text || ':' || entry_type || ':' || amount::text || ':' || balance_after::text || ':' || coalesce(entry_hash,''), '|' order by id)), 'empty') from public.ledger_entries;
select 'transactions: ' || count(*) || ' rows | md5=' || coalesce(md5(string_agg(id::text || ':' || status::text || ':' || total_amount::text, '|' order by id)), 'empty') from public.transactions;
select 'audit_logs: ' || count(*) || ' rows' from public.audit_logs;
