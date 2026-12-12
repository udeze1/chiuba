#!/bin/bash
# Builds a FRESH, LOCAL, DISPOSABLE CHiUBA database from supabase/baseline (prerequisites + schema baseline), then applies any later tracked migration.
# Refuses anything that is not a local address and anything that is not an EMPTY database. Never touches a hosted project.
#
#   Usage: scripts/build-fresh-database.sh <database-name> [port]        (PostgreSQL client tools on PATH; server on 127.0.0.1; default port 5432; user postgres)
#
# What it does NOT do (on purpose): it never applies the held migration 20261104110000 (dual-run store, awaiting counsel) nor anything in supabase/proposed/.
set -euo pipefail
DB="${1:?usage: build-fresh-database.sh <database-name> [port]}"; PORT="${2:-5432}"; HOST=127.0.0.1; USER=postgres
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; BASE="$ROOT/supabase/baseline"
BASELINE="$(ls "$BASE"/chiuba_schema_baseline_*.sql | sort | tail -1)"
CUTOFF=20261121100000     # the last migration version already contained in the baseline (update together with the baseline)
# R-01 (Day 107): migrations whose version is BELOW the cutoff but which are NOT in the baseline. They were authored with earlier version numbers and applied to Chiuba-dev AFTER the baseline snapshot was taken (the baseline
# has no guard_transaction_facts, no set_account_status, no requester_id on account_restriction_overrides ...), so the rule "apply versions greater than the cutoff" skipped them and later migrations failed their prerequisite checks
# (for example 20261125110000: 'prerequisite missing: apply 20261119110000 first'). They are applied here, in version order, before the newer ones. No migration file is modified. Remove an entry only when the baseline is regenerated to include it.
PRE_BASELINE_GAP=" 20261116130000 20261117110000 20261117120000 20261117140000 20261117150000 20261117160000 20261118120000 20261119110000 20261119115000 20261120130000 "
HELD="20261104110000"                                                # never applied automatically
# Day 51: optional upper bound. MIGRATIONS_UP_TO=<14-digit version> applies only migrations with CUTOFF < version <= that bound (default: every tracked migration newer than the baseline).
# A test script that applies a migration ITSELF builds with the bound set to the version just before it, so every migration is applied exactly once (the build alone now applies the tracked identity migrations 20261122090000 and 20261123090000).
UPTO="${MIGRATIONS_UP_TO:-99999999999999}"
case "$UPTO" in [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]) ;; *) echo "REFUSING: MIGRATIONS_UP_TO must be a 14-digit migration version"; exit 2;; esac
case "$DB" in postgres|template0|template1|rehearsal|twopin_rehearsal|*prod*|*supabase*|*pjvspgmciblnmmulkena*) echo "REFUSING: $DB is a protected or production-like database name"; exit 2;; esac
P="psql -h $HOST -p $PORT -U $USER -X -q -v ON_ERROR_STOP=1"
case "$HOST" in 127.0.0.1|localhost) ;; *) echo "REFUSING: not a local address"; exit 2;; esac
$P -d postgres -Atc "select 1" >/dev/null || { echo "cannot reach PostgreSQL on $HOST:$PORT"; exit 2; }
if [ "$($P -d postgres -Atc "select count(*) from pg_database where datname='$DB'")" = "0" ]; then $P -d postgres -c "create database \"$DB\""; fi
if [ "$($P -d "$DB" -Atc "select count(*) from pg_tables where schemaname='public'")" != "0" ]; then echo "REFUSING: database $DB is not empty"; exit 2; fi
echo "1/3 platform prerequisites";  $P -d "$DB" -f "$BASE/fresh_database_prerequisites.sql"
echo "2/3 schema baseline";         $P -d "$DB" -f "$BASELINE"
echo "3/3 migrations newer than the baseline (version > $CUTOFF and <= $UPTO), excluding the held one"
for f in $(ls "$ROOT"/supabase/migrations/*.sql | sort); do v="$(basename "$f" | cut -d_ -f1)"
  case "$v" in ''|*[!0-9]*) continue;; esac
  gap=0; case "$PRE_BASELINE_GAP" in *" $v "*) gap=1;; esac
  if { [ "$v" -gt "$CUTOFF" ] || [ "$gap" = 1 ]; } && [ "$v" -le "$UPTO" ] && [ "$v" != "$HELD" ]; then echo "  applying $(basename "$f")"; $P -d "$DB" -f "$f"; fi
done
echo "done. Compare with Chiuba-dev: run supabase/baseline/schema_fingerprint.sql here and diff against chiuba_schema_fingerprint_*.json"
