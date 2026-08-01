-- Notification Roadmap Phase 1.2 — MM-24 (chargeback resolved). New event
-- type for the real refund-crediting logic being added to
-- PATCH /support/admin/chargebacks/:caseId/resolve. Own file/transaction —
-- a new enum value can't be used in the same transaction that creates it,
-- same rule this project has followed since 20260731b. Named 20260730d to
-- sit with the other Customer Support production-build migrations (Layer
-- 17, chargeback_cases already exists from that pass) rather than dated
-- today.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'chargeback_resolved';
