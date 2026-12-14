-- ROLLED-BACK follow-up probe (fixes two probe artefacts of probe 1). Nothing is committed: the block ends with RAISE EXCEPTION.
DO $p$
declare r text[] := '{}'; a uuid; st public.account_status; frz public.account_status;
begin
  select id, account_status into a, st from public.accounts where account_type='user_main' and account_status='active' order by id limit 1;
  select e.enumlabel::public.account_status into frz from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='account_status' and e.enumlabel in ('frozen','suspended') order by e.enumlabel limit 1;
  execute 'set local role service_role';
  begin
    update public.accounts set account_status = frz where id=a;
    update public.accounts set account_status = st where id=a;
    r := r || format('E5 freeze (%s) then restore (%s) as service_role: PASS', frz, st);
  exception when others then r := r || ('E5 freeze/restore: FAIL ' || sqlerrm); end;
  execute 'reset role';
  -- no pending trigger events at this point (nothing deferred was queued by a balance change in this block)
  begin truncate public.accounts cascade; r := r || 'owner TRUNCATE accounts: ALLOWED -> FAIL';
  exception when others then r := r || ('owner TRUNCATE accounts: blocked -> ' || sqlerrm); end;
  raise exception E'PROBE2_RESULTS (rolled back, nothing committed)\n%', array_to_string(r, E'\n');
end $p$;
