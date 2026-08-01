-- Notification Roadmap Phase 1.5 — SC-09 (ticket taking longer than
-- expected). Own file/transaction, same ALTER TYPE isolation rule as every
-- other new value in this project.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'support_ticket_taking_longer';
