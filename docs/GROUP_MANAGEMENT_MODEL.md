# Group Management (Group Administration) Model

Status: **Design confirmed 2026-07-12, build in progress.** This is the spec
for the next backend + frontend workstream, following the Group Leader
Follow-Ups dashboard. Both open decisions below are now confirmed.

## Why this exists

The app has group *participation* (create, join, contribute, payout) but no
group *administration* — no way to leave, no way to remove a defaulting
member, no leader-invite flow, no editing group settings, no leadership
transfer, no dissolve. This doc defines that missing layer.

## What already exists and doesn't need to be built

The database schema was already built anticipating this feature — it was
never finished, just never wired up:

- `group_members.status` already has the values
  `invited | active | defaulted | removed | left | completed`.
- `group_members` already has `removed_at`, `removed_by`, `removal_reason`,
  `payout_position`, `position_assigned_by`.
- `groups.status` already has `forming | active | paused | completed | dissolved`.
- The frozen 131-event notification registry already has canonical events
  for all of this — **no new notification design needed**:
  - `GS-15` Group membership changed (recipient: remaining members) — covers
    both leave and remove.
  - `GS-16` Group dissolved (recipient: all members).
  - `GS-25` Invited to join a group (recipient: invitee).
  - `GS-32` Group leadership changed (recipient: all members).

So this entire workstream is: endpoints + business rules + UI. No schema
migration, no new notification templates.

## Decision: who can create a group (confirmed 2026-07-12)

`POST /groups/create` used to let any user with "Known" trust band or
higher self-serve create a group. **Confirmed fix: reuse the existing
trust-band system as the single, permanent gate** rather than bolting on a
separate admin-only flag. `MIN_SCORE_GROUP_CREATE` in
`backend/src/lib/rules.ts` is raised from 0.2 (Known) to **0.4 (Trusted)** —
the same bar the app already uses for early payout access.

Why this achieves "no one can create a group at launch" without a special
case: real users start at zero trust score (cold start), so nobody clears
0.4 organically for a while. As the vetted cohort genuinely builds trust
over time, self-serve creation opens up on its own — that's Phase 2
arriving naturally, not a manual flip. The very first vetted groups are
seeded by CHiUBA through a privileged admin/ops path (part of the Ops
Dashboard, not yet built), separate from this consumer-facing rule.
**Done** — `MIN_SCORE_GROUP_CREATE` updated in `rules.ts`.

## 1. Leave group

**The question:** can someone leave mid-cycle, or only before it starts?

**Recommendation: leaving is only possible before the cycle starts.**

- `groups.status === "forming"` (cycle hasn't started, no money has moved
  through the rotation yet) → a member can leave freely. `status → "left"`,
  `left_at` set, no financial complications, `current_member_count`
  decremented, `GS-15` fired to remaining members.
- `groups.status === "active"` → **voluntary leave is not offered at all.**
  Once the rotation has started, every member is financially entangled with
  the others (their contributions fund other members' payouts; their own
  payout depends on the group holding together). There is no clean way to
  let someone walk away mid-cycle without either refunding money the pool
  no longer has, or leaving the rotation short. Real ajo/esusu groups handle
  this the same way — once it starts, you're committed for the cycle.

This means "leave" and "remove" collapse into one exit mechanism once a
cycle is active: the only way out is the system-driven default/removal path
below, never a self-service button. That removes the entire question of
refund-vs-forfeit policy for voluntary mid-cycle exits, because that case
doesn't exist.

## 2. Remove / kick a member

**Your instinct — "I think this should be system" — is the right call, and
matches CLAUDE.md's non-shaming philosophy.** The leader never clicks
"remove this member." Removal is a system decision, arrived at after the
leader's human follow-up has already had its chance to work.

**Sequence (all pieces before step 5 already exist or are already planned):**

1. Contribution due date passes → missed.
2. Automated reminder sent (existing/planned notification infra).
3. Still unpaid after the reminder's grace period → escalated to the
   leader's Follow-Ups queue (**built**).
4. Leader calls the member outside the app (**built**).
5. If the member pays → resolved, drops out of the queue automatically.
   Nothing else happens.
6. If the member remains unpaid for **N consecutive missed cycles after
   escalation** → system automatically sets `status = "defaulted"`, then
   `"removed"` (`removed_at = now()`, `removed_by = NULL` — a system actor,
   not a person). `GS-15` fires to the remaining group.

**Confirmed: N = 2 consecutive missed cycles after escalation.** By the
second miss, the member has already been through the full sequence once
(missed → reminded → escalated → leader called them) and missed the very
next cycle anyway despite that — a clear enough signal that a 3rd chance
mostly just delays the outcome for everyone else waiting on the rotation.

**Blocked on missing infrastructure, not yet wired:** this trigger depends
on due-date/overdue-cycle detection, which doesn't exist yet — `/contribute`
today always records `contribution_paid_on_time` regardless of actual
timing (see `docs/WHAT_NOT_DONE_YET.md`, GS-04/06/07/08/09). The removal
*function* itself (flip to `defaulted` → `removed`) is being built as a
standalone, callable unit as part of this workstream, but nothing will
call it automatically until the overdue-detection work happens — per
CLAUDE.md, not building ahead of a feature that doesn't exist yet.

**What happens to their payout slot on removal** (if they hadn't collected
yet): their contributions made so far in the pool are forfeited (that money
already funded other members' payouts — same reasoning as the mid-cycle
leave case). Their now-empty slot can be filled by a leader-invited
replacement (see §3) or the rotation continues one member short. Exact
mechanics of "replace vs. shrink" can be decided when this is actually
built — flagging it exists, not solving it now.

## 3. Invite (leader-only, Phase 1)

Confirmed model: **only the group leader can invite**, from the Group
Leader Dashboard (the Follow-Ups screen, or a new section within it). No
member-to-member invites, no public join. Member-to-member invites,
self-serve group creation, and public-group join-requests are all Phase 2
(network referral), once the initial vetted cohort is established — fully
specified in `docs/PHASE_TWO_IMPLEMENTATION.md`, not repeated here.

**Flow:**

1. Leader enters/selects a phone number from the Leader Dashboard → creates
   a `group_members` row with `status = "invited"`, `role = "member"`, no
   `joined_at` yet.
2. System fires `GS-25` (Invited to join a group) to the invitee.
3. Invitee sees the pending invite (in-app) → **Accept** or **Decline**.
   - Accept → `status → "active"`, `joined_at = now()`, fires the existing
     `group_joined` event (already used by `/groups/join` today).
   - Decline → the `invited` row is simply deleted. Nothing financial ever
     touched it, so there's no need for a new "declined" status value.

**No separate approve-join-request flow.** Because the leader is the one
initiating the invite, the invite *is* the approval — there's no scenario
in Phase 1 where a stranger requests to join and someone has to approve
them. `GS-39` (join-approval workflow) stays unbuilt for now — it belongs
to the open, public-group join model, which is fully designed in
`docs/PHASE_TWO_IMPLEMENTATION.md` §3, not part of Phase 1.

## 4. Edit group settings

**Rule: what's editable depends on whether the cycle has started.**

- `status === "forming"` → leader can edit anything: name, location,
  contribution amount, frequency, max members, start date, payout order
  type. No one has committed real money yet.
- `status === "active"` → only cosmetic fields are editable (name,
  location/description). Contribution amount, frequency, max members, and
  payout order type are **locked for the rest of the cycle** — changing the
  financial terms after people have already joined on a specific promise
  would be exactly the "confusing group ownership / unclear balances"
  problem CLAUDE.md's non-negotiables rule out.
- Every edit — cosmetic or not — writes an audit trail entry with actor +
  timestamp, per CLAUDE.md §14.

## 5. Transfer leadership

- Leader picks another **active** member of the same group as the new
  leader. System validates the target is `status === "active"` (not
  invited/left/removed).
- Transfer is immediate — no accept/decline step. Leadership handoffs are
  the kind of thing that's already arranged socially (call, WhatsApp)
  before it happens in-app, same trust assumption the Follow-Ups dashboard
  already relies on. Adding a formal acceptance flow would be complexity
  without a real problem behind it.
- Old leader's `role → "member"`, new leader's `role → "leader"`. Payout
  position, contribution history — untouched. `GS-32` fires to all members.
- Allowed at any time, including mid-cycle — leadership is administrative,
  not financial, so it doesn't carry the same mid-cycle risk as leaving or
  editing settings.

## 6. Dissolve / delete a group

- `status === "forming"` (no money has moved) → leader can dissolve freely.
  `status → "dissolved"`.
- `status === "active"` (real money in the pool, members mid-rotation) →
  **not a self-service leader action.** Dissolving a group with live funds
  and members mid-rotation needs someone to decide how the remaining pool
  balance gets distributed — that's exactly the kind of "direct balance
  manipulation" / "untraceable financial state change" CLAUDE.md's
  non-negotiables warn against if it's a single unreviewed button press.
  For now: the leader can *request* dissolution, but executing it during an
  active cycle is an admin/Ops Dashboard action, not something this app
  ships as a leader self-service button.
- Note: a group finishing its rotation normally (everyone paid, cycle
  complete) already has its own `"completed"` status — that's not
  "dissolve," that's just success, and isn't part of this feature.

## 7. Emergency Fund debt and member-lifecycle exits (added 2026-08-01)

Emergency Fund Debt Attribution & Recovery (see `CLAUDE.md`'s frozen-baseline
entry) introduced a new interaction with every lifecycle exit path above:
what happens to a member's Emergency Fund debt when they leave this doc's
territory (removed, left, group dissolved)?

- **Removal (§2)** — a removed member's outstanding debt is untouched by
  `removeDefaultingMember()`. The `group_emergency_fund_debts` row stays
  exactly as it was (still `outstanding`/`partially_repaid`, same
  `remaining_amount`) — removal is a `group_members.status` change, not a
  debt-forgiveness event, and nothing in the removal path touches the debt
  table at all. The member can still voluntarily repay afterward (their
  wallet account and `group_members` row both still exist), but they no
  longer have a future payout *in this group* to auto-deduct from — the
  automatic-recovery path only exists for a still-active member scheduled
  for a future cycle.
- **Enforcement mechanism**: a removed (or left) member with any outstanding
  Emergency Fund debt, in any group, is still blocked platform-wide from
  creating a new group, joining another group, or becoming a leader
  (`enforceRules()`'s `group_create`/`group_join`/`group_lead_transfer`
  actions) until it's fully settled — this is what actually prevents
  "escape by removal," not anything in the removal path itself.
- **Leaving (self-service, forming groups only)** — a member can only
  self-leave while a group is `"forming"` (no money has moved yet, per this
  doc's existing rule), which means no cycle has been collected against and
  no Emergency Fund debt could exist yet for that member in that group.
  No new interaction needed.
- **Dissolving an active group (§6)** — dissolving a group with live funds
  is already an admin/Ops action, not leader self-service, specifically
  because someone has to decide how the remaining pool balance gets
  distributed. The same reasoning extends to any outstanding Emergency Fund
  debt in that group: dissolution does not erase it — the debt rows are
  group-scoped, not deleted by a group-status change, and remain fully
  enforceable via the cross-group eligibility gate above regardless of the
  group's own `status`.
- **Deliberately not built**: a sitting leader who separately defaults and
  accrues Emergency Fund debt in a *different* group is not retroactively
  demoted from a group they already lead — no mechanism for involuntary
  leader removal exists anywhere in this codebase, and this pass didn't
  invent one. Confirmed acceptable scope; see the Emergency Fund Debt
  Attribution & Recovery review notes for the full reasoning.

## Confirmed 2026-07-12 — both open decisions resolved

1. `MIN_SCORE_GROUP_CREATE` raised to 0.4 (Trusted), one permanent rule,
   no separate admin-only flag.
2. Auto-removal threshold: 2 consecutive missed cycles after escalation.

Everything else in this doc (no mid-cycle voluntary leave, leader-only
invite with no separate approval step, settings locked once active,
immediate leadership transfer, admin-only dissolve-while-active) was
already agreed. Build now in progress — see task list.

> **Four operating principles (2026-11-30):** this document's pillars are read through the Matching / Balancing / Risk Management / Trust & Transparency framework — see `docs/CHIUBA_FOUR_PRINCIPLES_OPERATING_FRAMEWORK.md` and register decision D-FP-01 (Part 10 of `docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`). Its gaps FP-M/B/R/T are launch-readiness items alongside the pillars.
