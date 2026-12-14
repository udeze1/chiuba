-- Rollback for 20261116120000_financial_integrity_privilege_boundary.sql. It changes ONLY privileges, triggers and two helper functions. It reads, writes and deletes NO financial data (no balance, ledger entry, transaction or audit row is touched).
-- WARNING: this restores the pre-correction privilege model (service_role holds ALL privileges on accounts, ledger_entries and audit_logs) and therefore RE-OPENS the vulnerability the migration closed. Run it only as a reviewed administrator
-- act (for example, if the migration breaks a legitimate operation that must be repaired first). It must never be used to alter or erase financial history, and it cannot: the ledger and audit immutability triggers are not part of this migration.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_accounts_born_empty ON public.accounts;
DROP TRIGGER IF EXISTS trg_accounts_balance_matches_ledger ON public.accounts;
DROP TRIGGER IF EXISTS trg_accounts_no_truncate ON public.accounts;
DROP TRIGGER IF EXISTS trg_ledger_no_truncate ON public.ledger_entries;
DROP FUNCTION IF EXISTS public.assert_new_account_is_empty();
DROP FUNCTION IF EXISTS public.assert_balance_matches_ledger();
DROP FUNCTION IF EXISTS public.block_financial_truncate();
-- restore the exact previous grants on the three tables (the baseline's service_role model: arwdDxtm). REVOKE ALL first: it also removes the COLUMN-level grants the migration created on accounts (account_status, updated_at),
-- so the catalog returns to exactly its previous state and not merely to an equivalent one (verified: the gate_state comparison shows 0 differences after rollback).
REVOKE ALL ON public.accounts FROM service_role;
REVOKE ALL ON public.ledger_entries FROM service_role;
REVOKE ALL ON public.audit_logs FROM service_role;
GRANT ALL ON public.accounts TO service_role;
GRANT ALL ON public.ledger_entries TO service_role;
GRANT ALL ON public.audit_logs TO service_role;
COMMIT;
