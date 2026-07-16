-- settlement_states is documented in reconciliation.ts as "the single source
-- of truth other services query... authoritative reconciliation truth" — but
-- it had only a PRIMARY KEY on id, no UNIQUE constraint on transaction_id.
-- updateSettlementStates() upserts with { onConflict: "transaction_id" },
-- which requires a unique constraint on that column to resolve conflicts.
-- Without it, every single upsert failed with "there is no unique or
-- exclusion constraint matching the ON CONFLICT specification" — logged to
-- console, never thrown, never surfacing as a visible failure. Confirmed
-- live: 0 rows in settlement_states despite reconciliation runs having
-- executed. The table has been completely non-functional since it was built.

ALTER TABLE settlement_states
  ADD CONSTRAINT settlement_states_transaction_id_key UNIQUE (transaction_id);
