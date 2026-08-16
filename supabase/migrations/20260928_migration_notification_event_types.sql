-- Existing-Group Migration — Phase 6 notification event types.
--
-- Additive only, following the exact precedent already used for Emergency
-- Fund Debt Attribution & Recovery (GS-44..48): events.event_type is a real
-- Postgres enum (confirmed live via information_schema before writing this),
-- so two new values are added here, never altering or removing any existing
-- one. Migration activation itself needs no new event — it already reuses
-- the real, existing 'group_activated' value.
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'migration_confirmation_requested';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'migration_dispute_resolved';
