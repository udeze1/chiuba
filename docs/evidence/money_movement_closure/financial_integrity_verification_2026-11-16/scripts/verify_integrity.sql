\pset tuples_only on
\pset format unaligned
\echo === I1. funding transactions created by THIS migration's functions (metadata has governanceMode): count, one ledger credit each, on the operating account only
with ft as (select t.id, t.total_amount, t.idempotency_key, t.metadata->>'governanceMode' as mode from public.transactions t where t.transaction_type = 'operating_funding' and t.metadata ? 'governanceMode'),
le as (select e.transaction_id, count(*) n, count(*) filter (where e.entry_type = 'credit') credits, count(*) filter (where a.account_type <> 'chiuba_operating') non_operating, sum(e.amount) filter (where e.entry_type='credit') credited
       from public.ledger_entries e join public.accounts a on a.id = e.account_id group by e.transaction_id)
select 'new funding transactions=' || (select count(*) from ft)
  || ' | by mode: ' || coalesce((select string_agg(mode || '=' || c, ',') from (select mode, count(*) c from ft group by mode) x), '-')
  || ' | each has exactly 1 ledger entry (all credits)=' || (select bool_and(le.n = 1 and le.credits = 1) from ft join le on le.transaction_id = ft.id)::text
  || ' | any entry on a non-operating account=' || (select coalesce(sum(le.non_operating),0) from ft join le on le.transaction_id = ft.id)::text
  || ' | credited amount equals transaction amount for all=' || (select bool_and(le.credited = ft.total_amount) from ft join le on le.transaction_id = ft.id)::text
  || ' | distinct idempotency keys=' || (select count(distinct idempotency_key) from ft) || ' of ' || (select count(*) from ft)
  || ' | keys all of form operating-funding-<request id>=' || (select bool_and(idempotency_key like 'operating-funding-%') from ft)::text;
\echo === I2. every posted request (this migration) maps to exactly one transaction and one request id key
select 'posted requests (new, mode not legacy-dual-posted-before)=' || count(*) || ' | each posted_transaction_id exists=' || coalesce(bool_and(exists (select 1 from public.transactions t where t.id = r.posted_transaction_id)), true)::text
  || ' | transaction key = operating-funding-<request id> for all=' || coalesce(bool_and(exists (select 1 from public.transactions t where t.id = r.posted_transaction_id and t.idempotency_key = 'operating-funding-' || r.id::text)), true)::text
from public.operating_funding_requests r where r.status = 'posted' and exists (select 1 from public.transactions t where t.id = r.posted_transaction_id and t.metadata ? 'governanceMode');
\echo === I3. operating account balance agrees with its ledger (last balance_after, and credits minus debits chain), and the ledger hash chain verifies
select 'operating balance=' || a.balance || ' | last ledger balance_after=' || (select e.balance_after from public.ledger_entries e where e.account_id = a.id order by e.created_at desc, e.id desc limit 1)
  || ' | agree=' || (a.balance = (select e.balance_after from public.ledger_entries e where e.account_id = a.id order by e.created_at desc, e.id desc limit 1))::text
  || ' | sum(credits)-sum(debits)=' || (select coalesce(sum(case when entry_type='credit' then amount else -amount end),0) from public.ledger_entries where account_id = a.id)
from public.accounts a where a.account_type = 'chiuba_operating' and a.account_status = 'active';
select 'verify_ledger_chain_integrity(operating) = ' || (select row_to_json(x)::text from public.verify_ledger_chain_integrity((select id from public.accounts where account_type='chiuba_operating' and account_status='active')) x limit 1);
\echo === I4. customer / group / emergency-fund / suspense accounts: fingerprint (count, md5 of id:balance)
select count(*) || ' accounts | md5=' || md5(string_agg(id::text || ':' || balance::text, '|' order by id)) from public.accounts where account_type <> 'chiuba_operating';
select 'customer-type accounts with negative balance: ' || count(*) from public.accounts where account_type <> 'chiuba_operating' and balance < 0;
\echo === I5. audit records written by the funding functions and the governance switch (new ones only): action | actor_id | outcome | reason | mode | database_login
select action || ' | ' || coalesce(actor_id::text,'(system)') || ' | ' || outcome || ' | ' || left(coalesce(reason,''),70) || ' | ' || coalesce(after_state->>'governance_mode', after_state->>'mode', '-') || ' | ' || coalesce(after_state->>'database_login','-')
from public.audit_logs where (action like 'operating_funding_%' and after_state ? 'governance_mode') or action = 'operating_governance_changed' order by created_at, action;
\echo === I6. audit counts by action (new)
select action || '=' || count(*) from public.audit_logs where (action like 'operating_funding_%' and after_state ? 'governance_mode') or action = 'operating_governance_changed' group by action order by action;
\echo === I7. ORDINARY API ROLES against the ledger and the funding evidence: each attempt is run AS the role (set local role) and the DATABASE's answer is recorded
do $$
declare r text; s text; t text; msg text;
begin
  foreach r in array array['authenticated','anon','service_role'] loop
    foreach s in array array['update public.ledger_entries set amount = amount + 1','delete from public.ledger_entries','update public.operating_funding_requests set amount = 1','delete from public.operating_funding_requests','update public.audit_logs set reason = ''x''','delete from public.audit_logs','update public.accounts set balance = balance + 1 where account_type = ''chiuba_operating''','insert into public.ledger_entries (account_id) values (gen_random_uuid())'] loop
      begin
        execute 'set local role ' || r;
        execute s;
        raise notice '% | % -> NOT REFUSED', r, s;
      exception when others then
        get stacked diagnostics msg = message_text;
        raise notice '% | % -> refused: %', r, s, left(msg, 90);
      end;
      execute 'reset role';
    end loop;
  end loop;
  raise exception 'rollback evidence run' using errcode = 'P0001';   -- nothing is kept even if a statement had been allowed
exception when sqlstate 'P0001' then null;
end $$;
