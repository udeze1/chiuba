-- Roadmap continuation, Feature 7 of 9 — RL-05 (Emergency Fund proactive
-- eligibility). No new job, no new table: trust.ts's daily recompute already
-- computes emergency_access (true only for the respected/elder trust bands,
-- see trust_engine's band-limits table) and has done so since the Trust
-- Engine was built — it just never had a caller checking it. Fires on the
-- real crossing into eligibility, same pattern as IG-08/IG-09.

ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'emergency_fund_eligible';
