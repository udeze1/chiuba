-- Roadmap continuation, Feature 6 of 9 — MM-25/MM-26 (scheduled payment
-- executed/failed). Genuinely new: no "schedule a future payment" feature,
-- table, or endpoint existed anywhere in this codebase before this (unlike
-- the last three features, this one had no pre-provisioned schema waiting).
--
-- MVP scope: wallet-to-wallet transfer only (payment_type is a single-value
-- CHECK today, not a wider enum) — the clearest, most common "schedule a
-- payment" use case, executed through the exact same primitives
-- (transferBetweenAccounts, enforceRules, insertIdempotentTransaction) the
-- live POST /wallet/transfer route already uses, never a parallel
-- money-movement path. Extending to bills/airtime/data later is additive
-- (widen the CHECK, branch in scheduledPayments.ts), not a redesign.

CREATE TABLE IF NOT EXISTS scheduled_payments (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payment_type             TEXT NOT NULL CHECK (payment_type IN ('transfer')),
  recipient_account_number TEXT NOT NULL,
  amount                   BIGINT NOT NULL CHECK (amount > 0),
  description              TEXT,
  scheduled_for            TIMESTAMPTZ NOT NULL,
  status                   TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'executed', 'failed', 'cancelled')),
  transaction_id           UUID REFERENCES transactions(id),
  failure_reason           TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  executed_at              TIMESTAMPTZ
);

-- The scheduler job's real query: due, still-pending payments.
CREATE INDEX IF NOT EXISTS idx_scheduled_payments_due
  ON scheduled_payments (scheduled_for)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_scheduled_payments_user
  ON scheduled_payments (user_id, scheduled_for DESC);

ALTER TABLE scheduled_payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON scheduled_payments FOR ALL TO service_role USING (true);

CREATE POLICY scheduled_payments_self_read ON scheduled_payments FOR SELECT
  USING (auth.uid() = user_id);

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'scheduled_payment_executed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'scheduled_payment_failed';
