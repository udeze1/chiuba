-- Notification Roadmap Phase 2.2 — MM-14 (proactive low-balance warning,
-- tied to an upcoming known group contribution due date/amount). Own
-- file/transaction, same ALTER TYPE isolation rule as every other new value
-- in this project.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'low_balance_warning';
