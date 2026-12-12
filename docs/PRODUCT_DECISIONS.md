# Product Decisions / Architecture

A durable record of product-level policy decisions that flip a config flag
rather than change code — so "which way is this set right now, and why" has
one place to look instead of being archaeology through prompt history.

---

> Policy decisions, pending approvals, launch blockers and Stage 2 boundaries are recorded in `docs/FOUNDER_DECISION_REGISTER.md`; read it first.

---

## Group Health

**Decision (MVP / Early Launch):** Group Health is fully calculated and
immediately recalculated on every relevant event, but does not block
anything except the one explicit activation requirement below.

### What's live today

- **Fully calculated**: `computeGroupHealth()` (`backend/src/lib/groupHealth.ts`)
  computes the real composition (40%) + performance (60%) score for every
  group, stored on `groups.group_health_score` plus a historical
  `group_health_snapshots` row on every computation.
- **Immediately recalculated** (not just nightly) on:
  - Member joins (`POST /groups/join`, invite acceptance)
  - Member leaves (`POST /:groupId/leave`)
  - Member removal, including automatic removal for consecutive missed
    contributions (`removeDefaultingMember`, `groupMembership.ts`)
  - Contribution completed (`POST /groups/contribute`)
  - Contribution missed (`runMissedContributionDetection`, `groupCycles.ts`)
  - Leadership transfer, both the voluntary route and the automatic
    leader-leaves-with-succession path
  - Group activation (baseline score)
- **Nightly scheduler**: no longer the primary path to a fresh score —
  it's a reconciliation pass on top of the event-driven recalculation above.

### What's intentionally NOT enforced (MVP / Early Launch)

Group Health must **not** block:
- Group creation
- Group activation
- Group continuation (ongoing contributions/payouts)

The health engine is fully operational and visible (admin dashboard, group
detail views) but **informational only** for MVP.

The **only** activation requirement is:
- `MIN_GROUP_MEMBERS` = 5 active members (`backend/src/config/groupSavingsConfig.ts`)

`GROUP_HEALTH_CONFIG.ENFORCE_ON_ACTIVATION` is `false`. Group Health ≥ 60 is
**not** enforced at activation.

### Policy history (so future reversals don't require re-deriving context)

1. Originally `false` — first Groups MVP pass, deliberately relaxed for beta
   (manually-vetted groups, operational trust instead of automatic gating).
2. Briefly set `true` — a later "Contribution & Group Rules" pass asked for
   the gate to go live.
3. Reverted to `false` — this decision. Confirmed as the current MVP/Early
   Launch policy.

### Future production configuration

When ready to enforce post-launch, this is a **config-only** flip — no
redesign, no new code path, the check already exists in `rules.ts`'s
`group_activate` rule and simply short-circuits today:

```ts
GROUP_HEALTH_CONFIG.ENFORCE_ON_ACTIVATION = true;
GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE = 60; // already the value today, just becomes enforced
```

### Not affected by this flag

`GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE` (60) is also read live by a
**separate, already-enforced** gate: Early Payout eligibility
(`rules.ts`'s `early_payout` rule requires the group's health score to be
at or above this same floor). That check is independent of
`ENFORCE_ON_ACTIVATION` and stays enforced regardless — Early Payout was
always meant to be a live MVP feature, unlike activation enforcement, which
is deliberately deferred.

No frontend changes were required for this decision.

> **Four operating principles (2026-11-30):** this document's pillars are read through the Matching / Balancing / Risk Management / Trust & Transparency framework — see `docs/CHIUBA_FOUR_PRINCIPLES_OPERATING_FRAMEWORK.md` and register decision D-FP-01 (Part 10 of `docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`). Its gaps FP-M/B/R/T are launch-readiness items alongside the pillars.
