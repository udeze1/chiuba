#!/bin/bash
# Day 51 note (each migration must be applied exactly once): baseline state + the pilot (20261122090000) applied by the caller. Build the database with: MIGRATIONS_UP_TO=20261121100000 bash scripts/build-fresh-database.sh <db> 5432, then apply the pilot once; a default build already applies both identity migrations.
# DAY 36 / Stage 3.2a live verification on the DISPOSABLE database opfund_verify_d36 ONLY (baseline 2026-11-20 + the pilot migration, applied by the caller beforehand). Sequential. Chiuba-dev, V and production are not touched.
# Phase R: the Day 34 regression suite (41 tests) with the pilot INSTALLED: existing behaviour must be unchanged.  Phase P: the new live pilot suite.
cd "$(git rev-parse --show-toplevel)" || { echo "STOP: not inside the repository"; exit 2; }; export PATH=~/chiuba-tools/pgsql/bin:$PATH
E=docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day36_stage3_2a_local_identity_pilot; EW=$(cygpath -w "$PWD/$E")
# local-only rig files (PostgREST config with throwaway credentials, local shim copy, scratch SQL copies) live in $SP, OUTSIDE the repository; set RIG_SCRATCH to relocate it
SP="${RIG_SCRATCH:-$HOME/chiuba-tools/scratch/rig_files}"; SPW=$(cygpath -w "$SP"); mkdir -p "$SP"
DB=opfund_verify_d36; P0="psql.exe -X -h 127.0.0.1 -p 5432 -U postgres -At"; P="$P0 -d $DB"
free() { powershell.exe -NoProfile -Command '[int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)' | tr -d '\r'; }
gate() { local f i; for i in 1 2 3 4 5 6; do f=$(free); echo "memory gate: free=${f}MB (target >=1000, minimum >=600, abort floor 250)"; [ "$f" -ge 600 ] && return 0; sleep 10; done; echo "BLOCKED: below 600 MB"; exit 3; }
ident() { local i; i=$($P -c "select current_database()||'|'||inet_server_port()||'|'||current_user"); echo "identity: $i"; [ "$i" = "$DB|5432|postgres" ] || { echo "STOP: identity mismatch"; exit 2; }; }
FPQ() { PGOPTIONS="-c timezone=UTC" $P0 -d $DB -F '~~~' -f supabase/baseline/schema_fingerprint.sql; }
FNQ() { $P -F '|' -c "select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', md5(p.prosrc), pg_get_userbyid(p.proowner), p.prosecdef::text, coalesce(p.proconfig::text,''), coalesce(p.proacl::text,'') from pg_proc p where p.pronamespace='public'::regnamespace order by 1"; }
echo "=== START $(date -Iseconds)"; ident; gate
[ "$($P -c "select to_regprocedure('public.staff_whoami()') is not null")" = "t" ] || { echo "STOP: pilot migration not installed"; exit 2; }
FPQ > $E/fingerprint_before_tests.txt 2>/dev/null; FNQ > $E/functions_before_tests.txt
echo "seeded org for the regression suite = the application's configured org id (as on Day 34)"
APP_ORG=$(grep '^CHIUBA_ORG_ID=' backend/.env | cut -d= -f2 | tr -d '\r"'); $P -c "insert into admin_roles (org_id, name, permissions) values ('$APP_ORG', 'ZZ_TEST d36 seed ordinary role', '{\"manage_support\": true}') returning id" | head -1 > /dev/null
$P -f docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day25_admin_authority_tests/snapshot.sql | tee $E/counts_before_tests.txt
rm -f $E/monitor.stop $E/memory_samples.csv $E/memory_samples.csv.abort
MPID=$(powershell.exe -NoProfile -Command "(Start-Process powershell -ArgumentList '-NoProfile','-File','$EW\..\day33_stage2_backend_schema_closure\memory_monitor.ps1','-Csv','$EW\memory_samples.csv','-StopFile','$EW\monitor.stop' -WindowStyle Hidden -PassThru).Id" | tr -d '\r'); echo "memory monitor pid=$MPID"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$EW\start_postgrest_d36.ps1" -Conf "$SPW\postgrest_d36.conf" -LogDir "$EW" > $E/postgrest_start_output.txt 2>&1; SPOUT=$(tr -d '\r' < $E/postgrest_start_output.txt); echo "PostgREST: $SPOUT"; PGPID=$(echo "$SPOUT" | sed -n 's/POSTGREST_PID=//p')
(node $E/proxy_d36.js > $E/proxy_d36.out 2> $E/proxy_d36.err &); sleep 3; PXPID=$(netstat -ano | grep -E ":54369 .*LISTENING" | awk '{print $5}' | head -1); echo "shim pid=$PXPID"
stop_all() { echo "--- stopping what this task started"; [ -n "$PGPID" ] && powershell.exe -NoProfile -Command "Stop-Process -Id $PGPID -Force -ErrorAction SilentlyContinue" >/dev/null 2>&1; [ -n "$PXPID" ] && taskkill //PID $PXPID //F >/dev/null 2>&1; touch $E/monitor.stop; sleep 2; powershell.exe -NoProfile -Command "Stop-Process -Id $MPID -Force -ErrorAction SilentlyContinue" >/dev/null 2>&1; echo "postgrest running: $(tasklist | grep -ci postgrest); shim listening: $(netstat -ano | grep -cE ':54369 .*LISTENING'); postgrest port listening: $(netstat -ano | grep -cE ':54368 .*LISTENING')"; }
trap stop_all EXIT
[ -n "$PGPID" ] && [ -n "$PXPID" ] || { echo "BLOCKED: services did not start"; exit 3; }
CONN=$($P0 -d postgres -c "select coalesce(string_agg(datname||'='||n, ', '),'none') from (select datname, count(*) n from pg_stat_activity where usename='authenticator' group by 1) s"); echo "PostgREST connections by database: $CONN"
case "$CONN" in ${DB}=[0-9]*) ;; *) echo "STOP: API stack not connected to $DB only"; exit 2;; esac
echo "runner pins TEST_DB_NAME=$DB: $(grep -c "TEST_DB_NAME=$DB" $E/run_live_d36.sh); shim 54369: $(grep -c '127.0.0.1:54369' $E/run_live_d36.sh); publishable key env set: $(grep -c SUPABASE_PUBLISHABLE_KEY $E/run_live_d36.sh); the secret key is not the publishable key: yes (anon-role JWT from rehearsal_env.js anon)"
echo; echo "--- PHASE R: regression (Day 34 constrained suite, 41 tests) with the pilot installed"; gate; ident; S0=$(date +%s)
timeout 280 bash $E/run_live_d36.sh --maxWorkers=1 --reporter=verbose tests/audit/admin-authority-routes.constrained.fresh.live.test.ts > $E/live_regression_output.log 2>&1; RC=$?
echo "vitest exit=$RC duration=$(( $(date +%s)-S0 ))s"; sed -E 's/\x1b\[[0-9;]*m//g' $E/live_regression_output.log | tr -d '\r' | grep -E "\[test target database\]|Test Files|Tests  |\[d25 cleanup\]" | cut -c1-200
echo; echo "--- PHASE P: the pilot live suite"; gate; ident; S0=$(date +%s)
timeout 280 bash $E/run_live_d36.sh --maxWorkers=1 --reporter=verbose tests/audit/staff-identity-pilot.live.test.ts > $E/live_pilot_output.log 2>&1; RC=$?
echo "vitest exit=$RC duration=$(( $(date +%s)-S0 ))s; memory abort marker: $([ -f $E/memory_samples.csv.abort ] && echo YES || echo no)"; sed -E 's/\x1b\[[0-9;]*m//g' $E/live_pilot_output.log | tr -d '\r' | grep -E "\[test target database\]|Test Files|Tests  " | cut -c1-200
echo; echo "--- AFTER"; ident; $P -f docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day25_admin_authority_tests/snapshot.sql | tee $E/counts_after_tests.txt
FPQ > $E/fingerprint_after_tests.txt 2>/dev/null; FNQ > $E/functions_after_tests.txt
diff -q $E/fingerprint_before_tests.txt $E/fingerprint_after_tests.txt > /dev/null && echo "schema fingerprint UNCHANGED by the test runs" || echo "SCHEMA FINGERPRINT CHANGED"; diff -q $E/functions_before_tests.txt $E/functions_after_tests.txt > /dev/null && echo "function definitions/owners/grants UNCHANGED by the test runs" || echo "FUNCTIONS CHANGED"
echo "founder_positions rows: $($P -c 'select count(*) from founder_positions') (baseline holds none; must stay 0); active administrators left: $($P -c 'select count(*) from admin_users where is_active') (synthetic rows are deactivated, never deleted, by test convention)"
echo "=== END $(date -Iseconds)"
