#!/bin/bash
# TRANSACTIONAL EXECUTION evidence for migration 20261116120000, on the disposable PRE-correction database opfund_verify_r only.
export PATH="$HOME/chiuba-tools/pgsql/bin:$PATH"
R=/c/Users/DELL/chiuba; M=$R/supabase/migrations/20261116120000_financial_integrity_privilege_boundary.sql
SP="/c/Users/DELL/AppData/Local/Temp/claude/d48295bb99944d65/a9035ef1-ceb0-4ce6-ae01-7cd417b7d23e/scratchpad"; DB=opfund_verify_r
[ "$(sha256sum $M | cut -d' ' -f1)" = "f309f7286239d7b06a1d8e2cdce4756e6fbca1f0bd39281f639c24fd56671bd5" ] || { echo "HASH MISMATCH"; exit 1; }
state() { psql.exe -h 127.0.0.1 -p 5432 -U postgres -d $DB -At -f "$SP/gate_state.sql" > "$1"; }
check_unchanged() { state "$SP/ev/atom_after_$1.json"; node "$SP/cmp_state.js" "$SP/ev/gate_R0_pre.json" "$SP/ev/atom_after_$1.json" | sed 's/^/    /'; }
echo "target: $(psql.exe -h 127.0.0.1 -p 5432 -U postgres -d $DB -At -c "select current_database() || ' | service_role accounts acl before: ' || relacl::text from pg_class where relname='accounts' and relnamespace='public'::regnamespace")"
LINES=$(wc -l < $M); echo "migration lines: $LINES"
inject() { # $1 = label, $2 = line number AFTER which a failing statement is inserted (outside any dollar-quoted body)
  awk -v n="$2" -v l="$1" '{print} NR==n {print "SELECT 1/0 AS injected_failure_" l ";"}' $M > "$SP/inject_$1.sql"
}
echo; echo "### A1 failure injected right after the TRUNCATE guards (before the balance check and privileges), executed as a FILE (psql -f)"
L1=$(grep -n "CREATE TRIGGER trg_accounts_no_truncate" $M | cut -d: -f1); inject a1 $L1
psql.exe -h 127.0.0.1 -p 5432 -U postgres -v ON_ERROR_STOP=1 -d $DB -f "$SP/inject_a1.sql" 2>&1 | grep -E "ERROR|COMMIT" | cut -c1-120; echo "  -> state vs pre-migration:"; check_unchanged a1
echo; echo "### A2 failure injected after the privilege section but before COMMIT, executed as ONE multi-statement query string (psql -c), the way a single query call carries a file"
L2=$(grep -n "GRANT SELECT, INSERT ON public.audit_logs TO service_role;" $M | cut -d: -f1); inject a2 $L2
psql.exe -h 127.0.0.1 -p 5432 -U postgres -d $DB -c "$(cat "$SP/inject_a2.sql")" 2>&1 | grep -E "ERROR|COMMIT" | cut -c1-120; echo "  -> state vs pre-migration:"; check_unchanged a2
echo; echo "### A3 failure injected in the MIDDLE of the grants (after accounts, before ledger_entries)"
L3=$(grep -n "GRANT UPDATE (account_status, updated_at) ON public.accounts TO service_role;" $M | cut -d: -f1); inject a3 $L3
psql.exe -h 127.0.0.1 -p 5432 -U postgres -v ON_ERROR_STOP=1 -d $DB -f "$SP/inject_a3.sql" 2>&1 | grep -E "ERROR|COMMIT" | cut -c1-120; echo "  -> state vs pre-migration:"; check_unchanged a3
echo; echo "### A4 LIVE-TRAFFIC SAFETY: another session holds an ACCESS EXCLUSIVE lock on accounts for 14 s; the migration must give up after its 5 s lock_timeout and change nothing"
psql.exe -h 127.0.0.1 -p 5432 -U postgres -d $DB -c "begin; lock table public.accounts in access exclusive mode; select pg_sleep(14); rollback;" > /dev/null 2>&1 &
BG=$!; sleep 2; T0=$(date +%s)
psql.exe -h 127.0.0.1 -p 5432 -U postgres -v ON_ERROR_STOP=1 -d $DB -f $M 2>&1 | grep -E "ERROR|COMMIT" | cut -c1-140; T1=$(date +%s); echo "  migration gave up after $((T1-T0)) s (lock_timeout is 5 s)"
wait $BG; echo "  -> state vs pre-migration:"; check_unchanged a4
echo; echo "### A5 control: the unmodified migration then succeeds on the same database (so the refusals above were caused by the injected failures / lock, not by the migration)"
psql.exe -h 127.0.0.1 -p 5432 -U postgres -v ON_ERROR_STOP=1 -d $DB -f $M 2>&1 | grep -E "ERROR|COMMIT"; state "$SP/ev/atom_applied.json"; node "$SP/cmp_state.js" "$SP/ev/gate_R1_applied.json" "$SP/ev/atom_applied.json" | sed 's/^/    applied state equals the earlier applied state: /'
echo; echo "DONE"
