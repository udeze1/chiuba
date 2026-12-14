-- Rollback note for 20261109120000_transaction_pin_event_types.sql.
-- PostgreSQL has no ALTER TYPE ... DROP VALUE. The five enum values are inert unless code emits them; to "undo", stop emitting them (revert the code) and leave the values in place.
-- Removing them for real would mean recreating the event_type enum and rewriting the events table, which is a destructive operation on an append-only evidence table and is deliberately NOT scripted here.
DO $$ BEGIN RAISE EXCEPTION 'enum values cannot be dropped; revert the emitting code instead (see header)'; END $$;
