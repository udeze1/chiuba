-- Notification Roadmap Phase 1.6 — IG-04 (phone verified). Own
-- file/transaction, same ALTER TYPE isolation rule as every other new value
-- in this project.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'phone_verified';
