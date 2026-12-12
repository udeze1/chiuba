-- SUPERSEDED COPY (2026-11-17): this migration is APPLIED to Chiuba-dev (2026-10-31) and is in supabase/migrations/20261031130000_transaction_status_guard.sql (the tracked file; its own first line still reads PROPOSAL, a stale header that is deliberately NOT edited so the applied file keeps its recorded content). This copy differs only by the BEGIN/COMMIT wrapper; the rollback (.down.sql) lives only here. NOT applied to production.
-- (original first line: PROPOSAL (NOT APPLIED, not in supabase/migrations): transaction-status guard for one-shot money movements.)
-- Purpose: close the delayed-request race. A request that stalls (network, proxy, process pause) can reach the database AFTER the reconciliation job has
-- decided the transaction failed. The frozen movement functions never read `transactions`, so they would move the money anyway and the "failed" transaction
-- would own real ledger entries. This adds, ADDITIVELY (the frozen functions are not edited):
--   1. guard_transaction_for_movement(tx, type) : locks the transaction row and refuses unless it is still open and has no ledger entry yet
--   2. guarded_* wrappers (4)                  : take that lock, then call the frozen function in the SAME transaction (the lock lasts until commit)
--   3. reconcile_fail_transaction_if_no_ledger : the reconciler's atomic "mark failed": takes the same lock and re-checks the ledger
-- Not covered on purpose: process_ledger_credit / process_ledger_debit (multi-step transactions legitimately hold entries and receive compensating
-- credits), and the fee functions (their fee transaction is inserted as success first).
-- Refusal codes (SQLSTATE, so the backend can classify them without parsing text): CG001 not found, CG002 not open (failed/success/reversed),
-- CG003 held for manual review, CG004 already moved. None is retryable except by a fresh, deliberate decision.

CREATE OR REPLACE FUNCTION public.guard_transaction_for_movement(p_transaction_id uuid, p_expected_type text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
DECLARE v_status text; v_type text; v_meta jsonb;
BEGIN
  SELECT status::text, transaction_type, coalesce(metadata, '{}'::jsonb) INTO v_status, v_type, v_meta
    FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;               -- the lock is the whole point: held until the caller's transaction ends
  IF NOT FOUND THEN RAISE EXCEPTION 'transaction % not found', p_transaction_id USING ERRCODE = 'CG001'; END IF;
  IF p_expected_type IS NOT NULL AND v_type IS DISTINCT FROM p_expected_type THEN RAISE EXCEPTION 'transaction % is a % not a %', p_transaction_id, v_type, p_expected_type USING ERRCODE = 'CG002'; END IF;
  IF v_status NOT IN ('pending', 'processing') THEN RAISE EXCEPTION 'transaction % is % and cannot start a money movement', p_transaction_id, v_status USING ERRCODE = 'CG002'; END IF;
  IF coalesce((v_meta ->> 'requiresManualReview')::boolean, false) THEN RAISE EXCEPTION 'transaction % is held for manual review', p_transaction_id USING ERRCODE = 'CG003'; END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = p_transaction_id) THEN RAISE EXCEPTION 'transaction % already moved money', p_transaction_id USING ERRCODE = 'CG004'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.guarded_process_group_contribution_split(p_sender_account_id uuid, p_pool_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_total_amount numeric, p_pool_amount numeric, p_ef_amount numeric, p_description text DEFAULT 'Group contribution')
RETURNS TABLE(sender_balance_before numeric, sender_balance_after numeric, pool_balance_before numeric, pool_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
BEGIN
  PERFORM public.guard_transaction_for_movement(p_transaction_id, 'contribution');
  RETURN QUERY SELECT * FROM public.process_group_contribution_split(p_sender_account_id, p_pool_account_id, p_ef_account_id, p_transaction_id, p_total_amount, p_pool_amount, p_ef_amount, p_description);
END $$;

CREATE OR REPLACE FUNCTION public.guarded_process_wallet_transfer(p_sender_account_id uuid, p_recipient_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT 'Wallet transfer')
RETURNS TABLE(sender_balance_before numeric, sender_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
BEGIN
  PERFORM public.guard_transaction_for_movement(p_transaction_id, NULL);   -- any type: this one primitive moves transfers, payouts without debts, Emergency Fund cover and suspense resolutions
  RETURN QUERY SELECT * FROM public.process_wallet_transfer(p_sender_account_id, p_recipient_account_id, p_transaction_id, p_amount, p_description);
END $$;

CREATE OR REPLACE FUNCTION public.guarded_process_group_payout_with_debt_repayment(p_pool_account_id uuid, p_recipient_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_payout_amount numeric, p_debt_ids uuid[], p_description text DEFAULT 'Group payout')
RETURNS TABLE(pool_balance_before numeric, pool_balance_after numeric, recipient_balance_before numeric, recipient_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric, recipient_net_amount numeric, total_deducted numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
BEGIN
  PERFORM public.guard_transaction_for_movement(p_transaction_id, 'payout');
  RETURN QUERY SELECT * FROM public.process_group_payout_with_debt_repayment(p_pool_account_id, p_recipient_account_id, p_ef_account_id, p_transaction_id, p_payout_amount, p_debt_ids, p_description);
END $$;

CREATE OR REPLACE FUNCTION public.guarded_process_emergency_fund_debt_voluntary_repayment(p_member_account_id uuid, p_ef_account_id uuid, p_transaction_id uuid, p_debt_id uuid, p_amount numeric, p_description text DEFAULT 'Emergency Fund debt repayment')
RETURNS TABLE(member_balance_before numeric, member_balance_after numeric, ef_balance_before numeric, ef_balance_after numeric, applied_amount numeric, debt_remaining_after numeric, debt_status_after text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
BEGIN
  PERFORM public.guard_transaction_for_movement(p_transaction_id, 'emergency_fund_repayment');
  RETURN QUERY SELECT * FROM public.process_emergency_fund_debt_voluntary_repayment(p_member_account_id, p_ef_account_id, p_transaction_id, p_debt_id, p_amount, p_description);
END $$;

-- The reconciler's atomic "decide failed": same row lock, then the ledger is re-read UNDER the lock. Returns 'failed' (marked), 'has_ledger' (refused: money did
-- move; the caller must settle it as success instead), or 'not_pending' (someone else already decided). Never touches ledger_entries.
CREATE OR REPLACE FUNCTION public.reconcile_fail_transaction_if_no_ledger(p_transaction_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $$
DECLARE v_status text;
BEGIN
  SELECT status::text INTO v_status FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND OR v_status <> 'pending' THEN RETURN 'not_pending'; END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = p_transaction_id) THEN RETURN 'has_ledger'; END IF;
  UPDATE public.transactions SET status = 'failed', updated_at = now() WHERE id = p_transaction_id AND status = 'pending';
  RETURN 'failed';
END $$;

-- Same exposure policy as the R-053 proposal: only the backend role may run them.
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'guard_transaction_for_movement(uuid,text)',
    'guarded_process_group_contribution_split(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text)',
    'guarded_process_wallet_transfer(uuid,uuid,uuid,numeric,text)',
    'guarded_process_group_payout_with_debt_repayment(uuid,uuid,uuid,uuid,numeric,uuid[],text)',
    'guarded_process_emergency_fund_debt_voluntary_repayment(uuid,uuid,uuid,uuid,numeric,text)',
    'reconcile_fail_transaction_if_no_ledger(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
