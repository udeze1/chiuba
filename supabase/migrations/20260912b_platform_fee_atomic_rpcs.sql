-- ── Platform fee charge/reversal/expense — atomic RPCs ───────────────────────
-- CLAUDE.md §15 (Backend Engineering Standard): "eliminate partial states —
-- either the full operation succeeds or nothing changes... use atomic
-- database operations wherever multiple records must be created or updated
-- together." A fee charge is a debit (payer) + credit (chiuba_operating)
-- pair — sequential debitAccount()/creditAccount() TS calls would leave a
-- real window where the payer is charged but chiuba_operating never
-- receives it if the second call failed. All three functions below mirror
-- process_wallet_transfer's proven shape (ordered locking, single
-- transaction, hash-chained) exactly, just semantically for fees/expenses
-- instead of a peer-to-peer transfer.

CREATE OR REPLACE FUNCTION public.process_platform_fee_charge(
  p_payer_account_id uuid,
  p_operating_account_id uuid,
  p_transaction_id uuid,
  p_amount numeric,
  p_description text DEFAULT 'Platform fee'
)
RETURNS TABLE(payer_balance_before numeric, payer_balance_after numeric, operating_balance_before numeric, operating_balance_after numeric)
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_payer_balance NUMERIC; v_operating_balance NUMERIC;
  v_payer_after NUMERIC;   v_operating_after NUMERIC;
  v_payer_prev_hash TEXT;  v_operating_prev_hash TEXT;
  v_payer_hash TEXT;       v_operating_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
  v_ids uuid[];
BEGIN
  -- Deadlock-safe ordered locking, same principle as process_wallet_transfer.
  v_ids := ARRAY(SELECT unnest(ARRAY[p_payer_account_id, p_operating_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;

  SELECT balance INTO v_payer_balance     FROM accounts WHERE id = p_payer_account_id;
  SELECT balance INTO v_operating_balance FROM accounts WHERE id = p_operating_account_id;

  IF v_payer_balance IS NULL THEN RAISE EXCEPTION 'Payer account not found'; END IF;
  IF v_operating_balance IS NULL THEN RAISE EXCEPTION 'Operating account not found'; END IF;
  IF v_payer_balance < p_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  v_payer_after     := v_payer_balance - p_amount;
  v_operating_after := v_operating_balance + p_amount;  -- always allowed — a credit
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_payer_prev_hash     FROM ledger_entries WHERE account_id = p_payer_account_id     ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_operating_prev_hash FROM ledger_entries WHERE account_id = p_operating_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_payer_prev_hash IS NULL THEN v_payer_prev_hash := 'GENESIS'; END IF;
  IF v_operating_prev_hash IS NULL THEN v_operating_prev_hash := 'GENESIS'; END IF;

  v_payer_hash     := encode(digest(p_payer_account_id::TEXT     || ':' || p_transaction_id::TEXT || ':debit:'  || p_amount::TEXT || ':' || v_payer_balance::TEXT     || ':' || v_payer_after::TEXT     || ':' || v_payer_prev_hash     || ':' || v_now_epoch, 'sha256'), 'hex');
  v_operating_hash := encode(digest(p_operating_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_operating_balance::TEXT || ':' || v_operating_after::TEXT || ':' || v_operating_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_payer_account_id, p_transaction_id, 'debit', p_amount, v_payer_balance, v_payer_after, 'NGN', p_description, v_payer_hash, v_payer_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_operating_account_id, p_transaction_id, 'credit', p_amount, v_operating_balance, v_operating_after, 'NGN', 'Platform fee revenue', v_operating_hash, v_operating_prev_hash, v_now);

  UPDATE accounts SET balance = v_payer_after,     updated_at = now() WHERE id = p_payer_account_id;
  UPDATE accounts SET balance = v_operating_after, updated_at = now() WHERE id = p_operating_account_id;

  RETURN QUERY SELECT v_payer_balance, v_payer_after, v_operating_balance, v_operating_after;
END;
$function$;

-- ── Reversal — the exact mirror image ────────────────────────────────────────
-- Credits the payer back, debits chiuba_operating back. The operating debit
-- is deliberately unchecked (allowed to go negative) — chiuba_operating
-- represents CHiUBA's own net position, not custodied money, so giving back
-- fee revenue that's already been spent/distributed is a normal business
-- reality, not an error condition, and must never be blocked the way a real
-- customer account's debit must be.
CREATE OR REPLACE FUNCTION public.process_platform_fee_reversal(
  p_payer_account_id uuid,
  p_operating_account_id uuid,
  p_transaction_id uuid,
  p_amount numeric,
  p_description text DEFAULT 'Platform fee reversal'
)
RETURNS TABLE(payer_balance_before numeric, payer_balance_after numeric, operating_balance_before numeric, operating_balance_after numeric)
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_payer_balance NUMERIC; v_operating_balance NUMERIC;
  v_payer_after NUMERIC;   v_operating_after NUMERIC;
  v_payer_prev_hash TEXT;  v_operating_prev_hash TEXT;
  v_payer_hash TEXT;       v_operating_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
  v_ids uuid[];
BEGIN
  v_ids := ARRAY(SELECT unnest(ARRAY[p_payer_account_id, p_operating_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;

  SELECT balance INTO v_payer_balance     FROM accounts WHERE id = p_payer_account_id;
  SELECT balance INTO v_operating_balance FROM accounts WHERE id = p_operating_account_id;

  IF v_payer_balance IS NULL THEN RAISE EXCEPTION 'Payer account not found'; END IF;
  IF v_operating_balance IS NULL THEN RAISE EXCEPTION 'Operating account not found'; END IF;

  v_payer_after     := v_payer_balance + p_amount;      -- a credit, always allowed
  v_operating_after := v_operating_balance - p_amount;  -- deliberately unchecked
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_payer_prev_hash     FROM ledger_entries WHERE account_id = p_payer_account_id     ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_operating_prev_hash FROM ledger_entries WHERE account_id = p_operating_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_payer_prev_hash IS NULL THEN v_payer_prev_hash := 'GENESIS'; END IF;
  IF v_operating_prev_hash IS NULL THEN v_operating_prev_hash := 'GENESIS'; END IF;

  v_payer_hash     := encode(digest(p_payer_account_id::TEXT     || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_payer_balance::TEXT     || ':' || v_payer_after::TEXT     || ':' || v_payer_prev_hash     || ':' || v_now_epoch, 'sha256'), 'hex');
  v_operating_hash := encode(digest(p_operating_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || p_amount::TEXT || ':' || v_operating_balance::TEXT || ':' || v_operating_after::TEXT || ':' || v_operating_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_payer_account_id, p_transaction_id, 'credit', p_amount, v_payer_balance, v_payer_after, 'NGN', p_description, v_payer_hash, v_payer_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_operating_account_id, p_transaction_id, 'debit', p_amount, v_operating_balance, v_operating_after, 'NGN', 'Platform fee revenue reversed', v_operating_hash, v_operating_prev_hash, v_now);

  UPDATE accounts SET balance = v_payer_after,     updated_at = now() WHERE id = p_payer_account_id;
  UPDATE accounts SET balance = v_operating_after, updated_at = now() WHERE id = p_operating_account_id;

  RETURN QUERY SELECT v_payer_balance, v_payer_after, v_operating_balance, v_operating_after;
END;
$function$;

-- ── process_platform_expense — chiuba_operating funds a user credit ─────────
-- The pairing referral rewards and chargeback refunds actually need: debit
-- chiuba_operating (deliberately unchecked, same reasoning as the reversal
-- above), credit the recipient user. One atomic RPC instead of two
-- sequential TS calls, same CLAUDE.md §15 reasoning throughout this file.
CREATE OR REPLACE FUNCTION public.process_platform_expense(
  p_operating_account_id uuid,
  p_recipient_account_id uuid,
  p_transaction_id uuid,
  p_amount numeric,
  p_description text DEFAULT 'Platform expense'
)
RETURNS TABLE(operating_balance_before numeric, operating_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric)
LANGUAGE plpgsql
SECURITY DEFINER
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

-- ── Cleanup: process_operating_debit is superseded by the atomic RPCs above ──
-- Built earlier in this same pass as a standalone single-account debit, then
-- immediately superseded once it became clear every real caller needs a
-- PAIRED atomic movement (fee reversal pairs it with a payer credit; reward/
-- refund pairs it with a recipient credit) rather than a bare single-account
-- debit. Dropped rather than left as unused, easily-misused "bypass the
-- insufficient-funds check" plumbing with no real caller.
DROP FUNCTION IF EXISTS public.process_operating_debit(uuid, uuid, numeric, text, uuid, text, jsonb);
