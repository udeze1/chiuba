-- PROPOSED (2026-11-16): FINANCIAL-INTEGRITY PRIVILEGE BOUNDARY. Founder-authorised correction of finding "service_role can directly manipulate account balances" (read-only inspection of Chiuba-dev, 2026-11-16).
-- NOT applied to Chiuba-dev or production by this file's creation. Applied only to LOCAL DISPOSABLE databases until the migration and its test evidence are reviewed. Rollback: 20261116120000_financial_integrity_privilege_boundary.down.sql.
--
-- PRINCIPLE: the ledger is the single source of financial truth; an account balance is a derived reflection of it. No application credential may create, delete or overwrite a balance, and no ledger or audit row may be edited, deleted or bulk-erased.
--
-- THE FINDING (before this migration, verified on Chiuba-dev and on a fresh build of the baseline):
--   * service_role held ALL privileges directly on accounts, ledger_entries and audit_logs (and BYPASSRLS, so row-level security never applied to it).
--   * It could UPDATE accounts.balance, and INSERT / DELETE / TRUNCATE accounts, with NO trigger on accounts to stop it. Only the non-negative CHECK limited a customer balance.
--   * ledger_entries: UPDATE/DELETE were stopped by a trigger, but there was NO TRUNCATE trigger. Foreign keys block a plain TRUNCATE; TRUNCATE ... CASCADE (which also truncates the referencing tables) was not blocked by any privilege or trigger.
--   * Reconciliation could DETECT a discrepancy afterwards but nothing PREVENTED one.
-- ROOT CAUSE: the baseline model grants the backend role every privilege on every public table by default (ALTER DEFAULT PRIVILEGES ... GRANT ALL ON TABLES TO service_role), including the three tables that carry money, because the backend was
--   assumed to reach them only through the SECURITY DEFINER posting functions. The database never enforced that assumption.
--
-- WHAT IS LEGITIMATE (inventoried before changing anything; see docs/evidence/money_movement_closure/financial_integrity_privilege_boundary_2026-11-16.md):
--   * Every balance change and every ledger row is written by nine SECURITY DEFINER functions owned by postgres (process_ledger_credit / _debit, process_wallet_transfer, process_platform_expense / _fee_charge / _fee_reversal,
--     process_group_contribution_split, process_group_payout_with_debt_repayment, process_emergency_fund_debt_voluntary_repayment, and the guarded_* wrappers that call them). They run as the owner, so they do NOT need service_role's table rights.
--   * Accounts are created ONLY by SECURITY DEFINER functions (create_user_onboarding, create_group_with_pool, create_migrated_group_with_pool).
--   * The only direct account mutation by the backend is account_status (admin freeze / unfreeze, routes/admin.ts) and updated_at; delete_user_account (a plain function run with the caller's rights) sets account_status='closed' and updated_at.
--   * audit_logs: the backend INSERTs and SELECTs; it never updates or deletes (append-only triggers already forbid it).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. no one bulk-erases financial records: a TRUNCATE guard (a statement-level trigger fires for every table a TRUNCATE ... CASCADE reaches, so cascading from any parent is stopped at the ledger) ---------------------------------------
CREATE OR REPLACE FUNCTION public.block_financial_truncate() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  RAISE EXCEPTION 'TRUNCATE of %.% is not permitted: financial records are never bulk-erased (correct a discrepancy with compensating ledger entries)', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE = 'CG020';
END $fn$;
REVOKE ALL ON FUNCTION public.block_financial_truncate() FROM PUBLIC, anon, authenticated, service_role;     -- a trigger function is never a callable API function
DROP TRIGGER IF EXISTS trg_ledger_no_truncate ON public.ledger_entries;
CREATE TRIGGER trg_ledger_no_truncate BEFORE TRUNCATE ON public.ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION public.block_financial_truncate();
DROP TRIGGER IF EXISTS trg_accounts_no_truncate ON public.accounts;
CREATE TRIGGER trg_accounts_no_truncate BEFORE TRUNCATE ON public.accounts FOR EACH STATEMENT EXECUTE FUNCTION public.block_financial_truncate();

-- 2. a balance is a derived reflection of the ledger: any change to accounts.balance must be matched by the account's latest ledger entry (checked at COMMIT, so the order of statements inside a posting function does not matter) -------
-- The posting functions insert the ledger entry and update the balance in one transaction; the entry's balance_after is the new balance. A balance changed without such an entry (a direct UPDATE by anyone, including an administrator) is refused
-- when the transaction commits, so the balance can never be "silently overwritten to make the system look correct". When several entries share the latest timestamp, at least one must carry the final balance.
CREATE OR REPLACE FUNCTION public.assert_balance_matches_ledger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE v_last timestamptz;
BEGIN
  SELECT max(e.created_at) INTO v_last FROM public.ledger_entries e WHERE e.account_id = NEW.id;
  IF v_last IS NULL THEN
    RAISE EXCEPTION 'account % balance changed from % to % but the ledger holds no entry for it: a balance is derived from the ledger and cannot be set directly', NEW.id, OLD.balance, NEW.balance USING ERRCODE = 'CG021';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.account_id = NEW.id AND e.created_at = v_last AND e.balance_after = NEW.balance) THEN
    RAISE EXCEPTION 'account % balance % does not match its latest ledger entry: a balance is derived from the ledger and cannot be set directly (it changed from %)', NEW.id, NEW.balance, OLD.balance USING ERRCODE = 'CG021';
  END IF;
  RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.assert_balance_matches_ledger() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_accounts_balance_matches_ledger ON public.accounts;
CREATE CONSTRAINT TRIGGER trg_accounts_balance_matches_ledger AFTER UPDATE OF balance ON public.accounts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.balance IS DISTINCT FROM NEW.balance) EXECUTE FUNCTION public.assert_balance_matches_ledger();

-- 2b. an account is born empty: money can only arrive through the ledger. Every real account-creating function (create_user_onboarding, create_group_with_pool, create_migrated_group_with_pool) inserts balance 0, so this refuses only an attempt to
-- MINT a funded account with no ledger entry (a direct INSERT with a balance). (pg_dump/pg_restore creates triggers AFTER loading data, so restoring a backup is not affected.)
CREATE OR REPLACE FUNCTION public.assert_new_account_is_empty() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $fn$
BEGIN
  IF NEW.balance IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'a new account must start with balance 0 (got %): money enters an account only through a ledger posting', NEW.balance USING ERRCODE = 'CG022';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.assert_new_account_is_empty() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_accounts_born_empty ON public.accounts;
CREATE TRIGGER trg_accounts_born_empty BEFORE INSERT ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.assert_new_account_is_empty();

-- 3. privileges: the application credential keeps exactly what the inventory shows it needs --------------------------------------------------------------------------------------------------------------------------------------
-- accounts: read everything; change ONLY account_status and updated_at. No INSERT, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN, and no UPDATE of balance (or any other column).
REVOKE ALL ON public.accounts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.accounts TO service_role;
GRANT UPDATE (account_status, updated_at) ON public.accounts TO service_role;
-- ledger_entries: read only. Every row is written by a SECURITY DEFINER posting function (owner), so the credential needs no INSERT; UPDATE / DELETE / TRUNCATE are gone (the existing row triggers and the new TRUNCATE trigger remain as a second layer).
REVOKE ALL ON public.ledger_entries FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ledger_entries TO service_role;
-- audit_logs: append-only. The backend inserts and reads; it never updates, deletes or truncates (the append-only triggers remain as a second layer).
REVOKE ALL ON public.audit_logs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.audit_logs TO service_role;

COMMIT;
