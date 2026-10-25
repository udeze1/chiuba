-- Minimal mirror of the live money tables, for the isolated ledger tests. Column types, enum values and
-- constraints were read from the live project's catalog (information_schema / pg_constraint) on 2026-10-25.
-- Anything not needed by the money-movement functions (RLS, indexes, unrelated columns) is left out.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE account_owner_type AS ENUM ('user','group','system');
CREATE TYPE account_status AS ENUM ('active','frozen','closed');
CREATE TYPE account_type AS ENUM ('user_main','group_pool','group_emergency_fund','chiuba_operating','mfb_mirror','suspense');
CREATE TYPE ledger_entry_type AS ENUM ('debit','credit');
CREATE TYPE transaction_status AS ENUM ('pending','processing','success','failed','reversed');

CREATE TABLE transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text,
  transaction_type text NOT NULL,
  status transaction_status NOT NULL DEFAULT 'pending',
  total_amount bigint NOT NULL CONSTRAINT transactions_total_amount_check CHECK (total_amount >= 0),
  idempotency_key text CONSTRAINT transactions_idempotency_key_key UNIQUE,
  currency text DEFAULT 'NGN',
  initiated_by uuid,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_number text NOT NULL CONSTRAINT accounts_account_number_key UNIQUE,
  owner_id uuid,
  owner_type account_owner_type NOT NULL,
  account_type account_type NOT NULL,
  account_status account_status NOT NULL DEFAULT 'active',
  balance bigint NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'NGN',
  label text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  CONSTRAINT accounts_customer_balance_nonnegative CHECK (account_type = 'chiuba_operating' OR balance >= 0)
);

CREATE TABLE ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL CONSTRAINT ledger_entries_transaction_id_fkey REFERENCES transactions(id),
  account_id uuid NOT NULL CONSTRAINT ledger_entries_account_id_fkey REFERENCES accounts(id),
  entry_type ledger_entry_type NOT NULL,
  amount bigint NOT NULL CONSTRAINT ledger_entries_amount_check CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'NGN',
  balance_before bigint NOT NULL,
  balance_after bigint NOT NULL,
  reference_id uuid,
  reference_type text,
  description text,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(),
  entry_hash text NOT NULL CONSTRAINT valid_entry_hash CHECK (entry_hash ~ '^[a-f0-9]{64}$'),
  previous_hash text NOT NULL CONSTRAINT valid_previous_hash CHECK (previous_hash ~ '^([a-f0-9]{64}|GENESIS)$'),
  fee_amount bigint DEFAULT 0
);

CREATE TABLE group_emergency_fund_debts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL,
  cycle_number integer NOT NULL,
  member_id uuid NOT NULL,
  user_id uuid NOT NULL,
  group_cycle_contribution_id uuid NOT NULL UNIQUE,
  disbursement_transaction_id uuid NOT NULL,
  original_amount numeric NOT NULL CHECK (original_amount > 0),
  repaid_amount numeric NOT NULL DEFAULT 0 CHECK (repaid_amount >= 0),
  status text NOT NULL DEFAULT 'outstanding' CHECK (status IN ('outstanding','partially_repaid','repaid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  repaid_at timestamptz,
  last_reminder_sent_at timestamptz,
  reconciliation_note jsonb NOT NULL DEFAULT '{}'::jsonb,
  remaining_amount numeric GENERATED ALWAYS AS (original_amount - repaid_amount) STORED,
  CHECK (repaid_amount <= original_amount)
);

CREATE TABLE group_emergency_fund_debt_repayments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_id uuid NOT NULL REFERENCES group_emergency_fund_debts(id),
  amount numeric NOT NULL CHECK (amount > 0),
  repayment_type text NOT NULL CHECK (repayment_type IN ('voluntary','payout_deduction')),
  transaction_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (transaction_id, debt_id)
);
