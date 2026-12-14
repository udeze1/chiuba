-- PROPOSED (2026-11-22, Day 73, W0-A), OW-92 ATOMIC POSTING FUNCTIONS v2: NOT applied to Chiuba-dev or production; installed ONLY on the local disposable database opfund_verify_v. Rollback: 20261125100000_atomic_posting_functions_v2.down.sql.
-- SUPERSEDES 20261120120000_atomic_posting_functions.sql (v1, unchanged on disk, never applied anywhere permanent). Apply THIS file or v1, never both; applying v1 after this file would silently REMOVE every correction below (down file: drop v2, then v1 may be applied).
-- WHY A NEW FILE: the Day 72 review found defects in v1 that must not reach Chiuba-dev. Each is closed here and proved by backend/tests/transactions/atomic-posting-v2.live.test.ts on the disposable database.
--   1. CG043 ONE REVERSAL PER ORIGINAL (invariant I4). v1 bound the idempotency key to nothing: a different key family (outward-reversal- versus recovery-reversal-), or a legacy keyless reversal, could credit the same original twice. v2 (a) takes the key's uuid as THE original (post_reversal_credit also requires p_original to equal it, else CG042),
--      (b) locks the original transaction row FOR UPDATE BEFORE the claim, so competing attempts (any key family) are serialised inside the database, (c) after the claim, when a NEW posting would happen, refuses (CG043) if any other reversal or refund transaction of that original already has ledger entries
--      (found by metadata.originalTransactionId and by ledger reference_id), judged by the LEDGER, never by the original's status alone, (d) refuses (CG041, reported not repaired) an original already marked 'reversed' that has no reversal credit in the ledger.
--      A replay of the SAME key (success with entries) and a finish of a pending row with entries never run the check, so legitimate replay and recovery-reversal compatibility are preserved. The check and the posting are in the same database transaction as the lock.
--   2. ACCOUNT VALIDATION (CG042): customer accounts must be account_type user_main and, where the initiator is the customer, owned by them; the platform account must be chiuba_operating; the suspense account must be suspense; the original (or fee, referral, suspense item) named by the key must exist and match the initiator and amount limits.
--      STATUS (active, frozen, closed) is deliberately NOT checked here: account status is enforced ONCE, by the ledger-entry trigger of OW-66 (20261117160000), which every posting passes; a second status mechanism here would compete with it. If OW-66 is installed, a refused posting (CG024, CG025) rolls the whole function back, row included.
--   3. SEARCH PATH: every SECURITY DEFINER function here pins search_path = pg_catalog, public, pg_temp (v1 omitted pg_temp). All relations are schema-qualified.
--   4. KEYS: patterns use real uuid syntax. The database returns NULL balance_after on replay and finish (deliberate: nothing was posted now); the client (backend/src/lib/atomicPosting.ts) now keeps NULL distinct from zero.
-- ADDITIVE: no existing function, table, trigger or privilege is changed. Two partial indexes are created (listed in the down file). Nothing calls these functions until the frozen writers change (separate approval). Provider calls are never made here.
-- ERROR CODES: CG040 key reused for a different request; CG041 inconsistent existing row (reported, never repaired); CG042 invalid input, key or account; CG043 the original already has a reversal (or refund) posted.
-- KNOWN GAP (documented, not a defect of this file): an original reversed by a legacy path whose reversal transaction lacks metadata.originalTransactionId AND ledger reference_id would not be recognised; all four reversal writers and the OW-84 refund function set both.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- supporting indexes for the duplicate check (small, partial; no existing object changes)
CREATE INDEX IF NOT EXISTS idx_transactions_original_ref ON public.transactions ((metadata ->> 'originalTransactionId')) WHERE transaction_type IN ('reversal', 'refund');
CREATE INDEX IF NOT EXISTS idx_ledger_reversal_reference ON public.ledger_entries (reference_id) WHERE reference_type = 'reversal';

-- key helpers ----------------------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._atomic_uuid_of_key(p_key text, p_regex text) RETURNS uuid LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE v uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ p_regex THEN RAISE EXCEPTION 'idempotency key % does not match the required system key format', p_key USING ERRCODE = 'CG042'; END IF;
  v := substring(p_key from '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$')::uuid;
  IF v IS NULL THEN RAISE EXCEPTION 'idempotency key % carries no uuid', p_key USING ERRCODE = 'CG042'; END IF;
  RETURN v;
END $f$;
REVOKE ALL ON FUNCTION public._atomic_uuid_of_key(text, text) FROM PUBLIC, anon, authenticated, service_role;

-- account validation: existence, type and (when given) the user who owns it. Status is NOT checked here (OW-66 trigger).
CREATE OR REPLACE FUNCTION public._atomic_require_account(p_account uuid, p_type text, p_owner uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE v_type text; v_owner_type text; v_owner uuid;
BEGIN
  SELECT account_type::text, owner_type::text, owner_id INTO v_type, v_owner_type, v_owner FROM public.accounts WHERE id = p_account;
  IF NOT FOUND THEN RAISE EXCEPTION 'account % not found', p_account USING ERRCODE = 'CG042'; END IF;
  IF v_type IS DISTINCT FROM p_type THEN RAISE EXCEPTION 'account % has type %, expected %', p_account, v_type, p_type USING ERRCODE = 'CG042'; END IF;
  IF p_owner IS NOT NULL AND (v_owner_type IS DISTINCT FROM 'user' OR v_owner IS DISTINCT FROM p_owner) THEN RAISE EXCEPTION 'account % is not owned by the initiating user', p_account USING ERRCODE = 'CG042'; END IF;
END $f$;
REVOKE ALL ON FUNCTION public._atomic_require_account(uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- locks and validates the ORIGINAL a reversal refers to; the row lock serialises competing attempts, whatever their key family. Returns nothing: validation only.
CREATE OR REPLACE FUNCTION public._atomic_lock_original(p_original uuid, p_amount numeric, p_recipient_account uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE o public.transactions%ROWTYPE; v_owner uuid;
BEGIN
  SELECT * INTO o FROM public.transactions WHERE id = p_original FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'the original transaction % was not found', p_original USING ERRCODE = 'CG042'; END IF;
  SELECT owner_id INTO v_owner FROM public.accounts WHERE id = p_recipient_account;
  IF o.initiated_by IS DISTINCT FROM v_owner THEN RAISE EXCEPTION 'the account to credit does not belong to the owner of the original transaction' USING ERRCODE = 'CG042'; END IF;
  IF p_amount > o.total_amount THEN RAISE EXCEPTION 'a reversal of % exceeds the original amount %', p_amount, o.total_amount USING ERRCODE = 'CG042'; END IF;
END $f$;
REVOKE ALL ON FUNCTION public._atomic_lock_original(uuid, numeric, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- called only when a NEW posting would happen (mode new or resume): refuse a second reversal or refund of the same original (CG043), judged by the ledger.
CREATE OR REPLACE FUNCTION public._atomic_assert_single_reversal(p_original uuid, p_claim uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE v_dup uuid; v_status text;
BEGIN
  SELECT t.id INTO v_dup FROM public.transactions t
   WHERE t.id <> p_claim AND t.transaction_type IN ('reversal', 'refund') AND t.metadata ->> 'originalTransactionId' = p_original::text
     AND EXISTS (SELECT 1 FROM public.ledger_entries l WHERE l.transaction_id = t.id) LIMIT 1;
  IF v_dup IS NULL THEN
    SELECT l.transaction_id INTO v_dup FROM public.ledger_entries l WHERE l.reference_id = p_original AND l.reference_type = 'reversal' AND l.transaction_id <> p_claim LIMIT 1;
  END IF;
  IF v_dup IS NOT NULL THEN RAISE EXCEPTION 'transaction % already has a reversal posted (%): a second reversal is refused', p_original, v_dup USING ERRCODE = 'CG043'; END IF;
  SELECT status::text INTO v_status FROM public.transactions WHERE id = p_original;
  IF v_status = 'reversed' THEN RAISE EXCEPTION 'transaction % is marked reversed but the ledger holds no reversal credit for it (reported, not repaired)', p_original USING ERRCODE = 'CG041'; END IF;
END $f$;
REVOKE ALL ON FUNCTION public._atomic_assert_single_reversal(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- the claim (unchanged logic from v1; pg_temp added) -------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._atomic_claim(p_type text, p_key text, p_key_regex text, p_amount numeric, p_user uuid, p_reference text, p_prefix text, p_metadata jsonb)
RETURNS TABLE (tx_id uuid, mode text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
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

-- (a) platform fee charged to a customer (sites 2, 4, 6) ----------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.post_fee_charge(p_payer_account uuid, p_operating_account uuid, p_user uuid, p_amount numeric, p_key text, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE c record; v_bal numeric; v_regex constant text := '^(outward-fee|contribution-fee)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; v_orig uuid; v_orig_row public.transactions%ROWTYPE;
BEGIN
  v_orig := public._atomic_uuid_of_key(p_key, v_regex);
  PERFORM public._atomic_require_account(p_payer_account, 'user_main', p_user);
  PERFORM public._atomic_require_account(p_operating_account, 'chiuba_operating', NULL);
  SELECT * INTO v_orig_row FROM public.transactions WHERE id = v_orig;
  IF NOT FOUND OR v_orig_row.initiated_by IS DISTINCT FROM p_user OR v_orig_row.transaction_type::text IS DISTINCT FROM (CASE WHEN p_key LIKE 'contribution-fee-%' THEN 'contribution' ELSE 'withdrawal' END) THEN
    RAISE EXCEPTION 'the transaction named by the key does not exist, is not of the expected type, or was not initiated by this user' USING ERRCODE = 'CG042';
  END IF;
  SELECT * INTO c FROM public._atomic_claim('fee', p_key, v_regex, p_amount, p_user, p_reference, 'FEE', p_metadata);
  IF c.mode = 'replay' THEN RETURN QUERY SELECT c.tx_id, 'replay'::text, NULL::numeric; RETURN; END IF;
  IF c.mode <> 'finish' THEN SELECT x.payer_balance_after INTO v_bal FROM public.process_platform_fee_charge(p_payer_account, p_operating_account, c.tx_id, p_amount, p_description) x; END IF;
  UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = c.tx_id;
  RETURN QUERY SELECT c.tx_id, CASE c.mode WHEN 'new' THEN 'posted' WHEN 'resume' THEN 'resumed' ELSE 'finished' END, v_bal;
END $f$;

-- (b) customer reversal credit (sites 1, 3, 5, 11): CG043 applies ------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.post_reversal_credit(p_account uuid, p_user uuid, p_amount numeric, p_key text, p_original uuid, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE c record; v_bal numeric; v_regex constant text := '^(outward-reversal|recovery-reversal)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; v_orig uuid;
BEGIN
  v_orig := public._atomic_uuid_of_key(p_key, v_regex);
  IF p_original IS DISTINCT FROM v_orig THEN RAISE EXCEPTION 'the reversal key names transaction % but the original given is %', v_orig, p_original USING ERRCODE = 'CG042'; END IF;
  PERFORM public._atomic_require_account(p_account, 'user_main', p_user);
  PERFORM public._atomic_lock_original(v_orig, p_amount, p_account);                       -- serialises every attempt on this original, whatever its key family
  SELECT * INTO c FROM public._atomic_claim('reversal', p_key, v_regex, p_amount, p_user, p_reference, 'REV', p_metadata);
  IF c.mode = 'replay' THEN RETURN QUERY SELECT c.tx_id, 'replay'::text, NULL::numeric; RETURN; END IF;
  IF c.mode <> 'finish' THEN
    PERFORM public._atomic_assert_single_reversal(v_orig, c.tx_id);                         -- CG043, same transaction as the lock and the posting
    SELECT x.balance_after INTO v_bal FROM public.process_ledger_credit(p_account, c.tx_id, p_amount, p_description, p_original, 'reversal', coalesce(p_metadata, '{}'::jsonb)) x;
  END IF;
  UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = c.tx_id;
  RETURN QUERY SELECT c.tx_id, CASE c.mode WHEN 'new' THEN 'posted' WHEN 'resume' THEN 'resumed' ELSE 'finished' END, v_bal;
END $f$;

-- (c) operating-funded credit (site 7 admin reversal, site 10 referral reward) ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.post_operating_credit(p_type text, p_operating_account uuid, p_recipient_account uuid, p_user uuid, p_amount numeric, p_key text, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE c record; v_bal numeric; v_regex text; v_orig uuid; v_ref public.referrals%ROWTYPE;
BEGIN
  IF p_type NOT IN ('reversal', 'reward') THEN RAISE EXCEPTION 'unsupported type %', p_type USING ERRCODE = 'CG042'; END IF;
  v_regex := CASE p_type WHEN 'reward' THEN '^referral-reward-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' ELSE '^outward-reversal-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' END;
  v_orig := public._atomic_uuid_of_key(p_key, v_regex);
  PERFORM public._atomic_require_account(p_operating_account, 'chiuba_operating', NULL);
  PERFORM public._atomic_require_account(p_recipient_account, 'user_main', NULL);
  IF p_type = 'reversal' THEN
    PERFORM public._atomic_lock_original(v_orig, p_amount, p_recipient_account);             -- the credit goes to the owner of the original; p_user is the acting administrator
  ELSE
    SELECT * INTO v_ref FROM public.referrals WHERE id = v_orig;
    IF NOT FOUND OR v_ref.referrer_user_id IS DISTINCT FROM p_user THEN RAISE EXCEPTION 'the referral named by the key does not exist or does not belong to this user' USING ERRCODE = 'CG042'; END IF;
    PERFORM public._atomic_require_account(p_recipient_account, 'user_main', p_user);
  END IF;
  SELECT * INTO c FROM public._atomic_claim(p_type, p_key, v_regex, p_amount, p_user, p_reference, CASE p_type WHEN 'reward' THEN 'RWD' ELSE 'REV' END, p_metadata);
  IF c.mode = 'replay' THEN RETURN QUERY SELECT c.tx_id, 'replay'::text, NULL::numeric; RETURN; END IF;
  IF c.mode <> 'finish' THEN
    IF p_type = 'reversal' THEN PERFORM public._atomic_assert_single_reversal(v_orig, c.tx_id); END IF;
    SELECT x.recipient_balance_after INTO v_bal FROM public.process_platform_expense(p_operating_account, p_recipient_account, c.tx_id, p_amount, p_description) x;
  END IF;
  UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = c.tx_id;
  RETURN QUERY SELECT c.tx_id, CASE c.mode WHEN 'new' THEN 'posted' WHEN 'resume' THEN 'resumed' ELSE 'finished' END, v_bal;
END $f$;

-- (d) fee reversal (site 9) ---------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.post_fee_reversal(p_payer_account uuid, p_operating_account uuid, p_user uuid, p_amount numeric, p_key text, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE c record; v_bal numeric; v_regex constant text := '^fee-reversal-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; v_fee uuid; f public.transactions%ROWTYPE; v_owner uuid; v_dup uuid;
BEGIN
  v_fee := public._atomic_uuid_of_key(p_key, v_regex);
  PERFORM public._atomic_require_account(p_payer_account, 'user_main', NULL);
  PERFORM public._atomic_require_account(p_operating_account, 'chiuba_operating', NULL);
  SELECT * INTO f FROM public.transactions WHERE id = v_fee FOR UPDATE;                     -- serialises attempts on this fee
  IF NOT FOUND OR f.transaction_type::text <> 'fee' OR f.status::text <> 'success' THEN RAISE EXCEPTION 'the fee named by the key does not exist or is not a successful fee' USING ERRCODE = 'CG042'; END IF;
  SELECT owner_id INTO v_owner FROM public.accounts WHERE id = p_payer_account;
  IF f.initiated_by IS DISTINCT FROM v_owner THEN RAISE EXCEPTION 'the account to credit does not belong to the customer who paid the fee' USING ERRCODE = 'CG042'; END IF;
  IF p_amount > f.total_amount THEN RAISE EXCEPTION 'a fee reversal of % exceeds the fee %', p_amount, f.total_amount USING ERRCODE = 'CG042'; END IF;
  SELECT * INTO c FROM public._atomic_claim('fee_reversal', p_key, v_regex, p_amount, p_user, p_reference, 'FEEREV', p_metadata);
  IF c.mode = 'replay' THEN RETURN QUERY SELECT c.tx_id, 'replay'::text, NULL::numeric; RETURN; END IF;
  IF c.mode <> 'finish' THEN
    SELECT t.id INTO v_dup FROM public.transactions t WHERE t.id <> c.tx_id AND t.transaction_type = 'fee_reversal' AND (t.metadata ->> 'original_transaction_id' = v_fee::text OR t.metadata ->> 'originalTransactionId' = v_fee::text)
       AND EXISTS (SELECT 1 FROM public.ledger_entries l WHERE l.transaction_id = t.id) LIMIT 1;
    IF v_dup IS NOT NULL THEN RAISE EXCEPTION 'fee % already has a reversal posted (%): a second one is refused', v_fee, v_dup USING ERRCODE = 'CG043'; END IF;
    SELECT x.payer_balance_after INTO v_bal FROM public.process_platform_fee_reversal(p_payer_account, p_operating_account, c.tx_id, p_amount, p_description) x;
  END IF;
  UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = c.tx_id;
  RETURN QUERY SELECT c.tx_id, CASE c.mode WHEN 'new' THEN 'posted' WHEN 'resume' THEN 'resumed' ELSE 'finished' END, v_bal;
END $f$;

-- (e) suspense refund-out, DATABASE PART ONLY (site 8): call only AFTER the provider outcome is confirmed (separate provider-boundary design) --------------------------
CREATE OR REPLACE FUNCTION public.post_suspense_refund_out(p_suspense_account uuid, p_user uuid, p_amount numeric, p_key text, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE c record; v_bal numeric; v_regex constant text := '^suspense-refund-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; v_item uuid; s public.transactions%ROWTYPE;
BEGIN
  v_item := public._atomic_uuid_of_key(p_key, v_regex);
  PERFORM public._atomic_require_account(p_suspense_account, 'suspense', NULL);              -- the suspense account, never a customer or platform account
  SELECT * INTO s FROM public.transactions WHERE id = v_item FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'the suspense item named by the key was not found' USING ERRCODE = 'CG042'; END IF;
  IF p_amount > s.total_amount THEN RAISE EXCEPTION 'a suspense refund of % exceeds the suspense item %', p_amount, s.total_amount USING ERRCODE = 'CG042'; END IF;
  SELECT * INTO c FROM public._atomic_claim('refund', p_key, v_regex, p_amount, p_user, p_reference, 'SUSREF', p_metadata);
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
