-- REGENERATED 2026-11-09: restores Chiuba-dev's own function definitions (search_path included) byte for byte.
-- Rollback for 20261026000000_ledger_integrity_guards.sql                    PROPOSED, NOT APPLIED
-- Removes the trigger, the unique indexes and the helper, and restores the 9 function bodies exactly as they were
-- before the migration. The constraints recorded in step 1 are left in place: they already existed live.
-- Data written while the guards were active is untouched and stays valid.

DROP TRIGGER IF EXISTS trg_enforce_ledger_entry_integrity ON public.ledger_entries;
DROP FUNCTION IF EXISTS public.enforce_ledger_entry_integrity();
DROP TRIGGER IF EXISTS trg_enforce_ledger_fund_segregation ON public.ledger_entries;
DROP FUNCTION IF EXISTS public.enforce_ledger_fund_segregation();
DROP INDEX IF EXISTS public.ledger_entries_no_duplicate_posting;
DROP INDEX IF EXISTS public.payment_references_provider_reference_key;

CREATE OR REPLACE FUNCTION public.process_ledger_credit(p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT NULL::text, p_reference_id uuid DEFAULT NULL::uuid, p_reference_type text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(balance_before numeric, balance_after numeric, entry_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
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
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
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
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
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

CREATE OR REPLACE FUNCTION public.process_platform_fee_charge(p_payer_account_id uuid, p_operating_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Platform fee'::text)
 RETURNS TABLE(payer_balance_before numeric, payer_balance_after numeric, operating_balance_before numeric, operating_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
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

CREATE OR REPLACE FUNCTION public.process_platform_fee_reversal(p_payer_account_id uuid, p_operating_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Platform fee reversal'::text)
 RETURNS TABLE(payer_balance_before numeric, payer_balance_after numeric, operating_balance_before numeric, operating_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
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

CREATE OR REPLACE FUNCTION public.process_group_contribution_split(p_sender_account_id uuid, p_pool_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_total_amount numeric, p_pool_amount numeric, p_ef_amount numeric, p_description text DEFAULT 'Group contribution'::text)
 RETURNS TABLE(sender_balance_before numeric, sender_balance_after numeric, pool_balance_before numeric, pool_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_sender_balance NUMERIC; v_pool_balance NUMERIC; v_ef_balance NUMERIC;
  v_sender_after NUMERIC;   v_pool_after NUMERIC;    v_ef_after NUMERIC;
  v_sender_prev_hash TEXT;  v_pool_prev_hash TEXT;   v_ef_prev_hash TEXT;
  v_sender_hash TEXT;       v_pool_hash TEXT;        v_ef_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
  v_ids uuid[];
BEGIN
  IF p_pool_amount + p_ef_amount != p_total_amount THEN
    RAISE EXCEPTION 'Split amounts must sum to total: % + % != %', p_pool_amount, p_ef_amount, p_total_amount;
  END IF;

  -- Deadlock-safe ordered locking across all 3 accounts (same principle as
  -- process_wallet_transfer's 2-account ordering, extended to 3).
  v_ids := ARRAY(SELECT unnest(ARRAY[p_sender_account_id, p_pool_account_id, p_ef_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[3] FOR UPDATE;

  SELECT balance INTO v_sender_balance FROM accounts WHERE id = p_sender_account_id;
  SELECT balance INTO v_pool_balance   FROM accounts WHERE id = p_pool_account_id;
  SELECT balance INTO v_ef_balance     FROM accounts WHERE id = p_ef_account_id;

  IF v_sender_balance IS NULL THEN RAISE EXCEPTION 'Sender account not found'; END IF;
  IF v_pool_balance   IS NULL THEN RAISE EXCEPTION 'Pool account not found'; END IF;
  IF v_ef_balance     IS NULL THEN RAISE EXCEPTION 'Emergency fund account not found'; END IF;
  IF v_sender_balance < p_total_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  v_sender_after := v_sender_balance - p_total_amount;
  v_pool_after   := v_pool_balance   + p_pool_amount;
  v_ef_after     := v_ef_balance     + p_ef_amount;
  v_now          := clock_timestamp();
  v_now_epoch    := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_sender_prev_hash FROM ledger_entries WHERE account_id = p_sender_account_id ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_pool_prev_hash   FROM ledger_entries WHERE account_id = p_pool_account_id   ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_ef_prev_hash     FROM ledger_entries WHERE account_id = p_ef_account_id     ORDER BY created_at DESC LIMIT 1;
  IF v_sender_prev_hash IS NULL THEN v_sender_prev_hash := 'GENESIS'; END IF;
  IF v_pool_prev_hash   IS NULL THEN v_pool_prev_hash   := 'GENESIS'; END IF;
  IF v_ef_prev_hash     IS NULL THEN v_ef_prev_hash     := 'GENESIS'; END IF;

  v_sender_hash := encode(digest(p_sender_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || p_total_amount::TEXT || ':' || v_sender_balance::TEXT || ':' || v_sender_after::TEXT || ':' || v_sender_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  v_pool_hash   := encode(digest(p_pool_account_id::TEXT   || ':' || p_transaction_id::TEXT || ':credit:' || p_pool_amount::TEXT   || ':' || v_pool_balance::TEXT   || ':' || v_pool_after::TEXT   || ':' || v_pool_prev_hash   || ':' || v_now_epoch, 'sha256'), 'hex');
  v_ef_hash     := encode(digest(p_ef_account_id::TEXT     || ':' || p_transaction_id::TEXT || ':credit:' || p_ef_amount::TEXT     || ':' || v_ef_balance::TEXT     || ':' || v_ef_after::TEXT     || ':' || v_ef_prev_hash     || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_sender_account_id, p_transaction_id, 'debit', p_total_amount, v_sender_balance, v_sender_after, 'NGN', p_description, v_sender_hash, v_sender_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_pool_account_id, p_transaction_id, 'credit', p_pool_amount, v_pool_balance, v_pool_after, 'NGN', p_description, v_pool_hash, v_pool_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_ef_account_id, p_transaction_id, 'credit', p_ef_amount, v_ef_balance, v_ef_after, 'NGN', 'Emergency fund contribution (3%)', v_ef_hash, v_ef_prev_hash, v_now);

  UPDATE accounts SET balance = v_sender_after, updated_at = now() WHERE id = p_sender_account_id;
  UPDATE accounts SET balance = v_pool_after,   updated_at = now() WHERE id = p_pool_account_id;
  UPDATE accounts SET balance = v_ef_after,     updated_at = now() WHERE id = p_ef_account_id;

  RETURN QUERY SELECT v_sender_balance, v_sender_after, v_pool_balance, v_pool_after, v_ef_balance, v_ef_after;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_group_payout_with_debt_repayment(p_pool_account_id uuid, p_recipient_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_payout_amount numeric, p_debt_ids uuid[], p_description text DEFAULT 'Group payout'::text)
 RETURNS TABLE(pool_balance_before numeric, pool_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric, recipient_net_amount numeric, total_deducted numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_pool_balance      NUMERIC; v_recipient_balance NUMERIC; v_ef_balance NUMERIC;
  v_pool_after        NUMERIC; v_recipient_after   NUMERIC; v_ef_after   NUMERIC;
  v_pool_prev_hash    TEXT;    v_recipient_prev_hash TEXT;  v_ef_prev_hash TEXT;
  v_pool_hash         TEXT;    v_recipient_hash    TEXT;    v_ef_hash    TEXT;
  v_now               TIMESTAMPTZ;
  v_now_epoch         TEXT;
  v_ids               uuid[];
  v_total_outstanding NUMERIC := 0;
  v_deduction         NUMERIC;
  v_net               NUMERIC;
  v_deduction_left     NUMERIC;
  v_debt_id           uuid;
  v_debt_remaining    NUMERIC;
  v_alloc             NUMERIC;
  v_new_status        TEXT;
BEGIN
  -- Deadlock-safe ordered locking across the 3 accounts.
  v_ids := ARRAY(SELECT unnest(ARRAY[p_pool_account_id, p_recipient_account_id, p_ef_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[3] FOR UPDATE;

  SELECT balance INTO v_pool_balance      FROM accounts WHERE id = p_pool_account_id;
  SELECT balance INTO v_recipient_balance FROM accounts WHERE id = p_recipient_account_id;
  SELECT balance INTO v_ef_balance        FROM accounts WHERE id = p_ef_account_id;

  IF v_pool_balance      IS NULL THEN RAISE EXCEPTION 'Pool account not found'; END IF;
  IF v_recipient_balance IS NULL THEN RAISE EXCEPTION 'Recipient account not found'; END IF;
  IF v_ef_balance        IS NULL THEN RAISE EXCEPTION 'Emergency fund account not found'; END IF;
  IF v_pool_balance < p_payout_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  -- Lock every debt row this payout might repay, in a deterministic order,
  -- then recompute outstanding debt from the FRESHLY LOCKED rows — never
  -- from anything the caller computed before this lock was acquired. A debt
  -- already fully repaid by a concurrent voluntary repayment simply
  -- contributes 0 here, it is not an error. Postgres disallows FOR UPDATE
  -- combined with an aggregate in the same SELECT, so the lock and the sum
  -- are two separate statements — the sum is still safe to read without its
  -- own FOR UPDATE, since this transaction already holds the row locks.
  IF array_length(p_debt_ids, 1) > 0 THEN
    PERFORM 1 FROM group_emergency_fund_debts WHERE id = ANY(p_debt_ids) ORDER BY id FOR UPDATE;
    SELECT COALESCE(SUM(remaining_amount), 0) INTO v_total_outstanding
    FROM group_emergency_fund_debts
    WHERE id = ANY(p_debt_ids);
  END IF;

  v_deduction := LEAST(v_total_outstanding, p_payout_amount);
  v_net       := p_payout_amount - v_deduction;
  IF v_net < 0 THEN
    RAISE EXCEPTION 'Deduction % exceeds payout amount %', v_deduction, p_payout_amount;
  END IF;

  v_pool_after      := v_pool_balance - p_payout_amount;
  v_recipient_after := v_recipient_balance + v_net;
  v_ef_after        := v_ef_balance + v_deduction;
  v_now             := clock_timestamp();
  v_now_epoch       := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_pool_prev_hash      FROM ledger_entries WHERE account_id = p_pool_account_id      ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_recipient_prev_hash FROM ledger_entries WHERE account_id = p_recipient_account_id ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_ef_prev_hash        FROM ledger_entries WHERE account_id = p_ef_account_id        ORDER BY created_at DESC LIMIT 1;
  IF v_pool_prev_hash      IS NULL THEN v_pool_prev_hash      := 'GENESIS'; END IF;
  IF v_recipient_prev_hash IS NULL THEN v_recipient_prev_hash := 'GENESIS'; END IF;
  IF v_ef_prev_hash        IS NULL THEN v_ef_prev_hash        := 'GENESIS'; END IF;

  v_pool_hash := encode(digest(p_pool_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:' || p_payout_amount::TEXT || ':' || v_pool_balance::TEXT || ':' || v_pool_after::TEXT || ':' || v_pool_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_pool_account_id, p_transaction_id, 'debit', p_payout_amount, v_pool_balance, v_pool_after, 'NGN', p_description, v_pool_hash, v_pool_prev_hash, v_now);
  UPDATE accounts SET balance = v_pool_after, updated_at = now() WHERE id = p_pool_account_id;

  IF v_net > 0 THEN
    v_recipient_hash := encode(digest(p_recipient_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || v_net::TEXT || ':' || v_recipient_balance::TEXT || ':' || v_recipient_after::TEXT || ':' || v_recipient_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
    INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
    VALUES (p_recipient_account_id, p_transaction_id, 'credit', v_net, v_recipient_balance, v_recipient_after, 'NGN', p_description, v_recipient_hash, v_recipient_prev_hash, v_now);
    UPDATE accounts SET balance = v_recipient_after, updated_at = now() WHERE id = p_recipient_account_id;
  ELSE
    v_recipient_after := v_recipient_balance;
  END IF;

  IF v_deduction > 0 THEN
    v_ef_hash := encode(digest(p_ef_account_id::TEXT || ':' || p_transaction_id::TEXT || ':credit:' || v_deduction::TEXT || ':' || v_ef_balance::TEXT || ':' || v_ef_after::TEXT || ':' || v_ef_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
    INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
    VALUES (p_ef_account_id, p_transaction_id, 'credit', v_deduction, v_ef_balance, v_ef_after, 'NGN', 'Emergency Fund debt repayment (payout deduction)', v_ef_hash, v_ef_prev_hash, v_now);
    UPDATE accounts SET balance = v_ef_after, updated_at = now() WHERE id = p_ef_account_id;

    -- Allocate the deduction across the given debts in caller-supplied
    -- (FIFO) order until exhausted.
    v_deduction_left := v_deduction;
    FOREACH v_debt_id IN ARRAY p_debt_ids LOOP
      EXIT WHEN v_deduction_left <= 0;

      SELECT remaining_amount INTO v_debt_remaining FROM group_emergency_fund_debts WHERE id = v_debt_id;
      IF v_debt_remaining IS NULL OR v_debt_remaining <= 0 THEN
        CONTINUE; -- already fully repaid (e.g. by a concurrent voluntary repayment) — nothing to allocate here
      END IF;

      v_alloc := LEAST(v_debt_remaining, v_deduction_left);
      v_new_status := CASE WHEN v_alloc >= v_debt_remaining THEN 'repaid' ELSE 'partially_repaid' END;

      UPDATE group_emergency_fund_debts
      SET repaid_amount = repaid_amount + v_alloc,
          status = v_new_status,
          repaid_at = CASE WHEN v_new_status = 'repaid' THEN v_now ELSE repaid_at END,
          updated_at = v_now
      WHERE id = v_debt_id;

      INSERT INTO group_emergency_fund_debt_repayments (debt_id, amount, repayment_type, transaction_id, created_at)
      VALUES (v_debt_id, v_alloc, 'payout_deduction', p_transaction_id, v_now)
      ON CONFLICT (transaction_id, debt_id) DO NOTHING;

      v_deduction_left := v_deduction_left - v_alloc;
    END LOOP;
  END IF;

  RETURN QUERY SELECT v_pool_balance, v_pool_after, v_recipient_balance, v_recipient_after, v_ef_balance, v_ef_after, v_net, v_deduction;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_emergency_fund_debt_voluntary_repayment(p_member_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_debt_id uuid, p_amount numeric, p_description text DEFAULT 'Emergency Fund debt repayment'::text)
 RETURNS TABLE(member_balance_before numeric, member_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric, applied_amount numeric, debt_remaining_after numeric, debt_status_after text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_member_balance NUMERIC; v_ef_balance NUMERIC;
  v_member_after   NUMERIC; v_ef_after   NUMERIC;
  v_member_prev_hash TEXT;  v_ef_prev_hash TEXT;
  v_member_hash    TEXT;    v_ef_hash    TEXT;
  v_now            TIMESTAMPTZ;
  v_now_epoch      TEXT;
  v_ids            uuid[];
  v_remaining      NUMERIC;
  v_apply          NUMERIC;
  v_new_status     TEXT;
BEGIN
  v_ids := ARRAY(SELECT unnest(ARRAY[p_member_account_id, p_ef_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;

  SELECT balance INTO v_member_balance FROM accounts WHERE id = p_member_account_id;
  SELECT balance INTO v_ef_balance     FROM accounts WHERE id = p_ef_account_id;
  IF v_member_balance IS NULL THEN RAISE EXCEPTION 'Member account not found'; END IF;
  IF v_ef_balance     IS NULL THEN RAISE EXCEPTION 'Emergency fund account not found'; END IF;

  SELECT remaining_amount INTO v_remaining FROM group_emergency_fund_debts WHERE id = p_debt_id FOR UPDATE;
  IF v_remaining IS NULL THEN RAISE EXCEPTION 'Debt not found'; END IF;

  v_apply := LEAST(p_amount, v_remaining);
  IF v_apply <= 0 THEN
    RAISE EXCEPTION 'Debt already fully repaid';
  END IF;
  IF v_member_balance < v_apply THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  v_member_after := v_member_balance - v_apply;
  v_ef_after     := v_ef_balance + v_apply;
  v_now          := clock_timestamp();
  v_now_epoch    := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_member_prev_hash FROM ledger_entries WHERE account_id = p_member_account_id ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_ef_prev_hash     FROM ledger_entries WHERE account_id = p_ef_account_id     ORDER BY created_at DESC LIMIT 1;
  IF v_member_prev_hash IS NULL THEN v_member_prev_hash := 'GENESIS'; END IF;
  IF v_ef_prev_hash     IS NULL THEN v_ef_prev_hash     := 'GENESIS'; END IF;

  v_member_hash := encode(digest(p_member_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || v_apply::TEXT || ':' || v_member_balance::TEXT || ':' || v_member_after::TEXT || ':' || v_member_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  v_ef_hash     := encode(digest(p_ef_account_id::TEXT     || ':' || p_transaction_id::TEXT || ':credit:' || v_apply::TEXT || ':' || v_ef_balance::TEXT     || ':' || v_ef_after::TEXT     || ':' || v_ef_prev_hash     || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_member_account_id, p_transaction_id, 'debit', v_apply, v_member_balance, v_member_after, 'NGN', p_description, v_member_hash, v_member_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_ef_account_id, p_transaction_id, 'credit', v_apply, v_ef_balance, v_ef_after, 'NGN', p_description, v_ef_hash, v_ef_prev_hash, v_now);

  UPDATE accounts SET balance = v_member_after, updated_at = now() WHERE id = p_member_account_id;
  UPDATE accounts SET balance = v_ef_after,     updated_at = now() WHERE id = p_ef_account_id;

  v_new_status := CASE WHEN v_apply >= v_remaining THEN 'repaid' ELSE 'partially_repaid' END;
  UPDATE group_emergency_fund_debts
  SET repaid_amount = repaid_amount + v_apply,
      status = v_new_status,
      repaid_at = CASE WHEN v_new_status = 'repaid' THEN v_now ELSE repaid_at END,
      updated_at = v_now
  WHERE id = p_debt_id;

  INSERT INTO group_emergency_fund_debt_repayments (debt_id, amount, repayment_type, transaction_id, created_at)
  VALUES (p_debt_id, v_apply, 'voluntary', p_transaction_id, v_now)
  ON CONFLICT (transaction_id, debt_id) DO NOTHING;

  RETURN QUERY SELECT v_member_balance, v_member_after, v_ef_balance, v_ef_after, v_apply, (v_remaining - v_apply), v_new_status;
END;
$function$;

DROP FUNCTION IF EXISTS public.assert_whole_naira(numeric, text, boolean);
