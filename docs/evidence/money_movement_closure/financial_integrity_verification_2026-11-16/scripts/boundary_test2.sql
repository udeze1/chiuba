\set ON_ERROR_STOP off
\set VERBOSITY terse
\pset tuples_only on
\pset format unaligned
select id as a1 from public.accounts where owner_id = '11111111-1111-4111-8111-111111111111' and account_type = 'user_main' \gset
select id as a2 from public.accounts where owner_id = '22222222-2222-4222-8222-222222222222' and account_type = 'user_main' \gset
\echo ##### PART 4: GROUP CONTRIBUTION AND PAYOUT, as service_role, through the real group function and posting functions
\echo T09a create a group (the real SECURITY DEFINER function creates the pool and Emergency Fund accounts) -> expect success
begin; set local role service_role; select public.create_group_with_pool('bbbbbbbb-0000-4000-8000-000000000001'::uuid, 'Boundary Test Group', '11111111-1111-4111-8111-111111111111'::uuid, 1000::numeric, 'weekly', 5::integer, '2026-12-01', '7000000001', 'BNDRY1', 'private', 'Enugu'); commit;
select id as pool from public.accounts where owner_id = 'bbbbbbbb-0000-4000-8000-000000000001' and account_type = 'group_pool' \gset
select id as ef from public.accounts where owner_id = 'bbbbbbbb-0000-4000-8000-000000000001' and account_type = 'group_emergency_fund' \gset
select 'pool and EF accounts exist: ' || (select count(*) from public.accounts where owner_id = 'bbbbbbbb-0000-4000-8000-000000000001');
\echo T09b contribution 1000 = 970 pool + 30 Emergency Fund (the 97/3 split) from a1 -> expect success
begin; set local role service_role; insert into public.transactions (id, transaction_type, status, total_amount, currency) values ('aaaaaaaa-0000-4000-8000-000000000009', 'contribution', 'pending', 1000, 'NGN'); select * from public.process_group_contribution_split(:'a1', :'pool', :'ef', 'aaaaaaaa-0000-4000-8000-000000000009', 1000, 970, 30, 'boundary test contribution'); update public.transactions set status = 'success' where id = 'aaaaaaaa-0000-4000-8000-000000000009'; commit;
\echo T12b the SAME contribution posted again -> expect refusal, balances unchanged
begin; set local role service_role; select * from public.process_group_contribution_split(:'a1', :'pool', :'ef', 'aaaaaaaa-0000-4000-8000-000000000009', 1000, 970, 30, 'boundary test contribution AGAIN'); commit;
\echo T09c payout 500 from the pool to a2 -> expect success
begin; set local role service_role; insert into public.transactions (id, transaction_type, status, total_amount, currency) values ('aaaaaaaa-0000-4000-8000-000000000019', 'payout', 'pending', 500, 'NGN'); select * from public.process_group_payout_with_debt_repayment(:'pool', :'a2', :'ef', 'aaaaaaaa-0000-4000-8000-000000000019', 500, '{}'::uuid[], 'boundary test payout'); update public.transactions set status = 'success' where id = 'aaaaaaaa-0000-4000-8000-000000000019'; commit;
select 'pool=' || (select balance from public.accounts where id = :'pool') || ' ef=' || (select balance from public.accounts where id = :'ef') || ' a1=' || (select balance from public.accounts where id = :'a1') || ' a2=' || (select balance from public.accounts where id = :'a2');
\echo ##### PART 5: AUDIT RECORDS stay append-only
\echo T11c service_role INSERT into audit_logs (the legitimate use) -> expect success
begin; set local role service_role; insert into public.audit_logs (action, entity_type, actor_type, outcome, source, reason) values ('boundary_test_event', 'test', 'system', 'succeeded', 'system', 'privilege boundary behavioural test'); commit;
select 'audit rows: ' || count(*) from public.audit_logs;
\echo T11d owner UPDATE and DELETE of that audit row -> expect append-only refusal (rows now exist)
begin; update public.audit_logs set reason = 'rewritten'; rollback;
begin; delete from public.audit_logs; rollback;
\echo ##### PART 6: THE LEDGER AGREES WITH THE BALANCES, every posting produced the expected entries
\echo T14a every account with ledger entries: balance equals the latest ledger balance_after AND equals credits minus debits (mismatches expected 0)
select 'accounts with entries=' || count(*) || ' | mismatches vs latest balance_after=' || count(*) filter (where a.balance <> l.last_after) || ' | mismatches vs sum(credits)-sum(debits)=' || count(*) filter (where a.balance <> l.net)
from public.accounts a join lateral (select (select e.balance_after from public.ledger_entries e where e.account_id = a.id order by e.created_at desc, e.id desc limit 1) as last_after, (select sum(case when entry_type = 'credit' then amount else -amount end) from public.ledger_entries e where e.account_id = a.id) as net) l on true where exists (select 1 from public.ledger_entries e where e.account_id = a.id);
\echo T14b ledger entries per transaction (expected: deposit 1, transfer 2, debit 1, refund 2, fee 2, fee reversal 2, contribution 3, payout 2 or 3)
select t.transaction_type || ' | entries=' || count(e.id) || ' | debits=' || count(*) filter (where e.entry_type = 'debit') || ' credits=' || count(*) filter (where e.entry_type = 'credit') || ' | sum(debit)=' || coalesce(sum(e.amount) filter (where e.entry_type = 'debit'), 0) || ' sum(credit)=' || coalesce(sum(e.amount) filter (where e.entry_type = 'credit'), 0)
from public.transactions t left join public.ledger_entries e on e.transaction_id = t.id where t.id::text like 'aaaaaaaa-0000-4000-8000-0000000000%' group by t.id, t.transaction_type order by t.transaction_type;
\echo T14c double-entry balance of every INTERNAL movement (transfer, fee, fee reversal, refund, contribution, payout: sum debits = sum credits; unbalanced expected 0). Deposits and withdrawals are one-sided by design (the external counterparty is mirrored in mfb_mirror by the treasury layer, not by the posting function).
select 'unbalanced test transactions: ' || count(*) from (select t.id from public.transactions t join public.ledger_entries e on e.transaction_id = t.id where t.id::text like 'aaaaaaaa-0000-4000-8000-0000000000%' and t.transaction_type in ('transfer','fee','fee_reversal','refund','contribution','payout') group by t.id having sum(case when e.entry_type = 'debit' then e.amount else -e.amount end) <> 0) x;
\echo T14d ledger hash chain intact for every account touched (invalid expected 0)
select 'chain rows checked=' || count(*) || ' | invalid=' || count(*) filter (where not (v.chain_link_valid and v.hash_valid)) from public.accounts a, lateral public.verify_ledger_chain_integrity(a.id) v where exists (select 1 from public.ledger_entries e where e.account_id = a.id);
\echo T15 total money conservation: sum of all customer, group and operating balances equals the sum of ledger credits minus debits
select 'sum(balances)=' || (select sum(balance) from public.accounts) || ' | net of ledger=' || (select sum(case when entry_type = 'credit' then amount else -amount end) from public.ledger_entries);
