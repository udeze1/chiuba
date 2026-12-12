-- PROPOSED (2026-11-30, KYC Stage 2, FI-026): NOT applied anywhere but a disposable restore. Rollback: 20261202100000_identity_event_once.down.sql.
-- WHY: the identity events (kyc_submitted, identity_verification_completed) are emitted by "look for an existing event, then insert". Two simultaneous requests can both look, both find nothing, and both insert
--   (reproduced on a disposable restore: 2 rows). The decision function already makes only ONE request emit on the normal path, but the repair path for a crash between commit and emit is a lookup race. A database rule makes
--   "one identity event of each of these two types per customer" absolute and durable, with no change to any existing row, route or policy.
-- WHAT: ONE partial unique index on public.events (aggregate_id, event_type) for those two event types only. No table, column, trigger, function or privilege change. The events table stays append-only (trg_events_protect untouched).
-- SAFETY: the migration REFUSES to run if duplicates already exist (Chiuba-dev has none among real aggregates today), and takes a short lock (non-concurrent build on a small table). The application treats a refused duplicate as the intended outcome (lib/kycDecision.ts emitEventOnce).
-- NOT covered on purpose: account_created, kyc_approved, kyc_rejected (these can legitimately repeat or are outside FI-026).
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $g$
BEGIN
  IF EXISTS (SELECT 1 FROM public.events WHERE event_type IN ('kyc_submitted', 'identity_verification_completed') GROUP BY aggregate_id, event_type HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'duplicate identity events exist; resolve them before this migration (nothing was changed)';
  END IF;
END $g$;
CREATE UNIQUE INDEX IF NOT EXISTS events_identity_once_per_user ON public.events (aggregate_id, event_type) WHERE event_type IN ('kyc_submitted', 'identity_verification_completed');
COMMIT;
