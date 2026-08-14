-- Cross-Account / Collusion Intelligence (Final Production Closure, item 4)
--
-- Additive, evidence-based intelligence layer. Not a second fraud system —
-- feeds the existing fraud.ts's enrichWithNetworkContext() stub and reuses
-- the existing "signals, not accusations" convention already established by
-- fraud_flags/risk_signals (observe -> record -> AML reviews, never auto-block).
-- Scheduled/batch, not per-request — same shape as Capital Intelligence's
-- retention rollup and Obligation Intelligence's recurring-pattern detector.
--
-- Three concrete, bounded signals (deliberately not a full graph-cycle
-- algorithm — see docs/archive note for what's explicitly deferred and why):
--   shared_device_cluster    — >=2 distinct users sharing a device fingerprint
--   reciprocal_transfer_pair — a pair of accounts transferring back and forth
--                              repeatedly within a rolling window
--   fan_concentration        — one account receiving from / sending to an
--                              unusually large number of distinct counterparties
--                              in a short window (classic smurfing/mule indicator)

CREATE TABLE cross_account_signals (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_type        text NOT NULL CHECK (signal_type IN ('shared_device_cluster', 'reciprocal_transfer_pair', 'fan_concentration')),
  primary_user_id    uuid NOT NULL REFERENCES auth.users(id),
  related_user_ids   uuid[] NOT NULL DEFAULT '{}',
  confidence         numeric NOT NULL CHECK (confidence >= 0 AND confidence <= 100),
  evidence           jsonb NOT NULL DEFAULT '{}',
  window_start       timestamptz,
  window_end         timestamptz,
  detected_at        timestamptz NOT NULL DEFAULT now(),
  idempotency_key     text UNIQUE,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_cross_account_signals_primary_user ON cross_account_signals (primary_user_id, detected_at DESC);
CREATE INDEX idx_cross_account_signals_related_users ON cross_account_signals USING gin (related_user_ids);
CREATE INDEX idx_cross_account_signals_type ON cross_account_signals (signal_type);

ALTER TABLE cross_account_signals ENABLE ROW LEVEL SECURITY;

CREATE POLICY backend_service_role ON cross_account_signals FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY cross_account_signals_select_service_only ON cross_account_signals FOR SELECT USING (auth.role() = 'service_role');
CREATE POLICY cross_account_signals_insert_service_only ON cross_account_signals FOR INSERT WITH CHECK (auth.role() = 'service_role');
CREATE POLICY cross_account_signals_update_service_only ON cross_account_signals FOR UPDATE USING (auth.role() = 'service_role');
CREATE POLICY cross_account_signals_no_delete ON cross_account_signals FOR DELETE USING (false);
