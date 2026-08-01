-- Real production bug found while building Feature 3/9 (SR-17/18/19):
-- risk_profiles.behavior_risk/identity_risk/overall_risk/trust_risk/
-- capacity_risk are all INTEGER columns, but fraud.ts's recomputeRiskProfile()
-- has computed and written 0-1 normalized fractional scores (explicitly
-- documented as "0-1" throughout the function) since at least the code as it
-- exists today. Every real call has been failing its upsert with "invalid
-- input syntax for type integer" (e.g. "0.6") and silently swallowing the
-- error via console.error — meaning `risk_profiles` has not received a
-- single correct write in an unknown but real span of live traffic.
--
-- The table already holds 6 rows, all stale and from an earlier, different
-- (pre-0-1-normalization) version of this scoring logic — values like
-- overall_risk=90 paired with risk_state='normal' are internally
-- inconsistent under today's thresholds (>=0.75 overall_risk means
-- 'restricted', not 90). Not backfilled/corrected here: recomputeRiskProfile()
-- is idempotent (upsert on user_id) and already runs after every fraud
-- detection and sanctions screening, so every affected user's row
-- self-corrects the next time real signals recompute it — the same
-- "let the real job re-derive it, don't hand-patch history" posture already
-- used elsewhere in this codebase.
--
-- double precision, not numeric(3,2): these are intelligence-layer signals,
-- not ledger amounts — no fixed-point/audit-precision requirement applies
-- (CLAUDE.md's immutable-ledger rules govern money movement, not this).
-- USING ...::double precision is lossless for the existing integer values
-- (90 -> 90.0, 1 -> 1.0, 0 -> 0.0).

ALTER TABLE risk_profiles ALTER COLUMN behavior_risk TYPE double precision USING behavior_risk::double precision;
ALTER TABLE risk_profiles ALTER COLUMN trust_risk     TYPE double precision USING trust_risk::double precision;
ALTER TABLE risk_profiles ALTER COLUMN identity_risk  TYPE double precision USING identity_risk::double precision;
ALTER TABLE risk_profiles ALTER COLUMN capacity_risk  TYPE double precision USING capacity_risk::double precision;
ALTER TABLE risk_profiles ALTER COLUMN overall_risk   TYPE double precision USING overall_risk::double precision;
