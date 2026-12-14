-- Rollback for the PROPOSED 20261117100000_transactions_privilege_boundary.sql. It changes ONLY privileges and removes one guard trigger. It reads, writes and deletes NO financial data.
-- WARNING: this restores the pre-correction model (service_role holds ALL privileges on public.transactions) and therefore RE-OPENS the exposure the migration closed. A reviewed administrator act only.
-- The previous grant set is recorded in the migration header and was verified before writing this file: service_role held DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE (+ MAINTAIN on PG 17), table-wide, no column-level grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_transactions_no_truncate ON public.transactions;
-- REVOKE ALL first so the COLUMN-level UPDATE grants this migration created are removed too, and the catalog returns to exactly its previous state (same technique, same verification, as the 20261116120000 rollback).
REVOKE ALL ON public.transactions FROM service_role;
GRANT ALL ON public.transactions TO service_role;
COMMIT;
