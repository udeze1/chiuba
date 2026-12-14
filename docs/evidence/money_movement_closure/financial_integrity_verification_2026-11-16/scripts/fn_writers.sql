\pset tuples_only on
\pset format unaligned
\echo === functions whose body writes accounts / ledger_entries / audit_logs: signature | owner | SECURITY DEFINER | what it writes
select p.oid::regprocedure::text || ' | ' || pg_get_userbyid(p.proowner) || ' | def=' || p.prosecdef::text || ' | ' ||
  concat_ws(',',
    case when p.prosrc ~* '(update|insert\s+into|delete\s+from|truncate)\s+(table\s+)?(public\.)?accounts\y' then 'ACCOUNTS' end,
    case when p.prosrc ~* '(update|insert\s+into|delete\s+from|truncate)\s+(table\s+)?(public\.)?ledger_entries\y' then 'LEDGER' end,
    case when p.prosrc ~* '(update|insert\s+into|delete\s+from|truncate)\s+(table\s+)?(public\.)?audit_logs\y' then 'AUDIT' end)
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
 and (p.prosrc ~* '(update|insert\s+into|delete\s+from|truncate)\s+(table\s+)?(public\.)?(accounts|ledger_entries|audit_logs)\y')
order by 1;
\echo === writers that are NOT security definer (would LOSE the ability to write if service_role loses table rights)
select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and not p.prosecdef
 and (p.prosrc ~* '(update|insert\s+into|delete\s+from|truncate)\s+(table\s+)?(public\.)?(accounts|ledger_entries)\y') order by 1;
\echo === where accounts.balance is assigned
select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind='f' and p.prosrc ~* 'set\s+[^;]*\ybalance\s*=' order by 1;
\echo === triggers on accounts / ledger_entries / audit_logs / transactions
select c.relname || ' | ' || t.tgname || ' | ' || pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and c.relnamespace='public'::regnamespace and c.relname in ('accounts','ledger_entries','audit_logs','transactions') order by 1;
\echo === indexes on ledger_entries
select indexdef from pg_indexes where schemaname='public' and tablename='ledger_entries' order by 1;
