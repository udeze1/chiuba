-- Notification Roadmap Phase 2.1 — MM-18 (weekly/monthly money summary).
-- Own file/transaction, same ALTER TYPE isolation rule as every other new
-- value in this project.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'money_summary_generated';
