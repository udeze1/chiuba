#!/bin/bash
# Runs ONE R053_MATRIX-gated live test against the scratch database evid_matrix (the database those tests were built for). psql-only tests: no PostgREST stack is used.
#   usage: run_guarded_matrix_test.sh <label> <test-file>
set -u
LABEL="${1:?label}"; FILE="${2:?test file}"; DB=evid_matrix
export PATH="$HOME/chiuba-tools/pgsql/bin:$PATH"
OUT=~/chiuba-tools/runs/closure8; mkdir -p "$OUT"
P="psql.exe -h 127.0.0.1 -p 5432 -U postgres -At"
echo "=== TARGET IDENTITY ($(date -Iseconds))"
$P -d "$DB" -c "select 'database=' || current_database() || ' | port=' || inet_server_port() || ' | ' || split_part(version(), ',', 1) || ' | size=' || pg_size_pretty(pg_database_size(current_database()))" || exit 2
$P -d "$DB" -c "select 'precondition: guarded_* functions=' || (select count(*) from pg_proc where proname like 'guarded_%') || ' (expected 0: the proposals are applied INSIDE the tests) | transactions=' || (select count(*) from public.transactions)"
DISK=$(powershell -NoProfile -Command "[math]::Round((Get-PSDrive C).Free/1GB,2)" | tr -d '\r'); echo "disk free: ${DISK} GB"; awk "BEGIN{exit !($DISK < 0.4)}" && { echo "REFUSED: disk below 0.4 GB"; exit 2; }
echo "test file: $FILE | label: $LABEL | TEST_DB_NAME=$DB (R-053 SQL is NOT applied by this test)"
grep -q -i "restrict_function_execute" ~/chiuba-tools/../chiuba/backend/$FILE && { echo "REFUSED: $FILE applies the R-053 SQL; needs explicit founder approval"; exit 2; }
export TEST_DB_NAME="$DB"
# run_one_live.sh enforces the 1000 MB RAM rule; the matrix runner is passed as the runner script
cd ~/chiuba-tools && RUN_TIMEOUT="${RUN_TIMEOUT:-1500}" ./run_one_live.sh /c/Users/DELL/chiuba-tools/s1verify/run_matrix.sh "$LABEL" "$FILE"
echo "=== LOG: $OUT/$LABEL.log"; grep -E "\[test target database\]" "$OUT/$LABEL.log" | sort | uniq -c | head -3
