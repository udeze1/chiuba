-- Notification Roadmap Phase 1.10 — GS-38 (payout delayed). Own
-- file/transaction, same ALTER TYPE isolation rule as every other new value
-- in this project.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'payout_delayed';
