-- PROPOSED (2026-11-17, Day 3; AMENDED 2026-11-22, Day 73, W0-C), OW-66: NOT applied to Chiuba-dev or production; applied only to LOCAL DISPOSABLE databases. Rollback: 20261117160000_frozen_account_ledger_guard.down.sql.
-- The pre-amendment file is preserved byte for byte in docs/evidence/money_movement_closure/ow60_followup_2026-11-17/day73_w0/ORIGINAL_pre_w0_20261117160000_frozen_account_ledger_guard.sql (sha256 9afd34c5...). This is NOT a competing mechanism: it is the same trigger, amended.
-- THE POLICY THIS IMPLEMENTS (a RECOMMENDED SAFE DEFAULT; the founder must confirm it, D-MF-35 is NOT approved):
--   active  : no restriction.
--   frozen  : money may ARRIVE (incoming transfer, deposit, refund, reversal credit, payout) but may not LEAVE. A debit is refused (CG024) unless a single-use authorisation exists for that exact transaction and account, with an
--             amount limit, a requester and a DIFFERENT approver, a written reason, an evidence reference and an expiry (recovery, court or regulatory order, fraud clawback).
--   closed  : no debit and no credit (CG024 / CG025); an authorised debit is still possible for a final lawful release. Incoming money for a closed account is routed to Suspense by the application (webhooks.ts) and stays so.
-- WHY IN THE LEDGER-ENTRY INSERT: every posting function writes ledger entries, so one BEFORE INSERT trigger covers them all, and any future function (ledger_entries has no direct INSERT privilege for any API role). Every posting function locks the account row (FOR UPDATE) BEFORE it
--   inserts the entry (proved from the function bodies by the W0-C test), so a freeze committed before the lock is seen, and a freeze that arrives during a posting waits for it: the check-then-act race of the route-level check is closed. THE RACE-SAFETY CLAIM IS CONDITIONAL on that
--   locking convention; the test fails if a posting function ever inserts an entry without first locking the account.
-- AMENDMENTS (W0-C):
--   1. SCOPE: the restrictions apply ONLY to customer wallets (account_type user_main). Platform (chiuba_operating, mfb_mirror), suspense, group pool and group emergency-fund accounts are never blocked by a stray status value; a deliberate brake on a platform account is a separate
--      founder decision (D10), not an accident of this trigger.
--   2. AUTHORISATION SECURITY: authorise_restricted_account_debit now records the REQUESTER as well as the approver and the database refuses requester = approver (the database cannot prove who a person is: the backend must still check the permission key authorise_frozen_debit and
--      that the approver is another authorised person); it accepts only user_main accounts; the authorisation stays bound to the exact account, exact transaction, a maximum amount, debit direction only (a credit never consumes one), single use, expiry 1 minute to 24 hours, and
--      records WHICH ledger entry consumed it (consumed_entry_id) for audit. Rows are never deleted or edited except for the one-time consumption.
--   3. SEARCH PATH: every SECURITY DEFINER function pins search_path = pg_catalog, public, pg_temp.
-- STILL OPEN (founder, not decided here): who holds authorise_frozen_debit; whether clawbacks and court orders are authorised debits; hold or credit a frozen member's payout; whether a closed account is terminal; corrective credit to a CLOSED account (this trigger refuses it, CG025;
--   the writer must record it and flag manual review, not swallow it); freeze behaviour during multi-step operations.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS public.account_restriction_overrides (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id     uuid NOT NULL REFERENCES public.transactions(id),
  account_id         uuid NOT NULL REFERENCES public.accounts(id),
  max_amount         bigint NOT NULL CHECK (max_amount > 0),
  requester_id       uuid NOT NULL,
  approver_id        uuid NOT NULL,
  reason             text NOT NULL CHECK (length(btrim(reason)) >= 10),
  evidence_reference text NOT NULL CHECK (length(btrim(evidence_reference)) >= 3),
  created_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  consumed_at        timestamptz,
  consumed_entry_id  uuid,
  UNIQUE (transaction_id, account_id),
  CONSTRAINT account_restriction_overrides_two_people CHECK (requester_id <> approver_id),
  CONSTRAINT account_restriction_overrides_consumed_pair CHECK ((consumed_at IS NULL) = (consumed_entry_id IS NULL))
);
ALTER TABLE public.account_restriction_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_restriction_overrides FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.account_restriction_overrides TO service_role;

CREATE OR REPLACE FUNCTION public.guard_account_restriction_override_rows() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'restriction authorisations are never deleted' USING ERRCODE = 'CG026'; END IF;
  IF (NEW.id, NEW.transaction_id, NEW.account_id, NEW.max_amount, NEW.requester_id, NEW.approver_id, NEW.reason, NEW.evidence_reference, NEW.created_at, NEW.expires_at) IS DISTINCT FROM
     (OLD.id, OLD.transaction_id, OLD.account_id, OLD.max_amount, OLD.requester_id, OLD.approver_id, OLD.reason, OLD.evidence_reference, OLD.created_at, OLD.expires_at) OR OLD.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a restriction authorisation can only be consumed once and is otherwise immutable' USING ERRCODE = 'CG026';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_account_restriction_override_rows() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_account_restriction_overrides_immutable ON public.account_restriction_overrides;
CREATE TRIGGER trg_account_restriction_overrides_immutable BEFORE UPDATE OR DELETE ON public.account_restriction_overrides FOR EACH ROW EXECUTE FUNCTION public.guard_account_restriction_override_rows();

CREATE OR REPLACE FUNCTION public.authorise_restricted_account_debit(p_transaction_id uuid, p_account_id uuid, p_max_amount numeric, p_requester_id uuid, p_approver_id uuid, p_reason text, p_evidence_reference text, p_valid_minutes integer DEFAULT 60)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE v_status text; v_type text; v_tx_status text; v_id uuid;
BEGIN
  PERFORM public.assert_whole_naira(p_max_amount, 'max_amount');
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

CREATE OR REPLACE FUNCTION public.enforce_account_status_on_ledger_entry() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE v_status text; v_type text; v_ov uuid;
BEGIN
  SELECT account_status::text, account_type::text INTO v_status, v_type FROM public.accounts WHERE id = NEW.account_id;
  IF v_status IS NULL OR v_status = 'active' OR v_type IS DISTINCT FROM 'user_main' THEN RETURN NEW; END IF;      -- only customer wallets are restricted
  IF NEW.entry_type = 'credit' THEN
    IF v_status = 'closed' THEN RAISE EXCEPTION 'account % is closed and cannot receive money (route it to Suspense)', NEW.account_id USING ERRCODE = 'CG025'; END IF;
    RETURN NEW;                                   -- frozen accounts may receive
  END IF;
  SELECT id INTO v_ov FROM public.account_restriction_overrides
   WHERE transaction_id = NEW.transaction_id AND account_id = NEW.account_id AND consumed_at IS NULL AND expires_at > now() AND max_amount >= NEW.amount FOR UPDATE;
  IF v_ov IS NULL THEN RAISE EXCEPTION 'account % is % and cannot be debited without a valid authorisation', NEW.account_id, v_status USING ERRCODE = 'CG024'; END IF;
  UPDATE public.account_restriction_overrides SET consumed_at = now(), consumed_entry_id = NEW.id WHERE id = v_ov;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.enforce_account_status_on_ledger_entry() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_ledger_account_status ON public.ledger_entries;
CREATE TRIGGER trg_ledger_account_status BEFORE INSERT ON public.ledger_entries FOR EACH ROW EXECUTE FUNCTION public.enforce_account_status_on_ledger_entry();
COMMIT;
