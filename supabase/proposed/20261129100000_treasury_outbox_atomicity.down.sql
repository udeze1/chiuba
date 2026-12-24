-- ROLLBACK of 20261127100000_treasury_outbox_atomicity. Refuses while any intent is in a state the earlier schema does not know (claimed, blocked) or while reset history exists, so nothing is silently lost.
-- It restores the earlier treasury_event_gaps body (five types) and the earlier direct UPDATE grant. liquidity_events rows and outbox rows are never deleted.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $c$ BEGIN
  IF EXISTS (SELECT 1 FROM public.treasury_event_outbox WHERE status IN ('claimed', 'blocked')) THEN RAISE EXCEPTION 'resolve claimed or blocked treasury intents before rolling back' USING ERRCODE = 'CG066'; END IF;
  IF EXISTS (SELECT 1 FROM public.treasury_outbox_resets) THEN RAISE EXCEPTION 'treasury_outbox_resets holds audit history: archive it before rolling back' USING ERRCODE = 'CG066'; END IF;
END $c$;
DROP TRIGGER IF EXISTS trg_treasury_enqueue_intent ON public.transactions;
DROP FUNCTION IF EXISTS public.treasury_enqueue_intent();
DROP TRIGGER IF EXISTS trg_treasury_outbox_guard ON public.treasury_event_outbox;
DROP TRIGGER IF EXISTS trg_treasury_outbox_no_truncate ON public.treasury_event_outbox;
DROP FUNCTION IF EXISTS public.guard_treasury_outbox_transitions();
DROP FUNCTION IF EXISTS public.claim_treasury_intents(text, integer, integer, integer);
DROP FUNCTION IF EXISTS public.claim_treasury_intent(text, uuid, text, integer);
DROP FUNCTION IF EXISTS public.complete_treasury_intent(uuid, uuid, uuid, text);
DROP FUNCTION IF EXISTS public.block_treasury_intent(uuid, uuid, text, text, integer, uuid);
DROP FUNCTION IF EXISTS public.fail_treasury_intent(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.reset_failed_treasury_intent(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.treasury_outbox_health();
DROP FUNCTION IF EXISTS public.treasury_outbox_stuck(interval);
DROP INDEX IF EXISTS public.liquidity_events_once_per_reference;
DROP TABLE IF EXISTS public.treasury_outbox_resets;
ALTER TABLE public.treasury_event_outbox DROP CONSTRAINT IF EXISTS treasury_event_outbox_status_check, DROP CONSTRAINT IF EXISTS treasury_event_outbox_source_check, DROP CONSTRAINT IF EXISTS treasury_event_outbox_failure_class_check, DROP CONSTRAINT IF EXISTS treasury_event_outbox_mirror_state_check;
DROP INDEX IF EXISTS public.treasury_event_outbox_claimable;
ALTER TABLE public.treasury_event_outbox ADD CONSTRAINT treasury_event_outbox_status_check CHECK (status IN ('pending', 'done', 'failed'));
ALTER TABLE public.treasury_event_outbox DROP COLUMN IF EXISTS source, DROP COLUMN IF EXISTS claimed_by, DROP COLUMN IF EXISTS claim_token, DROP COLUMN IF EXISTS claimed_until, DROP COLUMN IF EXISTS failure_class, DROP COLUMN IF EXISTS mirror_state,
  DROP COLUMN IF EXISTS next_attempt_at, DROP COLUMN IF EXISTS blocked_since, DROP COLUMN IF EXISTS reset_count, DROP COLUMN IF EXISTS last_reset_by, DROP COLUMN IF EXISTS last_reset_reason;
GRANT UPDATE (status, attempts, last_error, event_id, processed_at) ON public.treasury_event_outbox TO service_role;
CREATE OR REPLACE FUNCTION public.treasury_event_gaps(p_since timestamptz DEFAULT now() - interval '30 days')
RETURNS TABLE (transaction_id uuid, transaction_type text, expected_event_type text, amount bigint, created_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
  SELECT t.id, t.transaction_type, m.ev, t.total_amount, t.created_at
  FROM public.transactions t
  JOIN (VALUES ('withdrawal', 'withdrawal_processed'), ('airtime', 'utility_payment_processed'), ('data', 'utility_payment_processed'), ('bill', 'utility_payment_processed'), ('deposit', 'deposit_received')) AS m(tt, ev) ON m.tt = t.transaction_type::text
  WHERE t.status::text = 'success' AND t.created_at >= p_since AND EXISTS (SELECT 1 FROM public.ledger_entries l WHERE l.transaction_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM public.liquidity_events e WHERE e.event_type = m.ev AND e.reference_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM public.treasury_event_outbox o WHERE o.event_type = m.ev AND o.reference_id = t.id AND o.status <> 'failed')
$f$;
COMMIT;
