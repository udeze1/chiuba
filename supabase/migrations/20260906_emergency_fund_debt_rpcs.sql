-- Emergency Fund Debt Attribution & Recovery — schema (3/6).
--
-- Two new atomic RPCs, following the exact pattern already established by
-- process_wallet_transfer / process_group_contribution_split
-- (20260718_group_savings_production_foundation.sql,
-- 20260725_ledger_hash_reproducibility.sql): SECURITY DEFINER, every account
-- touched locked via SELECT ... FOR UPDATE in ascending-id order to avoid
-- deadlocks, one clock_timestamp() captured once and reused for both the
-- hash epoch and every row's created_at, previous_hash looked up per account
-- defaulting 'GENESIS', the same SHA-256 digest formula, ledger_entries
-- inserted with an explicit created_at, accounts.balance updated with a
-- fresh now(). Neither of these RPCs is a replacement for the existing
-- functions above — process_wallet_transfer remains the path used whenever
-- a payout recipient has no outstanding debt (the common case, unchanged).
--
-- Both RPCs also lock and update group_emergency_fund_debts /
-- group_emergency_fund_debt_repayments rows inside the SAME transaction as
-- the money movement, so a debt can never be marked repaid without the
-- money actually having moved, or vice versa. Debt amounts are always
-- recomputed from the freshly-locked row inside the function (never trusting
-- a value the caller read before acquiring the lock) — this is what makes
-- both RPCs safe against a concurrent repayment race on the same debt row.

CREATE OR REPLACE FUNCTION process_group_payout_with_debt_repayment(
  p_pool_account_id      uuid,
  p_recipient_account_id uuid,
  p_ef_account_id        uuid,
  p_transaction_id       uuid,
  p_payout_amount        numeric,
  p_debt_ids             uuid[],
  p_description          text DEFAULT 'Group payout'
)
RETURNS TABLE(
  pool_balance_before      numeric,
  pool_balance_after       numeric,
  recipient_balance_before numeric,
  recipient_balance_after  numeric,
  ef_balance_before        numeric,
  ef_balance_after         numeric,
  recipient_net_amount     numeric,
  total_deducted           numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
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
$$;

CREATE OR REPLACE FUNCTION process_emergency_fund_debt_voluntary_repayment(
  p_member_account_id uuid,
  p_ef_account_id      uuid,
  p_transaction_id     uuid,
  p_debt_id            uuid,
  p_amount             numeric,
  p_description        text DEFAULT 'Emergency Fund debt repayment'
)
RETURNS TABLE(
  member_balance_before numeric,
  member_balance_after  numeric,
  ef_balance_before     numeric,
  ef_balance_after      numeric,
  applied_amount        numeric,
  debt_remaining_after  numeric,
  debt_status_after     text
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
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
$$;
