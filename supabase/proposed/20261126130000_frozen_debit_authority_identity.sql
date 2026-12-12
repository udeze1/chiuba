-- PROPOSED (2026-11-22, Day 78), A1-A3: NOT applied to Chiuba-dev. Installed ONLY on the disposable database opfund_verify_v for the tests. Requires the amended OW-66 migration 20261117160000 (account_restriction_overrides, authorise_restricted_account_debit, the ledger trigger),
--   which is itself NOT applied to Chiuba-dev (W8 order: M6a, then W7 routes, then that guard, then this file). Rollback: 20261126130000_frozen_debit_authority_identity.down.sql (restores the amended function and drops the helper).
-- WHY (Day 77): the amended function accepted ANY two different uuids from a service_role caller: it checked requester <> approver but never that either was an administrator, nor that either held the authority.
-- WHAT: one internal helper frozen_debit_holders() (active administrators whose role holds authorise_frozen_debit as the JSON boolean true; nobody can execute it) and the authorisation function now refuses (CG054) unless at least TWO distinct active holders exist, and refuses (CG055)
--   a requester or approver who is not such a holder. Everything else (single use, binding to the exact account and transaction, amount limit, debit only, expiry 1 minute to 24 hours, evidence, requester <> approver, search path, grants) is unchanged.
-- NO PERSON IS ASSIGNED AND NO ROLE IS CREATED BY THIS FILE. The dedicated role is a separate proposed seed (20261126130000_frozen_debit_role_seed.sql, a data change); assigning named people to it is a founder-controlled database operation (see lib/frozenDebitAuthority.ts: the API refuses to grant or assign the key).
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.frozen_debit_holders() RETURNS TABLE (user_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
  SELECT u.user_id FROM public.admin_users u JOIN public.admin_roles r ON r.id = u.role_id
   WHERE u.is_active AND (r.permissions -> 'authorise_frozen_debit') = 'true'::jsonb      -- JSON boolean true only: a wildcard ("*"/"all"), the string "true" and a missing key do NOT satisfy it
$fn$;
REVOKE ALL ON FUNCTION public.frozen_debit_holders() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION public.authorise_restricted_account_debit(p_transaction_id uuid, p_account_id uuid, p_max_amount numeric, p_requester_id uuid, p_approver_id uuid, p_reason text, p_evidence_reference text, p_valid_minutes integer DEFAULT 60)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE v_status text; v_type text; v_tx_status text; v_id uuid;
BEGIN
  PERFORM public.assert_whole_naira(p_max_amount, 'max_amount');
  -- A2/A3 (Day 78): the database VERIFIES who the two people are; it no longer trusts two uuids supplied by the caller.
  --   * fail closed unless at least TWO distinct active holders of the explicit key exist (CG054);
  --   * the requester AND the approver must each be an active administrator whose role holds authorise_frozen_debit as the JSON boolean true (a wildcard role, the string "true", an inactive administrator or an unrelated role does not count) (CG055).
  IF (SELECT count(DISTINCT user_id) FROM public.frozen_debit_holders()) < 2 THEN RAISE EXCEPTION 'fewer than two active holders of authorise_frozen_debit exist: frozen-debit authorisation is unavailable' USING ERRCODE = 'CG054'; END IF;
  IF p_requester_id IS NULL OR p_approver_id IS NULL THEN RAISE EXCEPTION 'a requester and an approver are required' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.frozen_debit_holders() h WHERE h.user_id = p_requester_id) THEN RAISE EXCEPTION 'the requester is not an active holder of authorise_frozen_debit' USING ERRCODE = 'CG055'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.frozen_debit_holders() h WHERE h.user_id = p_approver_id) THEN RAISE EXCEPTION 'the approver is not an active holder of authorise_frozen_debit' USING ERRCODE = 'CG055'; END IF;
  IF p_requester_id IS NULL OR p_approver_id IS NULL THEN RAISE EXCEPTION 'a requester and an approver are required' USING ERRCODE = '22023'; END IF;
  IF p_requester_id = p_approver_id THEN RAISE EXCEPTION 'the requester and the approver must be different people' USING ERRCODE = '22023'; END IF;
  IF p_valid_minutes IS NULL OR p_valid_minutes < 1 OR p_valid_minutes > 1440 THEN RAISE EXCEPTION 'validity must be 1 to 1440 minutes' USING ERRCODE = '22023'; END IF;
  SELECT account_status::text, account_type::text INTO v_status, v_type FROM public.accounts WHERE id = p_account_id;
  IF v_status IS NULL THEN RAISE EXCEPTION 'account not found' USING ERRCODE = '22023'; END IF;
  IF v_type <> 'user_main' THEN RAISE EXCEPTION 'only a customer wallet (user_main) can be restricted, so only it can be authorised' USING ERRCODE = '22023'; END IF;
  IF v_status = 'active' THEN RAISE EXCEPTION 'the account is active: no authorisation is needed or recorded' USING ERRCODE = '22023'; END IF;
  SELECT status::text INTO v_tx_status FROM public.transactions WHERE id = p_transaction_id;
  IF v_tx_status IS NULL OR v_tx_status NOT IN ('pending', 'processing') THEN RAISE EXCEPTION 'the transaction must exist and be pending or processing' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.account_restriction_overrides (transaction_id, account_id, max_amount, requester_id, approver_id, reason, evidence_reference, expires_at)
  VALUES (p_transaction_id, p_account_id, p_max_amount, p_requester_id, p_approver_id, p_reason, p_evidence_reference, now() + make_interval(mins => p_valid_minutes)) RETURNING id INTO v_id;
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer) TO service_role;
COMMIT;
