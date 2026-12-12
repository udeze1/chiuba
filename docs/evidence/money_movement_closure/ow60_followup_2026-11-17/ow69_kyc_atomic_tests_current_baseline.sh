#!/bin/bash
# OW-69 tests (Day 4): the atomic KYC decision (supabase/proposed/20261118100000_kyc_atomic_decision.sql) and its phase-2 direct-write lock (20261118100500), on a FRESH DISPOSABLE database, psql only. No personal data: every user is a random uuid.
set -u
export PATH="$HOME/chiuba-tools/pgsql/bin:$PATH"
ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"; P="psql.exe -h 127.0.0.1 -p 5432 -U postgres -X -At"; DB=opfund_verify_bkp_sb; TMPD="${TMP:-/tmp}"
UP="$ROOT/supabase/proposed/20261118100000_kyc_atomic_decision.sql"; DOWN="${UP%.sql}.down.sql"; LOCK="$ROOT/supabase/proposed/20261118100500_kyc_direct_write_lock.sql"; LOCKD="${LOCK%.sql}.down.sql"
PASS=0; FAIL=0
ok()  { echo "PASS  $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL  $1  [$2]"; FAIL=$((FAIL+1)); }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1" "expected '$3' got '$2'"; fi; }
has() { if echo "$2" | grep -q "$3"; then ok "$1"; else bad "$1" "output: $(echo "$2" | head -2 | tr '\n' ' ' | cut -c1-150)"; fi; }
q()   { $P -d "$DB" -c "$1" 2>&1 | tr -d '\r'; }
svc() { $P -d "$DB" -c "begin; set local role service_role; $1; commit;" 2>&1 | tr -d '\r'; }
ORG=$(q "select gen_random_uuid()"); ACT=$(q "select gen_random_uuid()")
# Stage 2 scoping of M1: the restored database already holds KNOWN historical divergences (225 ZZ_TEST seeds + 3 mock profiles + any left by earlier runs). They are counted ONCE here, before any test, and M1 asserts that the tests CREATED NONE (the count must not move). Historical rows are never modified to make this pass.
BASE_DIV=$(q "select count(*) from profiles p join kyc_profiles k using (user_id) where p.kyc_tier is distinct from k.kyc_tier"); echo "baseline divergences before any test: $BASE_DIV"
mkuser() { # tier status [kyc_tier kyc_status]  -> prints the new user id
  local u; u=$(q "select gen_random_uuid()"); local kt="${3:-$1}" ks="${4:-$2}"
  q "begin; set local session_replication_role = replica; insert into users (id, phone_number) values ('$u', '+234' || (8000000000 + abs(hashtext('$u')) % 999999999)::text); insert into profiles (user_id, kyc_tier, kyc_status) values ('$u', $1, '$2'); insert into kyc_profiles (user_id, kyc_tier, kyc_status) values ('$u', $kt, '$ks'); commit;" >/dev/null; echo "$u"; }
state() { q "select p.kyc_tier||'/'||p.kyc_status||' | '||k.kyc_tier||'/'||k.kyc_status from profiles p join kyc_profiles k using (user_id) where p.user_id='$1'"; }
audit() { q "select count(*) from kyc_actions where kyc_id='$1'"; }
# Stage 2: the idempotency keys are made unique PER RUN (suffix) because the disposable database keeps the audit rows of earlier runs (a same-key call is correctly a replay, which hid the writes on a re-run). Keys shorter than 8 characters are left as they are (D7 tests the short-key refusal).
RUN=$(date +%s | tail -c 7)
dec() { local k="$6"; [ ${#k} -ge 8 ] && k="$k-$RUN"; echo "select public.apply_kyc_decision('$1','$2',$3,$4,'$ORG',$5,'$k')"; }
echo "=== LEGACY DEFECT demonstrated (the two independent statements of auth.ts:341-348 and its retry condition)"
U=$(mkuser 0 pending)
q "create or replace function zz_fail() returns trigger language plpgsql as \$f\$ begin raise exception 'simulated write failure'; end \$f\$; create trigger zz_profiles_fail before update on profiles for each row execute function zz_fail()" >/dev/null
q "update kyc_profiles set kyc_tier = 1, kyc_status = 'tier1_verified' where user_id='$U'" >/dev/null; O=$(q "update profiles set kyc_tier = 1, kyc_status = 'tier1_verified' where user_id='$U'")
eq "L1 legacy path: the kyc_profiles write lands, the profiles write FAILS (error ignored by the route), the two tables now disagree" "$(state $U)" "0/pending | 1/tier1_verified"
eq "L2 the legacy RETRY condition (read kyc_profiles only: tier < 1) is false, so the retry skips the block and NEVER repairs it" "$(q "select (coalesce(kyc_tier,0) < 1)::text from kyc_profiles where user_id='$U'")" "false"
q "drop trigger zz_profiles_fail on profiles" >/dev/null
$P -d "$DB" -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>&1 && ok "migration applies" || bad "migration applies" "error"
echo "=== the atomic function: the same shape is detected and repaired through an audited path"
O=$(svc "$(dec $U verify_cleared 1 NULL NULL k-retry-0001)"); has "A1 a self-serve RETRY does not claim success over a divergence: outcome diverged_needs_sync" "$O" "diverged_needs_sync"
eq "A1 nothing was written by the retry" "$(state $U)|$(audit $U)" "0/pending | 1/tier1_verified|0"
O=$(svc "$(dec $U sync_profile NULL "'$ACT'" "'record verified 2026-07-15; profile copy stale'" k-sync-00001)"); has "A2 sync_profile repairs the profiles copy FROM the verification record (actor and notes required)" "$O" "applied"
eq "A2 both tables agree and one audit row records before and after" "$(state $U)|$(audit $U)|$(q "select tier_before||'>'||tier_after||' '||status_before||'>'||status_after from kyc_actions where kyc_id='$U'")" "1/tier1_verified | 1/tier1_verified|1|0>1 pending>tier1_verified"
O=$(svc "$(dec $U sync_profile NULL "'$ACT'" "'second repair attempt'" k-sync-00002)"); has "A3 a second repair is a harmless no-op (already_in_sync), no extra audit row" "$O" "already_in_sync"
echo "=== success, idempotency, no downgrade"
V=$(mkuser 0 not_started); O=$(svc "$(dec $V verify_cleared 1 NULL NULL k-verify-001)"); has "B1 successful self-serve verification" "$O" "applied"
eq "B1 both tables tier 1 verified; one audit row" "$(state $V)|$(audit $V)" "1/tier1_verified | 1/tier1_verified|1"
O=$(svc "$(dec $V verify_cleared 1 NULL NULL k-verify-001)"); has "B2 DUPLICATE callback (same key): replayed, nothing written again" "$O" "replayed.: true"
eq "B2 still exactly one audit row" "$(audit $V)" "1"
O=$(svc "$(dec $V verify_cleared 1 NULL NULL k-verify-002)"); has "B3 REPEATED verification (new key): already_verified, no write" "$O" "already_verified"
svc "$(dec $V approve 2 "'$ACT'" "'admin tier 2'" k-approve-002)" >/dev/null; O=$(svc "$(dec $V verify_cleared 1 NULL NULL k-verify-003)")
eq "B4 an admin-approved tier 2 is NEVER downgraded by a later self-serve verification" "$(state $V)" "2/approved | 2/approved"
echo "=== sanctions hold, reject"
W=$(mkuser 0 not_started); svc "$(dec $W sanctions_hold NULL NULL NULL k-hold-00001)" >/dev/null
eq "C1 sanctions_hold sets the status in both tables and leaves the tier untouched" "$(state $W)" "0/sanctions_review | 0/sanctions_review"
svc "$(dec $W reject NULL "'$ACT'" "'documents did not match'" k-reject-001)" >/dev/null; eq "C2 reject sets rejected in both tables, tier untouched, reason stored" "$(state $W)|$(q "select rejection_reason from kyc_profiles where user_id='$W'")" "0/rejected | 0/rejected|documents did not match"
echo "=== authorisation and validation"
O=$($P -d "$DB" -c "begin; set local role anon; select public.apply_kyc_decision('$V','approve',3,'$ACT','$ORG','x y z w','k-anon-00001'); commit" 2>&1 | tr -d '\r'); has "D1 anon cannot invoke" "$O" "permission denied"
O=$($P -d "$DB" -c "begin; set local role authenticated; select public.apply_kyc_decision('$V','approve',3,'$ACT','$ORG','x y z w','k-auth-00001'); commit" 2>&1 | tr -d '\r'); has "D2 authenticated cannot invoke (a customer cannot raise their own tier)" "$O" "permission denied"
has "D3 unknown action refused" "$(svc "$(dec $V grant_everything 3 "'$ACT'" NULL k-bad-000001)")" "unknown KYC action"
has "D4 approve with tier 9 refused" "$(svc "$(dec $V approve 9 "'$ACT'" NULL k-bad-000002)")" "tier of 1, 2 or 3"
has "D5 approve without an actor refused" "$(svc "$(dec $V approve 3 NULL NULL k-bad-000003)")" "needs an actor"
has "D6 reject without notes refused" "$(svc "$(dec $V reject NULL "'$ACT'" NULL k-bad-000004)")" "needs written notes"
has "D7 a missing or short idempotency key refused" "$(svc "$(dec $V approve 2 "'$ACT'" NULL abc)")" "idempotency key"
has "D8 a self-serve verification of tier 3 refused" "$(svc "$(dec $V verify_cleared 3 NULL NULL k-bad-000005)")" "tier 1 only"
O=$($P -d "$DB" -c "begin; set local role service_role; select public.apply_kyc_decision('$V','approve',2,'$ACT','chiuba-main','n','k-orgtext-001'); commit" 2>&1 | tr -d '\r'); has "D9 a NON-UUID organisation id (the CHIUBA_ORG_ID default 'chiuba-main') fails LOUDLY instead of silently dropping the audit row" "$O" "invalid input syntax for type uuid"
echo "=== failure of either write, database timeout: full rollback"
X=$(mkuser 0 not_started)
q "create or replace function zz_fail() returns trigger language plpgsql as \$f\$ begin raise exception 'simulated write failure'; end \$f\$; create trigger zz_profiles_fail before update on profiles for each row execute function zz_fail()" >/dev/null
O=$(svc "$(dec $X verify_cleared 1 NULL NULL k-failp-00001)"); has "E1 the profiles write fails: the function raises" "$O" "simulated write failure"
eq "E1 and the kyc_profiles write is ROLLED BACK too (nothing diverges), no audit row" "$(state $X)|$(audit $X)" "0/not_started | 0/not_started|0"
q "drop trigger zz_profiles_fail on profiles; create trigger zz_kyc_fail before update on kyc_profiles for each row execute function zz_fail()" >/dev/null
O=$(svc "$(dec $X verify_cleared 1 NULL NULL k-failk-00001)"); has "E2 the kyc_profiles write fails: the function raises" "$O" "simulated write failure"
eq "E2 profiles unchanged, no audit row" "$(state $X)|$(audit $X)" "0/not_started | 0/not_started|0"
q "drop trigger zz_kyc_fail on kyc_profiles" >/dev/null
q "create or replace function zz_slow() returns trigger language plpgsql as \$f\$ begin perform pg_sleep(2); return new; end \$f\$; create trigger zz_slow before update on profiles for each row execute function zz_slow()" >/dev/null
O=$($P -d "$DB" -c "begin; set local role service_role; set local statement_timeout = '400ms'; select public.apply_kyc_decision('$X','verify_cleared',1,NULL,'$ORG',NULL,'k-slow-$RUN'); commit" 2>&1 | tr -d '\r'); has "E3 a database TIMEOUT in the middle cancels the statement" "$O" "statement timeout"
eq "E3 nothing was written (no divergence, no audit row)" "$(state $X)|$(audit $X)" "0/not_started | 0/not_started|0"
q "drop trigger zz_slow on profiles" >/dev/null
O=$(svc "$(dec $X verify_cleared 1 NULL NULL k-failp-00001)"); has "E4 RETRY after the partial failure succeeds cleanly with the same key" "$O" "applied"; eq "E4 consistent and audited" "$(state $X)|$(audit $X)" "1/tier1_verified | 1/tier1_verified|1"
echo "=== concurrency"
Y=$(mkuser 0 not_started)
for i in $(seq 1 10); do ( $P -d "$DB" -c "begin; set local role service_role; $(dec $Y verify_cleared 1 NULL NULL k-conc-v-00$i); commit" >/dev/null 2>&1 ) & done; wait
eq "G1 10 concurrent self-serve verifications of one user: consistent end state and EXACTLY ONE audit row" "$(state $Y)|$(audit $Y)" "1/tier1_verified | 1/tier1_verified|1"
Z=$(mkuser 1 tier1_verified)
for i in 1 2 3 4 5; do ( $P -d "$DB" -c "begin; set local role service_role; $(dec $Z approve 2 "'$ACT'" "'concurrent approve'" k-conc-a-00$i); commit" >/dev/null 2>&1 ) & ( $P -d "$DB" -c "begin; set local role service_role; $(dec $Z reject NULL "'$ACT'" "'concurrent reject'" k-conc-r-00$i); commit" >/dev/null 2>&1 ) & done; wait
S=$(state $Z); eq "G2 5 concurrent approves racing 5 rejects: the two tables ALWAYS agree (profiles = kyc_profiles), 10 audit rows" "$(q "select (p.kyc_tier=k.kyc_tier and p.kyc_status=k.kyc_status)::text from profiles p join kyc_profiles k using (user_id) where p.user_id='$Z'")|$(audit $Z)" "true|10"
echo "=== monitor view of divergence (the F17 definition) and the real Chiuba-dev shape"
eq "M1 NEW divergences created by the tests (count must equal the pre-test baseline)" "$(q "select count(*) from profiles p join kyc_profiles k using (user_id) where p.kyc_tier is distinct from k.kyc_tier")" "$BASE_DIV"
echo "=== phase 2: direct writes locked (apply only together with the route change)"
$P -d "$DB" -v ON_ERROR_STOP=1 -f "$LOCK" >/dev/null 2>&1 && ok "phase-2 lock applies" || bad "phase-2 lock applies" "error"
has "P1 service_role can no longer UPDATE profiles.kyc_tier directly" "$(svc "update profiles set kyc_tier = 3 where user_id='$V'")" "permission denied"
has "P2 service_role can no longer UPDATE profiles.kyc_status directly" "$(svc "update profiles set kyc_status = 'approved' where user_id='$V'")" "permission denied"
has "P3 service_role can no longer write kyc_profiles directly" "$(svc "update kyc_profiles set kyc_tier = 3 where user_id='$V'")" "permission denied"
O=$(svc "update profiles set pin_set = true where user_id='$V'"); has "P4 other profile columns stay writable by the backend (pin_set)" "$O" "UPDATE 1"
O=$(svc "$(dec $V approve 3 "'$ACT'" "'tier 3 after lock'" k-afterlock-01)"); has "P5 the atomic function still works (SECURITY DEFINER)" "$O" "applied"; eq "P5 tier 3" "$(state $V)" "3/approved | 3/approved"
$P -d "$DB" -v ON_ERROR_STOP=1 -f "$LOCKD" >/dev/null 2>&1; O=$(svc "update profiles set kyc_tier = 2 where user_id='$V'"); has "P6 rollback of the lock restores direct writes" "$O" "UPDATE 1"
echo "=== rollback of the function migration"
$P -d "$DB" -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1; eq "R1 rollback drops the function; audit columns are KEPT because decisions exist (evidence is never destroyed)" "$(q "select (select count(*) from pg_proc where proname='apply_kyc_decision')||'|'||(select count(*) from information_schema.columns where table_name='kyc_actions' and column_name='idempotency_key')")" "0|1"
echo; echo "RESULT pass=$PASS fail=$FAIL"
