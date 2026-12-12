-- PROPOSED (2026-11-23, Day 82; HARDENED Day 89): NOT applied to Chiuba-dev. Installed ONLY on the disposable database opfund_verify_v for the tests. The Day 82 original (sha256 de1d17f6...5333) is preserved in docs/evidence/.../day89_w7_hardening/original_day82_proposed/.
-- Requires 20261126130000_frozen_debit_authority_identity (holder helper and the identity-verifying authorise function), which requires the amended OW-66 migration 20261117160000. Both are applied and verified on Chiuba-dev. Rollback: 20261126140000_frozen_debit_requests.down.sql.
-- WHAT: the durable REQUEST workflow around the authorisation, with a complete audit trail written INSIDE the same database transaction as every state change:
--   requested -> authorised (a second, different holder approves; the database creates the single-use authorisation) | rejected | cancelled (by the requester) | expired ; authorised -> consumed (the ledger debit used it) | expired.
-- DAY 89 HARDENING (two founder-level findings from the Day 88 precheck):
--  F-W7-1 DATABASE-LEVEL A5 BOUNDARY. A frozen-debit authorisation can be created ONLY through frozen_debit_request_decide, and that function refuses unless the request's PURPOSE is a row of public.frozen_debit_permitted_uses that is not revoked.
--     That table is EMPTY and nothing in this file inserts into it. There is no function, route, seed, default or setting that can add a row: a row exists only if a database administrator inserts it under a separately approved, reviewed migration that names the approval reference.
--     The A3 function authorise_restricted_account_debit is REVOKED from service_role here, so no service-role caller can create an authorisation around the gate (its body is unchanged; only the postgres owner and the definer functions in this file can call it).
--     With no authorisation possible, the OW-66 ledger trigger can never consume one: consumption is impossible in the database until a permitted use is separately approved. Environment settings are irrelevant to this boundary.
--  F-W7-2 BINDING. Each request now records, immutably: the account OWNER (read from the account, never supplied), the PURPOSE, the exact DESTINATION account, an optional ORIGINAL transaction, besides the transaction, account, maximum amount, reason, evidence, requester and (later) approver.
--     What each purpose requires (does the transaction have to belong to the account owner, must an original transaction be named, which destination account types are allowed) is DATA of the permitted use, chosen by the founder when a use is approved; none exists, so none is invented here.
--     LIMITATION (documented, not hidden): the existing ledger trigger (OW-66, applied) binds the authorisation to transaction, account and maximum amount only; it cannot see the destination or purpose. The destination and purpose are recorded, immutable and audited, but enforcing them AT THE MOMENT OF DEBIT needs a future founder-approved
--     execution function (not built: it would move money and A5 is not decided). Until a permitted use exists, no authorisation, and therefore no debit, can exist at all.
-- ACTORS: create, decide, cancel and sync all verify the acting person against the authoritative administrator records (active holder of authorise_frozen_debit as the JSON boolean true). Sync can only RECORD what already happened; it never authorises, consumes or debits.
-- TRUNCATE, DELETE and rewriting of the request and permitted-use tables are refused (CG056); the audit rows (admin_actions) are append-only by their own existing triggers.
-- ROLLBACK SAFETY (Day 90): the down file never restores service_role EXECUTE on the authorisation function (the Day 89 down did, which reopened the bypass). After any rollback, the function stays unreachable by every API role.
-- No person is assigned and no role is created by this file.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- the permitted uses: EMPTY, never seeded here
CREATE TABLE IF NOT EXISTS public.frozen_debit_permitted_uses (
  purpose                          text PRIMARY KEY CHECK (purpose ~ '^[a-z][a-z0-9_]{2,40}$'),
  description                      text NOT NULL CHECK (length(btrim(description)) >= 10),
  approval_reference               text NOT NULL CHECK (length(btrim(approval_reference)) >= 5),
  requires_transaction_owner_match boolean NOT NULL,
  requires_original_transaction    boolean NOT NULL,
  allowed_destination_account_types text[] NOT NULL CHECK (cardinality(allowed_destination_account_types) >= 1),
  enabled_at                       timestamptz NOT NULL DEFAULT now(),
  revoked_at                       timestamptz
);
ALTER TABLE public.frozen_debit_permitted_uses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.frozen_debit_permitted_uses FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.frozen_debit_permitted_uses TO service_role;

CREATE OR REPLACE FUNCTION public.guard_frozen_debit_permitted_use_rows() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $fn$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN RAISE EXCEPTION 'frozen-debit permitted uses are never deleted: revoke by setting revoked_at' USING ERRCODE = 'CG056'; END IF;
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR (NEW.purpose, NEW.description, NEW.approval_reference, NEW.requires_transaction_owner_match, NEW.requires_original_transaction, NEW.allowed_destination_account_types, NEW.enabled_at) IS DISTINCT FROM
     (OLD.purpose, OLD.description, OLD.approval_reference, OLD.requires_transaction_owner_match, OLD.requires_original_transaction, OLD.allowed_destination_account_types, OLD.enabled_at) THEN
    RAISE EXCEPTION 'a frozen-debit permitted use can only be revoked, once' USING ERRCODE = 'CG056';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_frozen_debit_permitted_use_rows() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_frozen_debit_permitted_uses_guard ON public.frozen_debit_permitted_uses;
CREATE TRIGGER trg_frozen_debit_permitted_uses_guard BEFORE UPDATE OR DELETE ON public.frozen_debit_permitted_uses FOR EACH ROW EXECUTE FUNCTION public.guard_frozen_debit_permitted_use_rows();
DROP TRIGGER IF EXISTS trg_frozen_debit_permitted_uses_no_truncate ON public.frozen_debit_permitted_uses;
CREATE TRIGGER trg_frozen_debit_permitted_uses_no_truncate BEFORE TRUNCATE ON public.frozen_debit_permitted_uses FOR EACH STATEMENT EXECUTE FUNCTION public.guard_frozen_debit_permitted_use_rows();

CREATE TABLE IF NOT EXISTS public.frozen_debit_requests (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                  uuid NOT NULL,
  transaction_id          uuid NOT NULL REFERENCES public.transactions(id),
  original_transaction_id uuid REFERENCES public.transactions(id),
  account_id              uuid NOT NULL REFERENCES public.accounts(id),
  account_owner_id        uuid NOT NULL,
  destination_account_id  uuid NOT NULL REFERENCES public.accounts(id),
  purpose                 text NOT NULL REFERENCES public.frozen_debit_permitted_uses(purpose),
  max_amount              bigint NOT NULL CHECK (max_amount > 0),
  requester_id            uuid NOT NULL,
  reason                  text NOT NULL CHECK (length(btrim(reason)) >= 10),
  evidence_reference      text NOT NULL CHECK (length(btrim(evidence_reference)) >= 3),
  valid_minutes           integer NOT NULL CHECK (valid_minutes BETWEEN 1 AND 1440),
  status                  text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'authorised', 'rejected', 'cancelled', 'expired', 'consumed')),
  request_expires_at      timestamptz NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  approver_id             uuid,
  decision_note           text,
  decided_at              timestamptz,
  override_id             uuid REFERENCES public.account_restriction_overrides(id),
  consumed_at             timestamptz,
  consumed_entry_id       uuid,
  CONSTRAINT frozen_debit_requests_two_people CHECK (approver_id IS NULL OR approver_id <> requester_id),
  CONSTRAINT frozen_debit_requests_destination_differs CHECK (destination_account_id <> account_id),
  CONSTRAINT frozen_debit_requests_decided_has_approver CHECK (status NOT IN ('authorised', 'rejected', 'consumed') OR (approver_id IS NOT NULL AND decided_at IS NOT NULL)),
  CONSTRAINT frozen_debit_requests_authorised_has_override CHECK (status NOT IN ('authorised', 'consumed') OR override_id IS NOT NULL),
  CONSTRAINT frozen_debit_requests_consumed_pair CHECK ((status = 'consumed') = (consumed_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_frozen_debit_requests_one_active ON public.frozen_debit_requests (transaction_id, account_id) WHERE status IN ('requested', 'authorised');
ALTER TABLE public.frozen_debit_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.frozen_debit_requests FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.frozen_debit_requests TO service_role;

CREATE OR REPLACE FUNCTION public.guard_frozen_debit_request_rows() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $fn$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN RAISE EXCEPTION 'frozen-debit requests are never deleted' USING ERRCODE = 'CG056'; END IF;
  IF (NEW.id, NEW.org_id, NEW.transaction_id, NEW.original_transaction_id, NEW.account_id, NEW.account_owner_id, NEW.destination_account_id, NEW.purpose, NEW.max_amount, NEW.requester_id, NEW.reason, NEW.evidence_reference, NEW.valid_minutes, NEW.request_expires_at, NEW.created_at) IS DISTINCT FROM
     (OLD.id, OLD.org_id, OLD.transaction_id, OLD.original_transaction_id, OLD.account_id, OLD.account_owner_id, OLD.destination_account_id, OLD.purpose, OLD.max_amount, OLD.requester_id, OLD.reason, OLD.evidence_reference, OLD.valid_minutes, OLD.request_expires_at, OLD.created_at) THEN
    RAISE EXCEPTION 'the binding of a frozen-debit request is immutable' USING ERRCODE = 'CG056';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT ((OLD.status = 'requested' AND NEW.status IN ('authorised', 'rejected', 'cancelled', 'expired')) OR (OLD.status = 'authorised' AND NEW.status IN ('consumed', 'expired'))) THEN
    RAISE EXCEPTION 'a frozen-debit request cannot move from % to %', OLD.status, NEW.status USING ERRCODE = 'CG056';
  END IF;
  IF OLD.status <> 'requested' AND (NEW.approver_id IS DISTINCT FROM OLD.approver_id OR NEW.decision_note IS DISTINCT FROM OLD.decision_note OR NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.override_id IS DISTINCT FROM OLD.override_id) THEN
    RAISE EXCEPTION 'a decided frozen-debit request keeps its decision' USING ERRCODE = 'CG056';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_frozen_debit_request_rows() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_frozen_debit_requests_guard ON public.frozen_debit_requests;
CREATE TRIGGER trg_frozen_debit_requests_guard BEFORE UPDATE OR DELETE ON public.frozen_debit_requests FOR EACH ROW EXECUTE FUNCTION public.guard_frozen_debit_request_rows();
DROP TRIGGER IF EXISTS trg_frozen_debit_requests_no_truncate ON public.frozen_debit_requests;
CREATE TRIGGER trg_frozen_debit_requests_no_truncate BEFORE TRUNCATE ON public.frozen_debit_requests FOR EACH STATEMENT EXECUTE FUNCTION public.guard_frozen_debit_request_rows();

-- internal: one audit row, in the caller's transaction
CREATE OR REPLACE FUNCTION public._frozen_debit_audit(p_actor uuid, p_action text, p_req public.frozen_debit_requests, p_before text, p_note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
BEGIN
  INSERT INTO public.admin_actions (org_id, actor_id, action_type, target_entity_type, target_entity_id, before_state, after_state, reason, metadata)
  VALUES (p_req.org_id, p_actor, p_action, 'frozen_debit_request', p_req.id, jsonb_build_object('status', p_before), jsonb_build_object('status', p_req.status),
          coalesce(p_note, p_req.reason),
          jsonb_build_object('transaction_id', p_req.transaction_id, 'original_transaction_id', p_req.original_transaction_id, 'account_id', p_req.account_id, 'account_owner_id', p_req.account_owner_id, 'destination_account_id', p_req.destination_account_id, 'purpose', p_req.purpose,
                             'max_amount', p_req.max_amount, 'requester_id', p_req.requester_id, 'approver_id', p_req.approver_id, 'override_id', p_req.override_id, 'evidence_reference', p_req.evidence_reference));
END $fn$;
REVOKE ALL ON FUNCTION public._frozen_debit_audit(uuid, text, public.frozen_debit_requests, text, text) FROM PUBLIC, anon, authenticated, service_role;

-- internal: the person is an ACTIVE holder (no head-count rule): used by cancel, sync and the expiry record
CREATE OR REPLACE FUNCTION public._frozen_debit_require_active_holder(p_user uuid, p_what text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
BEGIN
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.frozen_debit_holders() h WHERE h.user_id = p_user) THEN RAISE EXCEPTION 'the % is not an active holder of authorise_frozen_debit', p_what USING ERRCODE = 'CG055'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION public._frozen_debit_require_active_holder(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- internal: an active holder AND at least two distinct active holders exist (creating and deciding)
CREATE OR REPLACE FUNCTION public._frozen_debit_require_holder(p_user uuid, p_what text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
BEGIN
  IF (SELECT count(DISTINCT user_id) FROM public.frozen_debit_holders()) < 2 THEN RAISE EXCEPTION 'fewer than two active holders of authorise_frozen_debit exist: frozen-debit authorisation is unavailable' USING ERRCODE = 'CG054'; END IF;
  PERFORM public._frozen_debit_require_active_holder(p_user, p_what);
END $fn$;
REVOKE ALL ON FUNCTION public._frozen_debit_require_holder(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- internal: THE DATABASE-LEVEL A5 BOUNDARY. Returns the rule of an enabled (not revoked) permitted use, or refuses CG057. With the table empty this refuses always.
CREATE OR REPLACE FUNCTION public._frozen_debit_permitted_use(p_purpose text) RETURNS public.frozen_debit_permitted_uses LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE pu public.frozen_debit_permitted_uses;
BEGIN
  SELECT * INTO pu FROM public.frozen_debit_permitted_uses WHERE purpose = p_purpose AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'no enabled permitted use "%" exists: what a frozen-account debit may be used for has not been approved (A5)', coalesce(p_purpose, '') USING ERRCODE = 'CG057'; END IF;
  RETURN pu;
END $fn$;
REVOKE ALL ON FUNCTION public._frozen_debit_permitted_use(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.frozen_debit_request_create(p_requester uuid, p_transaction_id uuid, p_account_id uuid, p_max_amount numeric, p_reason text, p_evidence text, p_purpose text, p_destination_account_id uuid, p_valid_minutes integer DEFAULT 60, p_original_transaction_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE v_org uuid; v_type text; v_status text; v_owner uuid; v_owner_type text; v_tx_status text; v_tx_total numeric; v_tx_init uuid; v_dtype text; v_dstatus text; v_orig_init uuid; v_orig_found boolean; v_id uuid; pu public.frozen_debit_permitted_uses; r public.frozen_debit_requests;
BEGIN
  PERFORM public._frozen_debit_require_holder(p_requester, 'requester');
  pu := public._frozen_debit_permitted_use(p_purpose);
  PERFORM public.assert_whole_naira(p_max_amount, 'max_amount');
  IF p_valid_minutes IS NULL OR p_valid_minutes < 1 OR p_valid_minutes > 1440 THEN RAISE EXCEPTION 'validity must be 1 to 1440 minutes' USING ERRCODE = '22023'; END IF;
  SELECT account_type::text, account_status::text, owner_id, owner_type::text INTO v_type, v_status, v_owner, v_owner_type FROM public.accounts WHERE id = p_account_id;
  IF v_type IS NULL THEN RAISE EXCEPTION 'account not found' USING ERRCODE = '22023'; END IF;
  IF v_type <> 'user_main' OR v_owner IS NULL OR v_owner_type <> 'user' THEN RAISE EXCEPTION 'only a customer wallet (user_main) with a customer owner can be authorised' USING ERRCODE = '22023'; END IF;
  IF v_status = 'active' THEN RAISE EXCEPTION 'the account is active: no authorisation is needed' USING ERRCODE = '22023'; END IF;
  SELECT status::text, total_amount, initiated_by INTO v_tx_status, v_tx_total, v_tx_init FROM public.transactions WHERE id = p_transaction_id;
  IF v_tx_status IS NULL OR v_tx_status NOT IN ('pending', 'processing') THEN RAISE EXCEPTION 'the transaction must exist and be pending or processing' USING ERRCODE = '22023'; END IF;
  IF p_max_amount > v_tx_total THEN RAISE EXCEPTION 'the authorised amount may not exceed the transaction amount' USING ERRCODE = '22023'; END IF;
  IF pu.requires_transaction_owner_match AND v_tx_init IS DISTINCT FROM v_owner THEN RAISE EXCEPTION 'this purpose requires the transaction to belong to the account owner' USING ERRCODE = '22023'; END IF;
  IF p_original_transaction_id IS NULL AND pu.requires_original_transaction THEN RAISE EXCEPTION 'this purpose requires the original transaction to be named' USING ERRCODE = '22023'; END IF;
  IF p_original_transaction_id IS NOT NULL THEN
    SELECT true, initiated_by INTO v_orig_found, v_orig_init FROM public.transactions WHERE id = p_original_transaction_id;
    IF v_orig_found IS NOT TRUE THEN RAISE EXCEPTION 'the original transaction does not exist' USING ERRCODE = '22023'; END IF;
    IF pu.requires_transaction_owner_match AND v_orig_init IS DISTINCT FROM v_owner THEN RAISE EXCEPTION 'this purpose requires the original transaction to belong to the account owner' USING ERRCODE = '22023'; END IF;
  END IF;
  IF p_destination_account_id IS NULL OR p_destination_account_id = p_account_id THEN RAISE EXCEPTION 'a destination account different from the restricted account is required' USING ERRCODE = '22023'; END IF;
  SELECT account_type::text, account_status::text INTO v_dtype, v_dstatus FROM public.accounts WHERE id = p_destination_account_id;
  IF v_dtype IS NULL OR v_dstatus <> 'active' OR NOT (v_dtype = ANY (pu.allowed_destination_account_types)) THEN RAISE EXCEPTION 'the destination must be an active account of a type this purpose allows' USING ERRCODE = '22023'; END IF;
  SELECT org_id INTO v_org FROM public.admin_users WHERE user_id = p_requester AND is_active ORDER BY id LIMIT 1;
  INSERT INTO public.frozen_debit_requests (org_id, transaction_id, original_transaction_id, account_id, account_owner_id, destination_account_id, purpose, max_amount, requester_id, reason, evidence_reference, valid_minutes, request_expires_at)
  VALUES (v_org, p_transaction_id, p_original_transaction_id, p_account_id, v_owner, p_destination_account_id, pu.purpose, p_max_amount, p_requester, p_reason, p_evidence, p_valid_minutes, now() + interval '24 hours') RETURNING * INTO r;
  PERFORM public._frozen_debit_audit(p_requester, 'frozen_debit_requested', r, 'none', NULL);
  RETURN r.id;
END $fn$;

CREATE OR REPLACE FUNCTION public.frozen_debit_request_decide(p_request_id uuid, p_approver uuid, p_decision text, p_note text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE r public.frozen_debit_requests; v_before text; v_ov uuid; v_dstatus text; v_owner uuid;
BEGIN
  IF p_decision NOT IN ('approve', 'reject') THEN RAISE EXCEPTION 'decision must be approve or reject' USING ERRCODE = '22023'; END IF;
  PERFORM public._frozen_debit_require_active_holder(p_approver, 'approver');          -- the actor is verified BEFORE anything, including the expiry record, is written
  SELECT * INTO r FROM public.frozen_debit_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request not found' USING ERRCODE = '22023'; END IF;
  v_before := r.status;
  IF r.status <> 'requested' THEN RAISE EXCEPTION 'this request is already %', r.status USING ERRCODE = 'CG056'; END IF;
  IF r.request_expires_at <= now() THEN
    UPDATE public.frozen_debit_requests SET status = 'expired' WHERE id = r.id RETURNING * INTO r;
    PERFORM public._frozen_debit_audit(p_approver, 'frozen_debit_expired', r, v_before, 'request window passed before a decision');
    RETURN 'expired';
  END IF;
  PERFORM public._frozen_debit_require_holder(p_approver, 'approver');
  IF p_approver = r.requester_id THEN RAISE EXCEPTION 'the requester and the approver must be different people' USING ERRCODE = '22023'; END IF;
  IF p_note IS NULL OR length(btrim(p_note)) < 5 THEN RAISE EXCEPTION 'a decision note of at least 5 characters is required' USING ERRCODE = '22023'; END IF;
  IF p_decision = 'reject' THEN
    UPDATE public.frozen_debit_requests SET status = 'rejected', approver_id = p_approver, decision_note = p_note, decided_at = now() WHERE id = r.id RETURNING * INTO r;
    PERFORM public._frozen_debit_audit(p_approver, 'frozen_debit_rejected', r, v_before, p_note);
    RETURN 'rejected';
  END IF;
  -- approve: THE GATE. Without an enabled permitted use for the request's purpose no authorisation is created (CG057); a use revoked after the request also refuses.
  PERFORM public._frozen_debit_permitted_use(r.purpose);
  SELECT owner_id INTO v_owner FROM public.accounts WHERE id = r.account_id;
  IF v_owner IS DISTINCT FROM r.account_owner_id THEN RAISE EXCEPTION 'the account owner changed since the request: approval refused' USING ERRCODE = '22023'; END IF;
  SELECT account_status::text INTO v_dstatus FROM public.accounts WHERE id = r.destination_account_id;
  IF v_dstatus IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'the destination account is no longer active: approval refused' USING ERRCODE = '22023'; END IF;
  v_ov := public.authorise_restricted_account_debit(r.transaction_id, r.account_id, r.max_amount, r.requester_id, p_approver, r.reason, r.evidence_reference, r.valid_minutes);
  UPDATE public.frozen_debit_requests SET status = 'authorised', approver_id = p_approver, decision_note = p_note, decided_at = now(), override_id = v_ov WHERE id = r.id RETURNING * INTO r;
  PERFORM public._frozen_debit_audit(p_approver, 'frozen_debit_authorised', r, v_before, p_note);
  RETURN 'authorised';
END $fn$;

CREATE OR REPLACE FUNCTION public.frozen_debit_request_cancel(p_request_id uuid, p_actor uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE r public.frozen_debit_requests; v_before text;
BEGIN
  PERFORM public._frozen_debit_require_active_holder(p_actor, 'actor');
  SELECT * INTO r FROM public.frozen_debit_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request not found' USING ERRCODE = '22023'; END IF;
  IF r.requester_id <> p_actor THEN RAISE EXCEPTION 'only the requester can cancel a request' USING ERRCODE = 'CG055'; END IF;
  v_before := r.status;
  IF r.status <> 'requested' THEN RAISE EXCEPTION 'this request is already %', r.status USING ERRCODE = 'CG056'; END IF;
  UPDATE public.frozen_debit_requests SET status = 'cancelled' WHERE id = r.id RETURNING * INTO r;
  PERFORM public._frozen_debit_audit(p_actor, 'frozen_debit_cancelled', r, v_before, 'cancelled by the requester');
  RETURN 'cancelled';
END $fn$;

-- Idempotent reconciliation of one request with what actually happened: records consumption (the ledger trigger consumed the authorisation) and expiry. It NEVER authorises, consumes or debits: it only copies facts that already exist. Safe to repeat and to run concurrently.
CREATE OR REPLACE FUNCTION public.frozen_debit_request_sync(p_request_id uuid, p_actor uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE r public.frozen_debit_requests; v_before text; o public.account_restriction_overrides;
BEGIN
  PERFORM public._frozen_debit_require_active_holder(p_actor, 'actor');
  SELECT * INTO r FROM public.frozen_debit_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request not found' USING ERRCODE = '22023'; END IF;
  v_before := r.status;
  IF r.status = 'requested' AND r.request_expires_at <= now() THEN
    UPDATE public.frozen_debit_requests SET status = 'expired' WHERE id = r.id RETURNING * INTO r; PERFORM public._frozen_debit_audit(p_actor, 'frozen_debit_expired', r, v_before, 'request window passed');
  ELSIF r.status = 'authorised' THEN
    SELECT * INTO o FROM public.account_restriction_overrides WHERE id = r.override_id;
    IF o.consumed_at IS NOT NULL THEN
      UPDATE public.frozen_debit_requests SET status = 'consumed', consumed_at = o.consumed_at, consumed_entry_id = o.consumed_entry_id WHERE id = r.id RETURNING * INTO r; PERFORM public._frozen_debit_audit(p_actor, 'frozen_debit_consumed', r, v_before, 'authorisation consumed by a ledger debit');
    ELSIF o.expires_at <= now() THEN
      UPDATE public.frozen_debit_requests SET status = 'expired' WHERE id = r.id RETURNING * INTO r; PERFORM public._frozen_debit_audit(p_actor, 'frozen_debit_expired', r, v_before, 'authorisation window passed unused');
    END IF;
  END IF;
  RETURN r.status;
END $fn$;

REVOKE ALL ON FUNCTION public.frozen_debit_request_create(uuid, uuid, uuid, numeric, text, text, text, uuid, integer, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.frozen_debit_request_decide(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.frozen_debit_request_cancel(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.frozen_debit_request_sync(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.frozen_debit_request_create(uuid, uuid, uuid, numeric, text, text, text, uuid, integer, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.frozen_debit_request_decide(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.frozen_debit_request_cancel(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.frozen_debit_request_sync(uuid, uuid) TO service_role;

-- THE A5 BOUNDARY, part 2: a service-role caller can no longer create an authorisation directly (the function body is unchanged; the definer functions above, owned by postgres, still call it).
REVOKE ALL ON FUNCTION public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer) FROM PUBLIC, anon, authenticated, service_role;

-- SELF-CHECK (Day 90): the migration aborts as a whole if the boundary is not exactly as designed: no API role may execute the authorisation function, and the permitted-use table must be empty (nothing here, or anywhere, enables a use).
DO $chk$ BEGIN
  IF has_function_privilege('service_role', 'public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer)', 'EXECUTE') OR has_function_privilege('anon', 'public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer)', 'EXECUTE') OR has_function_privilege('public', 'public.authorise_restricted_account_debit(uuid, uuid, numeric, uuid, uuid, text, text, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'A5 boundary self-check failed: an API role can still execute authorise_restricted_account_debit' USING ERRCODE = 'CG057';
  END IF;
  IF (SELECT count(*) FROM public.frozen_debit_permitted_uses) <> 0 THEN RAISE EXCEPTION 'A5 boundary self-check failed: a permitted use exists at installation' USING ERRCODE = 'CG057'; END IF;
END $chk$;

NOTIFY pgrst, 'reload schema';      -- delivered at COMMIT: the API schema cache learns the new functions
COMMIT;
