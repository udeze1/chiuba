\set ON_ERROR_STOP off
\set VERBOSITY terse
\pset tuples_only on
\pset format unaligned
select id as a1 from public.accounts where owner_id = '11111111-1111-4111-8111-111111111111' and account_type = 'user_main' \gset
select id as a2 from public.accounts where owner_id = '22222222-2222-4222-8222-222222222222' and account_type = 'user_main' \gset
select id as op from public.accounts where account_type = 'chiuba_operating' \gset
\echo ##### PART 1: DIRECT MANIPULATION BY THE APPLICATION CREDENTIAL (role service_role) MUST FAIL
\echo T01 service_role UPDATE accounts.balance  -> expect permission denied
begin; set local role service_role; update public.accounts set balance = balance + 1000000 where id = :'a1'; rollback;
\echo T01b service_role UPDATE balance to a negative/other value -> expect permission denied
begin; set local role service_role; update public.accounts set balance = 1 where id = :'a2'; rollback;
\echo T02 service_role DELETE FROM accounts -> expect permission denied
begin; set local role service_role; delete from public.accounts where id = :'a1'; rollback;
\echo T02b service_role INSERT INTO accounts -> expect permission denied
begin; set local role service_role; insert into public.accounts (account_number, account_type, owner_type, balance, currency, account_status) values ('9999999999', 'user_main', 'user', 5000000, 'NGN', 'active'); rollback;
\echo T02c service_role TRUNCATE accounts CASCADE -> expect permission denied
begin; set local role service_role; truncate public.accounts cascade; rollback;
\echo T04 service_role UPDATE a column that is NOT granted (label) -> expect permission denied
begin; set local role service_role; update public.accounts set label = 'x' where id = :'a1'; rollback;
\echo T04b service_role UPDATE account_type -> expect permission denied
begin; set local role service_role; update public.accounts set account_type = 'chiuba_operating' where id = :'a1'; rollback;
\echo T10 service_role ledger_entries UPDATE / DELETE / INSERT / TRUNCATE CASCADE -> expect permission denied (all four)
begin; set local role service_role; update public.ledger_entries set amount = amount + 1; rollback;
begin; set local role service_role; delete from public.ledger_entries; rollback;
begin; set local role service_role; insert into public.ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after) values (:'a1', gen_random_uuid(), 'credit', 999999, 0, 999999); rollback;
begin; set local role service_role; truncate public.ledger_entries cascade; rollback;
\echo T11 service_role audit_logs UPDATE / DELETE / TRUNCATE -> expect permission denied (all three)
begin; set local role service_role; update public.audit_logs set reason = 'x'; rollback;
begin; set local role service_role; delete from public.audit_logs; rollback;
begin; set local role service_role; truncate public.audit_logs; rollback;
\echo ##### PART 2: SECOND LAYER, EVEN FOR THE DATABASE OWNER (triggers): ledger/audit immutability, TRUNCATE CASCADE, balance must match the ledger
\echo T10b owner UPDATE ledger_entries -> expect trigger refusal (immutable)
begin; update public.ledger_entries set amount = amount + 1; rollback;
\echo T10c owner DELETE ledger_entries -> expect trigger refusal
begin; delete from public.ledger_entries; rollback;
\echo T10d owner TRUNCATE ledger_entries -> expect refusal (the new trigger, or the foreign keys)
begin; truncate public.ledger_entries; rollback;
\echo T10e owner TRUNCATE ledger_entries CASCADE (the exposure found on Chiuba-dev) -> expect the new CG020 refusal
begin; truncate public.ledger_entries cascade; rollback;
\echo T10f owner TRUNCATE accounts CASCADE (cascades down to ledger_entries) -> expect CG020 refusal
begin; truncate public.accounts cascade; rollback;
\echo T10g owner TRUNCATE transactions CASCADE (cascades to ledger_entries through its foreign key) -> expect CG020 refusal
begin; truncate public.transactions cascade; rollback;
\echo T11b owner UPDATE / DELETE / TRUNCATE audit_logs -> expect append-only refusals
begin; update public.audit_logs set reason = 'x'; rollback;
begin; delete from public.audit_logs; rollback;
begin; truncate public.audit_logs; rollback;
\echo T13 owner (DBA) sets a balance directly: UPDATE accounts SET balance -> expect refusal AT COMMIT (balance must match the ledger)
begin; update public.accounts set balance = balance + 1000 where id = :'a1'; commit;
\echo T13b owner sets a balance to a value that does not equal the latest ledger entry -> expect refusal at commit
begin; update public.accounts set balance = 12345 where id = :'a2'; commit;
\echo T13c owner changes a balance AND inserts no ledger entry for an account that has none (operating) -> expect refusal at commit
begin; update public.accounts set balance = 777 where id = :'op'; commit;
\echo T13e owner INSERTs an account that already holds money (minting a balance with no ledger entry) -> expect refusal (accounts are born empty)
begin; insert into public.accounts (account_number, account_type, owner_type, balance, currency, account_status) values ('9999999998', 'user_main', 'user', 777, 'NGN', 'active'); rollback;
\echo T13f owner INSERTs an EMPTY account (what the real functions do) -> expect success
begin; insert into public.accounts (account_number, account_type, owner_type, balance, currency, account_status) values ('9999999997', 'user_main', 'user', 0, 'NGN', 'active'); rollback;
\echo T13d balances unchanged after all refused attempts
select 'a1=' || (select balance from public.accounts where id = :'a1') || ' a2=' || (select balance from public.accounts where id = :'a2') || ' op=' || (select balance from public.accounts where id = :'op');
\echo ##### PART 3: LEGITIMATE OPERATIONS STILL WORK, as service_role
\echo T03 account status change (freeze, then unfreeze) -> expect success
begin; set local role service_role; update public.accounts set account_status = 'frozen', updated_at = now() where id = :'a1'; commit;
select 'status now: ' || account_status from public.accounts where id = :'a1';
begin; set local role service_role; update public.accounts set account_status = 'active', updated_at = now() where id = :'a1'; commit;
select 'status now: ' || account_status from public.accounts where id = :'a1';
\echo T05 deposit: a transaction row, then process_ledger_credit -> expect a1 50000 -> 57000
begin; set local role service_role; insert into public.transactions (id, transaction_type, status, total_amount, currency) values ('aaaaaaaa-0000-4000-8000-000000000005', 'deposit', 'pending', 7000, 'NGN'); select balance_before || '->' || balance_after from public.process_ledger_credit(:'a1', 'aaaaaaaa-0000-4000-8000-000000000005', 7000, 'boundary test deposit'); update public.transactions set status = 'success' where id = 'aaaaaaaa-0000-4000-8000-000000000005'; commit;
\echo T12 idempotency: the SAME deposit posted again -> expect refusal (duplicate posting), balance unchanged
begin; set local role service_role; select balance_before || '->' || balance_after from public.process_ledger_credit(:'a1', 'aaaaaaaa-0000-4000-8000-000000000005', 7000, 'boundary test deposit AGAIN'); commit;
select 'a1 after duplicate attempt: ' || balance from public.accounts where id = :'a1';
\echo T06 transfer a1 -> a2 2000 via process_wallet_transfer -> expect a1 55000, a2 122000
begin; set local role service_role; insert into public.transactions (id, transaction_type, status, total_amount, currency) values ('aaaaaaaa-0000-4000-8000-000000000006', 'transfer', 'pending', 2000, 'NGN'); commit;
begin; set local role service_role; select * from public.process_wallet_transfer(:'a1', :'a2', 'aaaaaaaa-0000-4000-8000-000000000006', 2000, 'boundary test transfer'); update public.transactions set status = 'success' where id = 'aaaaaaaa-0000-4000-8000-000000000006'; commit;
\echo T07 withdrawal-style debit of a2 1500 -> expect 122000 -> 120500
begin; set local role service_role; insert into public.transactions (id, transaction_type, status, total_amount, currency) values ('aaaaaaaa-0000-4000-8000-000000000007', 'withdrawal', 'pending', 1500, 'NGN'); select balance_before || '->' || balance_after from public.process_ledger_debit(:'a2', 'aaaaaaaa-0000-4000-8000-000000000007', 1500, 'boundary test debit'); update public.transactions set status = 'success' where id = 'aaaaaaaa-0000-4000-8000-000000000007'; commit;
\echo T08 refund (operating pays a customer) and fee charge + fee reversal -> expect success
begin; set local role service_role; insert into public.transactions (id, transaction_type, status, total_amount, currency) values ('aaaaaaaa-0000-4000-8000-000000000008', 'refund', 'pending', 500, 'NGN'), ('aaaaaaaa-0000-4000-8000-000000000018', 'fee', 'pending', 100, 'NGN'), ('aaaaaaaa-0000-4000-8000-000000000028', 'fee_reversal', 'pending', 100, 'NGN'); select 'refund: ' || operating_balance_before || '->' || operating_balance_after from public.process_platform_expense(:'op', :'a1', 'aaaaaaaa-0000-4000-8000-000000000008', 500, 'boundary test refund'); commit;
begin; set local role service_role; select 'fee charge ok' from (select public.process_platform_fee_charge(:'a1', :'op', 'aaaaaaaa-0000-4000-8000-000000000018', 100, 'boundary test fee')) q; commit;
begin; set local role service_role; select 'fee reversal ok' from (select public.process_platform_fee_reversal(:'a1', :'op', 'aaaaaaaa-0000-4000-8000-000000000028', 100, 'boundary test fee reversal')) q; commit;
