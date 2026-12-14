# OW-69: route change specification (NOT applied; the Auth and Admin routes are frozen areas)

The database function `apply_kyc_decision` and the phase-2 lock are tested (45/45). The routes must call the function and **check its result**; the lock (`20261118100500`) must land together with this change, never before.

## Today's behaviour (verified in the code)
| Writer | Where | Behaviour | Defect |
|---|---|---|---|
| Self-serve verification cleared | `auth.ts:341-348` | `Promise.all([kyc_profiles.upsert(tier 1), profiles.update(tier 1)])`, no `{error}` check | either write can fail silently; retry condition (`kyc_profiles.kyc_tier < 1`) is then false, so the profiles copy is never repaired |
| Sanctions hold | `auth.ts:375-376` | `Promise.all([kyc_profiles.upsert(sanctions_review), profiles.update(...)])` | same |
| Admin approve | `admin.ts:528-545` | `Promise.all([kyc_profiles.update, profiles.update, kyc_actions.insert])` | same; the audit row can vanish (0 rows on Chiuba-dev); `ORG_ID` non-UUID would drop it silently |
| Admin reject | `admin.ts:623-640` | same three statements | same |
| Liveness | `auth.ts:431+` | writes `identity_verification` only | does not touch the tier: no change needed |

## Required change (shape of the code; one call per route)
```ts
// auth.ts, cleared branch (replaces the Promise.all)
const { data, error } = await supabase.rpc("apply_kyc_decision", {
  p_user_id: userId, p_action: "verify_cleared", p_tier: 1, p_actor: null, p_org_id: ORG_ID,   // ORG_ID must be a UUID (OW-71)
  p_notes: null, p_idempotency_key: `kyc-verify:${userId}:${type}`,
});
if (error) { /* fail this step VISIBLY (500 and a logged, alertable error); never continue as if verified */ }
if (data?.outcome === "diverged_needs_sync") { /* raise an ops alert: the verification record and the profile disagree; do NOT report success */ }
if (data?.changed) { /* only now: emitEvent("identity_verification_completed"), credit the referral reward trigger */ }

// auth.ts, sanctions branch:   p_action: "sanctions_hold", p_tier: null, key `kyc-hold:${userId}:${attemptId}`
// admin.ts approve:            p_action: "approve", p_tier: newTier, p_actor: req.userId, p_notes: notes ?? null, key `kyc-approve:${kycUserId}:${requestId}`
// admin.ts reject:             p_action: "reject",  p_tier: null,    p_actor: req.userId, p_notes: reason,       key `kyc-reject:${kycUserId}:${requestId}`
```
Keep the existing `review_kyc` permission check and `logAdminAction` unchanged (the function cannot know who the actor is: the route proves it). The idempotency key must be stable per intended decision (a client request id for admin actions, so a double click replays instead of writing twice).

## Behaviour the function guarantees (tested)
One transaction for both tables and the audit row; both writes roll back together on any failure or timeout; the same key replays without writing; a self-serve verification never downgrades a higher tier; a divergence is reported (`diverged_needs_sync`), never hidden; admin tier 2 is never downgraded by a later self-serve verification; concurrent decisions serialise on row locks and always leave the two tables equal; `anon` and `authenticated` cannot call it; invalid action, tier, missing actor, missing notes and a non-UUID organisation id fail loudly.

## The three real Chiuba-dev records
Hashed ids `ab22209c`, `7a9add63`, `440f25ee`: created 2026-07-15, verification written about 2 seconds after creation, onboarding never completed, one account each with balance 0, no transactions. Repair would be `apply_kyc_decision(user, 'sync_profile', NULL, <actor>, <org>, '<reason>', '<key>')`, one audited call each. **Not executed; needs the founder's approval.** They hold nothing, so deferral has no customer consequence.

## Test and rollout order
1. Approve migrations `20261118100000` then, with the route change, `20261118100500`. 2. Change the four route sites and add route tests (success, either-write failure surfaced, replay, admin double click). 3. Apply the function migration; deploy the routes; verify with monitor F17; apply the lock only after the routes are live and F17 stays 0. 4. Rollback: lock first (`.down.sql`), then the function (`.down.sql`); audit rows keep their columns.
