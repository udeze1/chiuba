#!/bin/bash
# DAY 39: local grant-restriction rehearsal on a DISPOSABLE database opfund_verify_d39 ONLY (127.0.0.1:5432, built from the repo baseline). Chiuba-dev and production are not touched. Nothing here uses the Supabase CLI.
cd "$(git rev-parse --show-toplevel)" || { echo "STOP: not inside the repository"; exit 2; }; export PATH=~/chiuba-tools/pgsql/bin:$PATH
R=docs/evidence/money_movement_closure/ow60_followup_2026-11-17
E=$R/day39_a1_read_only_preflight; E36=$R/day36_stage3_2a_local_identity_pilot
DB=opfund_verify_d39; P0="psql.exe -X -h 127.0.0.1 -p 5432 -U postgres -At"; P="$P0 -d $DB"
UP=supabase/proposed/20261122090000_staff_identity_pilot.sql; DOWN=supabase/proposed/20261122090000_staff_identity_pilot.down.sql
free() { powershell.exe -NoProfile -Command '[int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)' | tr -d '\r'; }
ident() { local i; i=$($P -c "select current_database()||'|'||inet_server_port()||'|'||current_user"); echo "identity: $i"; [ "$i" = "$DB|5432|postgres" ] || { echo "STOP: identity mismatch"; exit 2; }; }
FPQ() { PGOPTIONS="-c timezone=UTC" $P0 -d $DB -F '~~~' -f supabase/baseline/schema_fingerprint.sql; }
FNQ() { $P -F '|' -c "select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', md5(p.prosrc), pg_get_userbyid(p.proowner), p.prosecdef::text, coalesce(p.proconfig::text,''), coalesce(p.proacl::text,'') from pg_proc p where p.pronamespace='public'::regnamespace order by 1"; }
ACL() { $P -F '|' -c "select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', coalesce(p.proacl::text,'') from pg_proc p where p.pronamespace='public'::regnamespace order by 1"; }
cmp_delta() { node $E36/compare_schema.js $E "$1" "$2" "$3" "$4"; }
sql_suite() { $P0 -d $DB -f "$1" 2>&1 | sed -E 's/^psql:[^ ]+ //' > "$2"; echo "  $(grep -c 'RESULT|PASS' $2) PASS, $(grep -c 'RESULT|FAIL' $2) FAIL  ($2)"; grep 'RESULT|FAIL' $2 | cut -c1-260; }
echo "=== START $(date -Iseconds)"
F=$(free); echo "memory free ${F} MB (gate: >=600)"; [ "$F" -ge 600 ] || { echo "BLOCKED: memory"; exit 3; }
if ! $P0 -d postgres -c "select 1" >/dev/null 2>&1; then
  pg_ctl.exe -D $HOME/chiuba-tools/rehearsal-data -o "-p 5432 -c listen_addresses=127.0.0.1" -l $E/pg_start.log -w start > $E/pg_start_out.txt 2>&1; echo "cluster start exit=$?"
fi
$P0 -d postgres -c "select version()" | cut -c1-60
# Day 51: the build script now also applies the TRACKED identity migrations; this script applies them explicitly below, so the build is limited to the baseline state (MIGRATIONS_UP_TO=20261121100000): each migration is applied exactly once.
MIGRATIONS_UP_TO=20261121100000 bash scripts/build-fresh-database.sh $DB 5432 > $E/build_output.txt 2>&1; echo "build exit=$?"; tail -2 $E/build_output.txt
ident
FPQ > $E/fp_0_baseline.txt 2>/dev/null; FNQ > $E/fn_0_baseline.txt; ACL > $E/acl_0_baseline.txt
echo "--- 1. apply the EXACT migration; hash recorded at the moment of apply"
sha256sum $UP $DOWN | tee $E/migration_sha256_at_apply.txt
$P -v ON_ERROR_STOP=1 -f $UP > $E/migration_apply_output.txt 2>&1; echo "apply exit=$?"
FPQ > $E/fp_1_after_migration.txt 2>/dev/null; FNQ > $E/fn_1_after_migration.txt; ACL > $E/acl_1_after_migration.txt
cmp_delta fp_0_baseline.txt fp_1_after_migration.txt fn_0_baseline.txt fn_1_after_migration.txt | tee $E/delta_0_to_1_migration.txt | head -3
echo "function-body md5 recorded now vs the Day 36 tested values:"; grep -E "^staff_" $E/fn_1_after_migration.txt | cut -d'|' -f1,2
echo "--- 2. ORIGINAL-state regression: the Day 36 84-check SQL suite"
ident; sql_suite backend/tests/audit/sql/staff_identity_pilot.sql $E/sql_original_state_run1.log
echo "--- 3. REHEARSE the restriction: REVOKE EXECUTE ON staff_revoke_member FROM authenticated"
$P -v ON_ERROR_STOP=1 -f $E/rehearsal_revoke.sql > $E/revoke_output.txt 2>&1; echo "revoke exit=$? ($(tr '\n' ' ' < $E/revoke_output.txt))"
FPQ > $E/fp_2_after_revoke.txt 2>/dev/null; FNQ > $E/fn_2_after_revoke.txt; ACL > $E/acl_2_after_revoke.txt
cmp_delta fp_1_after_migration.txt fp_2_after_revoke.txt fn_1_after_migration.txt fn_2_after_revoke.txt | tee $E/delta_1_to_2_revoke.txt | head -6
echo "ACL diff (after migration vs after revoke):"; diff $E/acl_1_after_migration.txt $E/acl_2_after_revoke.txt | tee $E/acl_diff_1_to_2.txt
echo "--- 4. narrowed-state positive and negative tests"
ident; sql_suite $E/grant_restriction_rehearsal_tests.sql $E/sql_narrowed_state.log
echo "--- 5. REVERSE it: GRANT EXECUTE back; must restore the exact original grants and behaviour"
$P -v ON_ERROR_STOP=1 -f $E/rehearsal_regrant.sql > $E/regrant_output.txt 2>&1; echo "regrant exit=$? ($(tr '\n' ' ' < $E/regrant_output.txt))"
FPQ > $E/fp_3_after_regrant.txt 2>/dev/null; FNQ > $E/fn_3_after_regrant.txt; ACL > $E/acl_3_after_regrant.txt
diff -q $E/fp_1_after_migration.txt $E/fp_3_after_regrant.txt >/dev/null && echo "catalog fingerprint after REGRANT == after migration: IDENTICAL" || echo "FINGERPRINT DIFFERS after regrant"
diff -q $E/fn_1_after_migration.txt $E/fn_3_after_regrant.txt >/dev/null && echo "all public function definitions/owners/ACLs after REGRANT == after migration: IDENTICAL" || echo "FUNCTIONS DIFFER after regrant"
diff -q $E/acl_1_after_migration.txt $E/acl_3_after_regrant.txt >/dev/null && echo "ACL listing after REGRANT == after migration: IDENTICAL (byte for byte)" || echo "ACL LISTING DIFFERS"
echo "original-state regression again after the restore:"; ident; sql_suite backend/tests/audit/sql/staff_identity_pilot.sql $E/sql_original_state_run2_after_restore.log
echo "--- 6. the DOWN script from the NARROWED state must still restore the baseline exactly"
$P -v ON_ERROR_STOP=1 -f $E/rehearsal_revoke.sql > /dev/null 2>&1
$P -v ON_ERROR_STOP=1 -f $DOWN > $E/down_from_narrowed_output.txt 2>&1; echo "down exit=$?"
FPQ > $E/fp_4_after_down.txt 2>/dev/null; FNQ > $E/fn_4_after_down.txt; ACL > $E/acl_4_after_down.txt
diff -q $E/fp_0_baseline.txt $E/fp_4_after_down.txt >/dev/null && echo "after DOWN (from the narrowed state) the catalog fingerprint == fresh baseline: IDENTICAL" || echo "FINGERPRINT DIFFERS after down"
diff -q $E/fn_0_baseline.txt $E/fn_4_after_down.txt >/dev/null && echo "public functions == baseline: IDENTICAL" || echo "FUNCTIONS DIFFER after down"
diff -q $E/acl_0_baseline.txt $E/acl_4_after_down.txt >/dev/null && echo "public function ACLs == baseline: IDENTICAL" || echo "ACL DIFFERS after down"
echo "--- cleanup"; ident
$P0 -d postgres -c "drop database $DB" > $E/throwaway_db_dropped.txt 2>&1; echo "drop exit=$?"
pg_ctl.exe -D $HOME/chiuba-tools/rehearsal-data stop -m fast -w > $E/pg_stop_output.txt 2>&1; echo "cluster stop exit=$?; postgres processes left: $(tasklist | grep -ci postgres)"
echo "=== END $(date -Iseconds)"
