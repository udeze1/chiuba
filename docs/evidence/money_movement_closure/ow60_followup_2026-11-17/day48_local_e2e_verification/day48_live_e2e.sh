#!/bin/bash
# DAY 48: complete LOCAL request-to-database verification of the Day 47 JWT-bound invitation redemption.
# Throwaway LOCAL database opfund_verify_d48e = baseline + Stage 3.2a pilot + Day 45 founder protection, behind a local PostgREST (54368) and the local shim (54369); everything stopped and the database DROPPED at the end.
# ISOLATION: the backend .env file is NOT read and NOT loaded (DOTENV_CONFIG_PATH points the dotenv loader at an empty file); SUPABASE_URL is the local shim; the key material is generated from a local-only throwaway secret.
# Local-only copies of the Day 36 PostgREST config and shim live in the scratchpad (the config holds local-only credentials and is never written to the evidence folder).
cd "$(git rev-parse --show-toplevel)" || { echo "STOP: not inside the repository"; exit 2; }; export PATH=~/chiuba-tools/pgsql/bin:$PATH
E=docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day48_local_e2e_verification; D36=docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day36_stage3_2a_local_identity_pilot
# local-only rig files (PostgREST config with throwaway credentials, local shim copy, scratch SQL copies) live in $SP, OUTSIDE the repository; set RIG_SCRATCH to relocate it
SP="${RIG_SCRATCH:-$HOME/chiuba-tools/scratch/rig_files}"; SPW=$(cygpath -w "$SP"); mkdir -p "$SP"
DB=opfund_verify_d48e; P0="psql.exe -X -h 127.0.0.1 -p 5432 -U postgres -At"; P="$P0 -d $DB"
echo "=== local cluster identity"; $P0 -d postgres -c "select 'data_directory='||current_setting('data_directory')||' port='||inet_server_port()||' listen='||current_setting('listen_addresses')"
$P0 -d postgres -c "select current_setting('data_directory')" | grep -q "rehearsal-data-2026-10-29-leadership" || { echo "STOP: not the local rig"; exit 2; }
netstat -ano | grep -E ":5436[89] .*LISTENING" && { echo "STOP: ports 54368/54369 in use"; exit 2; }
$P0 -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
# Day 51: the build script now also applies the TRACKED identity migrations; this script applies them explicitly below, so the build is limited to the baseline state (MIGRATIONS_UP_TO=20261121100000): each migration is applied exactly once.
MIGRATIONS_UP_TO=20261121100000 bash scripts/build-fresh-database.sh $DB 5432 > $E/build_output.txt 2>&1 || { echo "build failed"; exit 2; }
$P -v ON_ERROR_STOP=1 -f supabase/proposed/20261122090000_staff_identity_pilot.sql > $E/migration_pilot_apply.txt 2>&1 && $P -v ON_ERROR_STOP=1 -f supabase/proposed/20261123090000_founder_authority_protection.sql > $E/migration_day45_apply.txt 2>&1 || { echo "apply failed"; exit 2; }
sha256sum supabase/proposed/20261122090000_staff_identity_pilot.sql supabase/proposed/20261123090000_founder_authority_protection.sql | tee $E/migration_sha256.txt
ident() { local i; i=$($P -c "select current_database()||'|'||inet_server_port()||'|'||current_user"); echo "identity: $i"; [ "$i" = "$DB|5432|postgres" ] || { echo "STOP: identity mismatch"; exit 2; }; }
ident
# seed: the roles the older HTTP suite expects (a fresh database has none); a throwaway organisation only
SEED_ORG=$($P -c "select gen_random_uuid()")
$P -v ON_ERROR_STOP=1 -c "insert into admin_roles (org_id, name, permissions) values ('$SEED_ORG','read_only_auditor','{\"view_financial_trace\": true, \"view_audit_health\": true, \"view_retention\": true}'), ('$SEED_ORG','finance_reconciliation','{\"manage_finance_inputs\": true, \"view_money_integrity\": true}'), ('$SEED_ORG','founder_owner','{\"*\": true}')" >/dev/null
$P -c "insert into admin_roles (org_id, name, permissions) values ('$SEED_ORG', 'ZZ_TEST d48 seed ordinary role', '{\"manage_support\": true}')" >/dev/null
# the older HTTP suite creates customer fixtures through the shared helper, which needs the test-origin policy OPEN: this is a disposable non-production database, so it is opened here (owner session)
$P -v ON_ERROR_STOP=1 -c "insert into test_origin_policy (id, allow_test_origin, note) values (true, true, 'day48 disposable') on conflict (id) do update set allow_test_origin = true" >/dev/null || echo "NOTE: could not open test-origin policy"
# local-only copies of the Day 36 PostgREST config and shim, pointed at this database
sed "s/opfund_verify_d36/$DB/g" $SP/postgrest_d36.conf > $SP/postgrest_d48e.conf
sed "s/opfund_verify_d36/$DB/g" $D36/proxy_d36.js > $SP/proxy_d48e.js
sed "s/postgrest_d36/postgrest_d48e/g" $D36/start_postgrest_d36.ps1 > $SP/start_postgrest_d48e.ps1
: > $SP/empty.env
$P -v ON_ERROR_STOP=1 -f $SP/zz_d48_claims.sql >/dev/null || echo "NOTE: claims witness not created"     # copy of this file: day48_zz_claims_witness.sql
echo "PostgREST config (credentials hidden):"; sed -E 's/(jwt-secret *= *).*/\1<hidden>/; s#(postgres://[^:]+:)[^@]*@#\1<hidden>@#' $SP/postgrest_d48e.conf | tee $E/postgrest_config_REDACTED.txt
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$SPW\\start_postgrest_d48e.ps1" -Conf "$SPW\\postgrest_d48e.conf" -LogDir "$SPW" > $SP/postgrest_start.txt 2>&1
SPOUT=$(tr -d '\r' < $SP/postgrest_start.txt); echo "PostgREST: $SPOUT"; PGPID=$(echo "$SPOUT" | sed -n 's/POSTGREST_PID=//p')
(node $SP/proxy_d48e.js > $SP/proxy_d48e.out 2> $SP/proxy_d48e.err &); sleep 3; PXPID=$(netstat -ano | grep -E ":54369 .*LISTENING" | awk '{print $5}' | head -1); echo "shim pid=$PXPID"
stop_all() { echo "--- stopping what this task started"; [ -n "$PGPID" ] && powershell.exe -NoProfile -Command "Stop-Process -Id $PGPID -Force -ErrorAction SilentlyContinue" >/dev/null 2>&1; [ -n "$PXPID" ] && taskkill //PID $PXPID //F >/dev/null 2>&1; sleep 2
  echo "postgrest running: $(tasklist | grep -ci postgrest); shim listening: $(netstat -ano | grep -cE ':54369 .*LISTENING'); postgrest port listening: $(netstat -ano | grep -cE ':54368 .*LISTENING')"; $P0 -d postgres -c "drop database if exists $DB"; }
trap stop_all EXIT
[ -n "$PGPID" ] && [ -n "$PXPID" ] || { echo "BLOCKED: services did not start"; exit 3; }
CONN=$($P0 -d postgres -c "select coalesce(string_agg(datname||'='||n, ', '),'none') from (select datname, count(*) n from pg_stat_activity where usename='authenticator' group by 1) s"); echo "PostgREST connections by database: $CONN"
case "$CONN" in ${DB}=[0-9]*) ;; *) echo "STOP: API stack not connected to $DB only"; exit 2;; esac
echo "listening sockets of the stack (must all be 127.0.0.1):"; netstat -ano | grep LISTENING | grep -E ":(5432|54368|54369) "
echo "non-loopback established connections owned by the PostgREST/shim processes: $(netstat -ano | grep ESTABLISHED | awk -v a=$PGPID -v b=$PXPID '$5!="" && ($NF==a || $NF==b) && $3 !~ /^127\.0\.0\.1/ && $3 !~ /^\[::1\]/ {c++} END {print c+0}')"
# the environment every suite below runs in
cat > $SP/run_live_d48e.sh <<RUN
#!/bin/bash
export PATH="\$HOME/chiuba-tools/pgsql/bin:\$PATH"
cd "$(git rev-parse --show-toplevel)/backend"
export DOTENV_CONFIG_PATH=\$(cygpath -w $SP/empty.env)
export SUPABASE_URL=http://127.0.0.1:54369
export SUPABASE_SERVICE_ROLE_KEY=\$(node $HOME/chiuba-tools/rehearsal_env.js service)
export SUPABASE_ANON_KEY=\$(node $HOME/chiuba-tools/rehearsal_env.js anon)
export SUPABASE_PUBLISHABLE_KEY=\$(node $HOME/chiuba-tools/rehearsal_env.js anon)
export CHIUBA_ORG_ID=$SEED_ORG
export TEST_DB_UTC_OFFSET_HOURS=1 TEST_POLICY_DB=$DB TEST_DB_NAME=$DB OPCTL_IDENTITY_APPLIED=1 FIB_APPLIED=1 STAFF_IDENTITY_PILOT_APPLIED=1 FOUNDER_AUTHORITY_APPLIED=1
export TEST_ORIGIN_MARKING=1 TWOPIN_LIVE=1 ALLOW_LIVE_TESTS=1 VFD_MOCK_MODE=true SMS_MOCK_MODE=true EMAIL_MOCK_MODE=true PUSH_MOCK_MODE=true GEO_MOCK_MODE=true OTP_MOCK_MODE=true
exec npx vitest run --config vitest.live.config.ts "\$@"
RUN
echo "runner pins TEST_DB_NAME=$DB: $(grep -c "TEST_DB_NAME=$DB" $SP/run_live_d48e.sh); empty dotenv file bytes: $(wc -c < $SP/empty.env); backend env file referenced by the runner: $(grep -c 'backend/.env' $SP/run_live_d48e.sh)"
echo "hosted markers in the runner environment (names only): $( (export SUPABASE_URL=http://127.0.0.1:54369; env | grep -ci -E 'supabase\.co|pjvspgmciblnmmulkena') )"
run() { local name=$1; shift; echo "--- $name"; ident; timeout 550 bash $SP/run_live_d48e.sh --maxWorkers=1 --reporter=verbose "$@" > $E/$name.log 2>&1; echo "vitest exit=$?"
  sed -E 's/\x1b\[[0-9;]*m//g' $E/$name.log | tr -d '\r' | grep -E "\[test target database\]|Test Files|Tests  |Skipped|skipped" | cut -c1-200; }
# order matters: the Day 34 suite requires a world with NO active owner, so the clean-world suites run first
run live_day34_constrained_routes tests/audit/admin-authority-routes.constrained.fresh.live.test.ts
run live_day36_pilot tests/audit/staff-identity-pilot.live.test.ts
run live_http_routes_activation tests/audit/admin-routes-http.live.test.ts -t "staff administration and activation routes"
run live_http_routes_whole_file tests/audit/admin-routes-http.live.test.ts
run live_e2e_jwt_redemption tests/audit/staff-activation-jwt-redemption.live.test.ts
echo "=== after the suites"; ident; $P -c "select 'leftover pilot/test helpers: '||count(*) from pg_proc where proname like 'zz_d48%'"
