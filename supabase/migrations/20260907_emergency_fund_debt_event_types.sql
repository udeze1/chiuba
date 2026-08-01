-- Emergency Fund Debt Attribution & Recovery — schema (4/6).
-- 5 new event_type enum values for GS-44 through GS-48 (Canonical Event
-- Registry, backend/src/lib/eventRegistry.ts). Purely additive — existing
-- enum values and all existing rows are untouched.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'emergency_fund_debt_created';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'emergency_fund_covered_default';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'emergency_fund_debt_outstanding_reminder';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'emergency_fund_debt_repaid';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'emergency_fund_reserve_low';
