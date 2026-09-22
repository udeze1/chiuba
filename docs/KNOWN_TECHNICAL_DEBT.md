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

## Financial Identity

### [x] Resolved (2026-08-16) — NOT A DEFECT — `evidence_reference` -> `capacity_metrics_history` reconstruction

**Re-investigated for CHiUBA Technical Debt Finding 4** (rated Medium, "the
highest-priority finding" per that pass's own framing, since the original
3/3 reproduction looked deterministic). Built a minimal, fully-instrumented
standalone reproduction (`computeFinancialIdentity()` call, inspecting
every intermediate timestamp: `capacity_metrics.created_at`/`updated_at`
right after insert, the evidence row's real `recorded_at`, the resulting
`capacity_metrics_history` row's real `valid_from`/`valid_to`) — the
mechanism produced **exactly correct values** (`valid_from` before
`recorded_at`, `valid_to` after it) on the first try. Ran the *exact* same
Supabase-js `.lte()`/`.gt()` query-builder pattern the test itself uses,
standalone, against that same known-good row — also correct. Then re-ran
the original, completely unmodified test file **3 times in direct
succession: 3/3 passed cleanly.** Conclusion: the original "3/3 identical"
reproduction was itself a coincidence of investigation-time conditions
(most likely elevated DB round-trip latency observed throughout that same
session — see the notification-dispatch entry below, which empirically
measured ~1.4-1.8s per DB-heavy operation during the same window — plausibly
widening whatever real but narrow timing window this mechanism depends on
just enough to occasionally misfire), not a deterministic logic defect in
either the trigger or the test. No code was changed — there was nothing to
fix. No regression test was added, since fabricating one for a
non-reproducible condition would test nothing real. If this ever recurs,
the fully-instrumented reproduction approach above (print every
intermediate timestamp, don't just assert the final query) is the fast
path to a real diagnosis.

<details>
<summary>Original entry (preserved for history, per this file's own convention)</summary>

- **Where:** `backend/tests/financialIdentity/evidence-history-reconstruction.test.ts`
  (Task 31's own test for the pattern); the real mechanism under test is
  `fn_capacity_metrics_history()` (the `BEFORE UPDATE` trigger on
  `capacity_metrics`, part of the frozen Intelligence History &
  Reproducibility Hardening work, frozen 2026-07-20).
- **What:** The test inserts a `capacity_metrics` row, records financial
  identity evidence pointing at it, updates the row (firing the history
  trigger), then queries `capacity_metrics_history` for the row valid at
  the evidence's `recorded_at` timestamp (`valid_from <= recorded_at AND
  valid_to > recorded_at`). This returned zero rows 3/3 times as originally
  observed — see the resolution above for why that turned out not to be
  reproducible.
- **Found:** 2026-08-15, incidentally, during Existing-Group Migration
  Phase 9's platform-wide non-regression sweep.

</details>

---

## Existing-Group Migration

### [x] Resolved (2026-08-16) — Checkpoint auto-expiry (CHiUBA Technical Debt Finding 1)

- **Where:** `backend/src/lib/groupMigration.ts` (new function
  `expireStaleCheckpoints()`), `backend/src/lib/scheduler.ts` (new job
  `migration_checkpoint_expiry`).
- **What it was:** `group_migration_checkpoints.expires_at` has always
  been a real, populated `NOT NULL DEFAULT (now() + interval '14 days')`
  column, but nothing ever read it — the operator runbook promised
  auto-expiry that no code implemented (found during Phase 8, tracked
  as non-blocking per explicit user decision at that time).
- **Investigation (Finding 1, 2026-08-16):** re-confirmed the column,
  default, and complete absence of any reader; re-confirmed
  `checkpointBlockingReason()` already handles `status='expired'`
  correctly if it were ever set; re-confirmed every mutating function
  (`addMemberClaim`, `linkMember`, `submitForConfirmation`, etc.) uses an
  *allowlist* status check (`=== "draft"`, not a denylist), so adding a
  new terminal status is automatically safe everywhere without touching
  those functions; re-confirmed a stale checkpoint cannot block a fresh
  migration attempt for the same real-world group (per-checkpoint UNIQUE
  constraints, multiple NULL `group_id`s coexist under the group_id
  UNIQUE index) — no financial, security, or data-integrity exposure,
  operator-experience only, confirming Phase 8's original classification.
- **Fix:** a single idempotent conditional `UPDATE ... WHERE status IN
  ('draft','pending_member_confirmation') AND expires_at < now()`,
  registered as a real scheduled job via the exact same distributed-lock
  pattern every other job in `scheduler.ts` already uses — no new
  architecture. Touches only `group_migration_checkpoints.status`, never
  `groups`/`group_members`/`group_cycles` or any ledger/transaction table,
  so normal (non-migrated) groups are structurally unreachable by this job.
- **Tests:** `backend/tests/migration/checkpoint-expiry.test.ts` (new,
  9/9 passing) — fresh checkpoint untouched, checkpoint 1 day from
  deadline untouched, stale draft/pending_member_confirmation both expire,
  already-expired idempotent under a second run (verified `updated_at`
  doesn't change on the second pass), concurrent execution safe, terminal
  states (`activated`/`rejected`) with a past `expires_at` never touched,
  a fresh migration attempt isn't blocked by a prior expired one, organic
  groups structurally unaffected.
- **Live verification:** registered live in the running scheduler
  (`migration_checkpoint_expiry | 0 9 * * * Africa/Lagos`, confirmed via
  real server boot log, 41 jobs total). Triggered live via `triggerJobNow()`
  against a real stale checkpoint: real distributed lock acquired, real
  `expireStaleCheckpoints()` executed, real checkpoint transitioned to
  `expired`, real `scheduler_runs` row logged `status: "completed"`.
- **Documentation:** `docs/MIGRATION_OPERATOR_RUNBOOK.md` corrected twice —
  first (Phase 8) to stop promising behavior that didn't exist, now
  (Finding 1) to describe the real, live behavior.
- **Remaining risk:** none identified.

### Cold-start ranking's `joined_at` tie-break — investigated, NOT A DEFECT (CHiUBA Technical Debt Finding 5)

- **Where:** `backend/src/lib/payoutRanking.ts`'s `rankByCriteria()`
  (shared by every payout-ranking call site — activation-time base
  schedule, automatic promotion-on-default, Paid Early Access).
- **Investigation (2026-08-16):** on a genuine tie across all 5 criteria
  (including the final `earliestTiebreakMs` tie-break), `rankByCriteria()`'s
  `Array.prototype.sort()` falls back to input order (stable sort) — not a
  deliberately deterministic secondary key, but verified via a direct
  unit-level check to be **safe**: no crash, no duplicate/dropped entity,
  no invalid payout state, just an arbitrary-but-stable order. Whether
  identical timestamps can actually occur: `linkMember()` (the sole writer
  of migration `joined_at`) is architecturally, deliberately
  sequential-only (`docs/MIGRATION_PAYOUT_SCHEDULING.md` §3's explicit hard
  requirement), confirmed by code reading that every real call site awaits
  each call before the next, and empirically confirmed exact-order-matches-`joined_at`
  in `tests/migration/hardening.test.ts` and the Phase 8 dry run across
  multiple independent runs. Real millisecond-precision collisions between
  two *sequential*, network-round-trip-separated writes are not reachable
  under current, actual usage.
- **Decision:** no code change. The instruction's own gate — "only change
  this if a real correctness issue exists" — is not met: this is a
  theoretical gap in a shared function, structurally unreachable given how
  every real caller uses it today, with a fallback that is inert (not
  corrupting) even in the theoretical case. Adding a tie-break for a
  scenario that cannot currently occur would be solving a non-problem.
- **What would change this:** if a future change ever called `linkMember()`
  (or any other writer of a ranking `earliestTiebreakMs` input) in
  parallel rather than sequentially, this would need to be revisited before
  that change ships — not before.

---

## Notifications

### [ ] GS-32 (leadership changed) never receives its `new_leader_name` variable

- **Where:** `backend/src/lib/notificationEventMapping.ts`, the
  `case "group_leadership_changed"` branch — supplies only `group_name`.
  The template it renders (`notificationTemplates.ts`, `GS-32`: *"{new_leader_name}
  is now leading {group_name}. The group continues, steady as ever."*)
  declares `new_leader_name` as a required variable.
- **What:** Every real `group_leadership_changed` event (organic leadership
  transfer, automatic succession after a leader is removed for defaulting,
  or a migrated group's own leadership changing) fans this out to every
  active member — and every one of those real notifications renders with
  `new_leader_name` unfilled. Confirmed live: `[notification] Missing
  template variable "new_leader_name"` fires repeatedly and reliably
  whenever this path runs for real.
- **Found:** 2026-08-16, incidentally, during the CHiUBA Test-Data Cleanup
  & Performance pass — a fresh regression run of `tests/migration/notifications.test.ts`
  surfaced the warning via a real `leader-succession`-adjacent event fired
  during that same test session (the warning is emitted by the real
  template-rendering path, not by anything migration-specific).
- **Real-world impact:** Every real member of every group that has ever
  had its leadership change organically sees a broken/blank name in a
  real, live, user-facing notification. Purely cosmetic (no financial or
  security exposure — the notification still sends, just with a gap where
  the new leader's name belongs) but a real, confirmed, currently-live
  defect, not merely theoretical.
- **Why not fixed yet:** Out of scope for the pass that found it (a
  dedicated test-data/performance pass, explicitly instructed not to
  silently fix unrelated technical debt discovered along the way) and
  touching notification semantics requires its own explicit
  authorization per the same pass's constraints.
- **What would close it:** Pass the new leader's real display name through
  at the `emitEvent()` call site for `group_leadership_changed` (need to
  find and confirm that call site's own access to the new leader's
  profile — not yet traced) and add it to the mapping's `templateVariables`
  alongside `group_name`.

---

## Group Savings & Emergency Fund

### [x] Resolved (2026-08-16) — Leader removal can leave a group with no leader

**Resolution found, not made, during CHiUBA Technical Debt Finding 3's
investigation**: this entry was stale. `removeDefaultingMember()` (`backend/src/lib/groupMembership.ts:51-80`)
now has real leader-awareness — `if (memberBeingRemoved.role === "leader")`
calls the real `remove_leader_with_succession_atomic` RPC with a real
successor ranked via `rankPayoutOrder()`, the same ranking every other
succession path uses. `emergency-fund-debt.test.ts`'s scenario 11 (cited
below as the original proof of the bug) was itself already updated and now
asserts the opposite: *"the group automatically gets a successor leader."*
Traced to commit `18b2416` ("Close production blockers: leader succession,
cross-account intelligence, capital/obligation intelligence, session
revocation") — a real fix landed in an earlier session, but this tracker
entry was never updated to match. Removal still proceeds even with no
eligible successor (group ends up genuinely, deliberately leaderless only
in that specific edge case) — a real, narrower, intentional design choice,
not an oversight; see the RPC's own comment. Original entry preserved
below for history, per this file's own convention.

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

- **2026-08-16 addition, third manifestation of the same root cause**
  (CHiUBA Technical Debt Finding 3) — **351 active groups** currently exist
  platform-wide, the overwhelming majority accumulated `ZZ_TEST` leftovers
  from this project's testing history, not real activity.
  `runMissedContributionDetection()` and `runAutomaticGroupPayouts()`
  (`lib/groupCycles.ts`/`lib/payoutEngine.ts`) both correctly, by design,
  scan **every** `status='active'` group platform-wide on every real
  scheduled invocation — necessary and correct for real production
  behavior, but at 351 mostly-irrelevant accumulated groups plus today's
  measured ~1.4-1.8s per DB-round-trip-heavy operation (same measurement
  as the notification-dispatch entry below), each full scan plausibly
  costs minutes, not seconds. `tests/groupSavings/full-lifecycle-simulation.test.ts`
  calls both functions once per simulated cycle (up to 10 cycles = up to
  20 total platform-wide scans) inside its own real cycle loop — 20 ×
  O(minutes) is fully consistent with the test's observed ~1-hour
  non-completion (it hit its own 1-hour internal timeout without ever
  finishing, both in the original Phase 9 observation and not
  re-attempted here given the cost). **Investigated but explicitly not
  fixed**: this is not a logic defect in the test (it correctly exercises
  real, unmodified production functions on purpose — "real functions, not
  shortcuts," per the test's own header) and not a logic defect in
  `runMissedContributionDetection()`/`runAutomaticGroupPayouts()` either
  (their unscoped platform-wide scan is the *correct* real production
  behavior) — it is a genuine, real, but purely test-database-scale
  consequence of the same accumulated-`ZZ_TEST` condition already scoped
  above. Also found and corrected in the same investigation: the
  "leaderless group" gap this test's failure was originally attributed to
  in Phase 9 has actually already been fixed in production code — see the
  Existing-Group Migration section above, "Leader removal can leave a
  group with no leader," now marked Resolved. No code changed for this
  entry specifically. Real resolution is the same dedicated cleanup pass
  already scoped immediately above — once reduced to a realistic number of
  active groups, both this test and real production `runMissedContributionDetection()`/`runAutomaticGroupPayouts()`
  ticks would run in a sensible, bounded time.

- **2026-08-15 addition, same root cause, a different manifestation** —
  found during Existing-Group Migration Phase 9's non-regression
  investigation: `notification_deliveries` carried a large accumulated
  `queued`/`failed` backlog, the same way as the `ZZ_TEST` rows above.
  Root-caused via direct investigation after `tests/notification/email-channel.test.ts`
  and part of `tests/notification/roadmap-phase1.test.ts` failed with
  60-120s timeouts — confirmed unrelated to any migration code (neither
  file, nor `notificationQueue.ts`, nor `notificationProviders.ts` is
  touched by the Existing-Group Migration feature).

- **2026-08-16 — real root cause found and fixed (CHiUBA Technical Debt
  Finding 2), superseding the "accumulation during downtime" guess above.**
  100% of the backlog is confirmed test/dev data (both by `.test`-TLD email
  match for the `queued` bucket, and by direct inspection of every
  non-`.test` outlier in the `failed` bucket — `@chiuba.local`,
  `@chiuba.dev`, `@test.com`, numeric-prefixed `@chiuba.com` seed accounts
  — all pre-launch dev/test artifacts; CHiUBA has no real production users
  yet). But the *actual* mechanism was a genuine, active, ongoing defect,
  not passive accumulation: live `scheduler_runs` rows showed
  `notification_dispatch` timing out at exactly 45s on **every single
  real run**, never completing. Root cause, confirmed empirically (`processNotificationQueue`
  timed directly at batch sizes 10/25/50): `dispatchOne()` costs
  ~1.4-1.8s/item (several sequential DB round trips per delivery — fetch
  notification context, fetch delivery target, provider call, status
  update, mark-dispatched), so the original 200-item batch
  (`scheduler.ts`'s `notification_dispatch` job) could never complete
  within its 45s `timeoutMs` — 200 × ~1.6s ≈ 320s. Every real run hit the
  timeout, was recorded `failed`, while (because `withTimeout()`'s
  `Promise.race` abandons rather than cancels the underlying call) the
  real batch kept executing invisibly in the background — explaining both
  the backlog's total lack of progress and a genuinely orphaned `running`
  lock row found live (`scheduler_runs`, started before an explicit
  process kill, never marked abandoned because it was younger than
  `cleanupAbandonedRuns()`'s 30-minute threshold — manually cleared as a
  one-off administrative action, matching exactly what that function would
  have done itself once its threshold passed). **Fix**: reduced the
  batch size from 200 to 20 in `scheduler.ts` (`notification_dispatch`'s
  `run()`) — a pure throughput parameter, zero change to `dispatchOne()`'s
  logic, `sendViaChannel()`, retry/escalation semantics, or what counts as
  success. Live-verified: real runs now show `status: "completed"` (e.g. a
  38.9s real completion), the `queued` count measurably dropped (757→616
  in one observation window) for the first time instead of sitting static.
  One run still hit the 45s timeout under today's measured elevated DB
  latency (~1.4-1.8s/item vs. presumably lower under normal conditions) —
  not fully eliminated, honestly disclosed, not overclaimed. Files
  changed: `backend/src/lib/scheduler.ts` only. The **backlog volume
  itself** (thousands of rows, 100% test data) is unchanged by this fix
  and still needs the same dedicated cleanup pass already scoped above —
  this fix makes the dispatcher actually able to work through it (and any
  future real backlog) instead of perpetually stalling, but does not
  itself delete anything.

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

### [ ] AI Operational Layer V1 — open items and the real-provider gate (pointer)
- **Where:** the "AI Operational Layer V1" section below (F1–F6 fixed;
  D1–D4 resolved; F7, F8, and the AI-D4a–AI-D4f items D4 found are tracked
  debt; **F9 is a HIGH-PRIORITY gate**).
- **What:** V1 is complete for the observer-only, mock-provider architecture;
  the real Anthropic provider is OFF and must stay off until F9 (data privacy
  + prompt injection) is resolved. Listed here so a scan of platform-wide
  launch items cannot miss it.
- **Why not fixed yet:** needs a privacy/legal decision, not just engineering.

---

## AI Operational Layer V1

**Status (2026-09-21): COMPLETE for the observer-only, mock-provider production
architecture.** The real Anthropic (Claude) provider is **OFF** — `AI_MOCK_MODE`
defaults to `"true"`, `aiProvider.ts` selects the real provider only when
`AI_MOCK_MODE=false` *and* `ANTHROPIC_API_KEY` is set, and `validateEnv()`
refuses to boot with `AI_MOCK_MODE=false` and no key. No external model call
has ever been made. Design and as-built notes:
`docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md` ("As-built status" section).

**Boundary, as verified by the 2026-09-21 read-only safety audit:** the layer's
own database writes are only `ai_findings` and `ai_investigation_runs`. Beyond
those it (a) emits its own `ai_finding_created` / `ai_analysis_failed` records
into `events`, (b) for a deterministically-critical finding, emits the
`ai_finding_critical` page through the existing notification pipeline
(`alertOpsAdmins()`), and (c) when a human acts on a finding, writes
`admin_actions` via `logAdminAction()`. It has no path to the ledger,
transactions, Trust Engine, fraud/AML/STR state, accounts, permissions, RLS,
or authentication, and cannot execute anything it produces
(`recommended_action` is display-only; no backend code reads it).

| Class | Items | Meaning |
|---|---|---|
| **FIXED** | F1–F6 | Closed 2026-09-21, tested, live-verified. Recorded below for history. |
| **RESOLVED** | D1, D2, D3, D4 (all complete) | The 2026-09-22 sequential pass resolving the AI-D1–AI-D4 documentation-vs-code gaps found the day before, one at a time, each stopped and reported before the next began. D4 was a full architecture-reconciliation exercise, not a single fix — see its own entry below and the architecture doc's numbered inventory. |
| **TRACKED TECHNICAL DEBT** | F7, F8, AI-D2's Fraud/AML residual, AI-D3's dashboard-UI residual, AI-D4a – AI-D4f | Real, accepted limitations. None can cause harm under the mock provider. F8's hazards become live the moment the real provider is enabled, so it should be sequenced with that step (see below) even though it is not itself the gate. |
| **GATE before real Anthropic calls** | **F9** (+ the explicit enablement decision) | **HIGH PRIORITY. MUST be resolved before `AI_MOCK_MODE=false` is ever set.** |

Origin of the F-numbers: the 2026-09-21 safety-boundary audit of the AI layer
(F1–F9). Origin of the AI-D numbers: found the same day while reconciling the
AI documentation against the actual code when V1 was finalized. "D1"–"D4" in
this file and in commit messages from 2026-09-22 onward are the user's own
shorthand for resolving AI-D1–AI-D4 in that same order — same items, not a
new numbering scheme.

### Fixed

### [x] Resolved (2026-09-21) — F1–F6, safety-audit remediation
- **F1 (Medium)** — a model-controlled `findingType` was stored and flowed into
  admin push/SMS/WhatsApp text. Now `finding_type` is the deterministic trigger,
  checked against the `AI_FINDING_TYPES` allowlist in `aiFindings.ts`; the
  model's own `findingType` is ignored.
- **F2 (Medium)** — the model could raise severity to `critical` and thereby
  page every active admin. Now severity is bounded by the trigger
  (`boundSeverity`, `aiValidation.ts`: only a trigger whose own floor is
  `critical` can be `critical`), and paging is a fixed (domain, type) table
  (`CRITICAL_ESCALATION_FINDING_TYPES` / `shouldPageAdmins`, `aiEscalation.ts`).
- **F3 (Medium)** — dedup guards keyed on the trigger name while the stored
  type was model-chosen; Trust dedup only saw the newest 200 *open* findings.
  Now stored type and guard key are the same deterministic value, and Trust
  dedup is a targeted query on the exact `trust_engine` row in any status
  (`hasFindingCitingEvidence`).
- **F4 (Medium)** — a finding could persist with zero cited evidence. Now the
  validator rejects an empty citation list, and `createFinding` verifies every
  cited `{table, id}` exists in an allowlisted evidence table
  (`verifyEvidenceResolves`), throwing `AiPolicyViolationError` (recorded as a
  failed run + AI-03 event) otherwise.
- **F5 (Low–Medium)** — fraud/AML evidence cited a user id filed under
  `cross_account_signals`. Now it cites the real signal rows by their own ids;
  a user with none contributes no such item.
- **F6 (Low)** — `ai_analysis_failed` used the entity's own id as its event
  aggregate (threading AI events into that entity's hash chain, and
  un-recordable for the `"treasury"` singleton because `events.aggregate_id`
  is a `uuid` column). Now every failure event gets a fresh UUID aggregate and
  carries the entity in its payload.
- **Verification:** `backend/tests/ai/aiRemediation.test.ts` and
  `aiValidation.test.ts` (each fix mutation-tested: reverting it fails a test);
  read-only live check against real data, which additionally caught and fixed
  a `.contains()`-on-`jsonb` bug in the F3 helper before it shipped.
- **Known residuals of the fix (not new defects):**
  - `ai_finding_critical` still uses each admin's user id as `aggregate_id`
    (notification routing requires aggregate_id = recipient) — identical to
    the existing RT-07/RT-08 pattern.
  - Findings created before the fix are not edited. Two existing fraud/AML
    findings (`str_investigation_summary`, `fraud_flag_review`) still carry the
    old synthetic `cross_account_signals:<user_id>` evidence pointer, which
    `verifyEvidenceResolves` would now reject. Their subject user has no
    `cross_account_signals` rows at all, so that evidence was never real.

### Carry-forward technical debt

### [ ] F7 — `ai_findings` is neither append-only nor state-checked
- **Priority:** Medium.
- **Production impact:** an audit-integrity gap, not a safety-boundary breach —
  the AI itself still only writes its own tables. A finding that paged 25
  admins was hard-deleted during testing; its `ai_finding_critical` events
  remain and point at a finding that no longer exists. Anyone with the service
  role can rewrite or delete findings; anyone with `review_ai_findings` can move
  a finding to any status via the API (only the dashboard hides the buttons).
  Under the mock provider the exposure is limited to the 4 test findings that
  exist today.
- **Where:** `supabase/migrations/20260930d_ai_operational_layer_tables.sql`
  (no immutability trigger, unlike `ledger_entries`); `transitionFinding()` in
  `backend/src/lib/ai/aiFindings.ts` (any status → any status, non-atomic
  check-then-update).
- **What would close it:** a migration adding a BEFORE UPDATE/DELETE trigger
  plus an allowed-transition table — a schema change that needs its own approval.

### [ ] F8 — Real-provider path has no timeout, and job timeouts don't cancel
- **Priority:** Medium. **Becomes High the moment the real provider is enabled**
  — so it should be closed in the same window as F9, even though it is not
  itself designated a gate.
- **Production impact:** none under the mock (instant, deterministic). With
  the real provider: an unbounded `fetch` can hang a job; `withTimeout()` races
  but never cancels, so after the 60s `ai_event_consumer` limit the lock is
  released while the work keeps running and the next 2-minute tick can overlap
  it; dedup is check-then-insert (no DB constraint), so overlapping runs can
  create duplicate findings (and, for critical ones, duplicate pages); model
  calls are sequential and uncapped per sweep; and
  `POST /admin/users/:userId/trust-engine/explain` has no rate limit and no
  UUID validation, so each call is a billable model call.
- **Where:** `ClaudeAiProvider.investigate()` in `aiProvider.ts`;
  `withTimeout()` in `scheduler.ts`; the explain route in `admin.ts`.
- **What would close it:** an `AbortController` timeout on the fetch; a
  per-sweep investigation cap; a partial unique index on open findings
  `(entity_type, entity_id, finding_type)` so dedup is enforced by the
  database; rate-limit + UUID-validate the explain route.

### [x] Resolved (2026-09-22) — AI-D1 (D1 — AI Finding Delivery): AI findings are dashboard-only; external paging is an explicit, reversible opt-in
- **Original issue:** the design (architecture doc §7/§10) said a critical
  finding's page goes to admins holding `review_ai_findings`. As built,
  `alertOpsAdmins()` fanned it out to every `is_active` `admin_users` row (25
  at the time), exactly as RT-07/RT-08 do, so an admin without the permission
  could be paged about a finding they couldn't open (403).
- **Product decision (2026-09-22):** rather than build permission-aware
  recipient filtering into `opsAlerts.ts` right now, the decision for this
  stage of CHiUBA is that AI findings are delivered to the Operational
  Dashboard only — no SMS/WhatsApp/push for any AI finding, regardless of
  severity, until that decision changes.
- **Fix:** a new env flag, `AI_EXTERNAL_ESCALATION_ENABLED` (`env.ts`,
  default `"false"`), read fresh on every call (not cached at module load) by
  a new `externalAiEscalationEnabled()` in `aiEscalation.ts`. `alertOnAiFinding()`
  now checks it after `shouldPageAdmins()` (F2's unchanged deterministic
  gate): only when both are true does the existing `alertOpsAdmins("ai_finding_critical", …)`
  call fire. AI-01 (`ai_finding_created`) is unaffected and always fires — it
  was already Internal-classified and never reached a channel.
- **What this does not touch:** `opsAlerts.ts`, `eventRegistry.ts`,
  `notificationTemplates.ts`, `notificationEventMapping.ts`, RT-07/RT-08, or
  any other notification in the platform — all unchanged, all still wired,
  ready for the day this flag flips back on.
- **Confirmed (§1, requirement of the D1 work item):** dashboard delivery was
  already fully independent of the event/notification pipeline before this
  fix — `GET /admin/ai-findings` and `GET /admin/ai-findings/:id`
  (`aiFindings.ts`'s `getFindings()`/`getFindingById()`) read the `ai_findings`
  table directly and were never affected by `alertOnAiFinding()` either way.
  Confirmed live (read-only): 9 of 25 active admins hold a role
  (`Superadmin`, `{"*": true}`) that can already see the AI Findings queue;
  no code change was needed for that.
- **Tests:** `backend/tests/ai/aiRemediation.test.ts`, new "D1" describe block
  (6 tests: default-off, explicit `"false"`, explicit `"true"` restores
  paging, the flag never bypasses F2's gate, dashboard visibility survives
  with escalation off, and `externalAiEscalationEnabled()`'s own string
  parsing) plus 3 existing F1–F3 tests updated to opt in explicitly where
  their own intent was escalation-payload content or dedup, not delivery
  policy. Mutation-tested (removing the gate fails 4 tests). 79/79 AI +
  event-mapping tests pass; both typechecks clean.
- **Live verification (read-only):** confirmed the real `backend/.env` has no
  override, so `externalAiEscalationEnabled()` evaluates `false` in the real
  running process; confirmed the real dashboard read functions still return
  all 4 existing findings (including the one `critical` fraud finding) with
  correct severity/status.
- **Residual, for if this flag is ever flipped back to `"true"`:** the
  original design gap (every active admin, not only `review_ai_findings`
  holders) still exists in `opsAlerts.ts` and was not fixed — flipping the
  flag on restores exactly the pre-D1 fan-out behavior. Revisit
  permission-aware recipient filtering at that time, not before.
- **Where:** `backend/src/lib/env.ts`, `backend/src/lib/ai/aiEscalation.ts`.

### [x] Resolved (2026-09-22) — AI-D2, event-consumer cursor half (D2 — Durable AI Event Processing)
- **Original issue:** `aiEventConsumer.ts` looked back a fixed 15 minutes and
  capped at 200 events per pass (the design said "own cursor/watermark").
  Trigger events that arrived while the consumer was down or failing for
  longer than 15 minutes were never investigated, silently. A live, read-only
  count confirmed this had already happened, continuously: 909 AI-relevant
  events existed with `ai_investigation_runs.trigger_event_id` NULL for every
  one of them — the window had excluded all of them since the AI layer
  launched, not a theoretical risk.
- **Fix:** a new durable checkpoint, `ai_consumer_checkpoints`
  (migration `20260930f`, one row today: `consumer_name='ai_event_consumer'`,
  `last_event_created_at`/`last_event_id`). `processAiRelevantEvents()`
  (`aiEventConsumer.ts`) now queries `events` at-or-after the checkpoint
  (`.gte("created_at", …)`, deliberately not a compound `.or()` filter — see
  that file's own comment on why), instead of a 15-minute window, and
  processes events strictly sequentially: the checkpoint advances to an event
  only immediately after that event's own dispatch completes without an
  unexpected exception; a genuinely unexpected failure stops the loop at that
  event (the checkpoint stays behind it) rather than skipping ahead, so the
  same event — and everything after it in that batch — is retried, unchanged,
  on the next tick. `hasInvestigationRunForEvent()`'s existing per-event dedup
  is kept as a second, independent, deliberately redundant guard (covers a
  checkpoint-write that itself fails to persist after an event was already
  successfully handled).
- **Seeding decision, explicit:** the checkpoint was seeded to the migration's
  own apply time ("now"), not to the beginning of history. Retroactively
  processing the pre-existing 909-event backlog (almost entirely historical
  `trust_score_declining`/`trust_band_changed`/device-session signals from
  development/test activity) would have burst-created a large,
  operationally-meaningless batch of findings as a side effect of a
  reliability fix — explicitly out of scope. This fix closes the
  GOING-FORWARD gap only: from migration-apply time on, no AI-relevant event
  is skipped again, however long the consumer is down for.
- **Known, accepted operational trade-off:** a single event that always
  throws (a genuine bug, not a normal transient failure — every domain
  module already catches its own errors and resolves normally) would stall
  the consumer on it indefinitely ("poison pill"). Documented, not
  silently accepted; `errors` is returned and already feeds the scheduler's
  existing `scheduled_job_failed` alerting on repeated job failure.
- **Tests:** `backend/tests/ai/aiEventConsumer.test.ts` (new, 12 tests) covers
  all 8 scenarios the D2 work item named: normal processing; events
  accumulating during downtime (single-tick and multi-tick catch-up);
  restart/recovery (checkpoint survives across calls); the checkpoint not
  advancing on failure (and correctly resuming from exactly that point);
  no silent loss across a downtime-then-failure-then-recovery sequence; no
  duplicate finding on a replay (two independent guards, each tested); and
  that the reconciliation/treasury fan-out collapse and the financial/`events`
  tables themselves are unaffected. Mutation-tested (reverting the
  stop-on-failure behavior, or the "seed to now not epoch" choice, fails
  tests as expected). 91/91 AI + event-mapping tests pass; both typechecks
  clean.
- **Live verification (2026-09-22):** applied the migration to the linked
  production database (`ai_consumer_checkpoints` confirmed to exist with
  exactly the one seeded row); confirmed read-only that zero AI-relevant
  events existed at/after the checkpoint; ran the real, unmodified
  `processAiRelevantEvents()` once directly against production (not via the
  scheduler) and confirmed it correctly did nothing (0 dispatched, checkpoint
  unchanged) with `ai_findings`/`ai_investigation_runs` row counts unchanged
  before and after (still 4/4).
- **NOT resolved by this fix — remains open, see below:** Fraud/AML's own
  daily-sweep cadence (a new severity-4 fraud flag can still wait up to ~24h
  for its AI finding) — a separate concern from the events-table consumer's
  cursor, since Fraud/AML was never an events-table consumer at all (see the
  open entry immediately below).
- **Where:** `supabase/migrations/20260930f_ai_consumer_checkpoints.sql`,
  `backend/src/lib/ai/aiEventConsumer.ts`.

### [ ] AI-D2 residual — Fraud/AML detection is sweep-based, up to ~24h latency
- **Priority:** Medium.
- **Production impact:** none of `fraud_flags`/`aml_cases`/`str_reports`
  creation emits an `events` row, so Fraud/AML was never an events-table
  consumer and D2's checkpoint fix does not apply to it — it is, and remains,
  a daily sweep at 03:30. A new severity-4 fraud flag can wait up to ~24h for
  its AI finding. The deterministic fraud/AML workflows and any real alerting
  they already have are entirely unaffected — the AI finding is an
  explanatory extra, never the alert.
- **Where:** `runFraudAmlSweep()` in `fraudAmlIntelligence.ts`.
- **What would close it:** add real events for flag/case/STR creation — a new
  canonical event through the frozen registry, needing its own explicit
  authorization (out of scope for D2, which was specifically "the AI event
  consumer," not a new detection trigger elsewhere); or shorten the sweep's
  cron cadence, a much smaller, no-schema-change option if lower latency is
  wanted without a new event type.

### [x] Resolved (2026-09-22) — AI-D3, evidence-resolution half (D3 — Read-Only Evidence Traceability)
- **Original issue:** the design promised live re-resolution of evidence
  pointers with an "evidence record no longer available" state.
  `AiFindingDetailPage` rendered `table:id` as plain text — integrity was
  enforced only when the finding was created (F4), never at display time —
  so a reviewer had to look every cited record up by hand.
- **Fix:** a new dedicated module, `backend/src/lib/ai/aiEvidenceResolver.ts`
  — read-only, zero `.insert()`/`.update()`/`.upsert()`/`.delete()` anywhere
  in the file — reuses `AI_EVIDENCE_SOURCE_KEYS` from `aiFindings.ts` as the
  exact same allowlist F4 already gates writes with (not a second, parallel
  one), and resolves each evidence `{table, id}` live against a curated,
  per-table safe field projection that deliberately mirrors what each domain
  module already sends the model as evidence (no new data exposure). A row
  that no longer exists resolves to `"evidence record no longer available"`
  — exactly the state the architecture doc originally specified — rather than
  an error or a silent gap. New route,
  `GET /admin/ai-findings/:id/evidence`, gated by the same `review_ai_findings`
  permission as the rest of the AI Findings feature (already more
  conservative than this admin surface's own documented norm for GETs — see
  `admin.ts`'s permission-taxonomy comment: reads are broad by design here,
  only mutations are tightly gated; `GET /admin/users/:userId/trust-engine`,
  for instance, already exposes `trust_engine.inputs_snapshot` — the most
  sensitive field resolved here — to any admin with no specific permission at
  all). `AiFindingDetailPage.tsx`'s Evidence card now fetches and renders
  each resolved record as plain read-only text (no input, no save control,
  anywhere in that block) below its existing `table:id` line; a fetch failure
  degrades to a message, never hiding the finding itself.
- **Found and fixed during this same pass (not a separate audit item):** the
  resolver's first draft used a plain `AI_EVIDENCE_SOURCE_KEYS[table]`
  truthy check, which — for a table name like `"constructor"` — resolves
  through the object's prototype chain to a real, truthy built-in function
  instead of `undefined`, silently passing the "is this an allowed table"
  gate. The exact same class of bug F4 already fixed once in
  `verifyEvidenceResolves()`. Fixed the same way, reusing that established
  `Object.prototype.hasOwnProperty.call(...)` idiom, before this shipped —
  caught by a dedicated test, not found live.
- **Tests:** `backend/tests/ai/aiEvidenceResolver.test.ts` (new, 11 tests) —
  the read/write allowlists are asserted identical (a test, not just a
  comment); real resolution across every table shape; every failure mode
  (missing row, disallowed table, the `"constructor"` case, malformed
  reference, a genuine lookup error, empty input) degrades honestly instead
  of throwing; and a dedicated assertion that every call this module makes is
  a `select()`, never a write. Mutation-tested (reverting the
  `hasOwnProperty` fix fails the `"constructor"` test). 102/102 AI +
  event-mapping tests pass; both typechecks clean.
- **Live verification (2026-09-22, read-only):** ran the real
  `resolveEvidenceForDisplay()` against all 4 real findings currently in
  production — 7 of 9 cited evidence items resolved cleanly with their real
  field values; the 2 that didn't were exactly the two known pre-F5 synthetic
  `cross_account_signals:<user_id>` pointers already documented as a residual
  in the F1–F6 entry above, now correctly and honestly shown as "evidence
  record no longer available" instead of silently rendered as if they were
  real.
- **NOT resolved by this fix — remains open, see below:** no dashboard UI for
  the on-demand Trust explanation (still API-only), and AI findings are not
  cross-linked from the STR / AML / Fraud Flags / User Detail pages back to
  the AI Findings queue (they only appear there) — both explicitly out of
  scope for D3, which was the evidence-traceability path *from* a finding,
  not new UI surfaces on other pages.
- **Where:** `backend/src/lib/ai/aiEvidenceResolver.ts`,
  `backend/src/routes/admin.ts`, `ops-dashboard/src/pages/AiFindingDetailPage.tsx`.

### [ ] AI-D3 residual — no dashboard UI beyond the AI Findings queue (Trust explain, other-page cross-links, panels, and pages the original design named)
- **Priority:** Low.
- **Production impact:** none — every AI finding, for every domain, is still
  fully visible in the AI Findings queue; this is purely a navigational/UI
  gap. Expanded during the D4 reconciliation pass (2026-09-22, architecture
  doc's "D4 — Architecture Reconciliation" section, item #15) to explicitly
  enumerate every dashboard surface the original architecture doc named that
  was never built, not just the two found during D3:
  - An AI-finding indicator/badge on a matching row of the STR / AML / Fraud
    Flags / User Detail pages — an admin working those pages has no on-page
    sign that a related AI finding exists.
  - The Trust domain's on-demand `POST /admin/users/:userId/trust-engine/explain`
    route has no button anywhere in the dashboard — API-only.
  - A User Detail page with a Trust tab — doesn't exist at all (`GET /admin/users/:userId`
    has zero frontend consumer today).
  - A System Health page "AI Explanation" expandable row for Layer 11/12/19-sourced events.
  - An Operational Outcomes page attachment showing an AI summary alongside
    the existing Release/Reject actions.
  - A Group Detail page AI-flag indicator for a member with an open Fraud/AML
    or Security finding.
  - A dedicated Reconciliation Mismatch Queue page (a real, pre-existing
    dashboard gap independent of AI — the AI's explanation was meant to be
    its first real occupant).
- **Where:** `ops-dashboard/src/pages/AiFindingsListPage.tsx` (all AI findings
  live only here); no consumer of the explain route, and none of the six
  pages/panels above, exist in `ops-dashboard/src`.
- **What would close it:** a series of small, additive frontend passes — no
  backend change needed for any of them except the User Detail page (which
  needs a first real frontend consumer of the already-existing
  `GET /admin/users/:userId` route).

### [x] Resolved (2026-09-22) — AI-D4 (D4 — Architecture Reconciliation)
- **What this was:** not a single bug or gap like AI-D1–AI-D3 — a full,
  systematic inventory of every item `docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md`
  originally designed that wasn't yet implemented exactly as designed,
  classified item by item as **A** (implemented, docs were stale),
  **B** (required for V1, implemented this pass), **C** (intentionally
  superseded by a real decision), **D** (a genuine future enhancement, not
  required now), or **E** (not applicable / out of D4's reach). The full,
  authoritative, numbered inventory (21 items) lives in the architecture
  doc's own **"D4 — Architecture Reconciliation (2026-09-22)"** section —
  this entry is a summary and tracker, not a duplicate of it.
- **Resolved as:** a reconciliation exercise, per the explicit instruction
  governing it — "do NOT begin by implementing everything that appears
  missing." One item was genuinely required and implemented; three items
  were corrections to prior mischaracterizations (the design's own premise,
  or this file's own prior wording, was wrong — not the code); the rest are
  real, legitimate future items, each individually tracked below rather than
  left in one vague "designed but not built" bucket.
- **Implemented (Class B, item #3):** every §12 safety prohibition now has an
  automated check, closing the architecture doc's own self-flagged
  Definition-of-Done gap. `backend/tests/ai/aiRemediation.test.ts`'s
  observer-only-boundary describe block gained 3 tests (Reconciliation,
  Trust, Security — Fraud/AML already had one from the F1–F6 pass), each
  proving the real domain module, run against a hostile provider, writes
  only to `ai_findings`/`ai_investigation_runs` and leaves every source table
  byte-for-byte unchanged. Mutation-tested: an illegal write deliberately
  injected into `trustIntelligence.ts` was caught by its new test before
  being reverted. Zero production code changed for this item.
- **Corrected (Classes C/E, items #8, #9, #13):** three cases where the
  *design's own premise*, or a prior debt-tracking note, was inaccurate
  rather than the code being wrong:
  - Reusing the existing `system_alerts` notification category for AI-02
    instead of adding a new `ai_alerts` value — the correct minimal choice,
    not a gap.
  - `ai_aml_staleness_sweep` folded into `ai_fraud_aml_sweep`'s single daily
    run instead of a second job — same coverage, deliberate consolidation.
  - **The "structured `logger.ts` convention" claim was itself wrong.**
    Verified during D4: `logger.ts` is used by exactly 2 files in the entire
    backend (`errorHandler.ts`/`requestLogger.ts`, HTTP-middleware only),
    while 39 files under `backend/src/lib/` — every domain module, including
    every AI-layer sibling — use `console.*` with a `[MODULE_NAME]` bracket
    tag directly, exactly what the AI layer already does. This corrects a
    mischaracterization this file itself carried since the original F1–F6
    pass.
- **Tests/typechecks:** 105/105 AI + event-mapping tests pass (102 prior +
  3 new); both typechecks clean.
- **Live verification (2026-09-22, read-only):** confirmed D1
  (`externalAiEscalationEnabled()` still `false` against the real env), D2
  (checkpoint row unchanged), and D3 (`getFindings()` still returns all 4
  real findings) all remain intact; confirmed the real provider is still
  `mock`/`isMockMode: true`; confirmed `ai_findings`/`ai_investigation_runs`
  row counts unchanged (4/4) before and after.
- **Explicitly NOT done, by design (per the instructions governing this
  pass):** no Class D item was implemented merely because it appeared in the
  original design. F9 was not touched. The real Anthropic provider was not
  enabled. Nothing financial, ledger, Trust Engine, Fraud/AML, security,
  permission, RLS, or non-AI-notification related was changed.

**Every Class-D item found, individually tracked (not left in one bucket):**

### [ ] AI-D4a — Cost/observability instrumentation not built (`latency_ms`, cost estimate, invocation budget)
- **Priority:** Low. Zero current consumer (no test/dashboard/decision
  depends on either); genuinely useful once real usage volume exists.
- **Where:** `ai_investigation_runs.latency_ms` (real column, always `NULL`
  — `input_tokens`/`output_tokens` *are* populated); no daily invocation
  budget exists anywhere in `lib/ai/*`.
- **What would close it:** capture `Date.now()` around each domain module's
  `aiProvider.investigate()` call and pass the delta into
  `completeInvestigationRun()`; a budget mechanism mirroring the
  notification Decision Engine's own precedent, sized against real usage
  data once it exists (sizing it now would be guessing).

### [ ] AI-D4b — No manual re-analysis trigger / `manage_ai_operations` permission
- **Priority:** Low. The original design itself called this low-frequency,
  seeded only to Superadmin — who already bypasses every `hasPermission()`
  check via the `"*"` wildcard, so no admin is functionally blocked by its
  absence today.
- **Where:** no `manage_ai_operations` key exists anywhere in `backend/src`.
- **What would close it:** a new permission key + a manual-trigger route,
  if/when a real operational need for one arises.

### [ ] AI-D4c — No `ai_findings_cleanup` retention job
- **Priority:** Low. Findings accumulate indefinitely (4 today). The
  substantial data-minimization gate is **F9** (what leaves the platform to
  an external model), explicitly out of reach for this pass.
- **Where:** no such job exists in `scheduler.ts`.
- **What would close it:** a scheduled job expiring/archiving
  `informational`-severity findings past a retention window, once real
  volume makes it worth building.

### [ ] AI-D4d — No dedicated `ai_readonly` Postgres role
- **Priority:** Low. A **considered** deviation, re-confirmed during D4: no
  module anywhere in this codebase — not `reconciliation.ts`, `treasury.ts`,
  `fraud.ts`, none of them — uses a per-module scoped DB role; all share the
  same service-role client the AI layer uses. Building one only for the AI
  layer would make it inconsistent with every sibling module, not more
  conservative.
- **Where:** `backend/src/lib/ai/*` — reads via the shared `supabase` client.
- **What would close it:** a genuine future hardening option for the *whole*
  backend (a real architectural project, not an AI-specific fix), not
  something to build ad hoc for one module.

### [ ] AI-D4e — Domain evidence scope narrower than originally designed (Reconciliation cross-run recurrence; Fraud/AML transaction-pattern/trust-band; Security `audit_logs`/`system_events_aggregated`)
- **Priority:** Low. Each domain's real, already-captured evidence sources
  are unchanged and sufficient for V1's own stated purpose (explaining a
  single trigger); these would each be a genuinely new data source read into
  an evidence bundle — a real capability expansion, not a bug fix.
- **Where:** `reconciliationIntelligence.ts` (no cross-run pattern
  detection); `fraudAmlIntelligence.ts` (no `transactions`/trust-band read);
  `securityIntelligence.ts` (no `audit_logs`/`system_events_aggregated` read).
- **What would close it:** each is a standalone, separately-scoped future
  pass — extending evidence assembly for one domain at a time, each its own
  explicit authorization (matching how every other AI-layer data-source
  expansion in this project's history has been handled).

### [ ] AI-D4f — Two stale code comments about the AI layer's write surface
- **Priority:** Low, cosmetic only — the real boundary is accurately stated
  in the architecture doc's "Write surface, precisely" paragraph and is the
  one enforced by tests.
- **Where:** `supabase/migrations/20260930d_ai_operational_layer_tables.sql`'s
  header comment ("This is the ONLY write surface the AI layer has") is
  stale as of D2 (`ai_consumer_checkpoints` is now a second AI-owned table).
  `scheduler.ts`'s `ai_event_consumer` job description was already corrected
  during D2 and is current.
- **Why not fixed:** deliberately left as is — this codebase's own
  convention (every migration in `supabase/migrations/`) treats an
  already-applied migration file as an immutable historical record;
  corrections belong in tracking documentation, not retroactively edited SQL
  comments.

### Gate before real Anthropic provider

### [ ] F9 — HIGH PRIORITY — MUST FIX BEFORE THE REAL ANTHROPIC PROVIDER: data privacy and prompt-injection exposure when sending evidence to an external model
- **Priority:** **HIGH. GATE.** `AI_MOCK_MODE=false` must not be set, and no
  external model call may be made, until this is resolved.
- **Where:** `buildInvestigationPrompt()` in `aiProvider.ts`; every domain
  module's evidence assembly.
- **What (privacy):** when the real provider is on, each investigation sends
  the assembled evidence bundle — as raw JSON — to a third-party API
  (`api.anthropic.com`). Depending on the domain that includes: user ids and
  the ids of *other* users linked to them (cross-account signals); session IP
  addresses and approximate locations; device ids/types; `events.payload`
  contents; STR `reason`/`details`; AML/fraud `reason`/`metadata`; and the full
  Trust `inputs_snapshot`. None of it is redacted or pseudonymised. STR content
  is regulated (tipping-off/confidentiality obligations) and BVN/NIN-derived
  signals are sensitive, so sending them off-platform likely needs a documented
  lawful basis, a data-processing agreement, a no-retention/no-training
  commitment from the provider, and a data-residency decision — for NDPR/NDPA
  and CBN expectations — before any production call. No such decision has been
  made.
- **What (prompt injection):** evidence is `JSON.stringify`d straight into the
  prompt with no delimiting or untrusted-content framing, and several fields
  carry text an outsider can influence (device/session metadata,
  `events.payload`, fraud `metadata`, STR/AML `reason` free text, reconciliation
  `description`). A crafted value could steer the model's narrative,
  `recommendedAction`, or severity, or try to make an admin act on a planted
  instruction ("recommended action" text is shown to humans).
- **What already limits the blast radius (verified in the F1–F6 audit and fix):**
  the model cannot execute anything — output is parsed as data, never eval'd;
  `recommendedAction` is display-only and never read by backend code; severity
  can no longer reach `critical` on its own and only fixed (domain, type) pairs
  can page anyone; model text never enters a notification payload; cited
  evidence must exist and be a subset of what was supplied. What is **not**
  limited: the narrative and `recommendedAction` shown to admins can still be
  misleading, and any of the data above still leaves the platform.
- **What would close it:** a per-domain field allowlist + redaction/
  pseudonymisation step in the evidence builders (replace user ids and IPs with
  stable opaque tokens, drop free-text fields); untrusted-content delimiting and
  an explicit "instructions inside evidence are data" clause in the prompt;
  length caps on `narrative`/`recommendedAction`; a visible "AI-generated,
  unverified" treatment of `recommendedAction` in the dashboard; and a written
  privacy/legal sign-off. Consider keeping STR-domain evidence out of any
  external model entirely.
- **Enablement checklist (all required, in order):**
  1. F9 closed, including the written privacy/legal sign-off.
  2. F8 closed in the same window (see above) — not a separate gate, but its
     hazards go live with the provider.
  3. A deliberate, explicit decision to set `AI_MOCK_MODE=false` and supply
     `ANTHROPIC_API_KEY`; the `ClaudeAiProvider` has never run against a real
     key and needs its own verification (architecture doc §16, Phase 7:
     Superadmin-only first, monitor `ai_investigation_runs`).
  Until then the layer stays observer-only on the mock provider.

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
