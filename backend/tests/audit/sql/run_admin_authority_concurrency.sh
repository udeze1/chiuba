#!/bin/bash
# DAY 25: last-owner concurrency test for the staff functions, using two GENUINELY CONCURRENT PostgreSQL sessions with overlapping transactions.
# DISPOSABLE opfund_verify_v ONLY (refuses any other target, and refuses to start if any active wildcard administrator or any other session exists on V).
# usage: run_admin_authority_concurrency.sh <evidence-dir> <snapshot.sql>
# Each scenario builds a SYNTHETIC committed fixture (two owners), runs two sessions that overlap in time, reads the committed end state, then DEACTIVATES the synthetic administrators (convention: test admins are deactivated, never deleted).
# Session A holds its transaction open for 4 s after its function call; session B starts 1.2 s later and runs inside that window, so B cannot see A's uncommitted change. Both sessions use lock_timeout 20 s and statement_timeout 40 s: nothing can hang.
# Output lines:  D25 | <PASS|FAIL|ERROR> | <case> | <intended property> | <observed>
set -u
export PATH="$HOME/chiuba-tools/pgsql/bin:$PATH"
OUT="${1:?evidence dir}"; SNAP="${2:?snapshot.sql}"
P="psql.exe -X -h 127.0.0.1 -p 5432 -U postgres -d opfund_verify_v -At -v ON_ERROR_STOP=1"
D="$OUT/concurrency_sessions"; mkdir -p "$D"
ID=$($P -c "select current_database()||'|'||inet_server_port()||'|'||current_user") || exit 2
[ "$ID" = "opfund_verify_v|5432|postgres" ] || { echo "D25 REFUSED target identity: $ID"; exit 2; }
PRE=$($P -c "select (select count(*) from admin_users au join admin_roles r on r.id=au.role_id where au.is_active and (r.permissions ? '*' or r.permissions ? 'all'))||'|'||(select count(*) from pg_stat_activity where datname='opfund_verify_v' and pid<>pg_backend_pid())")
[ "$PRE" = "0|0" ] || { echo "D25 REFUSED preconditions (active wildcard admins | other sessions) = $PRE"; exit 2; }
echo "target=$ID preconditions(active wildcard admins|other sessions)=$PRE"
echo "BEFORE: $($P -f "$SNAP")"
CREATED="$D/created_users.txt"; : > "$CREATED"
cleanup() { if [ -s "$CREATED" ]; then L=$(sed "s/.*/'&'/" "$CREATED" | paste -sd, -); $P -c "update admin_users set is_active=false where user_id in ($L) and is_active" >/dev/null 2>&1; fi; }
trap cleanup EXIT
out() { echo "D25 | $1 | $2 | $3 | $4"; }
newid() { $P -c "select gen_random_uuid()"; }
owners_left() { $P -c "select count(*) from admin_users where user_id in ('$1','$2') and is_active"; }

# setup_pair <tag> <shared|split>: creates two synthetic active owners (auth users, wildcard role(s), admin rows); sets U1 U2 A1 A2 R1 R2
setup_pair() {
  TAG="$1"; MODE="$2"; U1=$(newid); U2=$(newid); echo "$U1" >> "$CREATED"; echo "$U2" >> "$CREATED"
  cat > "$D/${TAG}_setup.sql" <<EOF
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users (id) VALUES ('$U1'), ('$U2');
INSERT INTO admin_roles (org_id, name, permissions) SELECT org_id, 'ZZ_TEST d25c ${TAG} role1 ' || substr(md5(random()::text),1,6), '{"*": true}' FROM admin_roles ORDER BY created_at LIMIT 1;
INSERT INTO admin_roles (org_id, name, permissions) SELECT org_id, 'ZZ_TEST d25c ${TAG} role2 ' || substr(md5(random()::text),1,6), '{"*": true}' FROM admin_roles ORDER BY created_at LIMIT 1;
COMMIT;
EOF
  $P -f "$D/${TAG}_setup.sql" >/dev/null || return 1
  R1=$($P -c "select id from admin_roles where name like 'ZZ_TEST d25c ${TAG} role1 %' order by created_at desc limit 1")
  R2=$($P -c "select id from admin_roles where name like 'ZZ_TEST d25c ${TAG} role2 %' order by created_at desc limit 1")
  [ "$MODE" = "shared" ] && R2="$R1"
  $P -c "insert into admin_users (org_id, user_id, role_id, is_active) select org_id, '$U1', '$R1', true from admin_roles where id='$R1'; insert into admin_users (org_id, user_id, role_id, is_active) select org_id, '$U2', '$R2', true from admin_roles where id='$R2'" >/dev/null || return 1
  A1=$($P -c "select id from admin_users where user_id='$U1'"); A2=$($P -c "select id from admin_users where user_id='$U2'")
}
# two overlapping sessions: $1 = SQL call for A, $2 = SQL call for B (statements that return jsonb)
run_pair() {
  cat > "$D/${TAG}_A.sql" <<EOF
\set ON_ERROR_STOP on
BEGIN;
SET lock_timeout = '20s'; SET statement_timeout = '40s';
SELECT 'A start ' || clock_timestamp() || ' txid=' || txid_current();
SELECT 'A result ' || ($1)::text;
SELECT 'A function returned ' || clock_timestamp();
SELECT pg_sleep(4);
COMMIT;
SELECT 'A committed ' || clock_timestamp();
EOF
  cat > "$D/${TAG}_B.sql" <<EOF
\set ON_ERROR_STOP on
BEGIN;
SET lock_timeout = '20s'; SET statement_timeout = '40s';
SELECT 'B start ' || clock_timestamp() || ' txid=' || txid_current();
SELECT 'B result ' || ($2)::text;
SELECT 'B function returned ' || clock_timestamp();
COMMIT;
SELECT 'B committed ' || clock_timestamp();
EOF
  $P -f "$D/${TAG}_A.sql" > "$D/${TAG}_A.out" 2>&1 & PA=$!
  sleep 1.2
  $P -f "$D/${TAG}_B.sql" > "$D/${TAG}_B.out" 2>&1 & PB=$!
  wait $PA; RA=$?; wait $PB; RB=$?
  echo "   session A exit=$RA, session B exit=$RB"; sed 's/^/   A| /' "$D/${TAG}_A.out"; sed 's/^/   B| /' "$D/${TAG}_B.out"
}

# ---- C0 control: SEQUENTIAL revocation of the final two owners (the protection works when calls do not overlap)
setup_pair c0 shared || { out ERROR "C0" "fixture" "setup failed"; exit 3; }
$P -c "select public.revoke_staff_access('$A1','$U2','D25 sequential probe 1')" | sed 's/^/   seq1 /'
$P -c "select public.revoke_staff_access('$A2','$U1','D25 sequential probe 2')" | sed 's/^/   seq2 /'
N=$(owners_left $U1 $U2)
out "$([ "$N" -ge 1 ] && echo PASS || echo FAIL)" "C0 control: sequential revocation of the final two owners" "at least one eligible owner remains" "owners_left=$N global_active_owner_count=$($P -c 'select public.active_owner_count()')"
cleanup

# ---- C1: CONCURRENT revocation of the final two owners (each owner revokes the other at the same time)
setup_pair c1 shared || { out ERROR "C1" "fixture" "setup failed"; exit 3; }
run_pair "public.revoke_staff_access('$A1','$U2','D25 concurrency probe A')" "public.revoke_staff_access('$A2','$U1','D25 concurrency probe B')"
N=$(owners_left $U1 $U2)
out "$([ "$N" -ge 1 ] && echo PASS || echo FAIL)" "C1 concurrent revocation of the final two owners" "at least one eligible owner remains after all committed operations" "owners_left=$N global_active_owner_count=$($P -c 'select public.active_owner_count()') session_exits=A:$RA,B:$RB"
cleanup

# ---- C2: CONCURRENT permission edits, each removing the wildcard from the other owner's role (two roles)
setup_pair c2 split || { out ERROR "C2" "fixture" "setup failed"; exit 3; }
run_pair "public.update_role_permissions('$R1', '{\"view_audit_health\": true}'::jsonb, '$U2', 'D25 concurrency probe A', true, '{\"*\": true}'::jsonb)" "public.update_role_permissions('$R2', '{\"view_audit_health\": true}'::jsonb, '$U1', 'D25 concurrency probe B', true, '{\"*\": true}'::jsonb)"
N=$($P -c "select count(*) from admin_users au join admin_roles r on r.id=au.role_id where au.user_id in ('$U1','$U2') and au.is_active and (r.permissions ? '*' or r.permissions ? 'all')")
out "$([ "$N" -ge 1 ] && echo PASS || echo FAIL)" "C2 concurrent permission edits removing wildcard from the last owners' roles" "at least one eligible owner (active, wildcard) remains after all committed operations" "eligible_owners_left=$N global_active_owner_count=$($P -c 'select public.active_owner_count()') session_exits=A:$RA,B:$RB"
cleanup

# ---- C3 control: the same two permission edits run SEQUENTIALLY (shows whether the defect is a race or deterministic)
setup_pair c3 split || { out ERROR "C3" "fixture" "setup failed"; exit 3; }
$P -c "select public.update_role_permissions('$R1', '{\"view_audit_health\": true}'::jsonb, '$U2', 'D25 sequential probe 1', true, '{\"*\": true}'::jsonb)" | sed 's/^/   seq1 /'
$P -c "select public.update_role_permissions('$R2', '{\"view_audit_health\": true}'::jsonb, '$U1', 'D25 sequential probe 2', true, '{\"*\": true}'::jsonb)" | sed 's/^/   seq2 /'
N=$($P -c "select count(*) from admin_users au join admin_roles r on r.id=au.role_id where au.user_id in ('$U1','$U2') and au.is_active and (r.permissions ? '*' or r.permissions ? 'all')")
out "$([ "$N" -ge 1 ] && echo PASS || echo FAIL)" "C3 control: sequential permission edits removing the last owners' wildcard" "at least one eligible owner remains" "eligible_owners_left=$N global_active_owner_count=$($P -c 'select public.active_owner_count()')"
cleanup

# ---- end state and hygiene
POST=$($P -c "select (select count(*) from admin_users au join admin_roles r on r.id=au.role_id where au.is_active and (r.permissions ? '*' or r.permissions ? 'all'))||'|'||(select count(*) from pg_stat_activity where datname='opfund_verify_v' and pid<>pg_backend_pid())||'|'||(select count(*) from pg_stat_activity where datname='opfund_verify_v' and state like 'idle in transaction%')")
echo "END STATE (active wildcard admins | other sessions | idle-in-transaction sessions) = $POST"
echo "AFTER: $($P -f "$SNAP")"
