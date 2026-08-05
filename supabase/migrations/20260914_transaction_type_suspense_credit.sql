-- ── Suspense Account Flow — allow 'suspense_credit' as a transaction_type ────
-- Financial Integrity Audit implementation (2026-08-05), item 1. transaction_type
-- is a plain text column (confirmed: no enum TYPE), but IS constrained by a
-- real CHECK constraint — found live during verification, not assumed
-- (webhooks.ts's staging insert failed with
-- "violates check constraint transactions_transaction_type_check" the
-- moment it tried a genuinely new value). Refund-out already reuses the
-- pre-existing 'refund' type, so only one new value is needed: the credit
-- that lands unresolved money in Suspense in the first place.
--
-- Postgres has no ALTER TABLE ... ADD CHECK VALUE — the standard, safe way
-- to extend a CHECK constraint is drop-and-recreate with the same list plus
-- the addition. Every existing value is preserved verbatim.

ALTER TABLE transactions DROP CONSTRAINT transactions_transaction_type_check;

ALTER TABLE transactions ADD CONSTRAINT transactions_transaction_type_check
  CHECK (transaction_type = ANY (ARRAY[
    'deposit'::text, 'withdrawal'::text, 'transfer'::text, 'contribution'::text,
    'payout'::text, 'reversal'::text, 'fee'::text, 'airtime'::text, 'bill'::text,
    'data'::text, 'emergency_fund_disbursement'::text, 'utility_payment'::text,
    'reward'::text, 'interest'::text, 'refund'::text, 'fee_reversal'::text,
    'emergency_fund_repayment'::text, 'suspense_credit'::text
  ]));
