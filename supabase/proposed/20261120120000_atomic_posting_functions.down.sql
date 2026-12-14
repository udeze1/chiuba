BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.post_suspense_refund_out(uuid, uuid, numeric, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.post_fee_reversal(uuid, uuid, uuid, numeric, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.post_operating_credit(text, uuid, uuid, uuid, numeric, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.post_reversal_credit(uuid, uuid, numeric, text, uuid, text, jsonb, text);
DROP FUNCTION IF EXISTS public.post_fee_charge(uuid, uuid, uuid, numeric, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public._atomic_claim(text, text, text, numeric, uuid, text, text, jsonb);
COMMIT;
