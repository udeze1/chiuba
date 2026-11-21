#!/bin/bash
# DAY 48 (re-run of the Day 45 script, output redirected to the Day 48 folder): regression of the EXISTING SQL suites against a throwaway LOCAL database opfund_verify_d48r = baseline + Stage 3.2a pilot + 20261123090000 (+ the minimum seed rows the older suites expect), then DROPPED.
# The older suites are run UNCHANGED except for two documented, mechanical copies (originals untouched): (1) Day 25 suites carry a guard that only allows the database named opfund_verify_v: the COPY allows opfund_verify_d48r instead;
# (2) the Day 36 pilot suite seats a founder on a non-founder role (a state the new rules forbid): the COPY performs that one fixture INSERT under session_replication_role=replica. Nothing else is altered.
cd "$(git rev-parse --show-toplevel)" || { echo "STOP: not inside the repository"; exit 2; }; export PATH=~/chiuba-tools/pgsql/bin:$PATH
E=docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day48_local_e2e_verification; T=backend/tests/audit/sql
# local-only rig files (PostgREST config with throwaway credentials, local shim copy, scratch SQL copies) live in $SP, OUTSIDE the repository; set RIG_SCRATCH to relocate it
SP="${RIG_SCRATCH:-$HOME/chiuba-tools/scratch/rig_files}"; mkdir -p "$SP"
DB=opfund_verify_d48r; P0="psql.exe -X -h 127.0.0.1 -p 5432 -U postgres -At"; P="$P0 -d $DB"
$P0 -d postgres -c "select current_setting('data_directory')" | grep -q "rehearsal-data-2026-10-29-leadership" || { echo "STOP: not the local rig"; exit 2; }
$P0 -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
# Day 51: the build script now also applies the TRACKED identity migrations; this script applies them explicitly below, so the build is limited to the baseline state (MIGRATIONS_UP_TO=20261121100000): each migration is applied exactly once.
MIGRATIONS_UP_TO=20261121100000 bash scripts/build-fresh-database.sh $DB 5432 >/dev/null 2>&1 || { echo "build failed"; exit 2; }
$P -v ON_ERROR_STOP=1 -f supabase/proposed/20261122090000_staff_identity_pilot.sql >/dev/null && $P -v ON_ERROR_STOP=1 -f supabase/proposed/20261123090000_founder_authority_protection.sql >/dev/null || { echo "apply failed"; exit 2; }
echo "identity: $($P -c "select current_database()||'|'||inet_server_port()||'|'||current_user")"
# DAY 48 addition: the Day 45 founder-protection SQL suite itself (75 checks) on this freshly migrated database, BEFORE the seed below (the suite builds its own organisation; a second founder_owner role elsewhere would change what the bootstrap check sees)
$P -f backend/tests/audit/sql/founder_authority_protection.sql > $E/regress_day45_founder_authority_protection.log 2>&1; echo "== day45_founder_authority_protection: $(grep -E '^SUMMARY' $E/regress_day45_founder_authority_protection.log)"
# the seed the older suites expect: one organisation with the five role templates and the two unassigned seats
$P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into admin_roles (org_id,name,permissions) select gen_random_uuid(),'founder_owner','{"*": true}'::jsonb;
insert into admin_roles (org_id,name,permissions) select org_id,'operations','{"manage_support": true, "manage_disputes": true, "flag_transactions": true, "view_audit_health": true, "view_financial_trace": true}' from admin_roles where name='founder_owner';
insert into admin_roles (org_id,name,permissions) select org_id,'read_only_auditor','{"view_financial_trace": true, "view_audit_health": true, "view_retention": true}' from admin_roles where name='founder_owner';
SQL
# pilot suite: copy with the one invalid-state fixture under replica mode
sed "s/^INSERT INTO public.founder_positions (position, status, admin_user_id, assigned_at) SELECT 'founder_1'/SET LOCAL session_replication_role = replica; INSERT INTO public.founder_positions (position, status, admin_user_id, assigned_at) SELECT 'founder_1'/; s/^INSERT INTO public.founder_positions (position, status) VALUES ('founder_2', 'unassigned');/INSERT INTO public.founder_positions (position, status) VALUES ('founder_2', 'unassigned'); RESET session_replication_role;/" $T/staff_identity_pilot.sql > $SP/d36_pilot_copy.sql
sed "s/opfund_verify_v/opfund_verify_d48r/g" $T/admin_authority_founder_security.sql > $SP/d25_founder_copy.sql
sed "s/opfund_verify_v/opfund_verify_d48r/g" $T/admin_authority_audit_atomicity.sql > $SP/d25_atomicity_copy.sql
for pair in "day36_pilot:$SP/d36_pilot_copy.sql" "day25_founder_security:$SP/d25_founder_copy.sql" "day25_audit_atomicity:$SP/d25_atomicity_copy.sql" "staff_rbac_day28:$T/staff_rbac.sql"; do
  n=${pair%%:*}; f=${pair#*:}
  $P -f $f > $E/regress_$n.log 2>&1
  echo "== $n: PASS=$(grep -c 'RESULT|PASS' $E/regress_$n.log) FAIL=$(grep -c 'RESULT|FAIL' $E/regress_$n.log) SQL_ERRORS=$(grep -c 'ERROR' $E/regress_$n.log) allpassed_marker=$(grep -c 'ALL STAFF CHECKS PASSED' $E/regress_$n.log)"
done
$P0 -d postgres -c "drop database $DB"
