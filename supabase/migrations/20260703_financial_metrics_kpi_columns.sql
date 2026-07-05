-- Layer 15: Add KPI columns to financial_metrics
-- failed_count, reversed_count, success_rate: transaction health tracking
-- utility_volume, transfer_volume: platform-level four-trade breakdown

ALTER TABLE financial_metrics
  ADD COLUMN IF NOT EXISTS failed_count    INTEGER     DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reversed_count  INTEGER     DEFAULT 0,
  ADD COLUMN IF NOT EXISTS success_rate    NUMERIC(5,4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS utility_volume  NUMERIC(15,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS transfer_volume NUMERIC(15,2) DEFAULT 0;
