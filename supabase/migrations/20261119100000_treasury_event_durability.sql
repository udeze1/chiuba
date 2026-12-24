-- PROPOSED (2026-11-19, Day 17), OW-90 treasury-event durability + OW-85 reversal link: NOT applied to Chiuba-dev or production; installed ONLY on local disposable databases for testing. Rollback: 20261119100000_treasury_event_durability.down.sql.
-- THE DEFECT (OW-90): treasury events were written fire-and-forget AFTER the ledger committed, in THREE separate steps (insert the event, move the stored counter, post the mfb_mirror entry). A failure at any step, or a process stop between the ledger and the first step,
--   left the customer ledger correct and treasury silently understated; nothing re-tried and nothing reconciled the ledger against the events.
-- WHAT THIS ADDS (purely additive; no existing table, column, trigger, function or privilege is changed):
--   1. public.treasury_event_outbox: one durable INTENT row per (event_type, reference_id) written BEFORE the event is applied (status pending -> done, or failed after repeated attempts). The UNIQUE key makes an intent idempotent.
--   2. public.apply_treasury_event(...): ONE atomic step = lock the treasury account, refuse a duplicate (event_type, reference_id) by returning the existing event, insert the event (with the optional reversal link when the column exists)
--      and move the stored counter in the SAME transaction. If the phase-2 projection trigger (trg_liquidity_events_apply) is present it moves the counter instead and this function does not (never counted twice).
--   3. public.treasury_event_gaps(p_since): a STABLE read-only detector: success transactions of the five event-bearing types that have ledger entries but neither a treasury event nor an open intent.
-- The application writes the intent, calls apply_treasury_event, marks the intent done, then posts the mirror entry (idempotent through the ledger's movement-key unique index). A scheduled recovery job re-drives every pending or failed intent, so an interrupted
-- or failed step is retried exactly once in effect. Until this migration is applied the application keeps its previous behaviour (it probes for the table and falls back).
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.treasury_event_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  reference_id uuid,
  reference_type text NOT NULL DEFAULT 'transaction',
  reverses_event_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  event_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS treasury_event_outbox_once ON public.treasury_event_outbox (event_type, reference_id) WHERE reference_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS treasury_event_outbox_open ON public.treasury_event_outbox (created_at) WHERE status <> 'done';
ALTER TABLE public.treasury_event_outbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS backend_service_role ON public.treasury_event_outbox;
CREATE POLICY backend_service_role ON public.treasury_event_outbox TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.treasury_event_outbox FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.treasury_event_outbox TO service_role;
GRANT UPDATE (status, attempts, last_error, event_id, processed_at) ON public.treasury_event_outbox TO service_role;

CREATE OR REPLACE FUNCTION public.apply_treasury_event(p_event_type text, p_amount bigint, p_reference_id uuid, p_reference_type text DEFAULT 'transaction', p_reverses_event_id uuid DEFAULT NULL)
RETURNS TABLE (event_id uuid, applied boolean) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
DECLARE v_type text; v_acct uuid; v_existing uuid; v_new uuid := gen_random_uuid(); v_delta bigint := 0; v_has_link boolean;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'treasury event amount must be positive' USING ERRCODE = '22023'; END IF;
  v_type := CASE WHEN p_event_type IN ('reserve_funded', 'reserve_released') THEN 'reserve' WHEN p_event_type IN ('settlement_received', 'settlement_sent') THEN 'settlement' ELSE 'float' END;
  SELECT id INTO v_acct FROM public.treasury_accounts WHERE account_type = v_type AND status = 'active' ORDER BY created_at LIMIT 1 FOR UPDATE;   -- serialises every event on this account
  IF v_acct IS NULL THEN RAISE EXCEPTION 'no active treasury account of type %', v_type USING ERRCODE = '22023'; END IF;
  IF p_reference_id IS NOT NULL THEN
    SELECT id INTO v_existing FROM public.liquidity_events WHERE event_type = p_event_type AND reference_id = p_reference_id ORDER BY created_at LIMIT 1;
    IF v_existing IS NOT NULL THEN RETURN QUERY SELECT v_existing, false; RETURN; END IF;
  END IF;
  v_has_link := p_reverses_event_id IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'liquidity_events' AND column_name = 'reverses_event_id');
  IF v_has_link THEN
    EXECUTE 'INSERT INTO public.liquidity_events (id, treasury_account_id, event_type, amount, reference_id, reference_type, status, reverses_event_id) VALUES ($1,$2,$3,$4,$5,$6,''recorded'',$7)'
      USING v_new, v_acct, p_event_type, p_amount, p_reference_id, coalesce(p_reference_type, 'transaction'), p_reverses_event_id;
  ELSE
    INSERT INTO public.liquidity_events (id, treasury_account_id, event_type, amount, reference_id, reference_type, status) VALUES (v_new, v_acct, p_event_type, p_amount, p_reference_id, coalesce(p_reference_type, 'transaction'), 'recorded');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.liquidity_events'::regclass AND tgname = 'trg_liquidity_events_apply' AND NOT tgisinternal) THEN
    v_delta := CASE WHEN p_event_type IN ('deposit_received', 'reversal_credit', 'reserve_funded', 'settlement_received') THEN p_amount
                    WHEN p_event_type IN ('withdrawal_processed', 'utility_payment_processed', 'reserve_released', 'settlement_sent') THEN -p_amount ELSE 0 END;
    IF v_delta <> 0 THEN UPDATE public.treasury_accounts SET balance = balance + v_delta WHERE id = v_acct; END IF;
  END IF;
  RETURN QUERY SELECT v_new, true;
END $f$;
REVOKE ALL ON FUNCTION public.apply_treasury_event(text, bigint, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_treasury_event(text, bigint, uuid, text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.treasury_event_gaps(p_since timestamptz DEFAULT now() - interval '30 days')
RETURNS TABLE (transaction_id uuid, transaction_type text, expected_event_type text, amount bigint, created_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
  SELECT t.id, t.transaction_type, m.ev, t.total_amount, t.created_at
  FROM public.transactions t
  JOIN (VALUES ('withdrawal', 'withdrawal_processed'), ('airtime', 'utility_payment_processed'), ('data', 'utility_payment_processed'), ('bill', 'utility_payment_processed'), ('deposit', 'deposit_received')) AS m(tt, ev) ON m.tt = t.transaction_type
  WHERE t.status::text = 'success' AND t.created_at >= p_since AND EXISTS (SELECT 1 FROM public.ledger_entries l WHERE l.transaction_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM public.liquidity_events e WHERE e.event_type = m.ev AND e.reference_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM public.treasury_event_outbox o WHERE o.event_type = m.ev AND o.reference_id = t.id AND o.status <> 'failed')
$f$;
REVOKE ALL ON FUNCTION public.treasury_event_gaps(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.treasury_event_gaps(timestamptz) TO service_role;
COMMIT;
