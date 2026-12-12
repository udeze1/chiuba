-- ROLLBACK for 20261124100000_chargeback_refund_eligibility_audit_and_fee: restores process_chargeback_refund v1 (migration 20261118120000) byte for byte.
-- Refunds already made stay (ordinary rows, entries, transaction_reversals claims with reason chargeback refund, and admin_actions rows). Not applied anywhere except the disposable database used for testing.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.process_chargeback_refund(p_case_id uuid, p_admin_id uuid, p_notes text)
RETURNS TABLE (refund_transaction_id uuid, reference text, amount bigint, recipient_user_id uuid, recipient_account_id uuid, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $f$
DECLARE
  v_case public.chargeback_cases%ROWTYPE;
  v_disputed public.transactions%ROWTYPE;
  v_accounts uuid[]; v_account uuid; v_operating uuid[];
  v_key text; v_tx_id uuid; v_tx_status text; v_ref text; v_has_entries boolean := false; v_replayed boolean := false; v_n int;
BEGIN
  IF p_notes IS NULL OR btrim(p_notes) = '' THEN RAISE EXCEPTION 'resolution notes are required' USING ERRCODE = 'CB004'; END IF;
  IF p_admin_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_id AND is_active) THEN
    RAISE EXCEPTION 'the caller is not an active admin' USING ERRCODE = 'CB008';
  END IF;

  -- 1. lock the case for the whole operation (concurrent callers wait here, then see the committed result)
  SELECT * INTO v_case FROM public.chargeback_cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'chargeback case not found' USING ERRCODE = 'CB001'; END IF;
  IF v_case.status = 'refunded' THEN RAISE EXCEPTION 'chargeback is already refunded' USING ERRCODE = 'CB005'; END IF;
  IF v_case.status IN ('denied', 'closed') THEN RAISE EXCEPTION 'chargeback is already % (terminal)', v_case.status USING ERRCODE = 'CB002'; END IF;

  -- 2. the disputed transaction is the authority for the recipient and the ceiling of the amount
  SELECT * INTO v_disputed FROM public.transactions WHERE id = v_case.transaction_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'the disputed transaction was not found' USING ERRCODE = 'CB003'; END IF;
  IF v_disputed.initiated_by IS NULL THEN RAISE EXCEPTION 'the disputed transaction has no customer to refund' USING ERRCODE = 'CB003'; END IF;
  IF v_disputed.initiated_by = p_admin_id THEN RAISE EXCEPTION 'an admin cannot refund their own transaction' USING ERRCODE = 'CB007'; END IF;
  IF v_disputed.status::text = 'reversed' OR EXISTS (SELECT 1 FROM public.transaction_reversals WHERE transaction_id = v_disputed.id) THEN
    RAISE EXCEPTION 'the disputed transaction has already been reversed' USING ERRCODE = 'CB006';
  END IF;
  IF v_case.amount IS NULL OR v_case.amount <= 0 OR v_case.amount > v_disputed.total_amount OR v_case.amount <> trunc(v_case.amount) THEN
    RAISE EXCEPTION 'invalid refund amount % for a disputed transaction of %', v_case.amount, v_disputed.total_amount USING ERRCODE = 'CB004';
  END IF;

  -- 3. recipient account: exactly one active user account (mirrors the application's getUserAccount)
  v_accounts := ARRAY(SELECT id FROM public.accounts WHERE owner_id = v_disputed.initiated_by AND owner_type = 'user' AND account_status = 'active');
  IF coalesce(array_length(v_accounts, 1), 0) <> 1 THEN RAISE EXCEPTION 'the customer does not have exactly one active account' USING ERRCODE = 'CB003'; END IF;
  v_account := v_accounts[1];
  v_operating := ARRAY(SELECT id FROM public.accounts WHERE account_type = 'chiuba_operating' AND account_status = 'active');
  IF coalesce(array_length(v_operating, 1), 0) <> 1 THEN RAISE EXCEPTION 'the operating account is missing or ambiguous' USING ERRCODE = 'CB010'; END IF;

  -- 4. the refund transaction: reuse one that already exists for this case (an older half-finished attempt), otherwise create it PENDING
  v_key := 'chargeback-refund-' || p_case_id::text;
  SELECT id, status::text INTO v_tx_id, v_tx_status FROM public.transactions WHERE idempotency_key = v_key;
  IF FOUND THEN
    IF v_tx_status NOT IN ('pending', 'success') THEN RAISE EXCEPTION 'the existing refund transaction is %', v_tx_status USING ERRCODE = 'CB009'; END IF;
    v_has_entries := EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = v_tx_id);
    v_replayed := true;
  ELSE
    v_tx_id := gen_random_uuid();
    v_ref := 'REF-' || (extract(epoch FROM clock_timestamp()) * 1000)::bigint::text || '-' || upper(substr(md5(random()::text), 1, 6));
    INSERT INTO public.transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata)
    VALUES (v_tx_id, v_ref, 'refund', 'pending', v_case.amount::bigint, 'NGN', p_admin_id, v_key,
            jsonb_build_object('chargebackCaseId', p_case_id, 'originalTransactionId', v_disputed.id, 'beneficiary_user_id', v_disputed.initiated_by, 'account_id', v_account, 'adminActorId', p_admin_id));
  END IF;
  SELECT t.reference INTO v_ref FROM public.transactions t WHERE t.id = v_tx_id;

  -- 5. the customer credit, funded from chiuba_operating, through the EXISTING atomic ledger function (no new posting mechanism)
  IF NOT v_has_entries THEN
    PERFORM 1 FROM public.process_platform_expense(v_operating[1], v_account, v_tx_id, v_case.amount, 'Chargeback refund');
  END IF;

  -- 6. only now: the transaction is successful and the case is refunded
  IF v_tx_status IS DISTINCT FROM 'success' THEN
    UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = v_tx_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; IF v_n <> 1 THEN RAISE EXCEPTION 'could not mark the refund transaction successful' USING ERRCODE = 'CB009'; END IF;
  END IF;
  UPDATE public.chargeback_cases SET status = 'refunded', resolution_notes = p_notes, resolved_at = now(), resolved_by = p_admin_id WHERE id = p_case_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; IF v_n <> 1 THEN RAISE EXCEPTION 'could not mark the case refunded' USING ERRCODE = 'CB009'; END IF;

  RETURN QUERY SELECT v_tx_id, v_ref, v_case.amount::bigint, v_disputed.initiated_by, v_account, v_replayed;
END $f$;

REVOKE ALL ON FUNCTION public.process_chargeback_refund(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_chargeback_refund(uuid, uuid, text) TO service_role;
COMMIT;
