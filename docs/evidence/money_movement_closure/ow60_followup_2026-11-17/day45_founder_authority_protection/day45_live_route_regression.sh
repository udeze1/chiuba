#!/bin/bash
# DAY 45: LIVE ROUTE regression against a throwaway LOCAL database opfund_verify_d45l = baseline + Stage 3.2a pilot + 20261123090000, behind a local PostgREST (54368) and the local shim (54369), then everything stopped and the database DROPPED.
# Re-uses the Day 36 rig UNCHANGED apart from the database name (copies of its PostgREST config and shim live in the scratchpad; credentials are local-only and never written to the evidence folder).
# Suites: Day 34 constrained route suite (41 tests) and the Day 36 live pilot suite, exactly as they ran on Day 36.
cd "$(git rev-parse --show-toplevel)" || { echo "STOP: not inside the repository"; exit 2; }; export PATH=~/chiuba-tools/pgsql/bin:$PATH
E=docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day45_founder_authority_protection; D36=docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day36_stage3_2a_local_identity_pilot
# local-only rig files (PostgREST config with throwaway credentials, local shim copy, scratch SQL copies) live in $SP, OUTSIDE the repository; set RIG_SCRATCH to relocate it
SP="${RIG_SCRATCH:-$HOME/chiuba-tools/scratch/rig_files}"; SPW=$(cygpath -w "$SP"); EW=$(cygpath -w "$PWD/$E"); mkdir -p "$SP"
DB=opfund_verify_d45l; P0="psql.exe -X -h 127.0.0.1 -p 5432 -U postgres -At"; P="$P0 -d $DB"
$P0 -d postgres -c "select current_setting('data_directory')" | grep -q "rehearsal-data-2026-10-29-leadership" || { echo "STOP: not the local rig"; exit 2; }
netstat -ano | grep -E ":5436[89] .*LISTENING" && { echo "STOP: ports 54368/54369 in use"; exit 2; }
$P0 -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
# Day 51: the build script now also applies the TRACKED identity migrations; this script applies them explicitly below, so the build is limited to the baseline state (MIGRATIONS_UP_TO=20261121100000): each migration is applied exactly once.
MIGRATIONS_UP_TO=20261121100000 bash scripts/build-fresh-database.sh $DB 5432 >/dev/null 2>&1 || { echo "build failed"; exit 2; }
$P -v ON_ERROR_STOP=1 -f supabase/proposed/20261122090000_staff_identity_pilot.sql >/dev/null && $P -v ON_ERROR_STOP=1 -f supabase/proposed/20261123090000_founder_authority_protection.sql >/dev/null || { echo "apply failed"; exit 2; }
ident() { local i; i=$($P -c "select current_database()||'|'||inet_server_port()||'|'||current_user"); echo "identity: $i"; [ "$i" = "$DB|5432|postgres" ] || { echo "STOP: identity mismatch"; exit 2; }; }
ident
APP_ORG=$(grep '^CHIUBA_ORG_ID=' backend/.env | cut -d= -f2 | tr -d '\r"')
$P -c "insert into admin_roles (org_id, name, permissions) values ('$APP_ORG', 'ZZ_TEST d45 seed ordinary role', '{\"manage_support\": true}')" >/dev/null
# local-only copies of the Day 36 PostgREST config and shim, pointed at the d45l database
sed "s/opfund_verify_d36/$DB/g" $SP/postgrest_d36.conf > $SP/postgrest_d45l.conf
sed "s/opfund_verify_d36/$DB/g" $D36/proxy_d36.js > $SP/proxy_d45l.js
sed "s/opfund_verify_d36/$DB/g; s/postgrest_d36/postgrest_d45l/g; s#\$LogDir\\\\postgrest_d45l#\$LogDir\\\\postgrest_d45l#g" $D36/run_live_d36.sh > $SP/run_live_d45l.sh
sed "s/postgrest_d36/postgrest_d45l/g" $D36/start_postgrest_d36.ps1 > $SP/start_postgrest_d45l.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$SPW\\start_postgrest_d45l.ps1" -Conf "$SPW\\postgrest_d45l.conf" -LogDir "$SPW" > $SP/postgrest_start.txt 2>&1
SPOUT=$(tr -d '\r' < $SP/postgrest_start.txt); echo "PostgREST: $SPOUT"; PGPID=$(echo "$SPOUT" | sed -n 's/POSTGREST_PID=//p')
(node $SP/proxy_d45l.js > $SP/proxy_d45l.out 2> $SP/proxy_d45l.err &); sleep 3; PXPID=$(netstat -ano | grep -E ":54369 .*LISTENING" | awk '{print $5}' | head -1); echo "shim pid=$PXPID"
stop_all() { echo "--- stopping what this task started"; [ -n "$PGPID" ] && powershell.exe -NoProfile -Command "Stop-Process -Id $PGPID -Force -ErrorAction SilentlyContinue" >/dev/null 2>&1; [ -n "$PXPID" ] && taskkill //PID $PXPID //F >/dev/null 2>&1; sleep 2
  echo "postgrest running: $(tasklist | grep -ci postgrest); shim listening: $(netstat -ano | grep -cE ':54369 .*LISTENING'); postgrest port listening: $(netstat -ano | grep -cE ':54368 .*LISTENING')"; $P0 -d postgres -c "drop database if exists $DB"; }
trap stop_all EXIT
[ -n "$PGPID" ] && [ -n "$PXPID" ] || { echo "BLOCKED: services did not start"; exit 3; }
CONN=$($P0 -d postgres -c "select coalesce(string_agg(datname||'='||n, ', '),'none') from (select datname, count(*) n from pg_stat_activity where usename='authenticator' group by 1) s"); echo "PostgREST connections by database: $CONN"
case "$CONN" in ${DB}=[0-9]*) ;; *) echo "STOP: API stack not connected to $DB only"; exit 2;; esac
echo "runner pins TEST_DB_NAME=$DB: $(grep -c "TEST_DB_NAME=$DB" $SP/run_live_d45l.sh); shim 54369: $(grep -c '127.0.0.1:54369' $SP/run_live_d45l.sh)"
echo "--- Day 34 constrained route suite (41 tests on Day 36)"; ident
timeout 280 bash $SP/run_live_d45l.sh --maxWorkers=1 --reporter=verbose tests/audit/admin-authority-routes.constrained.fresh.live.test.ts > $E/live_route_regression_output.log 2>&1; echo "vitest exit=$?"
sed -E 's/\x1b\[[0-9;]*m//g' $E/live_route_regression_output.log | tr -d '\r' | grep -E "\[test target database\]|Test Files|Tests  " | cut -c1-200
echo "--- Day 36 live pilot suite"; ident
timeout 280 bash $SP/run_live_d45l.sh --maxWorkers=1 --reporter=verbose tests/audit/staff-identity-pilot.live.test.ts > $E/live_pilot_output.log 2>&1; echo "vitest exit=$?"
sed -E 's/\x1b\[[0-9;]*m//g' $E/live_pilot_output.log | tr -d '\r' | grep -E "\[test target database\]|Test Files|Tests  " | cut -c1-200
