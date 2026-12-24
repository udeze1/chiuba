-- ROLLED-BACK behaviour probe for Chiuba-dev after migration 20261116120000.
-- Every effect is undone: the DO block ends with RAISE EXCEPTION, so the whole statement aborts and nothing is committed. The raised message carries the results.
DO $p$
declare r text[] := '{}'; a uuid; b uuid; t1 uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); b0 numeric; b1 numeric; st text; n int; e text;
begin
  select id into a from public.accounts where account_type='user_main' and account_status='active' order by id limit 1;
  select id into b from public.accounts where account_type='user_main' and account_status='active' and id<>a order by id limit 1;
  select balance into b0 from public.accounts where id=a;
  execute 'set local role service_role';
  -- legitimate money movement as the application credential
  begin
    insert into public.transactions(id,transaction_type,status,total_amount,currency) values (t1,'deposit','pending',1,'NGN');
    perform public.process_ledger_credit(a,t1,1,'probe');
    select balance into b1 from public.accounts where id=a;
    select count(*) into n from public.ledger_entries where transaction_id=t1;
    r := r || format('E5 credit via process_ledger_credit: balance %s -> %s, ledger entries for tx = %s -> %s', b0, b1, n, case when b1=b0+1 and n=1 then 'PASS' else 'FAIL' end);
  exception when others then r := r || ('E5 credit: FAIL ' || sqlerrm); end;
  begin
    insert into public.transactions(id,transaction_type,status,total_amount,currency) values (t2,'transfer','pending',1,'NGN');
    perform public.process_wallet_transfer(a,b,t2,1,'probe');
    select count(*) into n from public.ledger_entries where transaction_id=t2;
    r := r || format('E5 internal transfer via process_wallet_transfer: ledger entries=%s -> %s', n, case when n=2 then 'PASS' else 'FAIL' end);
  exception when others then r := r || ('E5 transfer: FAIL ' || sqlerrm); end;
  begin
    select account_status into st from public.accounts where id=a;
    update public.accounts set account_status='frozen' where id=a;
    update public.accounts set account_status=st where id=a;
    r := r || 'E5 freeze/unfreeze (account_status update): PASS';
  exception when others then r := r || ('E5 freeze: FAIL ' || sqlerrm); end;
  -- forbidden operations as the application credential (each must be refused)
  begin update public.accounts set balance = balance + 1000 where id=a; r := r || 'service_role UPDATE accounts.balance: ALLOWED -> FAIL';
  exception when others then r := r || ('service_role UPDATE accounts.balance: refused -> PASS (' || sqlerrm || ')'); end;
  begin insert into public.accounts(account_number,account_type,owner_type,balance,currency,account_status,label) values ('9999999999','user_main','system',0,'NGN','active','probe'); r := r || 'service_role INSERT accounts: ALLOWED -> FAIL';
  exception when others then r := r || ('service_role INSERT accounts: refused -> PASS (' || sqlerrm || ')'); end;
  begin delete from public.accounts where false; r := r || 'service_role DELETE accounts: ALLOWED -> FAIL';
  exception when others then r := r || ('service_role DELETE accounts: refused -> PASS (' || sqlerrm || ')'); end;
  begin update public.ledger_entries set id = id where false; r := r || 'service_role UPDATE ledger_entries: ALLOWED -> FAIL';
  exception when others then r := r || ('service_role UPDATE ledger_entries: refused -> PASS (' || sqlerrm || ')'); end;
  begin delete from public.ledger_entries where false; r := r || 'service_role DELETE ledger_entries: ALLOWED -> FAIL';
  exception when others then r := r || ('service_role DELETE ledger_entries: refused -> PASS (' || sqlerrm || ')'); end;
  begin insert into public.ledger_entries(id) values (gen_random_uuid()); r := r || 'service_role INSERT ledger_entries: ALLOWED -> FAIL';
  exception when others then r := r || ('service_role INSERT ledger_entries: refused -> PASS (' || sqlerrm || ')'); end;
  begin update public.audit_logs set id = id where false; r := r || 'service_role UPDATE audit_logs: ALLOWED -> FAIL';
  exception when others then r := r || ('service_role UPDATE audit_logs: refused -> PASS (' || sqlerrm || ')'); end;
  begin delete from public.audit_logs where false; r := r || 'service_role DELETE audit_logs: ALLOWED -> FAIL';
  exception when others then r := r || ('service_role DELETE audit_logs: refused -> PASS (' || sqlerrm || ')'); end;
  r := r || format('audit_logs privileges for service_role: INSERT=%s SELECT=%s -> %s', has_table_privilege('service_role','public.audit_logs','INSERT'), has_table_privilege('service_role','public.audit_logs','SELECT'), case when has_table_privilege('service_role','public.audit_logs','INSERT') and has_table_privilege('service_role','public.audit_logs','SELECT') then 'PASS' else 'FAIL' end);
  begin truncate public.accounts cascade; r := r || 'service_role TRUNCATE accounts: ALLOWED -> FAIL';
  exception when others then r := r || ('service_role TRUNCATE accounts: refused -> PASS (' || sqlerrm || ')'); end;
  begin truncate public.ledger_entries cascade; r := r || 'service_role TRUNCATE ledger_entries: ALLOWED -> FAIL';
  exception when others then r := r || ('service_role TRUNCATE ledger_entries: refused -> PASS (' || sqlerrm || ')'); end;
  execute 'reset role';
  -- the database-level guards, exercised as the owner (who holds every privilege, so only the triggers can stop it)
  begin truncate public.accounts cascade; r := r || 'owner TRUNCATE accounts: ALLOWED -> FAIL';
  exception when others then r := r || ('owner TRUNCATE accounts: blocked by trigger -> PASS (' || sqlerrm || ')'); end;
  begin truncate public.ledger_entries cascade; r := r || 'owner TRUNCATE ledger_entries: ALLOWED -> FAIL';
  exception when others then r := r || ('owner TRUNCATE ledger_entries: blocked by trigger -> PASS (' || sqlerrm || ')'); end;
  begin insert into public.accounts(account_number,account_type,owner_type,balance,currency,account_status,label) values ('9999999998','user_main','system',500,'NGN','active','probe'); r := r || 'owner INSERT account with balance 500: ALLOWED -> FAIL';
  exception when others then r := r || ('owner INSERT account with non-zero balance: blocked -> PASS (' || sqlerrm || ')'); end;
  begin set constraints all immediate; update public.accounts set balance = balance + 777 where id=b; r := r || 'owner UPDATE balance with no ledger entry: ALLOWED -> FAIL';
  exception when others then r := r || ('owner UPDATE balance without ledger entry: blocked by deferred check -> PASS (' || sqlerrm || ')'); end;
  raise exception E'PROBE_RESULTS (rolled back, nothing committed)\n%', array_to_string(r, E'\n');
end $p$;
