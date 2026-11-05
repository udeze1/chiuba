#!/bin/bash
# Rebuilds ONLY the disposable database s3_verify (in the fresh local cluster on 127.0.0.1:54350) from the schema-only dump of the local test stack, then applies the
# two migrations under test. Refuses any other host/port/database. Touches no other cluster, data directory or backup.
set -eu
export PATH="$HOME/chiuba-tools/pgsql/bin:$PATH"; export VFD_MOCK_MODE=true
HOST=127.0.0.1; PORT=54350; DB=s3_verify; M="$(cd "$(dirname "$0")/../../supabase/migrations" && pwd)"
P="psql -h $HOST -p $PORT -U postgres -X -q"
[ "$($P -d postgres -Atc 'show port')" = "$PORT" ] || { echo "REFUSING: not the expected cluster"; exit 2; }
$P -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
$P -d $DB -f "$HOME/chiuba-tools/s1repl/evid_schema.sql" > /dev/null 2> "$HOME/chiuba-tools/s3verify/restore.err"
echo "schema restore errors: $(grep -ci error "$HOME/chiuba-tools/s3verify/restore.err" || true)"
for f in 20261102100000_group_obligation_exemptions.sql 20261103100000_failure_attributions.sql; do echo "applying $f"; $P -d $DB -v ON_ERROR_STOP=1 -f "$M/$f" > /dev/null && echo "  applied (exit 0)"; done
