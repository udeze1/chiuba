-- ROLLBACK of 20261125100000_atomic_posting_functions_v2. Drops every function and the two partial indexes created by v2. No data is touched (transactions and ledger entries already posted through these functions remain, as they must).
-- CONSEQUENCE: any application code that calls these functions fails afterwards (undefined function). Revert the writer code FIRST; never roll this file back while writers still call the functions.
-- This does NOT reinstall v1 (20261120120000); apply v1 separately only if it is wanted.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.post_suspense_refund_out(uuid, uuid, numeric, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.post_fee_reversal(uuid, uuid, uuid, numeric, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.post_operating_credit(text, uuid, uuid, uuid, numeric, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.post_reversal_credit(uuid, uuid, numeric, text, uuid, text, jsonb, text);
DROP FUNCTION IF EXISTS public.post_fee_charge(uuid, uuid, uuid, numeric, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public._atomic_assert_single_reversal(uuid, uuid);
DROP FUNCTION IF EXISTS public._atomic_lock_original(uuid, numeric, uuid);
DROP FUNCTION IF EXISTS public._atomic_require_account(uuid, text, uuid);
DROP FUNCTION IF EXISTS public._atomic_uuid_of_key(text, text);
DROP FUNCTION IF EXISTS public._atomic_claim(text, text, text, numeric, uuid, text, text, jsonb);
DROP INDEX IF EXISTS public.idx_ledger_reversal_reference;
DROP INDEX IF EXISTS public.idx_transactions_original_ref;
COMMIT;
