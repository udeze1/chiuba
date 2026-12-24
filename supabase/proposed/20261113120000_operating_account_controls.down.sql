-- Rollback for the PROPOSED operating-account controls (never applied outside the local disposable database). Restores the ORIGINAL process_platform_expense exactly as it was before the gate.
-- WARNING: dropping operating_funding_requests discards the funding evidence; export it first if any request exists:
--   COPY (SELECT * FROM public.operating_funding_requests) TO STDOUT;
-- A posted funding keeps its transaction and ledger entry (type operating_funding); the constraint below can only be restored if no such transaction exists.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.process_platform_expense(p_operating_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Platform expense'::text)
 RETURNS TABLE(operating_balance_before numeric, operating_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_operating_balance NUMERIC; v_recipient_balance NUMERIC;
  v_operating_after NUMERIC;   v_recipient_after NUMERIC;
  v_operating_prev_hash TEXT;  v_recipient_prev_hash TEXT;
  v_operating_hash TEXT;       v_recipient_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
  v_ids uuid[];
BEGIN
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'expense amount');
  v_ids := ARRAY(SELECT unnest(ARRAY[p_operating_account_id, p_recipient_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;

  SELECT balance INTO v_operating_balance FROM accounts WHERE id = p_operating_account_id;
  SELECT balance INTO v_recipient_balance FROM accounts WHERE id = p_recipient_account_id;

  IF v_operating_balance IS NULL THEN RAISE EXCEPTION 'Operating account not found'; END IF;
  IF v_recipient_balance IS NULL THEN RAISE EXCEPTION 'Recipient account not found'; END IF;

  v_operating_after := v_operating_balance - p_amount;  -- deliberately unchecked
  v_recipient_after := v_recipient_balance + p_amount;  -- a credit, always allowed
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_operating_prev_hash FROM ledger_entries WHERE account_id = p_operating_account_id ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_recipient_prev_hash FROM ledger_entries WHERE account_id = p_recipient_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_operating_prev_hash IS NULL THEN v_operating_prev_hash := 'GENESIS'; END IF;
  IF v_recipient_prev_hash IS NULL THEN v_recipient_prev_hash := 'GENESIS'; END IF;

  v_operating_hash := encode(digest(p_operating_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || p_amount::TEXT || ':' || v_operating_balance::TEXT || ':' || v_operating_after::TEXT || ':' || v_operating_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  v_recipient_hash := encode(digest(p_recipient_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_recipient_balance::TEXT || ':' || v_recipient_after::TEXT || ':' || v_recipient_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_operating_account_id, p_transaction_id, 'debit', p_amount, v_operating_balance, v_operating_after, 'NGN', p_description, v_operating_hash, v_operating_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_recipient_account_id, p_transaction_id, 'credit', p_amount, v_recipient_balance, v_recipient_after, 'NGN', p_description, v_recipient_hash, v_recipient_prev_hash, v_now);

  UPDATE accounts SET balance = v_operating_after, updated_at = now() WHERE id = p_operating_account_id;
  UPDATE accounts SET balance = v_recipient_after, updated_at = now() WHERE id = p_recipient_account_id;

  RETURN QUERY SELECT v_operating_balance, v_operating_after, v_recipient_balance, v_recipient_after;
END;
$function$;
DROP FUNCTION IF EXISTS public.list_operating_funding_requests(int);
-- governance: the one-way ratchet is removed WITH the table (a rollback is a deliberate administrator act, reviewed like a migration)
DROP TRIGGER IF EXISTS trg_operating_governance_update ON public.operating_governance;
DROP TRIGGER IF EXISTS trg_operating_governance_no_delete ON public.operating_governance;
DROP TRIGGER IF EXISTS trg_operating_governance_no_truncate ON public.operating_governance;
DROP TRIGGER IF EXISTS trg_guard_funding_grants_roles ON public.admin_roles;
DROP TRIGGER IF EXISTS trg_guard_funding_grants_users ON public.admin_users;
DROP FUNCTION IF EXISTS public.guard_protected_funding_grants();
DROP FUNCTION IF EXISTS public.cancel_operating_funding(uuid);
DROP FUNCTION IF EXISTS public.reject_operating_funding(uuid, text);
DROP FUNCTION IF EXISTS public.post_operating_funding(uuid, text);
DROP FUNCTION IF EXISTS public.approve_operating_funding(uuid, text, text);
DROP FUNCTION IF EXISTS public.propose_operating_funding(bigint, text, text, text);
DROP FUNCTION IF EXISTS public.operating_funding_audit(text, uuid, uuid, text, text, jsonb);
DROP FUNCTION IF EXISTS public.operating_funds_holds_key(uuid, text);
DROP FUNCTION IF EXISTS public.operating_actor();
DROP TABLE IF EXISTS public.operating_funding_requests;
DROP FUNCTION IF EXISTS public.guard_operating_governance();
DROP FUNCTION IF EXISTS public.operating_is_sole_founder(uuid);
DROP FUNCTION IF EXISTS public.operating_active_key_holders(text);
DROP FUNCTION IF EXISTS public.operating_governance_mode_locked();
DROP FUNCTION IF EXISTS public.operating_governance_mode();
DROP TABLE IF EXISTS public.operating_governance;
DROP FUNCTION IF EXISTS public.guard_operating_funding_request();
DROP FUNCTION IF EXISTS public.assert_discretionary_spend_allowed(uuid, uuid, numeric);
DROP FUNCTION IF EXISTS public.operating_spend_context(uuid, uuid);
DROP FUNCTION IF EXISTS public.is_discretionary_expense_type(text);
DROP TABLE IF EXISTS public.operating_policy;
DROP FUNCTION IF EXISTS public.guard_operating_policy();
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_transaction_type_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_transaction_type_check CHECK (transaction_type = ANY (ARRAY['deposit'::text, 'withdrawal'::text, 'transfer'::text, 'contribution'::text, 'payout'::text, 'reversal'::text, 'fee'::text, 'airtime'::text, 'bill'::text, 'data'::text, 'emergency_fund_disbursement'::text, 'utility_payment'::text, 'reward'::text, 'interest'::text, 'refund'::text, 'fee_reversal'::text, 'emergency_fund_repayment'::text, 'suspense_credit'::text]));
COMMIT;
