-- Emergency Fund Debt Attribution & Recovery — schema (2/6).
--
-- A member repaying Emergency Fund debt (voluntarily, or via automatic
-- deduction from a future payout) is a real, ledger-recorded money movement
-- of its own — distinct from 'contribution' (member -> pool) and distinct
-- from 'emergency_fund_disbursement' (EF -> pool, the existing shortfall
-- cover). Same rebuild pattern as 20260721_transaction_engine_hardening.sql:
-- the full existing 16-value array, plus this one new value.

ALTER TABLE transactions DROP CONSTRAINT transactions_transaction_type_check;

ALTER TABLE transactions ADD CONSTRAINT transactions_transaction_type_check
  CHECK (transaction_type = ANY (ARRAY[
    'deposit', 'withdrawal', 'transfer', 'contribution', 'payout',
    'reversal', 'fee', 'airtime', 'bill', 'data', 'emergency_fund_disbursement',
    'utility_payment', 'reward', 'interest', 'refund', 'fee_reversal',
    'emergency_fund_repayment'
  ]));
