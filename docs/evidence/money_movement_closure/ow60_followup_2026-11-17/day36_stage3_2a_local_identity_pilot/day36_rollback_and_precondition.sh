#!/bin/bash
# Day 51 note (each migration must be applied exactly once): the database must be in the baseline state (build with MIGRATIONS_UP_TO=20261121100000 bash scripts/build-fresh-database.sh <db> 5432) because the pilot is applied and rolled back by this script; a default build already applies it.
# DAY 36: (1) migration PRECONDITION against a duplicate-active-administrator fixture (must refuse, name the ids, change nothing) and (2) ROLLBACK rehearsal of the additive pilot. DISPOSABLE database opfund_verify_d36 ONLY.
cd "$(git rev-parse --show-toplevel)" || { echo "STOP: not inside the repository"; exit 2; }; export PATH=~/chiuba-tools/pgsql/bin:$PATH
E=docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day36_stage3_2a_local_identity_pilot
DB=opfund_verify_d36; P0="psql.exe -X -h 127.0.0.1 -p 5432 -U postgres -At"; P="$P0 -d $DB"
UP=supabase/proposed/20261122090000_staff_identity_pilot.sql; DOWN=supabase/proposed/20261122090000_staff_identity_pilot.down.sql
ident() { local i; i=$($P -c "select current_database()||'|'||inet_server_port()||'|'||current_user"); echo "identity: $i"; [ "$i" = "$DB|5432|postgres" ] || { echo "STOP: identity mismatch"; exit 2; }; }
FPQ() { PGOPTIONS="-c timezone=UTC" $P0 -d $DB -F '~~~' -f supabase/baseline/schema_fingerprint.sql; }
FNQ() { $P -F '|' -c "select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', md5(p.prosrc), pg_get_userbyid(p.proowner), p.prosecdef::text, coalesce(p.proconfig::text,''), coalesce(p.proacl::text,'') from pg_proc p where p.pronamespace='public'::regnamespace order by 1"; }
echo "=== START $(date -Iseconds)"; ident
echo "--- 1. rollback rehearsal: apply the DOWN script (additive pilot only)"
$P -v ON_ERROR_STOP=1 -f $DOWN > $E/rollback_down_output.txt 2>&1; echo "down exit=$?"; tail -3 $E/rollback_down_output.txt
FPQ > $E/fingerprint_after_down.txt 2>/dev/null; FNQ > $E/functions_after_down.txt
node $E/compare_schema.js $E fingerprint_before.txt fingerprint_after_down.txt functions_before.txt functions_after_down.txt | tee $E/schema_delta_down_vs_baseline.txt | head -3; diff -q $E/fingerprint_before.txt $E/fingerprint_after_down.txt > /dev/null && echo "after ROLLBACK the catalog fingerprint is IDENTICAL to the fresh baseline build (5115 entries)"; diff -q $E/functions_before.txt $E/functions_after_down.txt > /dev/null && echo "after ROLLBACK the 159 public functions are IDENTICAL (bodies, owners, grants)"
echo "pilot objects left: $($P -c "select count(*) from pg_proc where pronamespace='public'::regnamespace and proname in ('staff_actor','staff_whoami','staff_revoke_member')") functions, $($P -c "select count(*) from pg_indexes where indexname='admin_users_one_active_per_user'") index"
echo; echo "--- 2. precondition: a duplicate ACTIVE administrator fixture must make the migration REFUSE (inside a rolled-back transaction)"
grep -vE '^(BEGIN|COMMIT);$' $UP > $E/_up_stripped.sql
{ echo "\\set ON_ERROR_STOP off"; echo "BEGIN;"
  echo "INSERT INTO public.admin_roles (id, org_id, name, permissions) VALUES ('11111111-1111-4111-8111-111111111111', gen_random_uuid(), 'ZZ_TEST d36 precondition role', '{\"manage_support\": true}');"
  echo "INSERT INTO public.admin_users (id, org_id, user_id, role_id, is_active) SELECT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', org_id, '22222222-2222-4222-8222-222222222222', id, true FROM public.admin_roles WHERE id = '11111111-1111-4111-8111-111111111111';"
  echo "INSERT INTO public.admin_users (id, org_id, user_id, role_id, is_active) SELECT 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', org_id, '22222222-2222-4222-8222-222222222222', id, true FROM public.admin_roles WHERE id = '11111111-1111-4111-8111-111111111111';"
  echo "INSERT INTO public.admin_users (id, org_id, user_id, role_id, is_active) SELECT 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', org_id, '22222222-2222-4222-8222-222222222222', id, false FROM public.admin_roles WHERE id = '11111111-1111-4111-8111-111111111111';"
  echo "SELECT 'FP_BEFORE|' || md5(string_agg(id::text || user_id::text || is_active::text || coalesce(role_id::text,'-'), ',' ORDER BY id)) || '|rows=' || count(*) FROM public.admin_users;"
  echo "SAVEPOINT s;"; echo "\\i $E/_up_stripped.sql"; echo "ROLLBACK TO s;"
  echo "SELECT 'FP_AFTER_REFUSAL|' || md5(string_agg(id::text || user_id::text || is_active::text || coalesce(role_id::text,'-'), ',' ORDER BY id)) || '|rows=' || count(*) FROM public.admin_users;"
  echo "SELECT 'INDEX_PRESENT_AFTER_REFUSAL|' || count(*) FROM pg_indexes WHERE indexname = 'admin_users_one_active_per_user';"
  echo "SELECT 'PILOT_FUNCTIONS_AFTER_REFUSAL|' || count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('staff_actor','staff_whoami','staff_revoke_member');"
  echo "ROLLBACK;"; } > $E/_precondition.sql
$P -f $E/_precondition.sql > $E/precondition_duplicate_fixture_output.txt 2>&1
grep -E "Refusing|^FP_|^INDEX_PRESENT|^PILOT_FUNCTIONS" $E/precondition_duplicate_fixture_output.txt | sed -E 's/psql:[^ ]+ //' | cut -c1-330
b=$(grep '^FP_BEFORE' $E/precondition_duplicate_fixture_output.txt | cut -d'|' -f2-); a=$(grep '^FP_AFTER_REFUSAL' $E/precondition_duplicate_fixture_output.txt | cut -d'|' -f2-)
echo "RESULT precondition: names both offending ids: $(grep 'Refusing' $E/precondition_duplicate_fixture_output.txt | grep -q 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' && grep 'Refusing' $E/precondition_duplicate_fixture_output.txt | grep -q 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' && echo PASS || echo FAIL); does NOT name the inactive history row: $(grep 'Refusing' $E/precondition_duplicate_fixture_output.txt | grep -q 'cccccccc' && echo FAIL || echo PASS); no administrator row changed (fingerprint equal): $([ "$b" = "$a" ] && echo PASS || echo FAIL); index not created: $(grep -q '^INDEX_PRESENT_AFTER_REFUSAL|0' $E/precondition_duplicate_fixture_output.txt && echo PASS || echo FAIL); no pilot function created: $(grep -q '^PILOT_FUNCTIONS_AFTER_REFUSAL|0' $E/precondition_duplicate_fixture_output.txt && echo PASS || echo FAIL)"
echo "fixture rows persisted? $($P -c "select count(*) from public.admin_users where id in ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','cccccccc-cccc-4ccc-8ccc-cccccccccccc')") (must be 0)"
echo; echo "--- 3. re-apply the migration on the clean database (so the end state equals the tested state)"
$P -v ON_ERROR_STOP=1 -f $UP > $E/migration_reapply_local.txt 2>&1; echo "re-apply exit=$?"
FPQ > $E/fingerprint_after_reapply.txt 2>/dev/null; FNQ > $E/functions_after_reapply.txt
diff -q $E/fingerprint_after_migration.txt $E/fingerprint_after_reapply.txt > /dev/null && echo "after re-apply the catalog fingerprint equals the first post-migration fingerprint" || echo "RE-APPLY FINGERPRINT DIFFERS from the first post-migration capture (expected if the migration text changed since: see report)"
node $E/compare_schema.js $E fingerprint_before.txt fingerprint_after_reapply.txt functions_before.txt functions_after_reapply.txt | tee $E/schema_delta_final_vs_baseline.txt | head -12 | cut -c1-170
rm -f $E/_up_stripped.sql $E/_precondition.sql
echo "=== END $(date -Iseconds)"
