-- AI Operational Layer V1, Phase 2 — the AI layer's own lifecycle events
-- (architecture doc Section 7): ai_finding_created, ai_finding_critical,
-- ai_analysis_failed. Additive-only, same pattern as 20260930c's four
-- Phase 1 security event types.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'ai_finding_created';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'ai_finding_critical';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'ai_analysis_failed';
