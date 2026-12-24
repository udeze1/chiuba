-- READ-ONLY preview of the proposed disposition predicates (2026-10-27). SELECTs only: nothing here resolves a finding.
-- Expected counts on Chiuba-dev at 2026-10-27: N2 6; G 7 (one transaction); N3 74; A1 10 accounts; A2 13 accounts.
-- N2: the group named in the finding now has BOTH accounts, active
select 'N2 predicate selects' k, count(*)::text v from reconciliation_mismatches m
 where not m.resolved and m.issue_type='missing_emergency_fund_account'
   and exists (select 1 from groups g where m.description like '%'||g.id::text||'%'
        and exists (select 1 from accounts a where a.owner_id=g.id and a.account_type::text='group_pool' and a.account_status::text='active')
        and exists (select 1 from accounts a where a.owner_id=g.id and a.account_type::text='group_emergency_fund' and a.account_status::text='active'))
union all
-- G: unresolved success_without_ledger / unbalanced_transaction on a mock-provider deposit with no ledger entry and no owning account
select 'G predicate selects', count(*)::text from reconciliation_mismatches m join transactions t on t.id=m.transaction_id
 where not m.resolved and m.issue_type in ('success_without_ledger','unbalanced_transaction')
   and t.transaction_type::text='deposit' and not exists (select 1 from ledger_entries e where e.transaction_id=t.id)
   and exists (select 1 from payment_references p where p.transaction_id=t.id and p.provider_reference like 'VFD-DEP-MOCK-%')
   and not exists (select 1 from accounts a where a.id::text=t.metadata->>'account_id')
union all
-- G: the same predicate over ALL data (is it exactly one transaction?)
select 'G predicate distinct transactions', count(distinct m.transaction_id)::text from reconciliation_mismatches m join transactions t on t.id=m.transaction_id
 where not m.resolved and m.issue_type in ('success_without_ledger','unbalanced_transaction')
   and t.transaction_type::text='deposit' and not exists (select 1 from ledger_entries e where e.transaction_id=t.id)
   and exists (select 1 from payment_references p where p.transaction_id=t.id and p.provider_reference like 'VFD-DEP-MOCK-%')
   and not exists (select 1 from accounts a where a.id::text=t.metadata->>'account_id')
union all
-- N3: the debt named in the finding no longer exists and has no repayment rows
select 'N3 predicate selects', count(*)::text from reconciliation_mismatches m
 where not m.resolved and m.issue_type='emergency_fund_debt_repayment_log_mismatch'
   and not exists (select 1 from group_emergency_fund_debts d where d.id::text=(regexp_match(m.description,'Debt ([0-9a-f-]{36})'))[1])
   and not exists (select 1 from group_emergency_fund_debt_repayments r where r.debt_id::text=(regexp_match(m.description,'Debt ([0-9a-f-]{36})'))[1])
union all
-- A1: accounts whose ENTIRE history is one compensating CORR- reversal of the 2026-07-16 batch, balance now 0, owner gone
select 'A1 predicate (accounts)', count(*)::text from accounts a
 where a.balance=0 and not exists (select 1 from users u where u.id=a.owner_id)
   and (select count(*) from ledger_entries e where e.account_id=a.id)=1
   and exists (select 1 from ledger_entries e join transactions t on t.id=e.transaction_id where e.account_id=a.id and t.reference like 'CORR-%' and t.transaction_type::text='reversal'
        and t.metadata->>'reason'='data_integrity_correction' and t.created_at::date='2026-07-16' and e.entry_type::text='debit' and e.balance_before=50000 and e.balance_after=0)
union all
-- A2: accounts whose every entry is a 2026-09-21 debit of 777 from 0 to 777 and balance 0 (the already-approved 2026-10-26 predicate)
select 'A2 predicate (accounts)', count(*)::text from (select e.account_id from ledger_entries e join accounts a on a.id=e.account_id group by e.account_id, a.balance
  having a.balance=0 and bool_and(e.entry_type::text='debit' and e.amount=777 and e.balance_before=0 and e.balance_after=777 and e.created_at>=timestamptz '2026-09-21 00:00:00+00' and e.created_at<timestamptz '2026-09-22 00:00:00+00')) q;
