-- PROPOSED, NOT APPLIED, NEVER EXECUTED (FG-30 evidence integrity, founder decision 11 December 2026): makes the provider-confirmation evidence that the daily and new-device caps count APPEND-ONLY and well-formed.
-- FINDING (traced 11 December 2026): the status guards 20261117140000 (a reversed payment never changes status again; a success with ledger entries never goes back) and 20261127100000 (a payment with a reversal credit posted can never be set to 'success') guard STATUS only. The transaction-facts guard
-- 20261119110000 protects five metadata keys (account_id, originalTransactionId, chargebackCaseId, beneficiary_user_id, adminActorId) and leaves every other key free; service_role may UPDATE the whole metadata column. So today any writer holding that column could ADD a provider-confirmation flag to a reversed payment
-- (manufacture a counted outflow), or EDIT or REMOVE one (hide it). No existing guard prevents either.
-- WHAT THIS ADDS (a trigger on public.transactions, metadata only; no row, status, ledger or other column is read or changed): (1) metadata.successAfterReversal, metadata.outflowReturnRequest and metadata.outflowReturned can never be present when a transaction is created; (2) once any of the three keys is set it can never be changed or removed (rewriting the identical value is allowed,
-- because the application merges metadata); (3) successAfterReversal can be ADDED only to a pending or reversed withdrawal, airtime, data or bill payment, as an object whose source is webhook, poller or ops, whose detectedAt parses as a timestamp, and, if it carries transactionStatus, that value is 'reversed' and the payment is reversed (the two shapes the application writes: lib/outwardPayments.ts
-- flagSuccessOnReversedPayment and holdSuccessAfterReversal); (4) outflowReturnRequest (step 1 of the two-person return, lib/confirmedOutflowReturn.ts) can be ADDED only to a reversed payment whose flag source is webhook or poller, as an object with a non-empty requestedBy, reason and evidenceReference; (5) outflowReturned (step 2) can be ADDED only to a reversed payment whose flag source is webhook or poller AND which already carries a request, as an object whose by is non-empty and DIFFERENT from the request's requestedBy, whose requestedBy equals the request's, and which carries a non-empty reason and approvalNote: the database itself refuses a self-approved return. Error code CG033. All other metadata keys, status, updated_at and every other column are unaffected.
-- WHAT THIS DOES NOT DO (residual, stated plainly): a writer with service_role can still add a WELL-FORMED flag to a pending or reversed payment (the application and an attacker use the same role), so it blocks silent alteration, deletion and sloppy manufacture, not a deliberate, well-formed insert. Closing that needs a separate append-only evidence table written only through a
-- SECURITY DEFINER function with service_role's metadata UPDATE revoked: a larger change, not made here. The webhook-evidence table (provider_webhook_events, signature_verified) is the existing durable record to tie a future evidence row to.
-- Objects are marked 'fg30e:v1'; exact-object collision refusal; never CREATE OR REPLACE; DOWN verifies marker and definition. NOT APPLIED to any database; needs a verified backup and a rehearsal on an authorised disposable baseline.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'metadata' AND udt_name = 'jsonb') THEN RAISE EXCEPTION 'FG-30 evidence precheck: public.transactions.metadata (jsonb) is missing'; END IF;
  IF to_regprocedure('public.guard_confirmed_outflow_evidence()') IS NOT NULL THEN RAISE EXCEPTION 'FG-30 evidence precheck: function public.guard_confirmed_outflow_evidence() already exists'; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.transactions'::regclass AND t.tgname IN ('trg_transactions_confirmed_outflow_evidence_insert', 'trg_transactions_confirmed_outflow_evidence_update') AND NOT t.tgisinternal) THEN RAISE EXCEPTION 'FG-30 evidence precheck: a trigger of that name already exists'; END IF;
END
$pre$;

CREATE FUNCTION public.guard_confirmed_outflow_evidence() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $f$
DECLARE
  o    jsonb;
  n    jsonb := COALESCE(NEW.metadata, '{}'::jsonb);
  k    text;
  flag jsonb;
  ret  jsonb;
  req  jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF n ? 'successAfterReversal' OR n ? 'outflowReturnRequest' OR n ? 'outflowReturned' THEN RAISE EXCEPTION 'transaction % cannot be created with confirmed-outflow evidence', NEW.id USING ERRCODE = 'CG033'; END IF;
    RETURN NEW;
  END IF;
  o := COALESCE(OLD.metadata, '{}'::jsonb);
  -- W36: a payment that carries confirmed-outflow evidence cannot have its updated_at moved BACKWARDS (the daily and new-device caps read the evidence through an updated_at prefilter, so back-dating could hide a counted outflow from the cap).
  IF (o ? 'successAfterReversal' OR o ? 'outflowReturnRequest' OR o ? 'outflowReturned') AND NEW.updated_at IS DISTINCT FROM OLD.updated_at AND (NEW.updated_at IS NULL OR NEW.updated_at < OLD.updated_at) THEN
    RAISE EXCEPTION 'transaction % updated_at cannot move backwards while it carries confirmed-outflow evidence', OLD.id USING ERRCODE = 'CG033';
  END IF;

  FOREACH k IN ARRAY ARRAY['successAfterReversal', 'outflowReturnRequest', 'outflowReturned'] LOOP
    IF o ? k AND (NOT (n ? k) OR (n -> k) IS DISTINCT FROM (o -> k)) THEN RAISE EXCEPTION 'transaction % metadata key % is evidence and cannot be removed or changed', OLD.id, k USING ERRCODE = 'CG033'; END IF;
  END LOOP;

  IF n ? 'successAfterReversal' AND NOT (o ? 'successAfterReversal') THEN
    flag := n -> 'successAfterReversal';
    IF jsonb_typeof(flag) IS DISTINCT FROM 'object' OR NEW.status::text NOT IN ('pending', 'reversed') OR NEW.transaction_type::text NOT IN ('withdrawal', 'airtime', 'data', 'bill')
       OR COALESCE(flag ->> 'source', '') NOT IN ('webhook', 'poller', 'ops') THEN
      RAISE EXCEPTION 'transaction % cannot take a provider-confirmation flag in this state or shape', NEW.id USING ERRCODE = 'CG033';
    END IF;
    BEGIN PERFORM (flag ->> 'detectedAt')::timestamptz; EXCEPTION WHEN others THEN RAISE EXCEPTION 'transaction % provider-confirmation flag has no valid detectedAt', NEW.id USING ERRCODE = 'CG033'; END;
    IF flag ->> 'detectedAt' IS NULL THEN RAISE EXCEPTION 'transaction % provider-confirmation flag has no valid detectedAt', NEW.id USING ERRCODE = 'CG033'; END IF;
    IF flag ? 'transactionStatus' AND (flag ->> 'transactionStatus' IS DISTINCT FROM 'reversed' OR NEW.status::text <> 'reversed') THEN RAISE EXCEPTION 'transaction % provider-confirmation flag states a status the payment does not have', NEW.id USING ERRCODE = 'CG033'; END IF;
  END IF;

  IF n ? 'outflowReturnRequest' AND NOT (o ? 'outflowReturnRequest') THEN
    req := n -> 'outflowReturnRequest';
    IF NEW.status::text <> 'reversed' OR COALESCE(n -> 'successAfterReversal' ->> 'source', '') NOT IN ('webhook', 'poller') OR jsonb_typeof(req) IS DISTINCT FROM 'object'
       OR COALESCE(req ->> 'requestedBy', '') = '' OR COALESCE(req ->> 'reason', '') = '' OR COALESCE(req ->> 'evidenceReference', '') = '' THEN
      RAISE EXCEPTION 'transaction % cannot take a return request in this state or shape', NEW.id USING ERRCODE = 'CG033';
    END IF;
  END IF;

  IF n ? 'outflowReturned' AND NOT (o ? 'outflowReturned') THEN
    ret := n -> 'outflowReturned';
    req := n -> 'outflowReturnRequest';
    IF NEW.status::text <> 'reversed' OR COALESCE(n -> 'successAfterReversal' ->> 'source', '') NOT IN ('webhook', 'poller') OR jsonb_typeof(ret) IS DISTINCT FROM 'object' OR jsonb_typeof(req) IS DISTINCT FROM 'object'
       OR COALESCE(ret ->> 'by', '') = '' OR COALESCE(ret ->> 'reason', '') = '' OR COALESCE(ret ->> 'approvalNote', '') = ''
       OR COALESCE(req ->> 'requestedBy', '') = '' OR ret ->> 'by' = req ->> 'requestedBy' OR ret ->> 'requestedBy' IS DISTINCT FROM req ->> 'requestedBy' THEN
      RAISE EXCEPTION 'transaction % cannot take a returned-outflow record in this state or shape (a return needs a request and a different approver)', NEW.id USING ERRCODE = 'CG033';
    END IF;
  END IF;
  RETURN NEW;
END $f$;

CREATE TRIGGER trg_transactions_confirmed_outflow_evidence_insert BEFORE INSERT ON public.transactions FOR EACH ROW
  WHEN (NEW.metadata ? 'successAfterReversal' OR NEW.metadata ? 'outflowReturnRequest' OR NEW.metadata ? 'outflowReturned') EXECUTE FUNCTION public.guard_confirmed_outflow_evidence();
CREATE TRIGGER trg_transactions_confirmed_outflow_evidence_update BEFORE UPDATE OF metadata, updated_at ON public.transactions FOR EACH ROW
  WHEN (OLD.metadata ? 'successAfterReversal' OR OLD.metadata ? 'outflowReturnRequest' OR OLD.metadata ? 'outflowReturned' OR NEW.metadata ? 'successAfterReversal' OR NEW.metadata ? 'outflowReturnRequest' OR NEW.metadata ? 'outflowReturned') EXECUTE FUNCTION public.guard_confirmed_outflow_evidence();

REVOKE ALL ON FUNCTION public.guard_confirmed_outflow_evidence() FROM PUBLIC;
DO $acl$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN GRANT EXECUTE ON FUNCTION public.guard_confirmed_outflow_evidence() TO service_role; END IF; END $acl$;
COMMENT ON FUNCTION public.guard_confirmed_outflow_evidence() IS 'fg30e:v1';
COMMENT ON TRIGGER trg_transactions_confirmed_outflow_evidence_insert ON public.transactions IS 'fg30e:v1';
COMMENT ON TRIGGER trg_transactions_confirmed_outflow_evidence_update ON public.transactions IS 'fg30e:v1';
COMMIT;
