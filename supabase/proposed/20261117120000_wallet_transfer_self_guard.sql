-- PROPOSED (2026-11-17), OW-64: NOT applied to Chiuba-dev or production. Adds an explicit self-transfer guard to process_wallet_transfer (the frozen Wallet and Ledger area: needs the founder's approval). The function body is otherwise byte-identical to the current one (taken from a fresh build of the baseline; compare with Chiuba-dev before applying). Rollback: .down.sql restores the original body. CREATE OR REPLACE keeps the function's privileges (R-053: EXECUTE for service_role only).
BEGIN;
SET LOCAL lock_timeout = '5s';
-- EXISTING-DEFINITION CHECK (added Day 7, 2026-11-19, founder direction): this file replaces process_wallet_transfer, a frozen money function.
-- It refuses to run (the whole transaction rolls back, nothing changes) unless the function that exists NOW is exactly one of the two reviewed bodies:
--   725d75224fa057517651c83b0097a44c = the original body (the Chiuba-dev body recorded Day 3, equal to the 2026-11-16 baseline);
--   ec961fd5c65fbe1def45f8d06f68b263 = the body this file installs (so a deliberate re-run stays safe).
-- Anything else (a later hotfix, drift, a different build) is NOT overwritten: investigate it, then revise this file with the new reviewed hash. md5 of pg_proc.prosrc.
-- BEGIN-existing-definition-check
DO $chk$
DECLARE v_hash text; v_secdef boolean; v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'process_wallet_transfer';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'existing-definition check failed: expected exactly one public.process_wallet_transfer, found %; nothing was changed', v_n USING ERRCODE = 'CG040';
  END IF;
  SELECT md5(p.prosrc), p.prosecdef INTO v_hash, v_secdef FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'process_wallet_transfer'
     AND pg_get_function_identity_arguments(p.oid) = 'p_sender_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text';
  IF v_hash IS NULL THEN
    RAISE EXCEPTION 'existing-definition check failed: public.process_wallet_transfer exists with an unexpected argument list; nothing was changed' USING ERRCODE = 'CG040';
  END IF;
  IF v_hash NOT IN ('725d75224fa057517651c83b0097a44c', 'ec961fd5c65fbe1def45f8d06f68b263') THEN
    RAISE EXCEPTION 'existing-definition check failed: the deployed process_wallet_transfer body (md5 %) is not a reviewed version; it was NOT overwritten; nothing was changed', v_hash USING ERRCODE = 'CG040';
  END IF;
  IF v_secdef IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'existing-definition check failed: process_wallet_transfer is not SECURITY DEFINER as reviewed; nothing was changed' USING ERRCODE = 'CG040';
  END IF;
END
$chk$;
-- END-existing-definition-check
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
  -- OW-64 (2026-11-17): a transfer from an account to itself reads one balance twice and writes both sides from it (balance 1000, transfer 400 -> 1400): refuse it here, whatever the caller checks.
  IF p_sender_account_id = p_recipient_account_id THEN
    RAISE EXCEPTION 'a wallet transfer needs two different accounts (sender and recipient are both %)', p_sender_account_id USING ERRCODE = 'CG023';
  END IF;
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
COMMIT;
