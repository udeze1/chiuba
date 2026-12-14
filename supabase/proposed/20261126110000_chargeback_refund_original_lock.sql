-- PROPOSED (2026-11-22, Day 78), W-CB: process_chargeback_refund v3. NOT applied to Chiuba-dev. Installed ONLY on the disposable database opfund_verify_v for the tests. Rollback: 20261126110000_chargeback_refund_original_lock.down.sql (restores v2, 20261124100000, byte for byte).
-- Requires 20261124100000 (v2, applied to Chiuba-dev) and 20261125100000 (atomic posting v2: _atomic_assert_single_reversal). ONE function; no table, column, index, trigger or permission change (same SECURITY DEFINER, pinned search path, service_role-only EXECUTE).
-- WHY: v2 locked the chargeback CASE row but not the ORIGINAL transaction, and did not use the single-reversal assertion the atomic reversal functions use. A concurrent ordinary reversal (post_reversal_credit or post_operating_credit, which lock the original first) and a chargeback refund of the
--   same original shared no lock and no ledger-level check, so both could post (the transaction_reversals claim only referees chargeback against the ADMIN route). Day 77 found it; the tests in tests/support/chargeback-original-lock.live.test.ts reproduce and then close it.
-- WHAT (two changes; everything else, including every v2 error code, the idempotency key chargeback-refund-<case>, the fee rule, the claim and the in-transaction audit, is byte-identical to v2):
--   1. the disputed original is read WITH FOR UPDATE (it was read without a lock), so eligibility (CB011 status, CB012 type, CB013 net debit) is evaluated on the locked, current row;
--   2. before the customer credit, when this call is about to post, _atomic_assert_single_reversal(original, this refund's row) runs; CG043 is re-raised as CB006 ("already reversed or refunded"), which support.ts already maps to 422.
-- NOT CHANGED ON PURPOSE: no universal customer-debit rule is added to the ordinary reversal functions (E5: the chargeback's own CB013 net-debit rule stays here, in the chargeback function); the ordinary reversal functions are untouched.
-- LOCK ORDER (documented): chargeback_cases row -> disputed original transactions row -> (INSERT transaction_reversals claim) -> refund transactions row (idempotency key) -> account rows inside process_platform_expense (operating, then customer, in that function's own order).
--   Ordinary reversal: original row -> idempotency-key row -> account rows. Both take the ORIGINAL row before any claim or account row, so there is no inversion; the administrator route inserts its transaction_reversals claim in its own earlier transaction and holds no lock across the call.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.process_chargeback_refund(p_case_id uuid, p_admin_id uuid, p_notes text)
RETURNS TABLE (refund_transaction_id uuid, reference text, amount bigint, recipient_user_id uuid, recipient_account_id uuid, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions, pg_temp AS $f$
DECLARE
  v_case public.chargeback_cases%ROWTYPE;
  v_disputed public.transactions%ROWTYPE;
  v_accounts uuid[]; v_account uuid; v_operating uuid[]; v_owned uuid[];
  v_key text; v_tx_id uuid; v_tx_status text; v_tx_total bigint; v_ref text; v_has_entries boolean := false; v_replayed boolean := false; v_n int;
  v_debited numeric; v_credited numeric; v_net numeric;
  v_fee_ids uuid[]; v_fee_debited numeric := 0; v_fee_reversed numeric := 0; v_fee numeric := 0;
  v_total numeric; v_post numeric; v_claim jsonb;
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

  -- 2. the disputed transaction is the authority for the recipient and for what was actually debited
  SELECT * INTO v_disputed FROM public.transactions WHERE id = v_case.transaction_id FOR UPDATE;   -- W-CB (Day 78): lock the original (lock order: case, original, then claim/refund rows, then accounts inside process_platform_expense)
  IF NOT FOUND THEN RAISE EXCEPTION 'the disputed transaction was not found' USING ERRCODE = 'CB003'; END IF;
  IF v_disputed.initiated_by IS NULL THEN RAISE EXCEPTION 'the disputed transaction has no customer to refund' USING ERRCODE = 'CB003'; END IF;
  IF v_disputed.initiated_by = p_admin_id THEN RAISE EXCEPTION 'an admin cannot refund their own transaction' USING ERRCODE = 'CB007'; END IF;
  -- already reversed, or already compensated by ANOTHER case or an administrator reversal (a claim that belongs to THIS case is an older half-finished attempt and is allowed)
  SELECT reversal_state_after INTO v_claim FROM public.transaction_reversals WHERE transaction_id = v_disputed.id;
  IF v_disputed.status::text = 'reversed' OR (FOUND AND coalesce(v_claim->>'chargebackCaseId', '') <> p_case_id::text) THEN
    RAISE EXCEPTION 'the disputed transaction has already been reversed or refunded' USING ERRCODE = 'CB006';
  END IF;
  -- OW-84d eligibility
  IF v_disputed.status::text <> 'success' THEN RAISE EXCEPTION 'only a successful transaction can be refunded (this one is %)', v_disputed.status USING ERRCODE = 'CB011'; END IF;
  IF v_disputed.transaction_type NOT IN ('withdrawal', 'airtime', 'data', 'bill') THEN
    RAISE EXCEPTION 'a % transaction cannot be refunded by chargeback', v_disputed.transaction_type USING ERRCODE = 'CB012';
  END IF;
  v_owned := ARRAY(SELECT id FROM public.accounts WHERE owner_id = v_disputed.initiated_by AND owner_type = 'user');
  SELECT coalesce(sum(le.amount) FILTER (WHERE le.entry_type = 'debit'), 0), coalesce(sum(le.amount) FILTER (WHERE le.entry_type = 'credit'), 0)
    INTO v_debited, v_credited FROM public.ledger_entries le WHERE le.transaction_id = v_disputed.id AND le.account_id = ANY (v_owned);
  v_net := v_debited - v_credited;
  IF v_net <= 0 THEN RAISE EXCEPTION 'the customer ledger shows no debit for the disputed transaction' USING ERRCODE = 'CB013'; END IF;
  IF v_case.amount IS NULL OR v_case.amount <= 0 OR v_case.amount > v_disputed.total_amount OR v_case.amount > v_net OR v_case.amount <> trunc(v_case.amount) THEN
    RAISE EXCEPTION 'invalid refund amount % for a disputed transaction of % (net debited %)', v_case.amount, v_disputed.total_amount, v_net USING ERRCODE = 'CB004';
  END IF;

  -- 3. recipient account: exactly one active user account (mirrors the application's getUserAccount)
  v_accounts := ARRAY(SELECT id FROM public.accounts WHERE owner_id = v_disputed.initiated_by AND owner_type = 'user' AND account_status = 'active');
  IF coalesce(array_length(v_accounts, 1), 0) <> 1 THEN RAISE EXCEPTION 'the customer does not have exactly one active account' USING ERRCODE = 'CB003'; END IF;
  v_account := v_accounts[1];
  v_operating := ARRAY(SELECT id FROM public.accounts WHERE account_type = 'chiuba_operating' AND account_status = 'active');
  IF coalesce(array_length(v_operating, 1), 0) <> 1 THEN RAISE EXCEPTION 'the operating account is missing or ambiguous' USING ERRCODE = 'CB010'; END IF;

  -- 4. OW-84f: a full-amount dispute also returns the transaction-specific fee actually charged (net of any fee already returned)
  IF v_case.amount = v_net THEN
    v_fee_ids := ARRAY(SELECT f.id FROM public.transactions f WHERE f.transaction_type = 'fee' AND f.status::text = 'success' AND f.metadata->>'originalTransactionId' = v_disputed.id::text);
    SELECT coalesce(sum(le.amount), 0) INTO v_fee_debited FROM public.ledger_entries le WHERE le.transaction_id = ANY (v_fee_ids) AND le.entry_type = 'debit' AND le.account_id = ANY (v_owned);
    SELECT coalesce(sum(le.amount), 0) INTO v_fee_reversed FROM public.ledger_entries le JOIN public.transactions r ON r.id = le.transaction_id
      WHERE r.transaction_type = 'fee_reversal' AND r.status::text = 'success' AND le.entry_type = 'credit' AND le.account_id = ANY (v_owned)
        AND r.metadata->>'original_transaction_id' = ANY (ARRAY(SELECT x::text FROM unnest(v_fee_ids) x));
    v_fee := greatest(v_fee_debited - v_fee_reversed, 0);
  END IF;
  v_total := v_case.amount + v_fee;
  IF v_total <> trunc(v_total) THEN RAISE EXCEPTION 'the refund total % is not a whole amount', v_total USING ERRCODE = 'CB004'; END IF;

  -- 5. the refund transaction: reuse one that already exists for this case (an older half-finished attempt, never re-priced), otherwise create it PENDING
  v_key := 'chargeback-refund-' || p_case_id::text;
  SELECT id, status::text, total_amount INTO v_tx_id, v_tx_status, v_tx_total FROM public.transactions WHERE idempotency_key = v_key;
  IF FOUND THEN
    IF v_tx_status NOT IN ('pending', 'success') THEN RAISE EXCEPTION 'the existing refund transaction is %', v_tx_status USING ERRCODE = 'CB009'; END IF;
    v_has_entries := EXISTS (SELECT 1 FROM public.ledger_entries WHERE transaction_id = v_tx_id);
    v_replayed := true; v_post := v_tx_total;
  ELSE
    v_post := v_total;
    v_tx_id := gen_random_uuid();
    v_ref := 'REF-' || (extract(epoch FROM clock_timestamp()) * 1000)::bigint::text || '-' || upper(substr(md5(random()::text), 1, 6));
    INSERT INTO public.transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata)
    VALUES (v_tx_id, v_ref, 'refund', 'pending', v_total::bigint, 'NGN', p_admin_id, v_key,
            jsonb_build_object('chargebackCaseId', p_case_id, 'originalTransactionId', v_disputed.id, 'beneficiary_user_id', v_disputed.initiated_by, 'account_id', v_account, 'adminActorId', p_admin_id,
                               'principalAmount', v_case.amount, 'feeRefunded', v_fee, 'feeTransactionIds', to_jsonb(coalesce(v_fee_ids, ARRAY[]::uuid[]))));
  END IF;
  SELECT t.reference INTO v_ref FROM public.transactions t WHERE t.id = v_tx_id;

  -- 6. OW-84c: claim the original BEFORE any money moves (the unique constraint is the referee). A claim that is not ours (another case, or an administrator reversal) refuses.
  INSERT INTO public.transaction_reversals (org_id, transaction_id, reason, reversed_by, reversal_state_before, reversal_state_after)
  VALUES (v_case.org_id, v_disputed.id, 'chargeback refund', p_admin_id,
          jsonb_build_object('status', v_disputed.status::text, 'amount', v_disputed.total_amount),
          jsonb_build_object('chargebackCaseId', p_case_id, 'credited_back', v_post))
  ON CONFLICT (transaction_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    SELECT reversal_state_after INTO v_claim FROM public.transaction_reversals WHERE transaction_id = v_disputed.id;
    IF coalesce(v_claim->>'chargebackCaseId', '') <> p_case_id::text THEN
      RAISE EXCEPTION 'the disputed transaction has already been reversed or refunded' USING ERRCODE = 'CB006';
    END IF;
  END IF;

  -- 6b. W-CB (Day 78): cross-path single-compensation check with the atomic reversal functions. Runs only when this call is about to POST (a replay of a refund that already has ledger entries skips it).
  --     _atomic_assert_single_reversal(original, this refund's own row) refuses (CG043) when ANY other reversal/refund of this original has ledger entries, whatever its key family; it is reported as CB006, the code the route already maps (422).
  --     Because the original row is locked above, a concurrent ordinary reversal (post_reversal_credit / post_operating_credit lock the same row first) cannot post between this check and the credit.
  IF NOT v_has_entries THEN
    BEGIN
      PERFORM public._atomic_assert_single_reversal(v_disputed.id, v_tx_id);
    EXCEPTION WHEN SQLSTATE 'CG043' THEN
      RAISE EXCEPTION 'the disputed transaction has already been reversed or refunded' USING ERRCODE = 'CB006';
    END;
  END IF;

  -- 7. the customer credit, funded from chiuba_operating, through the EXISTING atomic ledger function (no new posting mechanism)
  IF NOT v_has_entries THEN
    PERFORM 1 FROM public.process_platform_expense(v_operating[1], v_account, v_tx_id, v_post, 'Chargeback refund');
  END IF;

  -- 8. only now: the transaction is successful and the case is refunded
  IF v_tx_status IS DISTINCT FROM 'success' THEN
    UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = v_tx_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; IF v_n <> 1 THEN RAISE EXCEPTION 'could not mark the refund transaction successful' USING ERRCODE = 'CB009'; END IF;
  END IF;
  UPDATE public.chargeback_cases SET status = 'refunded', resolution_notes = p_notes, resolved_at = now(), resolved_by = p_admin_id WHERE id = p_case_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; IF v_n <> 1 THEN RAISE EXCEPTION 'could not mark the case refunded' USING ERRCODE = 'CB009'; END IF;

  -- 9. OW-84b: the administrator audit row, in the SAME transaction: a refund cannot exist without it, and a failure here rolls the whole refund back
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason, metadata)
  VALUES (v_case.org_id, p_admin_id, 'resolve_chargeback', 'chargeback_case', p_case_id,
          jsonb_build_object('status', v_case.status),
          jsonb_build_object('status', 'refunded', 'resolution_notes', p_notes, 'refund_transaction_id', v_tx_id, 'amount', v_post),
          p_notes,
          jsonb_build_object('source', 'process_chargeback_refund', 'original_transaction_id', v_disputed.id, 'principal', v_case.amount, 'fee_refunded', v_fee, 'replayed', v_replayed));

  RETURN QUERY SELECT v_tx_id, v_ref, v_post::bigint, v_disputed.initiated_by, v_account, v_replayed;
END $f$;

REVOKE ALL ON FUNCTION public.process_chargeback_refund(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_chargeback_refund(uuid, uuid, text) TO service_role;
COMMIT;
