-- PROPOSED (2026-11-18, Day 20), OW-92 ATOMIC POSTING FUNCTIONS: NOT applied to Chiuba-dev or production; installed ONLY on LOCAL DISPOSABLE databases for testing. Rollback: 20261120120000_atomic_posting_functions.down.sql.
-- PURPOSE: a transaction of type fee, fee_reversal, reversal, refund or reward must become 'success' only together with its ledger posting. Today eleven application sites INSERT such a row as 'success' and post afterwards in separate commits.
-- Each function below does, in ONE database transaction: claim a keyed 'pending' row (or find the existing one) -> call the EXISTING ledger posting function (no second ledger implementation) -> mark 'success'. Any failure rolls back the row, the ledger entries and the balance changes together.
-- ADDITIVE: no existing function, table, trigger or privilege is changed. Nothing calls these functions until the frozen application writers are changed (separate approval). Provider calls are never made here.
-- IDEMPOTENCY: the key must start with a fixed system prefix + a uuid (client keys are always namespaced '<userId>:<key>' by lib/idempotency.ts, so they can never collide). The unique transactions.idempotency_key is the referee (INSERT ... ON CONFLICT DO NOTHING, then lock the winner).
--   same key + same parameters  -> replay (already posted) / finish (pending row that already has ledger entries) / resume (pending or failed row with no entries: re-post, including the legitimate referral reward reopen failed -> pending -> success);
--   same key + different type, amount or initiator -> refused (CG040); a 'success' row without ledger entries -> refused (CG041, reported, never silently "fixed").
-- ERROR CODES: CG040 key conflict, CG041 inconsistent existing row, CG042 invalid input.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public._atomic_claim(p_type text, p_key text, p_key_regex text, p_amount numeric, p_user uuid, p_reference text, p_prefix text, p_metadata jsonb)
RETURNS TABLE (tx_id uuid, mode text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE v_id uuid; v_row public.transactions%ROWTYPE; v_has boolean;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> trunc(p_amount) THEN RAISE EXCEPTION 'amount must be a positive whole number' USING ERRCODE = 'CG042'; END IF;
  IF p_user IS NULL THEN RAISE EXCEPTION 'initiator is required' USING ERRCODE = 'CG042'; END IF;
  IF p_key IS NULL OR p_key !~ p_key_regex THEN RAISE EXCEPTION 'idempotency key % does not match the required system key format', p_key USING ERRCODE = 'CG042'; END IF;
  INSERT INTO public.transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata)
  VALUES (gen_random_uuid(), coalesce(p_reference, p_prefix || '-' || (extract(epoch FROM clock_timestamp()) * 1000)::bigint::text || '-' || upper(substr(md5(random()::text), 1, 6))),
          p_type, 'pending', p_amount::bigint, 'NGN', p_user, p_key, coalesce(p_metadata, '{}'::jsonb))
  ON CONFLICT (idempotency_key) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN RETURN QUERY SELECT v_id, 'new'::text; RETURN; END IF;
  SELECT * INTO v_row FROM public.transactions WHERE idempotency_key = p_key FOR UPDATE;      -- waits for a concurrent winner to finish
  IF NOT FOUND THEN RAISE EXCEPTION 'idempotency key % vanished', p_key USING ERRCODE = 'CG041'; END IF;
  IF v_row.transaction_type::text <> p_type OR v_row.total_amount::numeric <> p_amount OR v_row.initiated_by IS DISTINCT FROM p_user THEN
    RAISE EXCEPTION 'idempotency key % already belongs to a different request (type %, amount %)', p_key, v_row.transaction_type, v_row.total_amount USING ERRCODE = 'CG040';
  END IF;
  v_has := EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = v_row.id);
  IF v_row.status::text = 'success' THEN
    IF v_has THEN RETURN QUERY SELECT v_row.id, 'replay'::text; RETURN; END IF;
    RAISE EXCEPTION 'transaction % is successful but the ledger holds no entry for it (reported, not repaired)', v_row.id USING ERRCODE = 'CG041';
  END IF;
  IF v_row.status::text NOT IN ('pending', 'failed') THEN RAISE EXCEPTION 'transaction % has status % and cannot be posted', v_row.id, v_row.status USING ERRCODE = 'CG041'; END IF;
  IF v_has THEN RETURN QUERY SELECT v_row.id, 'finish'::text; RETURN; END IF;
  IF v_row.status::text = 'failed' THEN UPDATE public.transactions SET status = 'pending', updated_at = now() WHERE id = v_row.id; END IF;
  RETURN QUERY SELECT v_row.id, 'resume'::text;
END $f$;
REVOKE ALL ON FUNCTION public._atomic_claim(text, text, text, numeric, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- (a) platform fee charged to a customer (sites 2, 4, 6): process_platform_fee_charge
CREATE OR REPLACE FUNCTION public.post_fee_charge(p_payer_account uuid, p_operating_account uuid, p_user uuid, p_amount numeric, p_key text, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE c record; v_bal numeric;
BEGIN
  SELECT * INTO c FROM public._atomic_claim('fee', p_key, '^(outward-fee|contribution-fee)-[0-9a-f-]{36}$', p_amount, p_user, p_reference, 'FEE', p_metadata);
  IF c.mode = 'replay' THEN RETURN QUERY SELECT c.tx_id, 'replay'::text, NULL::numeric; RETURN; END IF;
  IF c.mode <> 'finish' THEN SELECT x.payer_balance_after INTO v_bal FROM public.process_platform_fee_charge(p_payer_account, p_operating_account, c.tx_id, p_amount, p_description) x; END IF;
  UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = c.tx_id;
  RETURN QUERY SELECT c.tx_id, CASE c.mode WHEN 'new' THEN 'posted' WHEN 'resume' THEN 'resumed' ELSE 'finished' END, v_bal;
END $f$;

-- (b) customer reversal credit (sites 1, 3, 5, 11): process_ledger_credit, referencing the original transaction
CREATE OR REPLACE FUNCTION public.post_reversal_credit(p_account uuid, p_user uuid, p_amount numeric, p_key text, p_original uuid, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE c record; v_bal numeric;
BEGIN
  SELECT * INTO c FROM public._atomic_claim('reversal', p_key, '^(outward-reversal|recovery-reversal)-[0-9a-f-]{36}$', p_amount, p_user, p_reference, 'REV', p_metadata);
  IF c.mode = 'replay' THEN RETURN QUERY SELECT c.tx_id, 'replay'::text, NULL::numeric; RETURN; END IF;
  IF c.mode <> 'finish' THEN SELECT x.balance_after INTO v_bal FROM public.process_ledger_credit(p_account, c.tx_id, p_amount, p_description, p_original, 'reversal', coalesce(p_metadata, '{}'::jsonb)) x; END IF;
  UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = c.tx_id;
  RETURN QUERY SELECT c.tx_id, CASE c.mode WHEN 'new' THEN 'posted' WHEN 'resume' THEN 'resumed' ELSE 'finished' END, v_bal;
END $f$;

-- (c) operating-funded credit (site 7 admin reversal, site 10 referral reward): process_platform_expense. p_type is 'reversal' or 'reward'.
CREATE OR REPLACE FUNCTION public.post_operating_credit(p_type text, p_operating_account uuid, p_recipient_account uuid, p_user uuid, p_amount numeric, p_key text, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE c record; v_bal numeric;
BEGIN
  IF p_type NOT IN ('reversal', 'reward') THEN RAISE EXCEPTION 'unsupported type %', p_type USING ERRCODE = 'CG042'; END IF;
  SELECT * INTO c FROM public._atomic_claim(p_type, p_key, CASE p_type WHEN 'reward' THEN '^referral-reward-[0-9a-f-]{36}$' ELSE '^outward-reversal-[0-9a-f-]{36}$' END, p_amount, p_user, p_reference, CASE p_type WHEN 'reward' THEN 'RWD' ELSE 'REV' END, p_metadata);
  IF c.mode = 'replay' THEN RETURN QUERY SELECT c.tx_id, 'replay'::text, NULL::numeric; RETURN; END IF;
  IF c.mode <> 'finish' THEN SELECT x.recipient_balance_after INTO v_bal FROM public.process_platform_expense(p_operating_account, p_recipient_account, c.tx_id, p_amount, p_description) x; END IF;
  UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = c.tx_id;
  RETURN QUERY SELECT c.tx_id, CASE c.mode WHEN 'new' THEN 'posted' WHEN 'resume' THEN 'resumed' ELSE 'finished' END, v_bal;
END $f$;

-- (d) fee reversal (site 9): process_platform_fee_reversal
CREATE OR REPLACE FUNCTION public.post_fee_reversal(p_payer_account uuid, p_operating_account uuid, p_user uuid, p_amount numeric, p_key text, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE c record; v_bal numeric;
BEGIN
  SELECT * INTO c FROM public._atomic_claim('fee_reversal', p_key, '^fee-reversal-[0-9a-f-]{36}$', p_amount, p_user, p_reference, 'FEEREV', p_metadata);
  IF c.mode = 'replay' THEN RETURN QUERY SELECT c.tx_id, 'replay'::text, NULL::numeric; RETURN; END IF;
  IF c.mode <> 'finish' THEN SELECT x.payer_balance_after INTO v_bal FROM public.process_platform_fee_reversal(p_payer_account, p_operating_account, c.tx_id, p_amount, p_description) x; END IF;
  UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = c.tx_id;
  RETURN QUERY SELECT c.tx_id, CASE c.mode WHEN 'new' THEN 'posted' WHEN 'resume' THEN 'resumed' ELSE 'finished' END, v_bal;
END $f$;

-- (e) suspense refund-out, DATABASE PART ONLY (site 8): call it only AFTER the provider outcome is confirmed (see the provider-boundary state-machine design). process_ledger_debit on the suspense account.
CREATE OR REPLACE FUNCTION public.post_suspense_refund_out(p_suspense_account uuid, p_user uuid, p_amount numeric, p_key text, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE c record; v_bal numeric;
BEGIN
  SELECT * INTO c FROM public._atomic_claim('refund', p_key, '^suspense-refund-[0-9a-f-]{36}$', p_amount, p_user, p_reference, 'SUSREF', p_metadata);
  IF c.mode = 'replay' THEN RETURN QUERY SELECT c.tx_id, 'replay'::text, NULL::numeric; RETURN; END IF;
  IF c.mode <> 'finish' THEN SELECT x.balance_after INTO v_bal FROM public.process_ledger_debit(p_suspense_account, c.tx_id, p_amount, p_description, NULL, 'refund', coalesce(p_metadata, '{}'::jsonb)) x; END IF;
  UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = c.tx_id;
  RETURN QUERY SELECT c.tx_id, CASE c.mode WHEN 'new' THEN 'posted' WHEN 'resume' THEN 'resumed' ELSE 'finished' END, v_bal;
END $f$;

REVOKE ALL ON FUNCTION public.post_fee_charge(uuid, uuid, uuid, numeric, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.post_reversal_credit(uuid, uuid, numeric, text, uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.post_operating_credit(text, uuid, uuid, uuid, numeric, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.post_fee_reversal(uuid, uuid, uuid, numeric, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.post_suspense_refund_out(uuid, uuid, numeric, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_fee_charge(uuid, uuid, uuid, numeric, text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.post_reversal_credit(uuid, uuid, numeric, text, uuid, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.post_operating_credit(text, uuid, uuid, uuid, numeric, text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.post_fee_reversal(uuid, uuid, uuid, numeric, text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.post_suspense_refund_out(uuid, uuid, numeric, text, text, jsonb, text) TO service_role;
COMMIT;
