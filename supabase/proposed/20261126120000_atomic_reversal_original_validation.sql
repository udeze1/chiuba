-- PROPOSED (2026-11-22, Day 78), E5: NOT applied to Chiuba-dev. Installed ONLY on the disposable database opfund_verify_v for the tests. Rollback: 20261126120000_atomic_reversal_original_validation.down.sql (restores the two v2 functions byte for byte and drops the helper).
-- Requires 20261125100000 (atomic posting v2). Adds ONE internal helper (_atomic_validate_original; executable by nobody) and replaces TWO functions (post_reversal_credit, post_operating_credit) by themselves plus one PERFORM line each, called right after the original is locked.
-- WHY (Day 77): the reversal functions checked the original's existence, owner and amount but NOT its type, status or that the customer was really debited. Callers prevented misuse; the database did not. PATH-SPECIFIC (no universal debit rule):
--   * both paths: the original must be an external outward payment (withdrawal, airtime, data, bill: the set the administrator reversal tool and the chargeback function already use); an original already 'reversed' is left to E1 (CG041) as before;
--   * customer-funded path (post_reversal_credit; inline failure, withdrawal release, stranded recovery): the original must NOT be 'success' (money that left Chiuba custody cannot be credited back from nothing) -- pending, processing and failed originals are the real states of these callers;
--   * operating-funded path (post_operating_credit 'reversal'; administrator reversal): the original must be 'success' (the route already requires it);
--   * both paths: the ledger must show a NET DEBIT on the credited account for that original of at least the amount to credit (debits minus credits with transaction_id = the original), the same evidence rule the chargeback function uses (CB013).
--   Chargeback refunds keep their own rules in process_chargeback_refund (unchanged here). Fee reversals, rewards, fees and suspense refunds are untouched. Errors use CG042 (invalid input), already a definitive refusal in the client.
-- NOT DECIDED HERE: whether any other caller needs a different status set. The callers inventoried are in docs/evidence/.../day78_execution/E5_CALLER_INVENTORY.md.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public._atomic_validate_original(p_original uuid, p_amount numeric, p_recipient_account uuid, p_funding text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE o public.transactions%ROWTYPE; v_net numeric;
BEGIN
  SELECT * INTO o FROM public.transactions WHERE id = p_original;       -- the caller already holds this row's lock (_atomic_lock_original)
  IF NOT FOUND THEN RAISE EXCEPTION 'the original transaction % was not found', p_original USING ERRCODE = 'CG042'; END IF;
  IF o.status::text = 'reversed' THEN RETURN; END IF;                  -- E1 decides this case (CG041), exactly as before
  IF o.transaction_type::text NOT IN ('withdrawal', 'airtime', 'data', 'bill') THEN
    RAISE EXCEPTION 'a % transaction is not an external outward payment and cannot be reversed here', o.transaction_type USING ERRCODE = 'CG042';
  END IF;
  IF p_funding = 'customer' AND o.status::text = 'success' THEN
    RAISE EXCEPTION 'a successful outward payment left Chiuba custody: it cannot be credited back from nothing (use the operating-funded reversal or a chargeback)' USING ERRCODE = 'CG042';
  END IF;
  IF p_funding = 'operating' AND o.status::text <> 'success' THEN
    RAISE EXCEPTION 'an operating-funded reversal applies only to a successful outward payment (this one is %)', o.status USING ERRCODE = 'CG042';
  END IF;
  SELECT coalesce(sum(amount) FILTER (WHERE entry_type = 'debit'), 0) - coalesce(sum(amount) FILTER (WHERE entry_type = 'credit'), 0) INTO v_net
    FROM public.ledger_entries WHERE transaction_id = p_original AND account_id = p_recipient_account;
  IF v_net < p_amount THEN
    RAISE EXCEPTION 'the ledger shows a net debit of % on this account for the original transaction, less than the % to be credited', v_net, p_amount USING ERRCODE = 'CG042';
  END IF;
END $f$;
REVOKE ALL ON FUNCTION public._atomic_validate_original(uuid, numeric, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION public.post_reversal_credit(p_account uuid, p_user uuid, p_amount numeric, p_key text, p_original uuid, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb, p_reference text DEFAULT NULL)
RETURNS TABLE (transaction_id uuid, outcome text, balance_after numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
DECLARE c record; v_bal numeric; v_regex constant text := '^(outward-reversal|recovery-reversal)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; v_orig uuid;
BEGIN
  v_orig := public._atomic_uuid_of_key(p_key, v_regex);
  IF p_original IS DISTINCT FROM v_orig THEN RAISE EXCEPTION 'the reversal key names transaction % but the original given is %', v_orig, p_original USING ERRCODE = 'CG042'; END IF;
  PERFORM public._atomic_require_account(p_account, 'user_main', p_user);
  PERFORM public._atomic_lock_original(v_orig, p_amount, p_account);
  PERFORM public._atomic_validate_original(v_orig, p_amount, p_account, 'customer');   -- E5 (Day 78)                       -- serialises every attempt on this original, whatever its key family
  SELECT * INTO c FROM public._atomic_claim('reversal', p_key, v_regex, p_amount, p_user, p_reference, 'REV', p_metadata);
  IF c.mode = 'replay' THEN RETURN QUERY SELECT c.tx_id, 'replay'::text, NULL::numeric; RETURN; END IF;
  IF c.mode <> 'finish' THEN
    PERFORM public._atomic_assert_single_reversal(v_orig, c.tx_id);                         -- CG043, same transaction as the lock and the posting
    SELECT x.balance_after INTO v_bal FROM public.process_ledger_credit(p_account, c.tx_id, p_amount, p_description, p_original, 'reversal', coalesce(p_metadata, '{}'::jsonb)) x;
  END IF;
  UPDATE public.transactions SET status = 'success', updated_at = now() WHERE id = c.tx_id;
  RETURN QUERY SELECT c.tx_id, CASE c.mode WHEN 'new' THEN 'posted' WHEN 'resume' THEN 'resumed' ELSE 'finished' END, v_bal;
END $f$;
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
    PERFORM public._atomic_lock_original(v_orig, p_amount, p_recipient_account);
    PERFORM public._atomic_validate_original(v_orig, p_amount, p_recipient_account, 'operating');   -- E5 (Day 78)             -- the credit goes to the owner of the original; p_user is the acting administrator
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
REVOKE ALL ON FUNCTION public.post_reversal_credit(uuid, uuid, numeric, text, uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.post_operating_credit(text, uuid, uuid, uuid, numeric, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_reversal_credit(uuid, uuid, numeric, text, uuid, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.post_operating_credit(text, uuid, uuid, uuid, numeric, text, text, jsonb, text) TO service_role;
COMMIT;
