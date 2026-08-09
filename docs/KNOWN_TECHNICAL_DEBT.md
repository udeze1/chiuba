# Known Technical Debt

**This is the permanent, standing record of real gaps and limitations in
shipped/frozen code that are consciously not being fixed as part of normal
work.** It exists so nobody has to rediscover these from a chat transcript
six months from now.

This is a different kind of tracker from the other two in `docs/`:
- `docs/WHAT_NOT_DONE_YET.md` — notification *events* that don't fire yet
  because the underlying feature isn't built. Narrow, event-by-event.
- `docs/RECOMMENDATIONS.md` — optional architectural *improvements*. Nothing
  here is broken; these are things that would be nice, never required.
- **This file** — real, accepted limitations in code that already shipped
  and is frozen. Not broken in the sense of "produces wrong answers," but a
  known edge case, a missing safeguard, or a genuinely absent capability
  that a future feature might collide with.

**How to use this file:**
- Never delete a row. If something gets fixed, mark it `[x] Resolved
  (YYYY-MM-DD)` with a one-line pointer to what fixed it, and leave it in
  place as history.
- If you find a new one, add it here immediately, in the same format:
  what it is, where it lives, why it exists, what could actually go wrong,
  and what would need to happen to close it.

---

## Group Savings & Emergency Fund

### [ ] Leader removal can leave a group with no leader

- **Where:** `backend/src/lib/groupMembership.ts`, `removeDefaultingMember()`.
- **What:** The function has zero role-awareness — it soft-removes whoever
  hit the consecutive-miss threshold, whether they're a regular member or
  the group's leader. Unlike leaving (`/leave`, which uses
  `leave_group_with_succession_atomic` to auto-promote a successor) or
  transferring leadership, automatic removal never checks `role` and never
  promotes anyone.
- **Found:** 2026-08-01, during the Emergency Fund Debt Attribution &
  Recovery final audit (see `docs/archive/BACKEND_REVIEW_EMERGENCY_FUND_DEBT.md`),
  while verifying that debt tracking behaves correctly regardless of the
  removed member's role. Live-verified via test (scenario 11 in
  `backend/tests/groupSavings/emergency-fund-debt.test.ts`): removing a
  defaulting leader leaves `group_members` with zero active leaders for
  that group.
- **Real-world impact:** A group whose leader defaults 2 consecutive cycles
  ends up leaderless — no one can approve join requests, transfer
  leadership again, or take the leader-only actions this app currently
  gates behind `role='leader'`. The group doesn't break financially (payouts
  and contributions aren't leader-gated), but its administration stalls.
- **Why not fixed yet:** Pre-existing, frozen code (Group Savings,
  frozen 2026-07-18) — not something Emergency Fund Debt Attribution &
  Recovery caused or made worse. Per CLAUDE.md §17's change policy, this
  needs an explicit decision to touch frozen work, not a silent fix
  bundled into an unrelated feature.
- **What would close it:** A product decision on succession logic for
  *automatic* removal — the same successor-ranking (`rankPayoutOrder`) the
  atomic leave-with-succession RPC already uses could plausibly be reused
  here, but that's a real design choice (does removal need the same
  "no eligible successor → block" fallback leaving does?), not just a
  copy-paste.

### [ ] Refund/chargeback money-movement architecture doesn't exist

- **Where:** `backend/src/routes/support.ts`'s chargeback resolution
  (`PATCH /support/admin/chargebacks/:caseId/resolve`).
- **What:** Resolving a chargeback case as `"refunded"` only updates the
  case/ticket status. It never calls `creditAccount()` or posts a `refund`
  transaction. No money actually moves.
- **Found:** Originally flagged 2026-07-17 (`docs/WHAT_NOT_DONE_YET.md`,
  MM-23/MM-24 entries) and independently in `docs/RECOMMENDATIONS.md`
  R-028. Re-confirmed 2026-08-01 during the Emergency Fund Debt final audit
  when checking whether a reversed/refunded contribution could retroactively
  need Emergency Fund debt attribution.
- **Real-world impact:** Marking a chargeback "refunded" today is
  cosmetic — the customer doesn't get their money back through this flow.
  Separately, because no real contribution-reversal mechanism exists at
  all, a contribution that was already counted as "paid" (and therefore
  never fed Emergency Fund debt attribution) can never later need
  retroactive debt attribution — that specific interaction is provably
  impossible today, precisely because this gap exists. If a real refund
  mechanism is ever built, Emergency Fund debt attribution's assumption
  ("a successful contribution stays successful") would need to be
  revisited for that new interaction specifically.
- **Why not fixed yet:** No product/legal spec exists yet for how a refund
  should actually work (which account absorbs it, whether it affects the
  group pool or comes from the platform, whether it needs a compensating
  ledger entry chain). Building it speculatively would mean guessing at
  money-movement rules — exactly what CLAUDE.md §15 warns against.
- **What would close it:** A real product decision on refund mechanics,
  then wiring `creditAccount()`/a `refund` transaction (the type is already
  provisioned in the transaction-type enum) into the resolution endpoint.

### [ ] `GET /admin/groups/:groupId`'s Emergency Fund extension has no HTTP-level test

- **Where:** `backend/src/routes/admin.ts`, the per-member `outstandingEfDebt`
  and group-level `efBalance`/`efOutstandingDebt` fields added 2026-08-01.
- **What:** This codebase has no established pattern for HTTP-layer tests
  on admin routes at all (confirmed by checking the existing test suite —
  every test in `backend/tests/` calls library functions directly, never
  routes). The new fields are built from `getEmergencyFundDebtSummary()`
  (`backend/src/lib/analytics.ts`), which *is* tested directly, but the
  route wiring itself — the actual HTTP response shape an admin dashboard
  would consume — is unverified beyond a TypeScript compile check.
- **Found:** 2026-08-01, Emergency Fund Debt Attribution & Recovery final
  audit, explicitly checking "reporting consistency."
- **Real-world impact:** Low — the underlying aggregation is tested, and
  the route is a straightforward additive read. But a real bug in the
  route glue itself (wrong field name, wrong join, silently swallowed
  error) wouldn't be caught until a human looks at the admin dashboard.
- **Why not fixed yet:** Would require introducing a new testing pattern
  (an HTTP-layer/supertest-style harness) to this codebase specifically for
  one route — a disproportionate amount of new infrastructure for a single
  additive field set, and not something to bolt on unilaterally mid-feature.
- **What would close it:** Either a deliberate decision to add HTTP-layer
  testing to this codebase generally (a real infrastructure investment,
  not a one-off), or at minimum a manual verification pass against a real
  admin session before the admin dashboard actually ships this data to a
  human.

### [ ] No cross-account/coordinated-default (collusion) detection

- **Where:** N/A — doesn't exist anywhere in this codebase.
- **What:** There is no mechanism anywhere that looks for patterns *across*
  accounts — shared devices, coordinated timing, groups of accounts
  defaulting in sync to drain a shared Emergency Fund, referral rings, etc.
  `fraud.ts`'s `NetworkContext` type (`senderReputation`,
  `recipientReputation`, `deviceReputation`, `sharedDeviceCluster`,
  `crossAccountLinks`) is a real, defined type whose enrichment function
  (`enrichWithNetworkContext()`) unconditionally returns all-`null` and is
  never called — an explicitly labeled "Reserved for Phase 2" stub.
- **Found:** Originally scoped out during the Group Savings scheduling
  architecture audit; re-confirmed via exhaustive grep during the Emergency
  Fund Debt Attribution & Recovery plan (2026-08-01) specifically because
  the feature's own risk section needed to state clearly what it does and
  doesn't cover.
- **Real-world impact:** A ring of coordinated accounts could in principle
  exploit any single-user-scoped defense (Trust penalties, the repeated-EF-
  reliance flag, free-rider detection) by spreading defaults across
  multiple accounts. Single-account detection genuinely can't see this.
- **Why not fixed yet:** No existing pattern anywhere in this codebase to
  extend — this would be a first-of-its-kind subsystem (device
  fingerprinting, cross-account graph analysis, or similar), a
  significantly larger feature than anything it would be bundled into.
- **What would close it:** A dedicated design pass once there's a real
  signal that this is an active risk (e.g., observed abuse patterns) rather
  than building speculative fraud infrastructure ahead of demonstrated need.

### [ ] A sitting leader isn't retroactively demoted for defaulting elsewhere

- **Where:** `backend/src/lib/rules.ts`'s `enforceRules()` eligibility gate
  for Emergency Fund debt (`group_create`/`group_join`/`group_lead_transfer`).
- **What:** Distinct from the leaderless-group gap above — this is about
  someone who is *already* leading Group A in good standing, then
  separately defaults and accrues Emergency Fund debt in Group B. The
  eligibility gate blocks them from *becoming* a leader anywhere new; it
  does not touch their existing leadership of Group A.
- **Found:** 2026-08-01, confirmed as an explicit scope decision with the
  user before building the Emergency Fund Debt eligibility gate (not a
  gap discovered after the fact).
- **Real-world impact:** A member with real outstanding debt elsewhere
  keeps full leadership authority over an unrelated group, which some
  members might reasonably expect to be affected.
- **Why not fixed yet:** No mechanism for involuntary leader removal exists
  anywhere in this codebase (see the leaderless-group gap above — the
  *only* thing that removes a leader today is the same defaulting-member
  path, which itself doesn't handle leaders specially). Confirmed
  acceptable scope with the user rather than built speculatively.
- **What would close it:** The same successor/removal-for-leaders design
  decision as the leaderless-group gap above would need to exist first,
  before this could reuse it.

### [ ] Admin notifications for Emergency Fund debt events are deferred

- **Where:** GS-44 through GS-48 (`backend/src/lib/eventRegistry.ts`).
- **What:** All 5 new Emergency Fund debt events notify a member or a group
  leader. None notify a platform admin.
- **Found:** 2026-08-01, explicitly scoped as optional in the original
  feature request ("Optional Admin events if architecture supports them").
- **Real-world impact:** None operationally — admins can already see this
  data via `GET /admin/groups/:groupId` and `GET /admin/operational-outcomes`
  on demand. This is about push-style awareness, not visibility.
- **Why not fixed yet:** No existing admin-alert bridge exists anywhere in
  this codebase's notification pipeline (it's entirely user-facing) —
  building one for 5 events specifically would mean inventing a new
  channel, not reusing an existing one.
- **What would close it:** A real decision on whether CHiUBA wants a
  general admin-alerting channel at all (which would then serve far more
  than just these 5 events), not a one-off addition here.

---

## Operational / Test Data Hygiene

### [ ] Pre-existing reconciliation mismatches and accumulated `ZZ_TEST` artifacts need a cleanup pass

- **Where:** Live database — `reconciliation_mismatches` (Emergency Fund
  Disbursement / payout / `mfb_mirror` checks), plus accumulated
  `ZZ_TEST`-prefixed profiles, groups, and transactions from this project's
  long testing history generally.
- **What:** A full reconciliation run (2026-08-09, during the Intelligence
  History/Audit-Trail Integrity Repair) found 12-14 mismatches — all traced
  to `ZZ`-prefixed synthetic test transactions (unbalanced Emergency Fund
  disbursement entries, orphaned EF debt references, a stale `mfb_mirror`
  variance) — plus hundreds of `ZZ_TEST`-prefixed groups/profiles/rows
  accumulated across the whole session's verify scripts. None of it is real
  user data or a live production defect.
- **Found:** 2026-08-09, incidentally, while running reconciliation as a
  regression check for the Intelligence History Trigger Repair (unrelated
  to what that pass actually changed).
- **Real-world impact:** None today — `ZZ_TEST` rows are already excluded
  from reconciliation's real-data checks by convention (see the Platform
  Accounts entry in `CLAUDE.md` §17), and this is a pre-launch/dev
  environment. Left alone indefinitely, it's just accumulating noise that
  makes future reconciliation runs and dashboards harder to read at a glance.
- **Why not fixed yet:** Explicitly deferred — not a current defect, not
  blocking, and out of scope for the task that found it. Cleanup touches
  many tables at once and deserves its own deliberate pass rather than
  being bundled into an unrelated fix.
- **What would close it:** A dedicated final full-system cleanup pass:
  purge/deactivate the accumulated `ZZ_TEST` rows platform-wide (extending
  the existing precedent — see "90 stray `ZZ_TEST_*` groups deactivated" in
  `CLAUDE.md` §17), then re-run reconciliation to confirm zero remaining
  mismatches once test noise is gone.

---

## Platform-wide (carried forward from earlier frozen-baseline reviews)

These are already recorded in `CLAUDE.md` §17's frozen-baseline
carry-forward notes; listed here too so this file is a genuine single
place to scan, not a partial one.

### [ ] No session/device revocation
- **Where:** Security Architecture (Layer 18, frozen 2026-07-21).
- **What:** No way for a user (or admin) to remotely log out a specific
  device/session.
- **Why not fixed yet:** Not required for MVP; a real UX/security decision
  on what "revoke" should look like hasn't been made.

### [ ] CORS unrestricted
- **Where:** Security Architecture (Layer 18, frozen 2026-07-21).
- **What:** No CORS allowlist configured.
- **Why not fixed yet:** Needs a real list of legitimate origins (web admin
  dashboard, any future web app) before it can be locked down without
  breaking something.

### [ ] Untracked schema baseline drift
- **Where:** Infrastructure & DevOps (Layer 19, documented 2026-07-21),
  `docs/INFRASTRUCTURE_ARCHITECTURE.md`.
- **What:** The live database schema has drifted ahead of what's fully
  captured in tracked migration files at various points in this project's
  history (partially reconciled 2026-07-28, see the "Reconcile migration
  history" commit) — `supabase/schema.ts` (regenerated from the live DB) is
  itself evidence of this, not a fix for it.
- **Why not fixed yet:** Would require a full migration-history audit and
  backfill; not blocking as long as `schema.ts` stays regenerated from the
  live database, which is the current working mitigation.

### [ ] Phone-number-as-account-number parity blocked on VFD
- **Where:** Wallet & Ledger (frozen 2026-07-16).
- **What:** Users' virtual account numbers don't match their phone numbers,
  which VFD may or may not support as a commercial option.
- **Why not fixed yet:** Blocked on VFD's commercial answer, not an
  engineering gap.

### [ ] VFD sandbox access still not available
- **Where:** Transfers & Payments (frozen 2026-07-19), Infrastructure &
  DevOps.
- **What:** Everything provider-facing (deposits, withdrawals, webhooks,
  NIN-only verification) is mock-mode-verified only. Real credentials are a
  separate precondition from the code being ready.
- **Why not fixed yet:** External dependency — waiting on VFD, not
  something this team can close unilaterally.

---

## Deliberately deferred features (pointer only — see their own docs)

Not technical debt in the sense above (nothing is broken or half-built) —
whole product features intentionally not started. Kept here as a pointer
so this file is genuinely comprehensive, not duplicated in full:

- **Cashback (RW-06)** and **Personal Savings Goals (RW-01/02/03)** —
  deferred by explicit product-scope decision. See `docs/WHAT_NOT_DONE_YET.md`.
- **Invitation Network** and **Emergency Loan** — both fully deferred,
  gated behind real product/legal decisions (Emergency Loan specifically
  behind FCCPC licensing). See `docs/post-launch/invitation-network-and-emergency-loans.md`.
- **Paid Early Access** — infrastructure exists, disabled via
  `ENABLE_PAID_EARLY_ACCESS`. See `docs/post-launch/paid-early-access.md`.
- **Member-to-member group invitations** (as opposed to the leader-only
  invite and the public join-request workflow, both of which are live) —
  flagged off via `ENABLE_GROUP_INVITATIONS`. See `docs/PHASE_TWO_IMPLEMENTATION.md`.
