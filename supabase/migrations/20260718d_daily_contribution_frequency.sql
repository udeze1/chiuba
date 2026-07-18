-- Adds 'daily' as a valid contribution_frequency, requested explicitly for
-- the Create Group screen (Group Savings production-readiness pass). Purely
-- additive — does not touch trust ranking, payout eligibility, emergency
-- fund, or any Rule Engine logic. Application code (groupCycles.ts's
-- FREQUENCY_DAYS, groups.ts's create/PATCH validation) is updated alongside
-- this migration so an unrecognized frequency never silently falls back to
-- weekly's 7-day interval for a group actually meant to run daily.
ALTER TYPE contribution_frequency ADD VALUE IF NOT EXISTS 'daily';
