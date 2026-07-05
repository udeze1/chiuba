-- Migration: add processed_at to events table
-- Enables the event processing lifecycle: pending → processed
-- processed_at captures exactly when an event was consumed by downstream handlers.

ALTER TABLE events
  ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ;

-- Index for the event processor to efficiently query pending events
CREATE INDEX IF NOT EXISTS idx_events_status_created
  ON events (status, created_at)
  WHERE status = 'pending';

-- Index for aggregate queries (event history reads used by analytics/admin)
CREATE INDEX IF NOT EXISTS idx_events_aggregate_created
  ON events (aggregate_id, created_at DESC);

-- Index for idempotency checks (transaction_id + event_type lookup)
CREATE INDEX IF NOT EXISTS idx_events_transaction_type
  ON events (transaction_id, event_type)
  WHERE transaction_id IS NOT NULL;
