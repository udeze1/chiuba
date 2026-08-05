-- ── Transaction Reversal Safety — database-level guarantee ──────────────────
-- Explicitly authorized production-hardening pass (2026-08-05), item 4.
-- The admin generic reversal endpoint (POST /admin/transactions/:txId/reverse)
-- has only ever been protected by an application-level read-then-check
-- (SELECT ... WHERE transaction_id = ? then 409 if found) — every OTHER
-- duplicate-protection mechanism in this system (idempotency keys on
-- transactions, the contribution atomic claim, fee-reversal's own guard) is
-- backed by a real database constraint; this was the one exception,
-- confirmed by direct inspection of pg_indexes (only transaction_reversals_pkey
-- existed, a unique index on id, nothing on transaction_id).
--
-- Verified via the financial integrity audit immediately preceding this
-- migration that zero duplicate transaction_id rows currently exist in
-- transaction_reversals (across this project's entire history) — this
-- constraint applies cleanly, not a data-cleanup migration.

ALTER TABLE transaction_reversals
  ADD CONSTRAINT transaction_reversals_transaction_id_unique UNIQUE (transaction_id);
