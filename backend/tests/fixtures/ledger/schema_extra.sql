-- Minimal stand-ins for the other money tables the proposed ledger-integrity migration touches. Only the columns
-- and constraints that migration refers to; names match the live catalog (read 2026-10-25).
CREATE TABLE transaction_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES transactions(id),
  attempt_number integer NOT NULL,
  status text NOT NULL DEFAULT 'initiated',
  CONSTRAINT unique_attempt_per_tx UNIQUE (transaction_id, attempt_number)
);
CREATE TABLE settlement_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'open',
  CONSTRAINT settlement_batches_status_check CHECK (status = ANY (ARRAY['open'::text, 'processing'::text, 'settled'::text, 'failed'::text]))
);
CREATE TABLE group_cycle_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL, cycle_number integer NOT NULL, member_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  CONSTRAINT group_cycle_contributions_group_id_cycle_number_member_id_key UNIQUE (group_id, cycle_number, member_id),
  CONSTRAINT group_cycle_contributions_status_check CHECK (status = ANY (ARRAY['pending'::text, 'paid_early'::text, 'paid_on_time'::text, 'paid_late'::text, 'missed'::text, 'recovered'::text]))
);
CREATE TABLE payment_references (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES transactions(id),
  provider text, provider_reference text, status text,
  created_at timestamptz DEFAULT now()
);
