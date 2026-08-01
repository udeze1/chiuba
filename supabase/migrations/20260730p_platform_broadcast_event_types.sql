-- Notification Roadmap Phase 2.3 — Platform Broadcast System
-- (RT-02 proactive incident/outage notice, RL-10 new feature announcement,
-- RL-11 policy/terms update notice). Own file/transaction, same ALTER TYPE
-- isolation rule as every other new value in this project (3 values in one
-- file, same precedent as 20260730j's GS-33 + RL-04 pair).

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'incident_notice';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'feature_announced';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'policy_update_notice';
