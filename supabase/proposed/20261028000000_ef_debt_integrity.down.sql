-- Rollback for 20261028000000_ef_debt_integrity.sql. Drops the two triggers and the two functions. The migration changed no data and
-- edited no existing function, so nothing else needs restoring.
DROP TRIGGER IF EXISTS trg_ef_debt_no_truncate ON group_emergency_fund_debts;
DROP TRIGGER IF EXISTS trg_ef_debt_integrity ON group_emergency_fund_debts;
DROP FUNCTION IF EXISTS enforce_ef_debt_integrity();
DROP FUNCTION IF EXISTS ef_disbursement_is_backed(uuid, uuid);
