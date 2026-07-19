-- Reconciliation System review: the five original tables (reconciliation_runs,
-- reconciliation_items, reconciliation_mismatches, settlement_states,
-- external_statements) had only their primary keys — every transaction_id /
-- ledger_entry_id / external_statement_id reference reconciliation.ts writes
-- was a soft, unenforced pointer. Same class of gap the Wallet & Ledger pass
-- already closed for ledger_entries.transaction_id (20260723). Verified live:
-- 0 orphaned values across all six references before adding these.

ALTER TABLE reconciliation_items
  ADD CONSTRAINT reconciliation_items_transaction_id_fkey
  FOREIGN KEY (transaction_id) REFERENCES transactions(id),
  ADD CONSTRAINT reconciliation_items_ledger_entry_id_fkey
  FOREIGN KEY (ledger_entry_id) REFERENCES ledger_entries(id),
  ADD CONSTRAINT reconciliation_items_external_statement_id_fkey
  FOREIGN KEY (external_statement_id) REFERENCES external_statements(id);

ALTER TABLE reconciliation_mismatches
  ADD CONSTRAINT reconciliation_mismatches_transaction_id_fkey
  FOREIGN KEY (transaction_id) REFERENCES transactions(id);

ALTER TABLE settlement_states
  ADD CONSTRAINT settlement_states_transaction_id_fkey
  FOREIGN KEY (transaction_id) REFERENCES transactions(id);

ALTER TABLE external_statements
  ADD CONSTRAINT external_statements_transaction_id_fkey
  FOREIGN KEY (transaction_id) REFERENCES transactions(id);
