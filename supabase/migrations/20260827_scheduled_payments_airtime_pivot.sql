-- Correction to 20260826_scheduled_payments.sql, found immediately after
-- applying it: MM-25/MM-26's own frozen template copy ("Your scheduled
-- ₦{amount} payment to {biller_name} went through") uses `biller_name` —
-- this codebase's established vocabulary for airtime/data/bill payments
-- (utilities.ts's `billerLabel`, already used by MM-12/MM-13's real
-- templates), not a wallet-transfer recipient. A wallet-to-wallet transfer
-- was the wrong target for this feature; the table had 0 rows (created
-- moments earlier in the same pass), so this pivots it cleanly instead of
-- leaving a parallel, unused shape around.
--
-- New target: scheduled airtime top-ups — pairs naturally with MM-17
-- (Phase 2.2, already live), which predicts a user is about to run low on
-- airtime/data. Reuses utilities.ts's existing executeUtilityPayment()
-- (now exported) and paymentProvider.buyAirtime(), the exact same primitives
-- POST /utilities/airtime already calls — never a parallel payment path.

ALTER TABLE scheduled_payments DROP CONSTRAINT IF EXISTS scheduled_payments_payment_type_check;
ALTER TABLE scheduled_payments ADD CONSTRAINT scheduled_payments_payment_type_check CHECK (payment_type IN ('airtime'));

ALTER TABLE scheduled_payments DROP COLUMN IF EXISTS recipient_account_number;
ALTER TABLE scheduled_payments ADD COLUMN phone TEXT;
ALTER TABLE scheduled_payments ADD COLUMN network TEXT;

ALTER TABLE scheduled_payments ALTER COLUMN phone SET NOT NULL;
ALTER TABLE scheduled_payments ALTER COLUMN network SET NOT NULL;
ALTER TABLE scheduled_payments ADD CONSTRAINT scheduled_payments_network_check
  CHECK (network IN ('MTN', 'AIRTEL', 'GLO', '9MOBILE'));
