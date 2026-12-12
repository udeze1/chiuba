-- ROLLBACK of 20261125120000_account_status_authority (M6a): removes the derivation trigger, the atomic freeze function, its trigger function and the unique index. NO ROW IS CHANGED: statuses already written stay as they are (accounts and profiles keep their last values);
-- admin_actions rows written by the function are append-only audit evidence and stay; user_admin_state rows stay (only its unique index is dropped).
-- CORRECTED Day 84 (comment text only; the SQL statements below are byte-for-byte unchanged). The earlier header said that after this rollback "freeze and unfreeze return to the route's three independent writes". THAT IS WRONG for the current code: since Day 83 the freeze and unfreeze routes call
--   set_account_status and have NO fallback, so after this rollback they FAIL (answering 500) until the route code is changed; and the former three-write path never worked for service_role anyway (service_role has only SELECT on accounts on Chiuba-dev, so its account update was refused and the error ignored).
-- WHAT CHANGES FOR THE SYSTEM: (1) no new freeze or unfreeze can be recorded atomically; (2) profiles.account_status is no longer derived from accounts.account_status, so any later status change would leave the profile copy stale; (3) any customer ALREADY frozen through the function stays frozen (accounts.account_status is what money movement reads) but can no longer be unfrozen by product.
-- DO NOT RUN THIS FILE if any account is frozen, or if the Day 83 routes are deployed, without following the recovery sequence in docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day84_m6a_precheck/M6A_ROLLBACK_AND_RECOVERY_ADDENDUM.md (stop the routes first, record the frozen accounts, apply this file, mark the history entry reverted, keep freezes unavailable until a working path exists).
-- ORDER: if newer migrations were applied (20261126140000, 20261126130000, the amended OW-66 guard 20261117160000), roll those back first, in reverse order. None of them depends on M6a in the database, but the Day 83 freeze routes do.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_accounts_sync_profile_status ON public.accounts;
DROP FUNCTION IF EXISTS public.set_account_status(uuid, text, uuid, text, uuid);
DROP FUNCTION IF EXISTS public.sync_profile_account_status();
DROP INDEX IF EXISTS public.ux_user_admin_state_user_id;
COMMIT;
