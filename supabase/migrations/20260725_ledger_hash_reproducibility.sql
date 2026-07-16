-- Makes entry_hash content-verifiable after the fact.
--
-- Problem: entry_hash's input includes extract(epoch from clock_timestamp())
-- computed in a variable BEFORE the row is inserted. created_at is filled by
-- the column's own `now()` default, evaluated separately at INSERT time — a
-- different value than the one hashed. So the exact string that produced
-- entry_hash was never persisted anywhere, and no verifier can recompute it
-- from the stored row. This was invisible until someone tried to actually
-- recompute a hash and found the inputs don't reproduce it.
--
-- Fix: capture clock_timestamp() once into a variable, use that same value
-- both in the hash input AND as the explicit created_at value on INSERT.
-- From this migration forward, entry_hash = sha256(the exact fields + the
-- exact created_at now sitting on the row) — fully reproducible.
--
-- Rows written before this migration remain chain-link verifiable
-- (previous_hash[i] == entry_hash[i-1]) but not content-recomputable, since
-- their original hash timestamp was never captured. That's a real, disclosed
-- limitation — not silently patched over.

CREATE OR REPLACE FUNCTION public.process_ledger_credit(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT NULL::text, p_reference_id uuid DEFAULT NULL::uuid, p_reference_type text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(balance_before numeric, balance_after numeric, entry_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_balance NUMERIC;
  v_prev_hash TEXT;
  v_balance_after NUMERIC;
  v_hash TEXT;
  v_entry_id UUID;
  v_now TIMESTAMPTZ;
  v_epoch TEXT;
BEGIN
  SELECT balance INTO v_balance FROM accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found: %', p_account_id; END IF;
  SELECT entry_hash INTO v_prev_hash FROM ledger_entries WHERE account_id = p_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_prev_hash IS NULL THEN v_prev_hash := 'GENESIS'; END IF;
  v_balance_after := v_balance + p_amount;
  v_now := clock_timestamp();
  v_epoch := extract(epoch from v_now)::TEXT;
  v_hash := encode(digest(p_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_balance::TEXT || ':' || v_balance_after::TEXT || ':' || v_prev_hash || ':' || v_epoch, 'sha256'), 'hex');
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, reference_id, reference_type, entry_hash, previous_hash, metadata, created_at)
  VALUES (p_account_id, p_transaction_id, 'credit', p_amount, v_balance, v_balance_after, 'NGN', p_description, p_reference_id, p_reference_type, v_hash, v_prev_hash, p_metadata, v_now)
  RETURNING id INTO v_entry_id;
  UPDATE accounts SET balance = v_balance_after, updated_at = now() WHERE id = p_account_id;
  RETURN QUERY SELECT v_balance, v_balance_after, v_entry_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_ledger_debit(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT NULL::text, p_reference_id uuid DEFAULT NULL::uuid, p_reference_type text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(balance_before numeric, balance_after numeric, entry_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_balance NUMERIC;
  v_prev_hash TEXT;
  v_balance_after NUMERIC;
  v_hash TEXT;
  v_entry_id UUID;
  v_now TIMESTAMPTZ;
  v_epoch TEXT;
BEGIN
  SELECT balance INTO v_balance FROM accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found: %', p_account_id; END IF;
  IF v_balance < p_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;
  SELECT entry_hash INTO v_prev_hash FROM ledger_entries WHERE account_id = p_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_prev_hash IS NULL THEN v_prev_hash := 'GENESIS'; END IF;
  v_balance_after := v_balance - p_amount;
  v_now := clock_timestamp();
  v_epoch := extract(epoch from v_now)::TEXT;
  v_hash := encode(digest(p_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:' || p_amount::TEXT || ':' || v_balance::TEXT || ':' || v_balance_after::TEXT || ':' || v_prev_hash || ':' || v_epoch, 'sha256'), 'hex');
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, reference_id, reference_type, entry_hash, previous_hash, metadata, created_at)
  VALUES (p_account_id, p_transaction_id, 'debit', p_amount, v_balance, v_balance_after, 'NGN', p_description, p_reference_id, p_reference_type, v_hash, v_prev_hash, p_metadata, v_now)
  RETURNING id INTO v_entry_id;
  UPDATE accounts SET balance = v_balance_after, updated_at = now() WHERE id = p_account_id;
  RETURN QUERY SELECT v_balance, v_balance_after, v_entry_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_wallet_transfer(p_sender_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Wallet transfer'::text)
 RETURNS TABLE(sender_balance_before numeric, sender_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_sender_balance NUMERIC; v_recipient_balance NUMERIC;
  v_sender_after NUMERIC;   v_recipient_after NUMERIC;
  v_sender_prev_hash TEXT;  v_recip_prev_hash TEXT;
  v_sender_hash TEXT;       v_recip_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
BEGIN
  IF p_sender_account_id < p_recipient_account_id THEN
    SELECT balance INTO v_sender_balance    FROM accounts WHERE id = p_sender_account_id    FOR UPDATE;
    SELECT balance INTO v_recipient_balance FROM accounts WHERE id = p_recipient_account_id FOR UPDATE;
  ELSE
    SELECT balance INTO v_recipient_balance FROM accounts WHERE id = p_recipient_account_id FOR UPDATE;
    SELECT balance INTO v_sender_balance    FROM accounts WHERE id = p_sender_account_id    FOR UPDATE;
  END IF;
  IF v_sender_balance IS NULL    THEN RAISE EXCEPTION 'Sender account not found';    END IF;
  IF v_recipient_balance IS NULL THEN RAISE EXCEPTION 'Recipient account not found'; END IF;
  IF v_sender_balance < p_amount THEN RAISE EXCEPTION 'Insufficient funds';          END IF;
  v_sender_after    := v_sender_balance - p_amount;
  v_recipient_after := v_recipient_balance + p_amount;
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;
  SELECT entry_hash INTO v_sender_prev_hash FROM ledger_entries WHERE account_id = p_sender_account_id    ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_recip_prev_hash  FROM ledger_entries WHERE account_id = p_recipient_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_sender_prev_hash IS NULL THEN v_sender_prev_hash := 'GENESIS'; END IF;
  IF v_recip_prev_hash  IS NULL THEN v_recip_prev_hash  := 'GENESIS'; END IF;
  v_sender_hash := encode(digest(p_sender_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || p_amount::TEXT || ':' || v_sender_balance::TEXT    || ':' || v_sender_after::TEXT    || ':' || v_sender_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  v_recip_hash  := encode(digest(p_recipient_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || p_amount::TEXT || ':' || v_recipient_balance::TEXT || ':' || v_recipient_after::TEXT || ':' || v_recip_prev_hash  || ':' || v_now_epoch, 'sha256'), 'hex');
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_sender_account_id,    p_transaction_id, 'debit',  p_amount, v_sender_balance,    v_sender_after,    'NGN', p_description, v_sender_hash, v_sender_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_recipient_account_id, p_transaction_id, 'credit', p_amount, v_recipient_balance, v_recipient_after, 'NGN', p_description, v_recip_hash,  v_recip_prev_hash,  v_now);
  UPDATE accounts SET balance = v_sender_after,    updated_at = now() WHERE id = p_sender_account_id;
  UPDATE accounts SET balance = v_recipient_after, updated_at = now() WHERE id = p_recipient_account_id;
  RETURN QUERY SELECT v_sender_balance, v_sender_after, v_recipient_balance, v_recipient_after;
END;
$function$;
