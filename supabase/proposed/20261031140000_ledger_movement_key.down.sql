-- Rollback of 20261031140000_ledger_movement_key.sql: drops only the index and the report function. No ledger row is touched.
DROP FUNCTION IF EXISTS public.report_repeated_ledger_movements();
DROP INDEX IF EXISTS public.ledger_entries_movement_key_uniq;
