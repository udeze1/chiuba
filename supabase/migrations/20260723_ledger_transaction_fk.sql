-- Enforce guarantee #6 (every ledger entry has a matching transaction) at the
-- database level, not just app discipline. Verified live: 0 orphaned
-- ledger_entries.transaction_id values as of this migration (the one real
-- orphan found during the prior review pass was backfilled, and the code
-- paths that created it — wallet.ts withdraw reversal, utilities.ts
-- executeUtilityPayment reversal — now insert a transactions row for the
-- reversal before posting the compensating credit).

ALTER TABLE ledger_entries
  ADD CONSTRAINT ledger_entries_transaction_id_fkey
  FOREIGN KEY (transaction_id) REFERENCES transactions(id);
