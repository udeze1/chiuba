-- CBN Liveness Verification, backfill — grandfathers every account that
-- existed before this feature shipped.
--
-- Context: identity_verification.selfie_verified has existed as a schema
-- column since the original untracked baseline, provisioned but never
-- wired up. rules.ts's enforceRules() is about to start reading it (a new
-- rule gating money-movement/group-lifecycle actions on it, per CBN's
-- 12 March 2026 Instant Payment Guidelines requiring a liveness check for
-- online account opening). Confirmed live, read-only, 2026-09-24: 5,746
-- profiles, 5,746 identity_verification rows, 0 with selfie_verified=true —
-- every existing user would fail the new check the instant it ships.
--
-- This is the mitigation: every account that exists as of this migration
-- is grandfathered — set to selfie_verified=true, since it onboarded under
-- the rules that existed at the time, before liveness was ever required.
-- From this point forward, ONLY new signups start at false, and the new
-- onboarding screen (LivenessCheckScreen, between VerifyIdentityScreen and
-- CreatePin) requires clearing it before a new user ever reaches a state
-- where they'd call a money-movement route anyway. In normal operation the
-- backend rule this unblocks is a defense-in-depth backstop, not something
-- that touches real traffic.
--
-- One-time, additive-only: no schema change, no column added, updates an
-- existing column's value for existing rows only. Never re-run destructively
-- — safe to re-run (idempotent: only touches rows still false), but there is
-- no future population this should ever apply to again once genuine
-- liveness verification is live.

UPDATE public.identity_verification
SET selfie_verified = true,
    updated_at = now()
WHERE selfie_verified IS DISTINCT FROM true;
