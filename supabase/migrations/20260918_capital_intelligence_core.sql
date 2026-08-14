-- Capital Intelligence — core schema (Phase 1, Master Implementation Task Map Task 4)
--
-- Purely additive intelligence/evidence layer OVER the existing immutable
-- ledger. Never writes to ledger_entries/transactions/accounts; only reads
-- them (FK references, no ownership). Scoped to owner_type='user' accounts
-- only in application code (this schema itself is account-type-agnostic, so
-- group pool/EF accounts can be brought in later without a migration).
--
-- RLS policies below are a byte-for-byte replica of the live pattern already
-- enforced on capacity_metrics/behavioral_metrics/ledger_entries (confirmed
-- via pg_policies/pg_policy on the linked project before writing this file):
-- every table is backend-service-role-only, no end-user client ever reads
-- these directly.

CREATE TABLE capital_lots (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id            uuid NOT NULL REFERENCES accounts(id),
  user_id               uuid NOT NULL REFERENCES auth.users(id),
  ledger_entry_id       uuid NOT NULL UNIQUE REFERENCES ledger_entries(id),
  transaction_id        uuid NOT NULL REFERENCES transactions(id),
  source_classification text NOT NULL,
  original_amount       numeric NOT NULL CHECK (original_amount > 0),
  remaining_amount      numeric NOT NULL CHECK (remaining_amount >= 0),
  currency              text NOT NULL DEFAULT 'NGN',
  credited_at           timestamptz NOT NULL,
  is_fully_consumed     boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_capital_lots_open_by_account ON capital_lots (account_id, credited_at) WHERE remaining_amount > 0;
CREATE INDEX idx_capital_lots_transaction ON capital_lots (transaction_id);
CREATE INDEX idx_capital_lots_user ON capital_lots (user_id);

CREATE TABLE capital_deployments (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capital_lot_id              uuid NOT NULL REFERENCES capital_lots(id),
  debit_ledger_entry_id       uuid NOT NULL REFERENCES ledger_entries(id),
  transaction_id              uuid NOT NULL REFERENCES transactions(id),
  account_id                  uuid NOT NULL REFERENCES accounts(id),
  user_id                     uuid NOT NULL REFERENCES auth.users(id),
  amount_allocated            numeric NOT NULL CHECK (amount_allocated > 0),
  dwell_time_seconds          numeric NOT NULL CHECK (dwell_time_seconds >= 0),
  destination_classification  text NOT NULL,
  destination_subclass        text,
  deployed_at                 timestamptz NOT NULL,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (debit_ledger_entry_id, capital_lot_id)
);

CREATE INDEX idx_capital_deployments_transaction ON capital_deployments (transaction_id);
CREATE INDEX idx_capital_deployments_lot ON capital_deployments (capital_lot_id);
CREATE INDEX idx_capital_deployments_user_time ON capital_deployments (user_id, deployed_at);

CREATE TABLE capital_intelligence_cursor (
  account_id                       uuid PRIMARY KEY REFERENCES accounts(id),
  last_processed_entry_id          uuid REFERENCES ledger_entries(id),
  last_processed_entry_created_at  timestamptz,
  updated_at                       timestamptz NOT NULL DEFAULT now()
);

-- RLS — identical shape to capacity_metrics (confirmed live before writing this file)

ALTER TABLE capital_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE capital_deployments ENABLE ROW LEVEL SECURITY;
ALTER TABLE capital_intelligence_cursor ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON capital_lots FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY capital_lots_select_service_only ON capital_lots FOR SELECT USING (auth.role() = 'service_role');
CREATE POLICY capital_lots_insert_service_only ON capital_lots FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY capital_lots_update_service_only ON capital_lots FOR UPDATE USING (auth.role() = 'service_role');
CREATE POLICY capital_lots_no_delete ON capital_lots FOR DELETE USING (false);

CREATE POLICY backend_service_role ON capital_deployments FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY capital_deployments_select_service_only ON capital_deployments FOR SELECT USING (auth.role() = 'service_role');
CREATE POLICY capital_deployments_insert_service_only ON capital_deployments FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY capital_deployments_update_service_only ON capital_deployments FOR UPDATE USING (auth.role() = 'service_role');
CREATE POLICY capital_deployments_no_delete ON capital_deployments FOR DELETE USING (false);

CREATE POLICY backend_service_role ON capital_intelligence_cursor FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY capital_cursor_select_service_only ON capital_intelligence_cursor FOR SELECT USING (auth.role() = 'service_role');
CREATE POLICY capital_cursor_insert_service_only ON capital_intelligence_cursor FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY capital_cursor_update_service_only ON capital_intelligence_cursor FOR UPDATE USING (auth.role() = 'service_role');
CREATE POLICY capital_cursor_no_delete ON capital_intelligence_cursor FOR DELETE USING (false);
