#!/bin/bash
# DAY 48 (re-run of the Day 45 script, output redirected to the Day 48 folder): GENUINE concurrency proof: separate psql sessions (separate server backend processes) on a throwaway LOCAL database opfund_verify_d48c, built fresh from the baseline + pilot + 20261123090000, then DROPPED.
# Session A holds its transaction open (pg_sleep) while session B starts, so the two overlap in time; B's elapsed time proves it waited on A's locks. Never any hosted database.
cd "$(git rev-parse --show-toplevel)" || { echo "STOP: not inside the repository"; exit 2; }; export PATH=~/chiuba-tools/pgsql/bin:$PATH
W=$(mktemp -d)
DB=opfund_verify_d48c; P0="psql.exe -X -h 127.0.0.1 -p 5432 -U postgres -At"; P="$P0 -d $DB"
$P0 -d postgres -c "select current_setting('data_directory')" | grep -q "rehearsal-data-2026-10-29-leadership" || { echo "STOP: not the local rig"; exit 2; }
$P0 -d postgres -c "drop database if exists $DB" >/dev/null
# Day 51: the build script now also applies the TRACKED identity migrations; this script applies them explicitly below, so the build is limited to the baseline state (MIGRATIONS_UP_TO=20261121100000): each migration is applied exactly once.
MIGRATIONS_UP_TO=20261121100000 bash scripts/build-fresh-database.sh $DB 5432 >/dev/null 2>&1 || { echo "build failed"; exit 2; }
$P -v ON_ERROR_STOP=1 -f supabase/proposed/20261122090000_staff_identity_pilot.sql >/dev/null && $P -v ON_ERROR_STOP=1 -f supabase/proposed/20261123090000_founder_authority_protection.sql >/dev/null || { echo "apply failed"; exit 2; }
echo "identity: $($P -c "select current_database()||'|'||inet_server_port()||'|'||current_user")"
H() { echo -n "$1" | sha256sum | cut -c1-64; }
U1=11111111-0000-4000-8000-000000000001; U2=11111111-0000-4000-8000-000000000002; U3=11111111-0000-4000-8000-000000000003; U4=11111111-0000-4000-8000-000000000004
$P -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into admin_roles (org_id,name,permissions) select gen_random_uuid(),'founder_owner','{"*": true}'::jsonb;
insert into admin_roles (org_id,name,permissions) select org_id,'ZZ_ordinary','{"manage_support": true}' from admin_roles where name='founder_owner';
insert into founder_positions(position,status) values ('founder_1','unassigned'),('founder_2','unassigned') on conflict do nothing;
insert into auth.users (id,email,email_confirmed_at) values ('$U1','u1@d45c.test',now()),('$U2','u2@d45c.test',now()),('$U3','u3@d45c.test',now()),('$U4','u4@d45c.test',now());
SQL
# INV <token> <email> <role name> <position or NULL>
INV() { $P -c "insert into staff_invitations (invited_email,role_id,position,token_hash,expires_at,invited_by) select '$2',(select id from admin_roles where name='$3'),$4,'$(H $1)',now()+interval '72 hours','00000000-0000-4000-8000-00000000b007'" >/dev/null; }
RESET() { $P -c "set session_replication_role=replica; update founder_positions set status='unassigned',admin_user_id=null,assigned_at=null,assigned_by=null; delete from admin_users; delete from staff_invitations; reset session_replication_role" >/dev/null; }
# RACE <label> <SQL expr for A> <SQL expr for B>: A runs then holds its transaction 3 s; B starts 1 s after A began
RACE() {
  echo "--- $1"
  echo "begin; select 'A_start  '||clock_timestamp(); select 'A_result '||($2)::text; select pg_sleep(3); select 'A_commit '||clock_timestamp(); commit;" > $W/a.sql
  echo "select 'B_start  '||clock_timestamp(); begin; select 'B_result '||($3)::text; commit; select 'B_end    '||clock_timestamp();" > $W/b.sql
  ( $P -f $W/a.sql > $W/a.out 2>&1 & )
  sleep 1; S=$(date +%s%N); $P -f $W/b.sql > $W/b.out 2>&1; T=$(( ($(date +%s%N)-S)/1000000 )); sleep 3
  cat $W/a.out $W/b.out | grep -E "result|start|commit|end|ERROR" | sed 's/^/    /'
  echo "    B elapsed ${T} ms (about 2000 ms or more means B genuinely waited on A's locks)"
}
ACC() { echo "(select public.accept_staff_invitation('$(H $1)','$2','$3')->>'outcome')"; }
RESET
echo "=== K1: two DIFFERENT users redeem two invitations for the SAME seat (founder_1) concurrently"
INV k1a u1@d45c.test founder_owner "'founder_1'"; INV k1b u2@d45c.test founder_owner "'founder_1'"
RACE K1 "$(ACC k1a $U1 u1@d45c.test)" "$(ACC k1b $U2 u2@d45c.test)"
echo "    seat founder_1 assigned rows: $($P -c "select count(*) from founder_positions where position='founder_1' and status='assigned'") (must be 1); active admin rows: $($P -c "select count(*) from admin_users where is_active") (must be 1); accepted invitations: $($P -c "select count(*) from staff_invitations where status='accepted'") (must be 1)"
RESET
echo "=== K2: ONE token redeemed twice at the same moment by the same user (service_role legacy path)"
INV k2 u3@d45c.test ZZ_ordinary NULL
RACE K2 "$(ACC k2 $U3 u3@d45c.test)" "$(ACC k2 $U3 u3@d45c.test)"
echo "    admin rows for the user: $($P -c "select count(*) from admin_users where user_id='$U3'") (must be 1); accepted invitations: $($P -c "select count(*) from staff_invitations where status='accepted'") (must be 1); acceptance audit rows: $($P -c "select count(*) from audit_logs where action='staff_invitation_accepted' and user_id='$U3'") (must be 1)"
RESET
echo "=== K2b: the same on the JWT-bound path (two authenticated sessions, same verified subject, token only)"
INV k2b u3@d45c.test ZZ_ordinary NULL
CL="select set_config('request.jwt.claims','{\"sub\":\"$U3\",\"role\":\"authenticated\",\"aal\":\"aal1\",\"exp\":'||(extract(epoch from now())::bigint+3600)||'}',true)"
echo "begin; set local role authenticated; $CL; select 'A_result '||(public.staff_accept_invitation('$(H k2b)')->>'outcome'); select pg_sleep(3); commit;" > $W/a.sql
echo "begin; set local role authenticated; $CL; select 'B_result '||(public.staff_accept_invitation('$(H k2b)')->>'outcome'); commit;" > $W/b.sql
( $P -f $W/a.sql > $W/a.out 2>&1 & )
sleep 1; S=$(date +%s%N); $P -f $W/b.sql > $W/b.out 2>&1; T=$(( ($(date +%s%N)-S)/1000000 )); sleep 3
cat $W/a.out $W/b.out | grep -E "result|ERROR" | sed 's/^/    /'
echo "    B elapsed ${T} ms; admin rows: $($P -c "select count(*) from admin_users where user_id='$U3'") (must be 1); accepted invitations: $($P -c "select count(*) from staff_invitations where status='accepted'") (must be 1)"
RESET
echo "=== K3: ONE user redeems invitations for BOTH seats concurrently (must end holding exactly one seat)"
INV k3a u4@d45c.test founder_owner "'founder_1'"; INV k3b u4@d45c.test founder_owner "'founder_2'"
RACE K3 "$(ACC k3a $U4 u4@d45c.test)" "$(ACC k3b $U4 u4@d45c.test)"
echo "    seats held: $($P -c "select count(*) from founder_positions where admin_user_id is not null") (must be 1); admin rows: $($P -c "select count(*) from admin_users where user_id='$U4'") (must be 1)"
RESET
echo "=== K4: a seat is being claimed (A, row locks held) while a second session tries to DEACTIVATE the claimant (B)"
$P -c "insert into admin_users (org_id,user_id,role_id,is_active) select org_id,'$U1',id,true from admin_roles where name='founder_owner'" >/dev/null
echo "--- K4"
echo "begin; select 'A_start  '||clock_timestamp(); update founder_positions set admin_user_id=(select id from admin_users limit 1), status='assigned' where position='founder_2'; select 'A_result seat_claimed'; select pg_sleep(3); commit; select 'A_commit '||clock_timestamp();" > $W/a.sql
echo "select 'B_start  '||clock_timestamp(); update admin_users set is_active=false;" > $W/b.sql
( $P -f $W/a.sql > $W/a.out 2>&1 & )
sleep 1; S=$(date +%s%N); $P -f $W/b.sql > $W/b.out 2>&1; T=$(( ($(date +%s%N)-S)/1000000 )); sleep 3
cat $W/a.out $W/b.out | grep -E "result|start|commit|ERROR" | sed 's/^/    /'
echo "    B elapsed ${T} ms (about 2000 ms or more means B waited on A's lock; B must then be REFUSED because the claimant now holds a seat)"
echo "    claimant still active: $($P -c "select is_active from admin_users limit 1") (must be t); seat status: $($P -c "select status from founder_positions where position='founder_2'") (must be assigned)"
echo "--- cleanup: dropping the throwaway database"; $P0 -d postgres -c "drop database $DB"; rm -rf $W
