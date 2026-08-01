-- Notification Roadmap Phase 2.4 — RL-02 (KYC-incomplete gentle reminder).
-- Own file/transaction, same ALTER TYPE isolation rule as every other new
-- value in this project.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'kyc_incomplete_reminder';
