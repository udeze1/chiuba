#!/bin/bash
# Day 51 note (each migration must be applied exactly once): the database must be in the baseline state (build with MIGRATIONS_UP_TO=20261121100000 bash scripts/build-fresh-database.sh <db> 5432) because the pilot is applied by this script; a default build already applies it.
# DAY 36 MUTATION CONTROL (disposable database opfund_verify_d36 ONLY): re-introduce the fail-open bug found on the first SQL run (an absent manage_admins key evaluates to NULL and the IF does not raise) into staff_revoke_member, run the
# live pilot suite, and require that it FAILS; then restore the real function and prove its body md5 equals the migration's. Proves the live suite is not vacuous.
cd "$(git rev-parse --show-toplevel)" || { echo "STOP: not inside the repository"; exit 2; }; export PATH=~/chiuba-tools/pgsql/bin:$PATH
E=docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day36_stage3_2a_local_identity_pilot; EW=$(cygpath -w "$PWD/$E")
# local-only rig files (PostgREST config with throwaway credentials, local shim copy, scratch SQL copies) live in $SP, OUTSIDE the repository; set RIG_SCRATCH to relocate it
SP="${RIG_SCRATCH:-$HOME/chiuba-tools/scratch/rig_files}"; SPW=$(cygpath -w "$SP"); mkdir -p "$SP"
DB=opfund_verify_d36; P0="psql.exe -X -h 127.0.0.1 -p 5432 -U postgres -At"; P="$P0 -d $DB -v ON_ERROR_STOP=1"
MIG=supabase/proposed/20261122090000_staff_identity_pilot.sql
ident() { local i; i=$($P -c "select current_database()||'|'||inet_server_port()||'|'||current_user"); echo "identity: $i"; [ "$i" = "$DB|5432|postgres" ] || { echo "STOP: identity mismatch"; exit 2; }; }
echo "=== START $(date -Iseconds)"; ident
md5_real=$($P -c "select md5(prosrc) from pg_proc where proname='staff_revoke_member' and pronamespace='public'::regnamespace"); echo "md5 of the REAL function before the mutation: $md5_real"
# extract the function text from the migration and build the mutant (COALESCE removed: NULL slips through the IF)
awk '/^CREATE OR REPLACE FUNCTION public.staff_revoke_member/{f=1} f{print} /^\$fn\$;/{if(f){exit}}' $MIG > $E/_real_fn.sql
node -e '
const fs=require("fs");const E=process.argv[1];let s=fs.readFileSync(E+"/_real_fn.sql","utf8");
const real="COALESCE(a.actor_permissions -> \x27manage_admins\x27 = \x27true\x27::jsonb, false)";const mut="a.actor_permissions -> \x27manage_admins\x27 = \x27true\x27::jsonb";
if(!s.includes(real)){console.log("MUTATION ANCHOR MISSING");process.exit(1)}
fs.writeFileSync(E+"/_mutant_fn.sql",s.split(real).join(mut));console.log("mutant built (COALESCE removed)");' $E || exit 2
$P -f $E/_mutant_fn.sql > /dev/null && echo "mutant installed; md5 now: $($P -c "select md5(prosrc) from pg_proc where proname='staff_revoke_member' and pronamespace='public'::regnamespace")"
rm -f $E/monitor.stop; MPID=$(powershell.exe -NoProfile -Command "(Start-Process powershell -ArgumentList '-NoProfile','-File','$EW\..\day33_stage2_backend_schema_closure\memory_monitor.ps1','-Csv','$EW\memory_samples_mutation.csv','-StopFile','$EW\monitor.stop' -WindowStyle Hidden -PassThru).Id" | tr -d '\r')
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$EW\start_postgrest_d36.ps1" -Conf "$SPW\postgrest_d36.conf" -LogDir "$EW" > $E/_pgr.txt 2>&1; PGPID=$(tr -d '\r' < $E/_pgr.txt | sed -n 's/POSTGREST_PID=//p'); rm -f $E/_pgr.txt
(node $E/proxy_d36.js > $E/proxy_d36_mutation.out 2> $E/proxy_d36_mutation.err &); sleep 3; PXPID=$(netstat -ano | grep -E ":54369 .*LISTENING" | awk '{print $5}' | head -1)
stop_all() { [ -n "$PGPID" ] && powershell.exe -NoProfile -Command "Stop-Process -Id $PGPID -Force -ErrorAction SilentlyContinue" >/dev/null 2>&1; [ -n "$PXPID" ] && taskkill //PID $PXPID //F >/dev/null 2>&1; touch $E/monitor.stop; sleep 2; powershell.exe -NoProfile -Command "Stop-Process -Id $MPID -Force -ErrorAction SilentlyContinue" >/dev/null 2>&1; echo "postgrest running: $(tasklist | grep -ci postgrest); shim listening: $(netstat -ano | grep -cE ':54369 .*LISTENING')"; }
trap stop_all EXIT
[ -n "$PGPID" ] && [ -n "$PXPID" ] || { echo "BLOCKED: services did not start"; exit 3; }
timeout 250 bash $E/run_live_d36.sh --maxWorkers=1 --reporter=verbose tests/audit/staff-identity-pilot.live.test.ts > $E/live_pilot_MUTANT_output.log 2>&1; RC=$?
echo "vitest exit with the MUTANT installed = $RC (must be NON-zero)"; sed -E 's/\x1b\[[0-9;]*m//g' $E/live_pilot_MUTANT_output.log | tr -d '\r' | grep -E "Test Files|Tests  " | cut -c1-160
sed -E 's/\x1b\[[0-9;]*m//g' $E/live_pilot_MUTANT_output.log | tr -d '\r' | grep -E "^\s+×" | sed -E 's#tests/audit/staff-identity-pilot.live.test.ts > ##; s/ [0-9]+ms$//' | cut -c1-200
# restore the real function and prove it
$P -f $E/_real_fn.sql > /dev/null; md5_after=$($P -c "select md5(prosrc) from pg_proc where proname='staff_revoke_member' and pronamespace='public'::regnamespace"); echo "md5 after RESTORE: $md5_after ($([ "$md5_after" = "$md5_real" ] && echo IDENTICAL to the real function || echo DIFFERENT))"
$P -c "select p.proname, pg_get_userbyid(p.proowner), p.prosecdef, coalesce(p.proconfig::text,''), coalesce(p.proacl::text,'') from pg_proc p where proname='staff_revoke_member' and pronamespace='public'::regnamespace"
rm -f $E/_real_fn.sql $E/_mutant_fn.sql
echo "=== END $(date -Iseconds)"
