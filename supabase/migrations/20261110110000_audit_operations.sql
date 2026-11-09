-- Audit foundation, operations layer (founder decisions D-AUD-01..07, stages 2, 3, 6 and 7). ADDITIVE; no money table is touched. See docs/launch/AUDIT_AND_EVIDENCE_FOUNDATION.md.
--   1. audit_logs.actor_type also accepts 'webhook' (provider callbacks are attributed to the webhook, never to a person).
--   2. audit_discrepancies: payment attempts that never got an outcome, and unknown provider outcomes that stayed unresolved. One row per underlying audit record (UNIQUE), so the same unresolved attempt
--      never raises a second alert. An ABSENT outcome is recorded as exactly that (it is not proof the payment failed); the row carries the linked transaction's actual status as a snapshot.
--   3. detect_audit_discrepancies(): the detector (a plain query over audit_logs and transactions). It separates in-flight attempts (younger than the grace period: counted, not recorded) from overdue ones,
--      and unknown provider outcomes from missing ones; it closes a finding itself if the outcome turns up late.
--   4. provider_interactions: append-only evidence of every provider call (reference, timestamps, status, timeout / retry information, confirmed-or-unknown outcome, REDACTED request and response). Mock-mode
--      calls are stored with mode='mock' and are never evidence of a live provider.
--   5. financial_trace() now also returns the provider interactions and the discrepancy findings for the transaction.
--   6. audit_health_report(): one read-only report for operators: recorded failures, attempts without outcomes, unresolved unknown outcomes, repeated failures, money with NO audit record (an unrecorded failure) and
--      trace-service failures.
-- ROLLBACK: supabase/proposed/20261110110000_audit_operations.down.sql
BEGIN;

ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_actor_type_check;
ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_actor_type_check CHECK (actor_type IS NULL OR actor_type IN ('customer', 'staff', 'system', 'scheduler', 'provider', 'webhook'));

-- ── pairing: does this attempt have its outcome record? ─────────────────────────────────────────────────────────────────────────────────────────────
-- Both records of one attempt carry the same metadata.attempt_ref (a fresh uuid per attempt). Older rows without one fall back to the request id (a customer request has exactly one attempt).
CREATE OR REPLACE FUNCTION public.audit_attempt_has_outcome(p_attempt_action text, p_request_id text, p_attempt_ref text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.audit_logs o
     WHERE o.action = CASE p_attempt_action WHEN 'payment_attempted' THEN 'payment_outcome' ELSE 'system_payment_outcome' END
       AND ((p_attempt_ref IS NOT NULL AND o.metadata->>'attempt_ref' = p_attempt_ref) OR (p_attempt_ref IS NULL AND p_request_id IS NOT NULL AND o.request_id = p_request_id))
  );
$$;

-- ── discrepancies ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.audit_discrepancies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind               text NOT NULL CHECK (kind IN ('attempt_without_outcome', 'unknown_outcome_unresolved')),
  source_audit_id    uuid NOT NULL,                                   -- the attempt record (or the unknown outcome record) this finding rests on
  attempt_action     text,
  request_id         text,
  correlation_id     uuid,
  subject_user_id    uuid,
  transaction_id     uuid,
  transaction_status text,                                            -- snapshot of the linked transaction when last seen (NULL = no transaction found)
  attempted_at       timestamptz NOT NULL,
  first_detected_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at       timestamptz NOT NULL DEFAULT now(),
  detection_count    integer NOT NULL DEFAULT 1,
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'resolved')),
  investigator_id    uuid,
  resolution         text CHECK (resolution IS NULL OR resolution IN ('outcome_confirmed_success', 'outcome_confirmed_failed', 'reversal_confirmed', 'no_money_moved', 'escalated_to_provider', 'duplicate', 'outcome_recorded_late', 'other')),
  resolution_note    text,
  resolved_by        uuid,
  resolved_at        timestamptz,
  UNIQUE (source_audit_id, kind),
  CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS audit_discrepancies_open_idx ON public.audit_discrepancies (status, kind, attempted_at) WHERE status <> 'resolved';
CREATE INDEX IF NOT EXISTS audit_discrepancies_tx_idx   ON public.audit_discrepancies (transaction_id) WHERE transaction_id IS NOT NULL;
ALTER TABLE public.audit_discrepancies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_discrepancies FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.detect_audit_discrepancies(p_grace interval DEFAULT interval '15 minutes', p_unknown_grace interval DEFAULT interval '2 hours')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE new_missing uuid[]; new_unknown uuid[]; in_flight integer; closed integer;
BEGIN
  -- attempts older than the grace period with no outcome record (customer attempts pair by request id, system attempts by their attempt_ref)
  WITH missing AS (
    SELECT a.id, a.action, a.request_id, a.correlation_id, a.user_id, a.created_at, tx.id AS tx_id, tx.status::text AS tx_status
      FROM public.audit_logs a
      LEFT JOIN public.transactions tx ON tx.idempotency_key = a.user_id::text || ':' || (a.metadata->'request'->>'idempotencyKey')
     WHERE a.action IN ('payment_attempted', 'system_payment_attempted') AND a.created_at < now() - p_grace AND a.created_at > now() - interval '30 days'
       AND NOT public.audit_attempt_has_outcome(a.action, a.request_id, a.metadata->>'attempt_ref')
  ), ins AS (
    INSERT INTO public.audit_discrepancies AS d (kind, source_audit_id, attempt_action, request_id, correlation_id, subject_user_id, transaction_id, transaction_status, attempted_at)
    SELECT 'attempt_without_outcome', m.id, m.action, m.request_id, m.correlation_id, m.user_id, m.tx_id, m.tx_status, m.created_at FROM missing m
    ON CONFLICT (source_audit_id, kind) DO UPDATE SET last_seen_at = now(), detection_count = d.detection_count + 1, transaction_id = COALESCE(EXCLUDED.transaction_id, d.transaction_id), transaction_status = EXCLUDED.transaction_status
      WHERE d.status <> 'resolved'
    RETURNING d.id, (xmax = 0) AS inserted
  ) SELECT COALESCE(array_agg(id) FILTER (WHERE inserted), ARRAY[]::uuid[]) INTO new_missing FROM ins;

  -- outcomes that said "unknown" or "pending" long ago whose transaction is STILL pending: an uncertain financial outcome nobody has settled
  WITH unk AS (
    SELECT o.id, o.action, o.request_id, o.correlation_id, o.user_id, o.created_at, tx.id AS tx_id, tx.status::text AS tx_status
      FROM public.audit_logs o JOIN public.transactions tx ON tx.id = o.transaction_id
     WHERE o.action IN ('payment_outcome', 'system_payment_outcome') AND o.outcome IN ('unknown', 'pending') AND o.created_at < now() - p_unknown_grace AND o.created_at > now() - interval '30 days' AND tx.status = 'pending'
  ), ins AS (
    INSERT INTO public.audit_discrepancies AS d (kind, source_audit_id, attempt_action, request_id, correlation_id, subject_user_id, transaction_id, transaction_status, attempted_at)
    SELECT 'unknown_outcome_unresolved', u.id, u.action, u.request_id, u.correlation_id, u.user_id, u.tx_id, u.tx_status, u.created_at FROM unk u
    ON CONFLICT (source_audit_id, kind) DO UPDATE SET last_seen_at = now(), detection_count = d.detection_count + 1, transaction_status = EXCLUDED.transaction_status WHERE d.status <> 'resolved'
    RETURNING d.id, (xmax = 0) AS inserted
  ) SELECT COALESCE(array_agg(id) FILTER (WHERE inserted), ARRAY[]::uuid[]) INTO new_unknown FROM ins;

  -- late outcome: the missing record appeared after all (or the unknown transaction was settled): close the finding, and say so in the audit trail
  WITH c AS (
    UPDATE public.audit_discrepancies d SET status = 'resolved', resolution = 'outcome_recorded_late', resolved_at = now(), resolution_note = 'closed automatically: the outcome was recorded after the finding'
     WHERE d.status <> 'resolved' AND (
       (d.kind = 'attempt_without_outcome' AND EXISTS (SELECT 1 FROM public.audit_logs a WHERE a.id = d.source_audit_id AND public.audit_attempt_has_outcome(a.action, a.request_id, a.metadata->>'attempt_ref')))
    OR (d.kind = 'unknown_outcome_unresolved' AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.id = d.transaction_id AND t.status = 'pending')))
    RETURNING d.id, d.transaction_id
  ), logged AS (
    INSERT INTO public.audit_logs (action, outcome, actor_type, source, entity_type, entity_id, transaction_id, reason, metadata)
    SELECT 'audit_discrepancy_auto_resolved', 'succeeded', 'system', 'system', 'audit_discrepancy', c.id, c.transaction_id, 'outcome_recorded_late', '{}'::jsonb FROM c RETURNING 1
  ) SELECT count(*) INTO closed FROM logged;

  SELECT count(*) INTO in_flight FROM public.audit_logs a
   WHERE a.action IN ('payment_attempted', 'system_payment_attempted') AND a.created_at >= now() - p_grace
     AND NOT public.audit_attempt_has_outcome(a.action, a.request_id, a.metadata->>'attempt_ref');

  RETURN jsonb_build_object('new_attempts_without_outcome', to_jsonb(new_missing), 'new_unknown_outcomes', to_jsonb(new_unknown), 'in_flight_not_recorded', in_flight, 'closed_late', closed);
END;
$$;
REVOKE ALL ON FUNCTION public.audit_attempt_has_outcome(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_attempt_has_outcome(text, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.detect_audit_discrepancies(interval, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.detect_audit_discrepancies(interval, interval) TO service_role;

-- ── provider evidence ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.provider_interactions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider           text NOT NULL,
  operation          text NOT NULL,
  mode               text NOT NULL CHECK (mode IN ('mock', 'live')),
  correlation_id     uuid,
  request_id         text,
  transaction_id     uuid,
  request_reference  text,                       -- OUR reference sent to the provider
  response_reference text,                       -- the provider's own reference in its answer
  requested_at       timestamptz NOT NULL,
  responded_at       timestamptz,
  latency_ms         integer,
  provider_status    text,                       -- exactly what the provider said (success / pending / failed / error)
  timed_out          boolean NOT NULL DEFAULT false,
  attempt_number     integer NOT NULL DEFAULT 1,
  outcome            text NOT NULL CHECK (outcome IN ('confirmed_success', 'confirmed_failure', 'unknown')),
  request_evidence   jsonb,                      -- allow-listed and redacted: never a credential, never a full account or phone number
  response_evidence  jsonb,
  error_message      text,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS provider_interactions_tx_idx   ON public.provider_interactions (transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS provider_interactions_corr_idx ON public.provider_interactions (correlation_id) WHERE correlation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS provider_interactions_ref_idx  ON public.provider_interactions (request_reference, operation) WHERE request_reference IS NOT NULL;
ALTER TABLE public.provider_interactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_interactions FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_provider_interactions_append_only ON public.provider_interactions;
CREATE TRIGGER trg_provider_interactions_append_only BEFORE UPDATE OR DELETE ON public.provider_interactions FOR EACH ROW EXECUTE FUNCTION public.audit_block_mutation();
DROP TRIGGER IF EXISTS trg_provider_interactions_no_truncate ON public.provider_interactions;
CREATE TRIGGER trg_provider_interactions_no_truncate BEFORE TRUNCATE ON public.provider_interactions FOR EACH STATEMENT EXECUTE FUNCTION public.audit_block_mutation();

-- ── trace: now includes provider interactions and discrepancy findings ──────────────────────────────────────────────────────────────────────────────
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
  SELECT COALESCE(array_agg(DISTINCT c), ARRAY[]::uuid[]) INTO corr FROM (
    SELECT correlation_id AS c FROM public.audit_logs WHERE transaction_id = p_transaction_id AND correlation_id IS NOT NULL
    UNION SELECT correlation_id FROM public.events WHERE transaction_id = p_transaction_id AND correlation_id IS NOT NULL
  ) x;
  result := jsonb_build_object(
    'found', true,
    'transaction', to_jsonb(t),
    'attempts', COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at) FROM public.transaction_attempts a WHERE a.transaction_id = p_transaction_id), '[]'::jsonb),
    'provider_references', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'provider', p.provider, 'provider_reference', p.provider_reference, 'status', p.status, 'created_at', p.created_at, 'response_recorded', p.response_payload IS NOT NULL) ORDER BY p.created_at) FROM public.payment_references p WHERE p.transaction_id = p_transaction_id), '[]'::jsonb),
    'provider_interactions', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'provider', i.provider, 'operation', i.operation, 'mode', i.mode, 'request_reference', i.request_reference, 'response_reference', i.response_reference, 'requested_at', i.requested_at, 'responded_at', i.responded_at, 'latency_ms', i.latency_ms, 'provider_status', i.provider_status, 'timed_out', i.timed_out, 'attempt_number', i.attempt_number, 'outcome', i.outcome, 'correlation_id', i.correlation_id) ORDER BY i.requested_at, i.id)
                                 FROM public.provider_interactions i WHERE i.transaction_id = p_transaction_id OR (i.correlation_id = ANY(corr) AND i.transaction_id IS NULL)), '[]'::jsonb),
    'ledger_entries', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'account_id', l.account_id, 'entry_type', l.entry_type, 'amount', l.amount, 'balance_before', l.balance_before, 'balance_after', l.balance_after, 'reference_type', l.reference_type, 'created_at', l.created_at, 'entry_hash', l.entry_hash) ORDER BY l.created_at, l.id) FROM public.ledger_entries l WHERE l.transaction_id = p_transaction_id), '[]'::jsonb),
    'events', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'event_type', e.event_type, 'status', e.status, 'source', e.source, 'correlation_id', e.correlation_id, 'created_at', e.created_at, 'hash', e.hash) ORDER BY e.created_at) FROM public.events e WHERE e.transaction_id = p_transaction_id), '[]'::jsonb),
    'audit', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'outcome', a.outcome, 'actor_type', a.actor_type, 'actor_id', a.actor_id, 'user_id', a.user_id, 'reason', a.reason, 'correlation_id', a.correlation_id, 'request_id', a.request_id, 'source', a.source, 'metadata', a.metadata, 'created_at', a.created_at) ORDER BY a.created_at, a.id)
                         FROM public.audit_logs a WHERE a.transaction_id = p_transaction_id OR (a.entity_id = p_transaction_id) OR (a.correlation_id = ANY(corr) AND (a.transaction_id IS NULL OR a.transaction_id = p_transaction_id))), '[]'::jsonb),
    'authorisation', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', z.id, 'purpose', z.purpose, 'status', z.status, 'method', z.method, 'device_id', z.device_id, 'session_id', z.session_id, 'created_at', z.created_at, 'authorised_at', z.authorised_at, 'consumed_at', z.consumed_at)) FROM public.transaction_authorisations z WHERE t.idempotency_key IS NOT NULL AND z.user_id = t.initiated_by AND t.idempotency_key = z.user_id::text || ':' || z.idempotency_key), '[]'::jsonb),
    'operational_outcomes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'failure_reason', o.failure_reason, 'is_final', o.is_final, 'attempt_number', o.attempt_number, 'mfb_status', o.mfb_status, 'created_at', o.created_at)) FROM public.operational_outcomes o WHERE o.transaction_id = p_transaction_id), '[]'::jsonb),
    'reversals', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'reversed_by', r.reversed_by, 'reason', r.reason, 'created_at', r.created_at)) FROM public.transaction_reversals r WHERE r.transaction_id = p_transaction_id), '[]'::jsonb),
    'discrepancies', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'status', d.status, 'resolution', d.resolution, 'first_detected_at', d.first_detected_at, 'resolved_at', d.resolved_at)) FROM public.audit_discrepancies d WHERE d.transaction_id = p_transaction_id), '[]'::jsonb),
    'signals', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'signal_type', s.signal_type, 'severity', s.severity, 'created_at', s.created_at)) FROM public.risk_signals s WHERE s.metadata->'evidence_refs'->'transaction_ids' ? p_transaction_id::text), '[]'::jsonb)
  );
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.financial_trace(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.financial_trace(uuid) TO service_role;

-- ── operator health report ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.audit_health_report(p_hours integer DEFAULT 24)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE since timestamptz := now() - make_interval(hours => GREATEST(p_hours, 1)); audit_started timestamptz;
BEGIN
  SELECT min(created_at) INTO audit_started FROM public.audit_logs WHERE action = 'payment_attempted';
  RETURN jsonb_build_object(
    'window_hours', GREATEST(p_hours, 1),
    -- a RECORDED failure: the audit write failed and we kept a note of it
    'recorded_audit_write_failures', (SELECT count(*) FROM public.evidence_capture_failures WHERE source_table = 'audit_logs' AND failed_at >= since),
    -- an UNRECORDED failure: money moved but no audit record names it (a failure the failure record itself could not catch)
    'transactions_without_audit_record', (SELECT count(*) FROM public.transactions t
        WHERE audit_started IS NOT NULL AND t.created_at >= GREATEST(since, audit_started) AND t.created_at < now() - interval '15 minutes'
          AND t.transaction_type IN ('transfer', 'withdrawal', 'airtime', 'data', 'bill', 'contribution', 'deposit') AND t.initiated_by IS NOT NULL AND t.idempotency_key LIKE '%:%'
          AND NOT EXISTS (SELECT 1 FROM public.audit_logs a WHERE a.action = 'payment_attempted' AND a.user_id = t.initiated_by AND t.idempotency_key = a.user_id::text || ':' || (a.metadata->'request'->>'idempotencyKey'))),
    -- a MISSING outcome and an UNCERTAIN outcome
    'open_attempts_without_outcome', (SELECT count(*) FROM public.audit_discrepancies WHERE kind = 'attempt_without_outcome' AND status <> 'resolved'),
    'open_unknown_outcomes', (SELECT count(*) FROM public.audit_discrepancies WHERE kind = 'unknown_outcome_unresolved' AND status <> 'resolved'),
    'oldest_open_discrepancy_minutes', (SELECT floor(extract(epoch FROM (now() - min(attempted_at))) / 60) FROM public.audit_discrepancies WHERE status <> 'resolved'),
    'in_flight_attempts', (SELECT count(*) FROM public.audit_logs a WHERE a.action IN ('payment_attempted', 'system_payment_attempted') AND a.created_at >= now() - interval '15 minutes'
        AND NOT public.audit_attempt_has_outcome(a.action, a.request_id, a.metadata->>'attempt_ref')),
    'unhandled_errors', (SELECT count(*) FROM public.audit_logs WHERE action = 'unhandled_error' AND created_at >= since),
    'trace_service_failures', (SELECT count(*) FROM public.audit_logs WHERE action = 'trace_service_failed' AND created_at >= since),
    'repeated_failures_by_kind', COALESCE((SELECT jsonb_object_agg(k, n) FROM (SELECT metadata->>'kind' AS k, count(*) AS n FROM public.audit_logs WHERE action IN ('payment_outcome', 'system_payment_outcome') AND outcome IN ('failed', 'unknown') AND created_at >= since GROUP BY 1 HAVING count(*) >= 5) f), '{}'::jsonb),
    'last_detector_run', (SELECT max(created_at) FROM public.audit_logs WHERE action = 'audit_outcome_check_run')
  );
END;
$$;
REVOKE ALL ON FUNCTION public.audit_health_report(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_health_report(integer) TO service_role;

COMMIT;
