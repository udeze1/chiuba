#!/bin/bash
# Day 51 note (each migration must be applied exactly once): the database must be baseline + pilot only (build with MIGRATIONS_UP_TO=20261122090000 bash scripts/build-fresh-database.sh <db> 5432) because the Day 45 migration is applied by this script; a default build already applies it.
# DAY 45: apply / test / rollback rehearsal on the DISPOSABLE local database opfund_verify_d45 ONLY (baseline 2026-11-20 + Stage 3.2a pilot already applied by the caller). Never any hosted database.
# usage: day45_migrate_and_test.sh <step>   steps: before | pretest | apply | posttest | down | reapply
cd "$(git rev-parse --show-toplevel)" || { echo "STOP: not inside the repository"; exit 2; }; export PATH=~/chiuba-tools/pgsql/bin:$PATH
E=docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day45_founder_authority_protection
DB=opfund_verify_d45; P0="psql.exe -X -h 127.0.0.1 -p 5432 -U postgres -At"; P="$P0 -d $DB"
UP=supabase/proposed/20261123090000_founder_authority_protection.sql; DOWN=supabase/proposed/20261123090000_founder_authority_protection.down.sql
ident() { local i; i=$($P -c "select current_database()||'|'||inet_server_port()||'|'||current_user||'|'||current_setting('data_directory')"); echo "identity: $i"; case "$i" in "$DB|5432|postgres|$HOME/chiuba-tools/rehearsal-data-2026-10-29-leadership") ;; *) echo "STOP: identity mismatch"; exit 2;; esac; }
FPQ() { PGOPTIONS="-c timezone=UTC" $P0 -d $DB -F '~~~' -f supabase/baseline/schema_fingerprint.sql; }
FNQ() { $P -F '|' -c "select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', md5(p.prosrc), pg_get_userbyid(p.proowner), p.prosecdef::text, coalesce(p.proconfig::text,''), coalesce(p.proacl::text,'') from pg_proc p where p.pronamespace='public'::regnamespace order by 1"; }
echo "=== $1 $(date -Iseconds)"; ident
case "$1" in
 before)  FPQ > $E/fingerprint_before.txt 2>/dev/null; FNQ > $E/functions_before.txt; wc -l $E/fingerprint_before.txt $E/functions_before.txt;;
 pretest) $P -f backend/tests/audit/sql/founder_authority_protection.sql > $E/sql_tests_BEFORE_migration.log 2>&1; grep -E "SUMMARY" $E/sql_tests_BEFORE_migration.log;;
 apply)   $P -v ON_ERROR_STOP=1 -f $UP > $E/migration_apply_local.txt 2>&1; echo "apply exit=$?"; tail -3 $E/migration_apply_local.txt; FPQ > $E/fingerprint_after_migration.txt 2>/dev/null; FNQ > $E/functions_after_migration.txt;;
 posttest) $P -f backend/tests/audit/sql/founder_authority_protection.sql > $E/sql_tests_AFTER_migration.log 2>&1; grep -E "SUMMARY|FAILED" $E/sql_tests_AFTER_migration.log;;
 down)    $P -v ON_ERROR_STOP=1 -f $DOWN > $E/rollback_down_output.txt 2>&1; echo "down exit=$?"; tail -3 $E/rollback_down_output.txt; FPQ > $E/fingerprint_after_down.txt 2>/dev/null; FNQ > $E/functions_after_down.txt
          diff -q $E/fingerprint_before.txt $E/fingerprint_after_down.txt && echo "ROLLBACK: catalog fingerprint IDENTICAL to before"; diff -q $E/functions_before.txt $E/functions_after_down.txt && echo "ROLLBACK: function bodies/owners/grants IDENTICAL to before";;
 reapply) $P -v ON_ERROR_STOP=1 -f $UP > $E/migration_reapply_local.txt 2>&1; echo "reapply exit=$?"; FPQ > $E/fingerprint_after_reapply.txt 2>/dev/null; FNQ > $E/functions_after_reapply.txt
          diff -q $E/fingerprint_after_migration.txt $E/fingerprint_after_reapply.txt && echo "REAPPLY: fingerprint equals first post-migration"; diff -q $E/functions_after_migration.txt $E/functions_after_reapply.txt && echo "REAPPLY: functions equal first post-migration";;
esac
