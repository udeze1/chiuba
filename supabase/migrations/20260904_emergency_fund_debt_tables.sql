-- Emergency Fund Debt Attribution & Recovery — schema (1/6).
--
-- The existing Emergency Fund (per-group account, 3% auto-skim,
-- automatic shortfall cover at payout — 20260718_group_savings_production_
-- foundation.sql) already tops up a group's pool when members default, but
-- never records who caused it or that they now owe the fund back. These two
-- tables add that attribution/recovery layer without touching the frozen
-- shortfall-cover code, the ledger, or any existing RPC.
--
-- group_emergency_fund_debts is the parent obligation record — NOT money,
-- an obligation that references real ledger-backed transactions (the
-- disbursement that created it, and every repayment that reduces it).
-- UNIQUE(group_cycle_contribution_id) is the idempotency key: one debt row
-- per missed-contribution occurrence, ever — safe to attempt creating the
-- same debt repeatedly (e.g. on a scheduler retry) with a plain
-- ON CONFLICT DO NOTHING at the application layer.
--
-- group_emergency_fund_debt_repayments is a child log of every distinct
-- repayment application (voluntary or automatic payout-deduction) — needed
-- because a debt can be repaid across multiple partial events via two
-- different mechanisms, and each application must be independently
-- idempotent and auditable back to the real transaction that moved money.

CREATE TABLE group_emergency_fund_debts (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id                    uuid NOT NULL REFERENCES groups(id),
  cycle_number                integer NOT NULL,
  member_id                   uuid NOT NULL REFERENCES group_members(id),
  user_id                     uuid NOT NULL REFERENCES auth.users(id),
  group_cycle_contribution_id uuid NOT NULL REFERENCES group_cycle_contributions(id),
  disbursement_transaction_id uuid NOT NULL REFERENCES transactions(id),
  original_amount             numeric NOT NULL CHECK (original_amount > 0),
  repaid_amount               numeric NOT NULL DEFAULT 0 CHECK (repaid_amount >= 0),
  status                      text NOT NULL DEFAULT 'outstanding'
                                CHECK (status IN ('outstanding', 'partially_repaid', 'repaid')),
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  repaid_at                   timestamptz,
  last_reminder_sent_at       timestamptz,
  reconciliation_note         jsonb NOT NULL DEFAULT '{}'::jsonb,
  CHECK (repaid_amount <= original_amount),
  UNIQUE (group_cycle_contribution_id)
);

ALTER TABLE group_emergency_fund_debts
  ADD COLUMN remaining_amount numeric GENERATED ALWAYS AS (original_amount - repaid_amount) STORED;

CREATE INDEX idx_ef_debts_user_status   ON group_emergency_fund_debts(user_id, status);
CREATE INDEX idx_ef_debts_group_status  ON group_emergency_fund_debts(group_id, status);
CREATE INDEX idx_ef_debts_member        ON group_emergency_fund_debts(member_id);
CREATE INDEX idx_ef_debts_reminder_due  ON group_emergency_fund_debts(last_reminder_sent_at) WHERE status != 'repaid';

ALTER TABLE group_emergency_fund_debts ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON group_emergency_fund_debts
  FOR ALL TO service_role USING (true);

CREATE POLICY ef_debts_self_read ON group_emergency_fund_debts
  FOR SELECT USING (auth.uid() = user_id);

CREATE TABLE group_emergency_fund_debt_repayments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_id        uuid NOT NULL REFERENCES group_emergency_fund_debts(id),
  amount         numeric NOT NULL CHECK (amount > 0),
  repayment_type text NOT NULL CHECK (repayment_type IN ('voluntary', 'payout_deduction')),
  transaction_id uuid NOT NULL REFERENCES transactions(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (transaction_id, debt_id)
);

CREATE INDEX idx_ef_debt_repayments_debt ON group_emergency_fund_debt_repayments(debt_id);

ALTER TABLE group_emergency_fund_debt_repayments ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON group_emergency_fund_debt_repayments
  FOR ALL TO service_role USING (true);

CREATE POLICY ef_debt_repayments_self_read ON group_emergency_fund_debt_repayments
  FOR SELECT USING (auth.uid() = (SELECT user_id FROM group_emergency_fund_debts WHERE id = debt_id));
