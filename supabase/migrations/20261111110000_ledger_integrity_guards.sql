-- REGENERATED 2026-11-09 from Chiuba-dev's ACTUAL function definitions (the 2026-10-25 proposal's fingerprints were stale: Chiuba-dev's nine money functions carry a hardened
-- SET search_path = pg_catalog, public, extensions, pg_temp and are executable by postgres and service_role only). Every function below keeps that setting; the fingerprint guard now
-- holds the hosted md5s, so this migration still refuses to run over a definition it has not seen. The business logic of each function is unchanged: the hosted text is present line for line, in
-- order, and the only additions are the whole-naira validation calls (proved by the generator, see below). Rollback: supabase/proposed/20261111110000_ledger_integrity_guards.down.sql restores the
-- hosted definitions byte for byte, security settings included.
-- Generator proof: process_ledger_credit: hosted 30 lines all present in order; 3 added lines (1 validation calls, 2 comments) | process_ledger_debit: hosted 31 lines all present in order; 3 added lines (1 validation calls, 2 comments) | process_wallet_transfer: hosted 43 lines all present in order; 3 added lines (1 validation calls, 2 comments) | process_platform_fee_charge: hosted 51 lines all present in order; 3 added lines (1 validation calls, 2 comments) | process_platform_fee_reversal: hosted 49 lines all present in order; 3 added lines (1 validation calls, 2 comments) | process_platform_expense: hosted 49 lines all present in order; 3 added lines (1 validation calls, 2 comments) | process_group_contribution_split: hosted 66 lines all present in order; 5 added lines (3 validation calls, 2 comments) | process_group_payout_with_debt_repayment: hosted 124 lines all present in order; 3 added lines (1 validation calls, 2 comments) | process_emergency_fund_debt_voluntary_repayment: hosted 72 lines all present in order; 3 added lines (1 validation calls, 2 comments)
--
-- Ledger integrity guards (D4 / D5)                                          PROPOSED, NOT APPLIED
--
-- Written 2026-10-25 against the Chiuba-dev catalog. It sits in supabase/proposed/, outside supabase/migrations/,
-- so no tool can apply it by accident. To adopt it: review docs/LEDGER_INTEGRITY_GUARDS_REVIEW.md, then
-- `git mv` it into supabase/migrations/ and re-run backend/tests/transactions/ledger-guards.proposed.test.ts.
--
-- WHAT IT DOES
--   0. Refuses to run if any of the 9 money-movement functions differs from the version it was written against
--      (md5 of pg_get_functiondef), so it can never overwrite a change it has not seen.
--   1. D5: records, as idempotent ADD CONSTRAINT-if-missing steps, the constraints on the money tables that exist
--      live but in no tracked migration. On the current database every step is a no-op.
--   2. D4a: the 9 money-movement functions refuse any amount that is not a whole, positive number of naira.
--      Today a fractional amount is silently rounded when it is assigned to the bigint ledger columns.
--      The function bodies are otherwise byte-for-byte what is live now.
--   3. D4b: a BEFORE INSERT trigger on ledger_entries rejects a row whose arithmetic does not hold or whose
--      balance_before is not the account's current balance (catches direct or buggy inserts).
--   3b. Fund segregation: a BEFORE INSERT trigger that checks the kind of account on each side of fee, reward, refund,
--      contribution, payout and Emergency Fund transactions (customer / group / Suspense / company money stay apart).
--   4. D4c: a unique index stops the same transaction posting the same entry type to the same account twice
--      (partial: only rows created from 2026-08-06, because the 3 test groups from 2026-08-05 already violate it
--      and ledger rows can never be changed or deleted). Optional: a unique index on payment_references.
--
-- IMPACT: no data is changed or deleted. Existing rows are not re-validated. CREATE INDEX / CREATE TRIGGER take a
-- short write lock on ledger_entries (19,044 rows, 11 MB today: milliseconds). On a much larger table build the
-- indexes with CREATE INDEX CONCURRENTLY outside a transaction.
-- ROLLBACK: see 20261026000000_ledger_integrity_guards.down.sql (drops the trigger, indexes and helper, and
-- restores the 9 original function bodies). Nothing it does to data needs undoing; rows written while the guards
-- were active stay valid either way.

-- 0. Refuse to run over functions this migration has not seen.
DO $$
DECLARE r record; v_fp text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('process_ledger_credit', '590b8465b2732f54e06e0da305c980f3'),
    ('process_ledger_debit', '7219bc5c1d881d7361c0de84add3cefd'),
    ('process_wallet_transfer', '2ab3805e585ee654c118429c1ed0ed10'),
    ('process_platform_fee_charge', 'a3c356cc40f55ca7962bce2b114da209'),
    ('process_platform_fee_reversal', 'eeaf50049e02eebbb99adeb2d8f838c2'),
    ('process_platform_expense', 'ee43bda3f353ac8bb9bb014577def98f'),
    ('process_group_contribution_split', '484e4e1fa2a4600f96a32f929f24c118'),
    ('process_group_payout_with_debt_repayment', 'e8e3fd06685c4854d2797673e73fc6f4'),
    ('process_emergency_fund_debt_voluntary_repayment', '43a8afd6deb6774c6a70b8351dd025c4')
  ) AS t(fn, fp) LOOP
    SELECT md5(pg_get_functiondef(p.oid)) INTO v_fp FROM pg_proc p WHERE p.proname = r.fn AND p.pronamespace = 'public'::regnamespace;
    IF v_fp IS DISTINCT FROM r.fp THEN
      RAISE EXCEPTION 'Function % is not the version this migration was written against (expected fingerprint %, found %). Regenerate the migration from the current definition.', r.fn, r.fp, v_fp;
    END IF;
  END LOOP;
END $$;

-- 1. D5: constraints that exist live on the money tables but in no tracked migration. Idempotent.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('ledger_entries',            'ledger_entries_amount_check',  'CHECK (amount > 0)'),
    ('ledger_entries',            'valid_entry_hash',             'CHECK (entry_hash ~ ''^[a-f0-9]{64}$'')'),
    ('ledger_entries',            'valid_previous_hash',          'CHECK (previous_hash ~ ''^([a-f0-9]{64}|GENESIS)$'')'),
    ('transactions',              'transactions_total_amount_check', 'CHECK (total_amount >= 0)'),
    ('transactions',              'transactions_idempotency_key_key', 'UNIQUE (idempotency_key)'),
    ('transaction_attempts',      'unique_attempt_per_tx',        'UNIQUE (transaction_id, attempt_number)'),
    ('settlement_batches',        'settlement_batches_status_check', 'CHECK (status = ANY (ARRAY[''open''::text, ''processing''::text, ''settled''::text, ''failed''::text]))'),
    ('group_cycle_contributions', 'group_cycle_contributions_group_id_cycle_number_member_id_key', 'UNIQUE (group_id, cycle_number, member_id)'),
    ('group_cycle_contributions', 'group_cycle_contributions_status_check', 'CHECK (status = ANY (ARRAY[''pending''::text, ''paid_early''::text, ''paid_on_time''::text, ''paid_late''::text, ''missed''::text, ''recovered''::text]))')
  ) AS t(tbl, conname, ddl) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.conname AND conrelid = ('public.' || r.tbl)::regclass) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', r.tbl, r.conname, r.ddl);
    END IF;
  END LOOP;
END $$;

-- 2. D4a: amount validation.
CREATE OR REPLACE FUNCTION public.assert_whole_naira(p_value numeric, p_label text DEFAULT 'amount', p_allow_zero boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
BEGIN
  IF p_value IS NULL OR p_value <> trunc(p_value) OR p_value < 0 OR (p_value = 0 AND NOT p_allow_zero) THEN
    RAISE EXCEPTION '% must be a positive whole number of naira (got %)', p_label, p_value USING ERRCODE = '22023';
  END IF;
END;
$$;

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
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'amount');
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
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'amount');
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
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'amount');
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
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'fee amount');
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
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'fee reversal amount');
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
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_total_amount, 'total amount');
  PERFORM public.assert_whole_naira(p_pool_amount, 'pool amount');
  PERFORM public.assert_whole_naira(p_ef_amount, 'emergency fund amount');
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
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_payout_amount, 'payout amount');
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
  -- Money amounts are whole naira (the ledger columns are bigint). Refuse anything else instead of letting the
  -- assignment to bigint round it silently, which could create or destroy money.
  PERFORM public.assert_whole_naira(p_amount, 'repayment amount');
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

-- 3. D4b: ledger entry integrity on every insert.
CREATE OR REPLACE FUNCTION public.enforce_ledger_entry_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE v_balance bigint;
BEGIN
  IF NEW.amount IS NULL OR NEW.amount <= 0 THEN
    RAISE EXCEPTION 'Ledger entry amount must be positive (got %)', NEW.amount;
  END IF;
  IF NEW.entry_type = 'credit' AND NEW.balance_after <> NEW.balance_before + NEW.amount THEN
    RAISE EXCEPTION 'Ledger credit does not add up: % + % <> %', NEW.balance_before, NEW.amount, NEW.balance_after;
  END IF;
  IF NEW.entry_type = 'debit' AND NEW.balance_after <> NEW.balance_before - NEW.amount THEN
    RAISE EXCEPTION 'Ledger debit does not add up: % - % <> %', NEW.balance_before, NEW.amount, NEW.balance_after;
  END IF;
  -- The money functions hold FOR UPDATE on the account and insert the entry BEFORE they update the balance, so the
  -- balance an entry starts from must equal the account's current balance.
  SELECT balance INTO v_balance FROM accounts WHERE id = NEW.account_id;
  IF v_balance IS DISTINCT FROM NEW.balance_before THEN
    RAISE EXCEPTION 'Ledger entry starts from % but the account balance is %', NEW.balance_before, v_balance;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_ledger_entry_integrity ON public.ledger_entries;
CREATE TRIGGER trg_enforce_ledger_entry_integrity
  BEFORE INSERT ON public.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ledger_entry_integrity();

-- 3b. Fund segregation: which KIND of account each kind of transaction may move money between. Customer money (wallets,
-- group pools, Emergency Funds), Suspense and the company's own money (chiuba_operating) must not be mixed by a wrong
-- account id. The money functions never look at account types; this trigger does, for the transaction types where the
-- sides are fixed. Other types (deposit, withdrawal, transfer, reversal, bill, airtime, data, suspense_credit) are left
-- unconstrained because their sides legitimately vary. Only NEW entries are checked; history is untouched.
--   fee                         user_main out        -> chiuba_operating in
--   fee_reversal                chiuba_operating out -> user_main in
--   reward                      chiuba_operating out -> user_main in
--   refund                      chiuba_operating or suspense out -> user_main in
--   contribution                user_main out        -> group_pool, group_emergency_fund in
--   payout                      group_pool out       -> user_main, group_emergency_fund in (debt repayment)
--   emergency_fund_disbursement group_emergency_fund out -> group_pool in
--   emergency_fund_repayment    user_main out        -> group_emergency_fund in
CREATE OR REPLACE FUNCTION public.enforce_ledger_fund_segregation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE v_type text; v_acct text; v_ok text[];
BEGIN
  SELECT transaction_type::text INTO v_type FROM transactions WHERE id = NEW.transaction_id;
  v_ok := CASE
    WHEN v_type = 'fee'                         AND NEW.entry_type = 'debit'  THEN ARRAY['user_main']
    WHEN v_type = 'fee'                         AND NEW.entry_type = 'credit' THEN ARRAY['chiuba_operating']
    WHEN v_type IN ('fee_reversal', 'reward')   AND NEW.entry_type = 'debit'  THEN ARRAY['chiuba_operating']
    WHEN v_type IN ('fee_reversal', 'reward')   AND NEW.entry_type = 'credit' THEN ARRAY['user_main']
    WHEN v_type = 'refund'                      AND NEW.entry_type = 'debit'  THEN ARRAY['chiuba_operating', 'suspense', 'group_pool']   -- group_pool: an admin-dissolved group refunds its members from the pool
    WHEN v_type = 'refund'                      AND NEW.entry_type = 'credit' THEN ARRAY['user_main']
    WHEN v_type = 'contribution'                AND NEW.entry_type = 'debit'  THEN ARRAY['user_main']
    WHEN v_type = 'contribution'                AND NEW.entry_type = 'credit' THEN ARRAY['group_pool', 'group_emergency_fund']
    WHEN v_type = 'payout'                      AND NEW.entry_type = 'debit'  THEN ARRAY['group_pool']
    WHEN v_type = 'payout'                      AND NEW.entry_type = 'credit' THEN ARRAY['user_main', 'group_emergency_fund']
    WHEN v_type = 'emergency_fund_disbursement' AND NEW.entry_type = 'debit'  THEN ARRAY['group_emergency_fund']
    WHEN v_type = 'emergency_fund_disbursement' AND NEW.entry_type = 'credit' THEN ARRAY['group_pool']
    WHEN v_type = 'emergency_fund_repayment'    AND NEW.entry_type = 'debit'  THEN ARRAY['user_main']
    WHEN v_type = 'emergency_fund_repayment'    AND NEW.entry_type = 'credit' THEN ARRAY['group_emergency_fund']
    ELSE NULL END;
  IF v_ok IS NULL THEN RETURN NEW; END IF;
  SELECT account_type::text INTO v_acct FROM accounts WHERE id = NEW.account_id;
  IF NOT (v_acct = ANY (v_ok)) THEN
    RAISE EXCEPTION 'Fund segregation: a % transaction cannot % a % account (allowed: %)', v_type, NEW.entry_type, v_acct, array_to_string(v_ok, ', ');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_ledger_fund_segregation ON public.ledger_entries;
CREATE TRIGGER trg_enforce_ledger_fund_segregation
  BEFORE INSERT ON public.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ledger_fund_segregation();

-- 4. D4c: no second posting of the same entry type to the same account for the same transaction.
CREATE UNIQUE INDEX IF NOT EXISTS ledger_entries_no_duplicate_posting
  ON public.ledger_entries (transaction_id, account_id, entry_type)
  WHERE created_at >= TIMESTAMPTZ '2026-08-06 00:00:00+00';

-- 4b (a unique index on payment_references) from the original proposal is intentionally NOT included: it was optional, outside the approved scope, and changes how duplicate provider references are stored.

-- 5. Execute rights: the new helper and trigger functions are not callable by API roles (the money functions keep the grants they already have on Chiuba-dev: postgres and service_role only).
REVOKE ALL ON FUNCTION public.assert_whole_naira(numeric, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_ledger_entry_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_ledger_fund_segregation() FROM PUBLIC, anon, authenticated;
