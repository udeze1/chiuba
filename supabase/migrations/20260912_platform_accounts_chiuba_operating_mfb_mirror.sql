-- ── Platform Accounting Fixes — chiuba_operating & mfb_mirror ────────────────
-- Explicitly authorized production-accounting pass (2026-08-04). Instantiates
-- the two account_type enum values that were declared in the original,
-- untracked baseline schema (confirmed via a prior audit: no tracked
-- migration ever created the account_type enum at all) but never given a
-- real row or wired into any code path.
--
-- Pure additive DML — no existing table, column, row, or the accounts/
-- ledger_entries schema itself is touched. Both new rows use owner_type
-- 'system' / owner_id NULL, the same shape the pre-existing 'suspense' test
-- account already uses.

INSERT INTO public.accounts (
  account_number, account_type, owner_type, owner_id,
  balance, currency, account_status, label
)
SELECT '0000000002', 'chiuba_operating', 'system', NULL, 0, 'NGN', 'active', 'CHiUBA Operating & Revenue Account'
WHERE NOT EXISTS (SELECT 1 FROM public.accounts WHERE account_type = 'chiuba_operating');

INSERT INTO public.accounts (
  account_number, account_type, owner_type, owner_id,
  balance, currency, account_status, label
)
SELECT '0000000003', 'mfb_mirror', 'system', NULL, 0, 'NGN', 'active', 'VFD MFB Settlement Balance — Internal Mirror'
WHERE NOT EXISTS (SELECT 1 FROM public.accounts WHERE account_type = 'mfb_mirror');

-- ── process_operating_debit — chiuba_operating's ONLY debit path ────────────
-- Deliberately a NEW, separate RPC rather than any change to the existing,
-- frozen process_ledger_debit — every other account in the system (a user's
-- wallet, a group's pool/EF) represents money CHiUBA custodies on someone
-- else's behalf, so process_ledger_debit's insufficient-funds guard is a
-- real, load-bearing safety check for those and must never be weakened.
-- chiuba_operating is categorically different: it represents CHiUBA's own
-- net position (cumulative fee revenue minus cumulative reward/refund
-- expense), the same as a real business's P&L/retained-earnings account —
-- a negative balance there is a normal, meaningful, expected state (the
-- company has paid out more in rewards/refunds so far than it's collected
-- in fees), not an error condition, and must never be blocked. This
-- function is intentionally only ever called against the single
-- chiuba_operating account — never exposed as a general-purpose "debit
-- without checking funds" primitive for anything else.
CREATE OR REPLACE FUNCTION public.process_operating_debit(
  p_account_id uuid,
  p_transaction_id uuid,
  p_amount numeric,
  p_description text DEFAULT NULL,
  p_reference_id uuid DEFAULT NULL,
  p_reference_type text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS TABLE(balance_before numeric, balance_after numeric, entry_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_balance NUMERIC;
  v_account_type account_type;
  v_prev_hash TEXT;
  v_balance_after NUMERIC;
  v_hash TEXT;
  v_entry_id UUID;
  v_now TIMESTAMPTZ;
  v_epoch TEXT;
BEGIN
  SELECT balance, account_type INTO v_balance, v_account_type FROM accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found: %', p_account_id; END IF;
  IF v_account_type != 'chiuba_operating' THEN
    RAISE EXCEPTION 'process_operating_debit may only be called against the chiuba_operating account, got account_type=%', v_account_type;
  END IF;

  SELECT entry_hash INTO v_prev_hash FROM ledger_entries WHERE account_id = p_account_id ORDER BY created_at DESC LIMIT 1;
  IF v_prev_hash IS NULL THEN v_prev_hash := 'GENESIS'; END IF;

  v_balance_after := v_balance - p_amount;  -- deliberately unchecked — see header comment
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
