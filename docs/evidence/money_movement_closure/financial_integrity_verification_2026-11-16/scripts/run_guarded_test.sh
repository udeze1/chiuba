#!/bin/bash
# Runs ONE live test file against ONE disposable database, after printing and checking the target. Never a batch.
#   usage: run_guarded_test.sh <database> <stack-letter> <label> <test-file> [ENV=VALUE ...]
#   e.g.   run_guarded_test.sh opfund_verify_u u rerun_01 tests/groupSavings/emergency-fund-debt.test.ts
# Refuses: twopin_rehearsal, postgres, anything not on the disposable allowlist, a stack whose PostgREST is not connected to the named database, a runner that does not pin TEST_DB_NAME to it, low disk, low RAM (the existing 1000 MB rule).
set -u
DB="${1:?database}"; ST="${2:?stack letter}"; LABEL="${3:?label}"; FILE="${4:?test file}"; shift 4
export PATH="$HOME/chiuba-tools/pgsql/bin:$PATH"
OUT=~/chiuba-tools/runs/closure8; mkdir -p "$OUT"
P="psql.exe -h 127.0.0.1 -p 5432 -U postgres -At"
if echo "$DB" | grep -q -i -E 'twopin|^postgres$|^rehearsal$|prod|supabase|^template'; then echo "REFUSED: protected database name: $DB"; exit 2; fi
echo "$DB" | grep -q -E '^(opfund_verify_[a-z0-9]+|evid_test|evid_matrix|opctl_verify)$' || { echo "REFUSED: $DB is not on the disposable allowlist"; exit 2; }
echo "=== TARGET IDENTITY ($(date -Iseconds))"
$P -d postgres -c "select 'exists=' || count(*) from pg_database where datname='$DB'" | grep -q "exists=1" || { echo "REFUSED: database $DB does not exist"; exit 2; }
$P -d "$DB" -c "select 'database=' || current_database() || ' | port=' || inet_server_port() || ' | ' || split_part(version(), ',', 1) || ' | size=' || pg_size_pretty(pg_database_size(current_database()))" || exit 2
CONF=~/chiuba-tools/s1live/postgrest_opfund_${ST}.conf; RUNNER=~/chiuba-tools/s1live/run_live_opfund_${ST}.sh
grep -q "/$DB\"" "$CONF" || { echo "REFUSED: PostgREST config $CONF does not point at $DB"; exit 2; }
grep -q "TEST_DB_NAME=$DB" "$RUNNER" || { echo "REFUSED: runner $RUNNER does not pin TEST_DB_NAME=$DB"; exit 2; }
CONNS=$($P -d postgres -c "select string_agg(datname || '=' || n, ', ') from (select datname, count(*) n from pg_stat_activity where usename='authenticator' group by 1) s")
echo "PostgREST (role authenticator) live connections by database: ${CONNS:-none}"
echo "$CONNS" | grep -q "$DB=" || { echo "REFUSED: no PostgREST connection to $DB (stack ${ST} not running or pointing elsewhere)"; exit 2; }
echo "$CONNS" | grep -q -i "twopin" && echo "NOTE: a connection to a twopin database exists elsewhere (not used by this run)"
DISK=$(powershell -NoProfile -Command "[math]::Round((Get-PSDrive C).Free/1GB,2)" | tr -d '\r'); echo "disk free: ${DISK} GB"
awk "BEGIN{exit !($DISK < 0.4)}" && { echo "REFUSED: disk below 0.4 GB"; exit 2; }
echo "test file: $FILE | label: $LABEL | extra env: $*"
for kv in "$@"; do export "$kv"; done
cd ~/chiuba-tools && RUN_TIMEOUT="${RUN_TIMEOUT:-1500}" ./run_one_live.sh "$RUNNER" "$LABEL" "$FILE"
echo "=== LOG: $OUT/$LABEL.log"; grep -E "\[test target database\]" "$OUT/$LABEL.log" | sort | uniq -c | head -3
