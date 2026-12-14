-- Pre-production observability, auditability and financial evidence: the audit foundation. ADDITIVE and local-first (see docs/launch/AUDIT_AND_EVIDENCE_FOUNDATION.md).
--
-- 1. audit_logs gains the fields an auditor asks for (who acted, who it was about, what came of it, which request, which transaction, why, before/after). Existing rows and the 44 existing writers are
--    untouched: every new column is nullable and the old user_id keeps its meaning (the customer the action is ABOUT).
-- 2. audit_logs and admin_actions become APPEND-ONLY for every database role: no UPDATE, no DELETE, no TRUNCATE. A correction is a new row. (admin_actions was documented as immutable but nothing enforced it.)
-- 3. events (the hash-chained business event store) is protected: it can never be deleted from, and the only columns that may change after insert are status and processed_at (the notification worker
--    stamps them); every other column is frozen.
-- 4. financial_trace(transaction_id) answers "what happened to this money?" in one read-only call: the transaction, its attempts, provider references, ledger entries, events, audit records (including those
--    that share its request), the customer's payment authorisation, outcomes, reversals and any fraud/AML signal that cites it. It changes nothing.
-- Nothing here touches the ledger, balances, transactions, accounts or any money function. ROLLBACK: supabase/proposed/20261110100000_audit_foundation.down.sql
BEGIN;

ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS actor_type     text CHECK (actor_type IN ('customer', 'staff', 'system', 'scheduler', 'provider')),
  ADD COLUMN IF NOT EXISTS actor_id       uuid,
  ADD COLUMN IF NOT EXISTS outcome        text CHECK (outcome IN ('attempted', 'succeeded', 'failed', 'rejected', 'reversed', 'pending', 'unknown')),
  ADD COLUMN IF NOT EXISTS correlation_id uuid,
  ADD COLUMN IF NOT EXISTS request_id     text,
  ADD COLUMN IF NOT EXISTS source         text,
  ADD COLUMN IF NOT EXISTS transaction_id uuid,
  ADD COLUMN IF NOT EXISTS reason         text,
  ADD COLUMN IF NOT EXISTS before_state   jsonb,
  ADD COLUMN IF NOT EXISTS after_state    jsonb;

CREATE INDEX IF NOT EXISTS audit_logs_transaction_idx ON public.audit_logs (transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_logs_correlation_idx ON public.audit_logs (correlation_id) WHERE correlation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_logs_entity_idx      ON public.audit_logs (entity_type, entity_id) WHERE entity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_logs_subject_idx     ON public.audit_logs (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx       ON public.audit_logs (actor_id, created_at DESC) WHERE actor_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_logs_action_idx      ON public.audit_logs (action, created_at DESC);

-- ── append-only ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.audit_block_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'audit_append_only: % of %.% is not permitted (add a new record instead)', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE = 'AU001';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_append_only BEFORE UPDATE OR DELETE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.audit_block_mutation();
DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_no_truncate BEFORE TRUNCATE ON public.audit_logs FOR EACH STATEMENT EXECUTE FUNCTION public.audit_block_mutation();
DROP TRIGGER IF EXISTS trg_admin_actions_append_only ON public.admin_actions;
CREATE TRIGGER trg_admin_actions_append_only BEFORE UPDATE OR DELETE ON public.admin_actions FOR EACH ROW EXECUTE FUNCTION public.audit_block_mutation();
DROP TRIGGER IF EXISTS trg_admin_actions_no_truncate ON public.admin_actions;
CREATE TRIGGER trg_admin_actions_no_truncate BEFORE TRUNCATE ON public.admin_actions FOR EACH STATEMENT EXECUTE FUNCTION public.audit_block_mutation();

-- ── events: never deleted; only status and processed_at may change ─────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.events_protect()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'events_protected: DELETE of public.events is not permitted' USING ERRCODE = 'AU002';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'processed_at') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'processed_at') THEN
    RAISE EXCEPTION 'events_protected: only status and processed_at of public.events may change' USING ERRCODE = 'AU002';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_events_protect ON public.events;
CREATE TRIGGER trg_events_protect BEFORE UPDATE OR DELETE ON public.events FOR EACH ROW EXECUTE FUNCTION public.events_protect();
DROP TRIGGER IF EXISTS trg_events_no_truncate ON public.events;
CREATE TRIGGER trg_events_no_truncate BEFORE TRUNCATE ON public.events FOR EACH STATEMENT EXECUTE FUNCTION public.audit_block_mutation();

-- ── one-call financial trace (read only; service role only) ──────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.financial_trace(p_transaction_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  t public.transactions%ROWTYPE;
  corr uuid[];
  result jsonb;
BEGIN
  SELECT * INTO t FROM public.transactions WHERE id = p_transaction_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('found', false, 'transaction_id', p_transaction_id); END IF;

  -- every request/correlation id that touched this transaction (from its audit rows and events): used to pull in sibling records such as provider-call telemetry
  SELECT COALESCE(array_agg(DISTINCT c), ARRAY[]::uuid[]) INTO corr FROM (
    SELECT correlation_id AS c FROM public.audit_logs WHERE transaction_id = p_transaction_id AND correlation_id IS NOT NULL
    UNION SELECT correlation_id FROM public.events WHERE transaction_id = p_transaction_id AND correlation_id IS NOT NULL
  ) x;

  result := jsonb_build_object(
    'found', true,
    'transaction', to_jsonb(t),
    'attempts', COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at) FROM public.transaction_attempts a WHERE a.transaction_id = p_transaction_id), '[]'::jsonb),
    'provider_references', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'provider', p.provider, 'provider_reference', p.provider_reference, 'status', p.status, 'created_at', p.created_at, 'response_recorded', p.response_payload IS NOT NULL) ORDER BY p.created_at) FROM public.payment_references p WHERE p.transaction_id = p_transaction_id), '[]'::jsonb),
    'ledger_entries', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'account_id', l.account_id, 'entry_type', l.entry_type, 'amount', l.amount, 'balance_before', l.balance_before, 'balance_after', l.balance_after, 'reference_type', l.reference_type, 'created_at', l.created_at, 'entry_hash', l.entry_hash) ORDER BY l.created_at, l.id) FROM public.ledger_entries l WHERE l.transaction_id = p_transaction_id), '[]'::jsonb),
    'events', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'event_type', e.event_type, 'status', e.status, 'source', e.source, 'correlation_id', e.correlation_id, 'created_at', e.created_at, 'hash', e.hash) ORDER BY e.created_at) FROM public.events e WHERE e.transaction_id = p_transaction_id), '[]'::jsonb),
    'audit', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'outcome', a.outcome, 'actor_type', a.actor_type, 'actor_id', a.actor_id, 'user_id', a.user_id, 'reason', a.reason, 'correlation_id', a.correlation_id, 'request_id', a.request_id, 'source', a.source, 'metadata', a.metadata, 'created_at', a.created_at) ORDER BY a.created_at, a.id)
                         FROM public.audit_logs a WHERE a.transaction_id = p_transaction_id OR (a.entity_id = p_transaction_id) OR (a.correlation_id = ANY(corr) AND (a.transaction_id IS NULL OR a.transaction_id = p_transaction_id))), '[]'::jsonb),
    'authorisation', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', z.id, 'purpose', z.purpose, 'status', z.status, 'method', z.method, 'device_id', z.device_id, 'session_id', z.session_id, 'created_at', z.created_at, 'authorised_at', z.authorised_at, 'consumed_at', z.consumed_at)) FROM public.transaction_authorisations z WHERE t.idempotency_key IS NOT NULL AND z.user_id = t.initiated_by AND t.idempotency_key = z.user_id::text || ':' || z.idempotency_key), '[]'::jsonb),
    'operational_outcomes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'failure_reason', o.failure_reason, 'is_final', o.is_final, 'attempt_number', o.attempt_number, 'mfb_status', o.mfb_status, 'created_at', o.created_at)) FROM public.operational_outcomes o WHERE o.transaction_id = p_transaction_id), '[]'::jsonb),
    'reversals', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'reversed_by', r.reversed_by, 'reason', r.reason, 'created_at', r.created_at)) FROM public.transaction_reversals r WHERE r.transaction_id = p_transaction_id), '[]'::jsonb),
    'signals', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'signal_type', s.signal_type, 'severity', s.severity, 'created_at', s.created_at)) FROM public.risk_signals s WHERE s.metadata->'evidence_refs'->'transaction_ids' ? p_transaction_id::text), '[]'::jsonb)
  );
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.financial_trace(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.financial_trace(uuid) TO service_role;

COMMIT;
