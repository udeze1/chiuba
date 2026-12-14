-- Rolls back 20261126120000_atomic_reversal_original_validation: restores post_reversal_credit and post_operating_credit as in 20261125100000 (v2) and drops the helper.
BEGIN;
SET LOCAL lock_timeout = '5s';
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
REVOKE ALL ON FUNCTION public.post_reversal_credit(uuid, uuid, numeric, text, uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.post_operating_credit(text, uuid, uuid, uuid, numeric, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_reversal_credit(uuid, uuid, numeric, text, uuid, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.post_operating_credit(text, uuid, uuid, uuid, numeric, text, text, jsonb, text) TO service_role;
DROP FUNCTION IF EXISTS public._atomic_validate_original(uuid, numeric, uuid, text);
COMMIT;
