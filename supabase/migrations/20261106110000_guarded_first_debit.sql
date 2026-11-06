-- D-S1-02 / D-S1-06 (launch blocker): guard the FIRST debit of a withdrawal, airtime, data or bill transaction.
--
-- PROBLEM: process_ledger_debit does not read the transactions table. A debit that arrives late (a retry, a delayed request, a replay) after its transaction was already closed (failed, reversed, manually held) or
-- after it already moved money would still debit the customer. Every other money movement is already protected by guard_transaction_for_movement (20261031130000); the first debit of the four outward flows was the gap.
--
-- WHAT THIS ADDS (additive; no existing function, table or policy is changed):
--   guarded_process_ledger_debit_first(...)  same arguments and result as process_ledger_debit. Under the transaction row lock it refuses: an unknown transaction (CG001), a transaction of another kind or one that is no
--   longer pending / processing (CG002), a transaction held for manual review (CG003), a transaction that already has a ledger entry (CG004: a first debit is by definition the first entry). Then it calls the
--   unchanged process_ledger_debit in the SAME database transaction, so the lock is held until the debit commits. Insufficient funds and every other error come from process_ledger_debit unchanged.
-- WHO USES IT: the backend, only at the first-debit call sites of the four outward flows (lib/ledger.ts debitAccount with firstMovementGuard). Reversal credits, fees and other debits keep their own functions.
-- SECURITY: SECURITY DEFINER with a fixed search_path; executable by service_role only (exact least privilege, revoked from everyone else first).
-- ROLLBACK: 20261106110000_guarded_first_debit.down.sql (drops the function; the backend flag then must be removed or the call falls back to the unguarded debit by redeploying the previous code).

BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE OR REPLACE FUNCTION public.guarded_process_ledger_debit_first(
  p_account_id uuid, p_transaction_id uuid, p_amount numeric, p_description text DEFAULT NULL::text,
  p_reference_id uuid DEFAULT NULL::uuid, p_reference_type text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
RETURNS TABLE(balance_before numeric, balance_after numeric, entry_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE v_type text;
BEGIN
  PERFORM public.guard_transaction_for_movement(p_transaction_id, NULL);          -- locks the transaction row; CG001 / CG002 / CG003 / CG004
  SELECT transaction_type INTO v_type FROM public.transactions WHERE id = p_transaction_id;   -- the row is locked: this cannot change under us
  IF v_type IS NULL OR v_type NOT IN ('withdrawal', 'airtime', 'data', 'bill') THEN
    RAISE EXCEPTION 'transaction % is a % and is not an outward payment that may start with a debit', p_transaction_id, coalesce(v_type, 'unknown') USING ERRCODE = 'CG002';
  END IF;
  RETURN QUERY SELECT * FROM public.process_ledger_debit(p_account_id, p_transaction_id, p_amount, p_description, p_reference_id, p_reference_type, p_metadata);
END $function$;

REVOKE ALL ON FUNCTION public.guarded_process_ledger_debit_first(uuid, uuid, numeric, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.guarded_process_ledger_debit_first(uuid, uuid, numeric, text, uuid, text, jsonb) TO service_role;

COMMIT;
