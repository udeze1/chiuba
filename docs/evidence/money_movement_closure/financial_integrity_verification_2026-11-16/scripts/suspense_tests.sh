#!/bin/bash
# Tests of supabase/proposed/20261116130000_platform_suspense_account.sql on DISPOSABLE local databases only (opfund_verify_h fresh, opfund_verify_u dev-like, opfund_verify_s collision).
export PATH="$HOME/chiuba-tools/pgsql/bin:$PATH"
R=/c/Users/DELL/chiuba; UPM=$R/supabase/proposed/20261116130000_platform_suspense_account.sql; DOWN=$R/supabase/proposed/20261116130000_platform_suspense_account.down.sql; COR=$R/supabase/migrations/20261116120000_financial_integrity_privilege_boundary.sql
SP="/c/Users/DELL/AppData/Local/Temp/claude/d48295bb99944d65/a9035ef1-ceb0-4ce6-ae01-7cd417b7d23e/scratchpad"
q() { psql.exe -h 127.0.0.1 -p 5432 -U postgres -At -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
f() { psql.exe -h 127.0.0.1 -p 5432 -U postgres -v ON_ERROR_STOP=1 -d "$1" -f "$2" 2>&1; }
say() { echo; echo "### $*"; }
echo "migration sha256: $(sha256sum $UPM | cut -d' ' -f1)"; echo "rollback  sha256: $(sha256sum $DOWN | cut -d' ' -f1)"
say "T0 target identity (all disposable)"; for d in opfund_verify_h opfund_verify_u; do q $d "select current_database() || ' | accounts=' || (select count(*) from public.accounts) || ' | suspense rows=' || (select count(*) from public.accounts where account_type='suspense')"; done
say "T1 FRESH database H (no suspense account): first apply the founder-reviewed correction 20261116120000 (hash-checked), then the suspense proposal"
[ "$(sha256sum $COR | cut -d' ' -f1)" = "f309f7286239d7b06a1d8e2cdce4756e6fbca1f0bd39281f639c24fd56671bd5" ] && f opfund_verify_h "$COR" | tail -1
f opfund_verify_h "$UPM" | grep -E "NOTICE|ERROR|COMMIT|CREATE"
q opfund_verify_h "select 'rows=' || count(*) || ' | ' || string_agg(account_number || ' ' || account_type || ' ' || owner_type || ' owner_null=' || (owner_id is null)::text || ' ' || account_status || ' ' || currency || ' balance=' || balance || ' | ' || label, '; ') from public.accounts where account_type='suspense'"
q opfund_verify_h "select 'ledger entries on it: ' || count(*) from public.ledger_entries e join public.accounts a on a.id=e.account_id where a.account_type='suspense'"
H1=$(q opfund_verify_h "select id::text || '|' || created_at::text from public.accounts where account_type='suspense'")
say "T2 IDEMPOTENT: apply it again (twice) -> still exactly one row, same id and created_at"
f opfund_verify_h "$UPM" | grep -E "NOTICE|ERROR"; f opfund_verify_h "$UPM" | grep -E "NOTICE|ERROR"
H2=$(q opfund_verify_h "select id::text || '|' || created_at::text from public.accounts where account_type='suspense'")
q opfund_verify_h "select 'suspense rows after 3 applies: ' || count(*) from public.accounts where account_type='suspense'"; [ "$H1" = "$H2" ] && echo "same id and created_at after re-apply: YES" || echo "same id and created_at after re-apply: NO"
say "T5 the database enforces ONE ACTIVE suspense account: a second active one is refused; the index exists"
q opfund_verify_h "select indexdef from pg_indexes where indexname='accounts_one_active_suspense'"
psql.exe -h 127.0.0.1 -p 5432 -U postgres -d opfund_verify_h -c "insert into public.accounts (account_number, account_type, owner_type, balance, currency, account_status) values ('0000000099','suspense','system',0,'NGN','active')" 2>&1 | grep -E "ERROR|INSERT" | cut -c1-200
say "T5b the account is born empty, non-negative and cannot be given a balance directly (the correction's rules apply to it)"
psql.exe -h 127.0.0.1 -p 5432 -U postgres -d opfund_verify_h -c "update public.accounts set balance = 500 where account_type='suspense'" 2>&1 | grep -E "ERROR" | cut -c1-200
q opfund_verify_h "select 'balance still ' || balance from public.accounts where account_type='suspense'"
say "T6 ROLLBACK removes the unused account and the index; then re-apply works (round trip)"
f opfund_verify_h "$DOWN" | grep -E "NOTICE|ERROR"; q opfund_verify_h "select 'suspense rows after rollback: ' || count(*) || ' | index present: ' || (to_regclass('public.accounts_one_active_suspense') is not null)::text from public.accounts where account_type='suspense'" ; q opfund_verify_h "select 'suspense rows after rollback (count): ' || count(*) from public.accounts where account_type='suspense'"
f opfund_verify_h "$UPM" | grep -E "NOTICE|ERROR"; q opfund_verify_h "select 'suspense rows after re-apply: ' || count(*) from public.accounts where account_type='suspense'"
say "T3 DEV-LIKE database U (existing suspense account with balance and ledger entries): apply must change NOTHING"
FPQ="select count(*) || ' accounts | md5=' || md5(string_agg(id::text || ':' || balance::text || ':' || account_status::text || ':' || coalesce(label,''), '|' order by id)) from public.accounts"
UB=$(q opfund_verify_u "$FPQ"); q opfund_verify_u "select 'before: suspense ' || id || ' | balance ' || balance || ' | label: ' || label || ' | ledger entries ' || (select count(*) from public.ledger_entries where account_id=a.id) from public.accounts a where account_type='suspense'"
f opfund_verify_u "$UPM" | grep -E "NOTICE|ERROR|COMMIT"
UA=$(q opfund_verify_u "$FPQ"); q opfund_verify_u "select 'after : suspense ' || id || ' | balance ' || balance || ' | label: ' || label || ' | ledger entries ' || (select count(*) from public.ledger_entries where account_id=a.id) from public.accounts a where account_type='suspense'"
echo "accounts fingerprint before: $UB"; echo "accounts fingerprint after : $UA"; [ "$UB" = "$UA" ] && echo "UNCHANGED on the dev-like database: YES" || echo "UNCHANGED on the dev-like database: NO"
q opfund_verify_u "select 'index present on U: ' || (to_regclass('public.accounts_one_active_suspense') is not null)::text"
say "T3b rollback on the dev-like database must NOT delete the existing (used, differently-labelled) account"
f opfund_verify_u "$DOWN" | grep -E "NOTICE|ERROR"; q opfund_verify_u "select 'suspense rows after rollback: ' || count(*) from public.accounts where account_type='suspense'"
UR=$(q opfund_verify_u "$FPQ"); [ "$UB" = "$UR" ] && echo "accounts identical to before the migration after its rollback: YES" || echo "accounts identical after rollback: NO"
f opfund_verify_u "$UPM" | grep -E "NOTICE|ERROR" | head -2
say "T4 COLLISION: account number 0000000001 already used by a NON-suspense account and no suspense exists -> the migration must refuse and change nothing"
q opfund_verify_s "select current_database() || ' | suspense rows=' || count(*) from public.accounts where account_type='suspense'"
q opfund_verify_s "insert into public.accounts (account_number, account_type, owner_type, balance, currency, account_status) values ('0000000001','user_main','user',0,'NGN','active') returning 'collision fixture inserted'"
f opfund_verify_s "$UPM" | grep -E "ERROR|COMMIT" | cut -c1-220; echo "exit status of the migration run: ${PIPESTATUS[0]}"
q opfund_verify_s "select 'after the refused run: suspense rows=' || (select count(*) from public.accounts where account_type='suspense') || ' | index present=' || (to_regclass('public.accounts_one_active_suspense') is not null)::text || ' | accounts=' || (select count(*) from public.accounts)"
echo; echo "DONE"
