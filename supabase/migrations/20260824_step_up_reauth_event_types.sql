-- Roadmap continuation, Feature 3 of 9 — SR-17/SR-18/SR-19. No new tables
-- needed: risk_profiles.risk_state (normal/watch/review/restricted) already
-- exists and already gates real behavior (rules.ts's hard block on
-- 'restricted', riskPolicy.ts's manual-review hold on 'watch'/'review' for
-- withdrawals/utility payments) — these three events are that same signal
-- finally reaching the user, wired at fraud.ts's recomputeRiskProfile().

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'reauth_required';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'account_restricted_pending_review';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'additional_verification_required';
