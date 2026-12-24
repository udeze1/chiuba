-- ADOPTED 2026-11-09 from supabase/proposed/20261028000000_ef_debt_integrity.sql (reviewed, tested, never applied until now). The only differences from the proposal: both functions carry a fixed
-- SET search_path = pg_catalog, public (the schema-wide hardening) and the grants below keep API roles away from them. The logic, the triggers and the data impact (none) are identical.
-- Rollback: supabase/proposed/20261111120000_ef_debt_integrity.down.sql.
-- PROPOSED, NOT APPLIED. Emergency Fund debt integrity (supabase/proposed/ holds migrations that are reviewed and tested but never
-- applied until the user approves; rollback: 20261028000000_ef_debt_integrity.down.sql).
--
-- Invariant: an Emergency Fund debt exists, and can be repaid, only while the disbursement it is for is PROVEN: the transaction
-- is 'success' AND the ledger holds the pair it should (a debit on the group's Emergency Fund account and a credit on the group's
-- pool account, each for the transaction's full amount).  Debt records are never deleted and their identity never changes.
--
-- Why in the database: the debt table is written by one application function today, but it is read by five (eligibility, payout
-- deduction, member repayment, group health, reminders) and changed by two frozen repayment functions that this migration does
-- not edit. A trigger covers every caller, including future ones and the two repayment functions, and it rolls back atomically
-- with them (a refused repayment posts no money).
--
-- What it does NOT do (deliberately): it does not delete, update or void any existing debt, and it does not edit any function.
-- The 1,542 existing debts on Chiuba-dev whose disbursement has no ledger entry stay exactly as they are; they simply cannot be
-- repaid any further (repaid_amount cannot increase) until a decision is taken about them. This migration changes no data.

CREATE OR REPLACE FUNCTION ef_disbursement_is_backed(p_transaction_id uuid, p_group_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM transactions t
     WHERE t.id = p_transaction_id
       AND t.status = 'success'
       AND t.transaction_type = 'emergency_fund_disbursement'
       AND t.total_amount > 0
       AND (SELECT COALESCE(SUM(e.amount), 0)
              FROM ledger_entries e JOIN accounts a ON a.id = e.account_id
             WHERE e.transaction_id = t.id AND e.entry_type = 'debit'
               AND a.account_type = 'group_emergency_fund' AND a.owner_id = p_group_id) = t.total_amount
       AND (SELECT COALESCE(SUM(e.amount), 0)
              FROM ledger_entries e JOIN accounts a ON a.id = e.account_id
             WHERE e.transaction_id = t.id AND e.entry_type = 'credit'
               AND a.account_type = 'group_pool' AND a.owner_id = p_group_id) = t.total_amount
  );
$$;

CREATE OR REPLACE FUNCTION enforce_ef_debt_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'group_emergency_fund_debts is append-only: it cannot be truncated'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'group_emergency_fund_debts is append-only: debt % cannot be deleted', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT ef_disbursement_is_backed(NEW.disbursement_transaction_id, NEW.group_id) THEN
      RAISE EXCEPTION 'An Emergency Fund debt needs a successful, ledger-backed disbursement; transaction % is not one', NEW.disbursement_transaction_id
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: a debt's identity never changes.
  IF NEW.group_id IS DISTINCT FROM OLD.group_id
     OR NEW.cycle_number IS DISTINCT FROM OLD.cycle_number
     OR NEW.member_id IS DISTINCT FROM OLD.member_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.group_cycle_contribution_id IS DISTINCT FROM OLD.group_cycle_contribution_id THEN
    RAISE EXCEPTION 'Emergency Fund debt % cannot change its group, cycle, member, user or contribution', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- Re-pointing the debt at another disbursement (the application refreshes it) is allowed only to a proven one.
  IF NEW.disbursement_transaction_id IS DISTINCT FROM OLD.disbursement_transaction_id
     AND NOT ef_disbursement_is_backed(NEW.disbursement_transaction_id, NEW.group_id) THEN
    RAISE EXCEPTION 'Emergency Fund debt % cannot point at transaction %: not a successful, ledger-backed disbursement', OLD.id, NEW.disbursement_transaction_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- A debt that is not proven cannot be repaid further (this refuses the repayment functions' update and rolls their ledger
  -- postings back with it). Reducing nothing, deleting nothing: existing rows are untouched.
  IF NEW.repaid_amount > OLD.repaid_amount
     AND NOT ef_disbursement_is_backed(NEW.disbursement_transaction_id, NEW.group_id) THEN
    RAISE EXCEPTION 'Emergency Fund debt % is not payable: its disbursement % is not proven by the ledger', OLD.id, NEW.disbursement_transaction_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ef_debt_integrity ON group_emergency_fund_debts;
CREATE TRIGGER trg_ef_debt_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON group_emergency_fund_debts
  FOR EACH ROW EXECUTE FUNCTION enforce_ef_debt_integrity();

-- TRUNCATE does not fire row-level triggers, so it needs its own statement-level guard.
DROP TRIGGER IF EXISTS trg_ef_debt_no_truncate ON group_emergency_fund_debts;
CREATE TRIGGER trg_ef_debt_no_truncate
  BEFORE TRUNCATE ON group_emergency_fund_debts
  FOR EACH STATEMENT EXECUTE FUNCTION enforce_ef_debt_integrity();

-- Transparency only: how many existing debts are not proven. Nothing is changed.
DO $$
DECLARE v_total integer; v_unbacked integer;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE NOT ef_disbursement_is_backed(disbursement_transaction_id, group_id))
    INTO v_total, v_unbacked FROM group_emergency_fund_debts;
  RAISE NOTICE 'ef_debt_integrity: % of % existing debts have no proven disbursement; they are left as they are and can no longer be repaid', v_unbacked, v_total;
END;
$$;

-- Execute rights: not callable by API roles (the trigger runs for the backend's service role, which already holds what it needs).
REVOKE ALL ON FUNCTION ef_disbursement_is_backed(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION enforce_ef_debt_integrity() FROM PUBLIC, anon, authenticated;
