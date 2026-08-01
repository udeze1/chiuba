-- Notification Roadmap Phase 1.3 — SR-15 (biometric setting changed). New
-- event type for the new PATCH /auth/biometric endpoint. Own file/transaction,
-- same ALTER TYPE isolation rule as every other new value in this project.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'biometric_setting_changed';
