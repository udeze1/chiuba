-- Fix a live production bug: transactions_transaction_type_check never
-- included 'data', even though the real /utilities/data route has always
-- inserted transaction_type='data'. Every data-bundle purchase has been
-- failing at the database layer with a 400 constraint violation, surfaced
-- to the user as a generic 500 "Failed to create transaction record".
-- Confirmed live before this fix: a raw insert with transaction_type='data'
-- violated transactions_transaction_type_check.
--
-- Also adding 'emergency_fund_disbursement' pre-emptively (from the Layer 5
-- schema review) — costs nothing now, and the Emergency Fund backend
-- (tracked separately as not yet built) won't need a schema migration
-- later just to unblock its first transaction insert.

ALTER TABLE transactions DROP CONSTRAINT transactions_transaction_type_check;

ALTER TABLE transactions ADD CONSTRAINT transactions_transaction_type_check
  CHECK (transaction_type = ANY (ARRAY[
    'deposit', 'withdrawal', 'transfer', 'contribution', 'payout',
    'reversal', 'fee', 'airtime', 'bill', 'data', 'emergency_fund_disbursement'
  ]));
