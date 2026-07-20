-- experiments needs a defined conversion event to attribute results against —
-- missed in the initial extensions migration, added before any real
-- experiment exists (0 rows, safe to add without a backfill).
ALTER TABLE experiments
  ADD COLUMN IF NOT EXISTS conversion_event_type TEXT;
