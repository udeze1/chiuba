-- Transaction Engine hardening — full production-readiness pass
--
-- 1. New transaction types for product capabilities that don't have a home
--    in the existing enum yet. utility_payment is a generic bucket for
--    future utility routes that don't cleanly fit airtime/data/bill (those
--    three stay as-is — they work, no reason to rename a working type).
--    reward/interest/refund have no feature generating them yet (no
--    interest-bearing product, no rewards program) — added so the engine
--    can record them correctly the moment those features exist, without a
--    schema migration blocking that work later.
--
-- 2. fee_reversal is deliberately distinct from reversal: a reversal undoes
--    an entire transaction (compensating credit for the full amount,
--    existing pattern in wallet.ts's withdraw route). fee_reversal refunds
--    ONLY the fee_amount on a ledger entry, leaving the original transaction
--    and its ledger entries completely untouched.
--
-- 3. settlement_batch_id links a transaction to the batch it settled in —
--    real linkage for banking-partner reconciliation, not just a count.
--    Nullable: most transactions (P2P transfers, contributions, payouts)
--    never touch an external settlement process at all.

ALTER TABLE transactions DROP CONSTRAINT transactions_transaction_type_check;

ALTER TABLE transactions ADD CONSTRAINT transactions_transaction_type_check
  CHECK (transaction_type = ANY (ARRAY[
    'deposit', 'withdrawal', 'transfer', 'contribution', 'payout',
    'reversal', 'fee', 'airtime', 'bill', 'data', 'emergency_fund_disbursement',
    'utility_payment', 'reward', 'interest', 'refund', 'fee_reversal'
  ]));

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS settlement_batch_id UUID REFERENCES settlement_batches(id);

CREATE INDEX IF NOT EXISTS idx_transactions_settlement_batch ON transactions(settlement_batch_id) WHERE settlement_batch_id IS NOT NULL;
