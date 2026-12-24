-- PROPOSED (2026-11-28), OW-97: NOT applied to Chiuba-dev or production. Rollback: 20261129110000_treasury_event_gaps_coverage.down.sql. Requires 20261119100000 and 20261129100000 (treasury_event_outbox, treasury_event_gaps).
-- WHY: the register's Day 20 finding said treasury_event_gaps() did not detect a suspense credit, a suspense refund and an admin reversal. Re-verified 2026-11-28 against the installed code: 20261129100000 (OW-90, on Chiuba-dev) ALREADY added suspense_credit to
-- treasury_event_gaps() and to the enqueue trigger, so the suspense credit is covered. STILL NOT detected: an admin reversal whose reversal_credit event or intent is missing. This adds a SEPARATE, READ-ONLY, STABLE function for that one flow; the existing
-- function is not changed, nothing is written or repaired.
-- COVERED: admin reversals: a transaction_reversals row (the atomic claim) whose ORIGINAL transaction has no reversal_credit event referenced by the original transaction id (admin.ts triggerLiquidityEvent reversal_credit) and no open (not failed) intent.
-- NOT COVERED (no writer exists in this code line, so no expected event can be defined): the suspense external refund (gated OFF, 503 pause). It stays a documented gap until its writer ships.
-- A row is an ALERT for a human, never an instruction: it may be a reversal whose money movement did not complete (the claim exists, no event is owed). Nothing is repaired automatically.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.treasury_event_gaps_extended(p_since timestamptz DEFAULT now() - interval '30 days')
RETURNS TABLE (transaction_id uuid, transaction_type text, expected_event_type text, amount bigint, created_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
  SELECT t.id, 'reversal'::text, 'reversal_credit'::text, t.total_amount::bigint, r.created_at
  FROM public.transaction_reversals r JOIN public.transactions t ON t.id = r.transaction_id
  WHERE r.created_at >= p_since
    AND NOT EXISTS (SELECT 1 FROM public.liquidity_events e WHERE e.event_type = 'reversal_credit' AND e.reference_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM public.treasury_event_outbox o WHERE o.event_type = 'reversal_credit' AND o.reference_id = t.id AND o.status <> 'failed')
$f$;
REVOKE ALL ON FUNCTION public.treasury_event_gaps_extended(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.treasury_event_gaps_extended(timestamptz) TO service_role;
COMMIT;
