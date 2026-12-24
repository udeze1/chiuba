-- PROPOSED (2026-11-18, Day 14), OW-84 atomic chargeback refund: NOT applied to Chiuba-dev or production; installed ONLY on a local disposable database for the founder-required tests. Rollback: 20261118120000_chargeback_atomic_refund.down.sql.
-- WHY: the route used to commit three independent writes (mark the case 'refunded', insert a refund transaction already 'success', credit the customer). A failure after the first left a case that said "refunded" with the customer unpaid and no way back in (OW-84, reproduced Day 13).
-- WHAT: ONE new function, process_chargeback_refund(case, admin, notes), that does the whole refund in ONE database transaction or nothing: lock the case, validate it, validate the recipient and the amount, create the refund transaction (pending),
--   post the credit through the EXISTING ledger function public.process_platform_expense (no new ledger-posting mechanism), mark the transaction success, mark the case refunded. Any error rolls back every step.
-- NOT CHANGED: no table, column, index, trigger, existing function or permission is altered; process_platform_expense and the ledger protections are only CALLED. Additive.
-- AUTHORITY: the refund AMOUNT is the case's recorded amount, checked against the disputed transaction's own total (never a request value). The RECIPIENT is the disputed transaction's initiator and must hold exactly one active user account (the same lookup the application uses).
-- IDENTITY: transactions.initiated_by = the ADMIN who authorised it (the actor, never falsified); the beneficiary customer is recorded in metadata (beneficiary_user_id, account_id) and by the ledger credit on their account; chargeback_cases.resolved_by = the admin.
-- DUPLICATES: the case row lock serialises concurrent callers (the second sees 'refunded' and is refused CB005); transactions.idempotency_key (UNIQUE) = 'chargeback-refund-<case>' is the database-level duplicate guard; a refund transaction that already holds a ledger posting (an older half-finished attempt) is COMPLETED, never credited twice.
-- ERRORS (SQLSTATE, message): CB001 case not found | CB002 case not eligible (denied/closed: terminal) | CB005 already refunded | CB003 no valid recipient or account | CB004 invalid amount | CB006 disputed transaction already reversed/refunded | CB007 admin cannot refund their own transaction | CB008 caller is not an active admin | CB009 unexpected refund-transaction state | CB010 operating account missing/ambiguous.
-- SECURITY: SECURITY DEFINER, search_path pinned, EXECUTE revoked from PUBLIC/anon/authenticated and granted to service_role only (the same pattern as the other money functions).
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
