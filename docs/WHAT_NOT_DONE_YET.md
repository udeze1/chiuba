# What's Not Done Yet — Notification Events Checklist

**This is the single, complete tracking file** for every one of the 117 real (non-internal) notification events that isn't fully working yet. Of 117 total: **32 work today, 85 don't.** Of those 85, 83 need real work (81 need a whole feature built, 2 need a small wiring fix) and 2 need no further work at all (already resolved a different way, or intentionally excluded).

**How to use this file:**
- When an event gets implemented, change its status from `- [ ] Not started` to `- [x] Done (YYYY-MM-DD)` — **do not delete the row.** This file is the historical record of what was missing and when it got fixed, not just a live TODO list.
- If a "Feature not built" item gets partially built (the feature exists now, but the event still isn't wired to it), update its **Type** from `1` to `3`, and update **What's missing** to describe the wiring gap instead of the feature gap.

**Legend:**
- **Type 1 — Feature not built yet**: the underlying app feature (savings goals, referral tracking, reminders, an Emergency Fund backend, missed-contribution detection, etc.) doesn't exist in the codebase at all. Building the notification requires building the feature first. **85 events remaining.**
- **Type 2 — Feature exists, not wired (done)**: real business logic that was already running, just needed the small final step of calling the event function. All 3 of these are done. **0 remaining.**
- **Type 3 — Real feature exists, records itself somewhere else**: the action genuinely works today — it just writes its record somewhere the notification pipeline doesn't watch, or simply never calls the event function at all. **2 events remaining** (IG-02, IG-05 — see the 2026-07-13b correction below). 11 others are done (see 2026-07-13 note).
- **Not applicable**: the event doesn't need any further work — either it's already covered by a different, existing notification, or it was deliberately built to never notify users. **2 events** (MM-19, RT-01) — kept here for completeness, not counted as outstanding work.

**2026-07-12 — Group Management workstream: GS-15, GS-16, GS-25, GS-32 wired, plus one bug fix found along the way.** Built per `docs/GROUP_MANAGEMENT_MODEL.md` (leave, dissolve, leader-invite, transfer-leadership) and `docs/PHASE_TWO_IMPLEMENTATION.md` (deferred). While wiring `group_joined` for the new invite-accept flow, found that **`group_created` and `group_joined` (GS-01, GS-02) were silently broken** — both are emitted with `aggregateType: "group"` (`aggregate_id` = the group's id), but the mapping used `aggregate_id` directly as the notification recipient, meaning both would either fail to resolve a user or resolve the wrong one. Fixed by resolving the real recipient from the payload (`createdBy` / `userId`) instead — not counted as a new mapping, just a correctness fix to two that were already (wrongly) counted as working. Mapped-and-working count corrected upward from 28 to **32** (GS-15, GS-16, GS-25, GS-32 newly wired; GS-01/GS-02 were already counted, just fixed).

**2026-07-13b correction — a real audit gap, found while investigating missed-contribution notifications for the group leader's "social enforcement" workflow.** Checking whether a missed contribution notifies the member, the leader, or the group surfaced that **11 more "mapped" events were never actually reachable** — same class of mistake as the Emergency Fund discovery, caught this time because the question forced a full re-verification instead of a spot-check. Every one of these has a working mapping *case* in the code, but the real business logic never calls `emitEvent()` with that exact type:
- **GS-04, GS-06** (contribution paid early/late) — the real `/contribute` endpoint always hardcodes `contribution_paid_on_time` regardless of actual timing; no early/late comparison against a due date exists at all.
- **GS-07** (contribution missed), **GS-08** (recovered), **GS-09** (failed) — no due-date tracking or missed-payment detection exists anywhere in the codebase. This directly answers the "is a missed contribution ever noticed" question: **no — not for the member, not for the leader, not for the group. Nothing currently detects that a contribution is late at all.**
- **GS-12** (payout failed) — the payout endpoint's failure paths return an HTTP error directly to the caller; nothing emits a failure event.
- **MM-05** (transfer failed), **MM-12** (utility payment reversed), **MM-27** (utility payment failed) — same pattern, no code path ever emits these.
- **IG-02** (KYC approved) — different from the others: the real `/admin/kyc/:kycUserId/approve` endpoint works fully, it just never calls `emitEvent()` — exactly the same situation IG-03/KYC-rejected was in before that got fixed. **Type 3, a real quick win.**
- **IG-05** (account tier changed) — same endpoint sets a new tier on approval; needs a before/after tier comparison (same "only fire on the actual crossing" pattern already used for GS-14/IG-08) to emit `tier_upgraded`/`tier_downgraded`. **Type 3, a real quick win.**

None of these 11 have been fixed yet — this is a documentation correction only, consistent with the frozen-baseline policy (don't fix without being asked). Mapped-and-working count corrected from 39 down to **28**.

**2026-07-13: all 11 Type 3 wiring fixes are done** — GS-17, GS-18, SR-05, SR-06, SR-07, IG-08, IG-09, SC-01, SC-02, SC-04, SC-05. Each needed a new `event_type` enum value first (migration `20260713_add_admin_trust_support_event_types.sql`), then a real `emitEvent()` call added at the existing business-logic site — admin.ts's freeze/unfreeze/fraud-resolve endpoints, trust.ts's daily band/trend computation, support.ts's ticket lifecycle.

**2026-07-11: all 3 Type 2 "quick wins" (GS-03, GS-14, IG-10) are done**, and the file now also includes the 17 events that used to only appear in the readiness report — 11 as Type 3 (now also done, see above), 4 folded into Type 1 (MM-02, MM-23, MM-24, IG-04 — each genuinely needs something built for that exact signal, even though the general area has related code), and 2 marked not applicable (MM-19, RT-01).

**2026-07-10 correction:** GS-19 through GS-24 (the 6 Emergency Fund events) moved into this file that day. They were previously counted as "mapped and working" — investigation found the entire Emergency Fund backend is missing (no route, no table, no ledger logic; see GS-19's entry below for the full evidence trail). The readiness report's reachable-mapped count was corrected from 31 to 25, then to 28 after the quick wins.

**2026-07-17 — Payment Provider abstraction shipped; cross-linking two reported gaps to the rows already tracked here.** Built `PaymentProvider`/`VFDPaymentProvider` (external payments — deposit, withdrawal, airtime, data, bill — now go through a swappable interface instead of hardcoded VFD calls) plus a real `POST /webhooks/:provider` endpoint (signature-verified, idempotent, posts the ledger credit itself when a webhook confirms a still-pending deposit). That pass reported two things as "missing production-critical" — neither is a new discovery, both were already sitting in this file or in CLAUDE.md; this note draws the line between them explicitly so they don't get re-investigated from scratch later.

- **No real VFD credentials exist yet.** Everything shipped 2026-07-17 is mock-mode-verified only — `VFD_WEBHOOK_SECRET` is enforced in production (`env.ts`) but has nothing real to verify against. Mock mode always resolves instantly to success or throws; it can never produce a pending/stuck/manual-review state. That directly caps how far **MM-02** (deposit failed), **MM-05** (transfer failed), **MM-08** (withdrawal manual review), **MM-12/MM-27** (utility reversed/failed), **MM-13** (utility pending review), and **MM-22** (stuck pending >30 min) can ever be tested or trusted, even after each one's own code gap (listed below, in Money Movement) is closed — real credentials are a second, separate precondition for these six, not a substitute for building them. Reconciliation's `checkProviderSettlement` and the new webhook signature check are equally mock-only until then.
- **Cashback, Referral rewards, Fees, Refunds, Chargeback reversals, Emergency Fund** — confirmed ledger-ready (transaction type exists, flows through the generic `creditAccount`/`debitAccount` primitives), zero business logic written, per explicit instruction to verify-only, not build. Mapped to what's already here:
  - **RW-05** (Referral reward earned), **RW-06** (Cashback earned), **RW-07** (Reward earned) — no tracking/computation logic exists for any of the three; this was already true, unchanged.
  - **MM-23** (Chargeback opened), **MM-24** (Chargeback resolved) — the *case-tracking* side is real and live (`chargeback_cases`, `support.ts`'s open/assign/resolve lifecycle). But resolving a case as `"refunded"` (`PATCH /support/admin/chargebacks/:caseId/resolve`) only updates the case/ticket status — confirmed live 2026-07-16, it never calls `creditAccount()` or posts a `refund` transaction. No money moves. If MM-23/MM-24 get wired to this lifecycle before that's fixed, MM-24 would report a refund that didn't actually happen.
  - **GS-19 through GS-24** (all 6 Emergency Fund events) — entire feature still missing (no route, no table, no ledger logic; `groups.emergency_fund_balance` is an unused column). Unchanged since the 2026-07-10 investigation above.
  - **Fees have no row in this file at all** — the notification registry never defined a "fee charged" event, so there's nothing here to reconcile even once fee-charging logic ships. Needs a product decision (does a fee deserve its own notification, or ride along with the parent transaction's confirmation?) when that day comes.
- **Neither gap is a notification-mapping problem.** Building any of the six features, or obtaining VFD credentials, doesn't touch this file's mapping layer beyond the same pattern already used repeatedly here: add one `emitEvent()` call once the real business logic exists (see IG-02/IG-05).
- **Two adjacent, still-untouched gaps worth remembering when any of the above gets built:** the reminder-job infrastructure — **GS-26, GS-27, GS-35, GS-36, GS-37, RL-02** are all "no scheduled reminder job exists," the same missing piece repeated six times — doesn't exist yet either. And `enforceRules()`, the CBN/AML rules engine, still isn't called from `POST /groups/contribute` or the payout route (see CLAUDE.md §17's Wallet & Ledger carry-forward note, confirmed live 2026-07-16). Any new money-movement type built on the Transaction Engine — including all six above — needs to call it, exactly the way deposit/transfer/withdraw/airtime/data/bill already do; skipping it silently reproduces the same AML/CBN-limit bypass already flagged for group contributions.

---

## Money Movement (MM) — 18 events

- [ ] Not started — **MM-02** — Deposit failed — `transfer_failed` is declared in the event schema but no real code path ever emits it — nothing distinguishes "a deposit specifically failed" from any other transfer failure. — **Type 1**
- [ ] Not started — **MM-05** — Transfer failed — Found 2026-07-13 while auditing missed-contribution notifications: `transfer_failed` was counted as mapped and working, but no real code path ever emits it — the transfer endpoint's failure cases return an HTTP error directly, no event. — **Type 1**
- [ ] Not started — **MM-08** — Withdrawal pending manual review — No `withdrawal_manual_review_required` event type exists in the schema at all (transfer/utility/payout have one, withdrawal doesn't); no code path holds a withdrawal for manual review. — **Type 1**
- [ ] Not started — **MM-12** — Utility payment reversed — Found 2026-07-13: was counted as mapped and working, but `utility_reversed` is never actually emitted by any real code path. — **Type 1**
- [ ] Not started — **MM-13** — Utility payment pending review — `utility_manual_review_required` is declared in the event schema but no code path ever emits it; no manual-hold step exists in the utilities flow. — **Type 1**
- [ ] Not started — **MM-14** — Proactive low-balance warning — No balance-monitoring job watches a user's balance and warns before it runs out. — **Type 1**
- [ ] Not started — **MM-15** — First-ever transaction — No "is this the user's first transaction" detection logic exists anywhere. — **Type 1**
- [ ] Not started — **MM-16** — Large/unusual inbound deposit — No anomaly-detection logic flags a deposit as unusually large. — **Type 1**
- [ ] Not started — **MM-17** — Airtime/data predicted to run low — No usage-prediction model or tracking job exists for airtime/data balances. — **Type 1**
- [ ] Not started — **MM-18** — Weekly/monthly money summary — No digest-generation job exists (same "digest batching not built" gap already flagged in the notification engine itself). — **Type 1**
- [x] Not applicable — **MM-19** — Admin reverses a transaction — Admin's generic reverse-transaction tool already sends a notification, but it's hardcoded to always say `withdrawal_reversed` regardless of what kind of transaction was actually reversed — already covered by the existing MM-07 mapping, no separate event or fix needed here. Not counted in the totals below.
- [ ] Not started — **MM-22** — Stuck pending transaction (>30 min) — No timeout-watcher job flags transactions stuck in a pending state. — **Type 1**
- [ ] Not started — **MM-23** — Chargeback opened — No chargeback/dispute feature exists anywhere in the app. — **Type 1**
- [ ] Not started — **MM-24** — Chargeback resolved — Same gap as MM-23. — **Type 1**
- [ ] Not started — **MM-25** — Scheduled payment executed — No "schedule a future payment" feature exists anywhere in the app. — **Type 1**
- [ ] Not started — **MM-26** — Scheduled payment failed — Same as MM-25 — the feature it would report failure on doesn't exist. — **Type 1**
- [ ] Not started — **MM-27** — Utility payment failed — Found 2026-07-13: was counted as mapped and working, but `utility_failed` is never actually emitted by any real code path. — **Type 1**
- [ ] Not started — **MM-28** — First transfer completed — Same first-time-detection gap as MM-15, applied to transfers. — **Type 1**

## Group Savings & Belonging (GS) — 37 events

- [x] Done (2026-07-11) — **GS-03** — Group activated (forming → active) — Added `emitEvent("group_activated", ...)` to the real activation endpoint, one event per active member (recipient is "all members," not just whoever triggered activation — kept the one-event-one-user mapping contract intact rather than changing `generateNotification()`'s shape). New enum value added via migration `20260712_add_group_and_streak_event_types.sql`. — **Type 2**
- [ ] Not started — **GS-04** — Contribution paid early — Found 2026-07-13 while auditing missed-contribution notifications: was counted as mapped and working, but the real `/contribute` endpoint always hardcodes `contribution_paid_on_time` regardless of actual timing — no early/late comparison against a due date exists anywhere. — **Type 1**
- [ ] Not started — **GS-06** — Contribution paid late — Same gap as GS-04. — **Type 1**
- [ ] Not started — **GS-07** — Contribution missed — Found 2026-07-13: was counted as mapped and working, but no due-date tracking or missed-payment detection exists anywhere in the codebase. **This directly answers "is a missed contribution ever noticed" — no, not for the member, the leader, or the group; nothing currently detects a contribution is late at all.** The registry's own note says this event should have "recipient-specific copy" for the member/other members/leader, but even the single member-facing mapping that exists today is unreachable — nothing ever emits it. — **Type 1**
- [ ] Not started — **GS-08** — Contribution recovered — Found 2026-07-13: same gap as GS-07 — recovery implies a prior miss, which nothing detects. — **Type 1**
- [ ] Not started — **GS-09** — Contribution failed — Found 2026-07-13: no distinct "payment attempt failed" path exists — the contribute endpoint's failure cases return an HTTP error directly, no event. — **Type 1**
- [ ] Not started — **GS-12** — Payout failed — Found 2026-07-13: was counted as mapped and working, but the payout endpoint's failure paths return an HTTP error directly to the caller; nothing emits a failure event. — **Type 1**
- [ ] Not started — **GS-13** — Group pool insufficient, payout blocked — No pre-payout balance-sufficiency check exists as its own path; payouts either complete or fail generically. — **Type 1**
- [x] Done (2026-07-11) — **GS-14** — Group health degraded (resilient → fragile) — Added a crossing check in `groupHealth.ts`'s `computeGroupHealth()`: fires `group_health_degraded` to the group leader only the moment the band newly drops to fragile/unhealthy from something better (not on every recomputation, not on a brand-new group's first score). — **Type 2**
- [x] Done (2026-07-12) — **GS-15** — Group membership changed — Built `POST /groups/:groupId/leave` (forming-only, per docs/GROUP_MANAGEMENT_MODEL.md §1) firing `group_left`, and `removeDefaultingMember()` in `groupMembership.ts` firing `member_removed` — both fan out to remaining active members. **Note:** the removal side has a real function but no trigger yet — it depends on due-date/overdue detection, which doesn't exist (see GS-07 below). Leave is fully live; removal is built but dormant. — **Type 2**
- [x] Done (2026-07-12) — **GS-16** — Group dissolved — Built `POST /groups/:groupId/dissolve` (forming-only; active groups are rejected with a message pointing to admin/ops, per docs/GROUP_MANAGEMENT_MODEL.md §6), firing `group_dissolved` to all active members. — **Type 2**
- [x] Done (2026-07-13) — **GS-17** — Group frozen by admin — Added `emitEvent("group_frozen", ...)` to admin.ts's group-freeze endpoint, one event per active member (same fan-out pattern as GS-03). — **Type 3**
- [x] Done (2026-07-13) — **GS-18** — Group unfrozen by admin — Same fix as GS-17, `emitEvent("group_unfrozen", ...)`. — **Type 3**
- [ ] Not started — **GS-19** — Emergency Fund requested — **Deferred, entire feature missing.** Investigated end-to-end on 2026-07-10: no route, no database table, no ledger logic anywhere in the backend. `groups.emergency_fund_balance` exists as a column but is never read or written by any code. The event type is declared in the schema and the notification copy is already written and reviewed — nothing to wire because there's nothing on the other end. Also: the frontend `EmergencyFundScreen.tsx` is itself a fully static mockup (hardcoded numbers, no API calls), and its own concept of the feature (an auto-growing pool with cycle bonuses) doesn't match what these 6 events assume (a member request → approval flow) — needs a product decision before backend work starts, not just an implementation. — **Type 1**
- [ ] Not started — **GS-20** — Emergency Fund approved — Same as GS-19: no Emergency Fund backend exists. — **Type 1**
- [ ] Not started — **GS-21** — Emergency Fund rejected — Same as GS-19. Additionally, even once built, this event's copy needs a real `reason` from the rejection decision, the same way IG-03 was fixed on 2026-07-10 — apply the same pattern once the reject endpoint exists. — **Type 1**
- [ ] Not started — **GS-22** — Emergency Fund credited — Same as GS-19. — **Type 1**
- [ ] Not started — **GS-23** — Emergency Fund disbursed — Same as GS-19. — **Type 1**
- [ ] Not started — **GS-24** — Emergency Fund reversed — Same as GS-19. — **Type 1**
- [x] Done (2026-07-12) — **GS-25** — Invited to join a group — Built leader-only invite (Phase 1, per docs/GROUP_MANAGEMENT_MODEL.md §3): `POST /groups/:groupId/invite` fires `member_invited`; `POST /groups/invites/:memberId/accept|decline` handle the response. Member-to-member invites and public join-requests are Phase 2 (docs/PHASE_TWO_IMPLEMENTATION.md), not part of this. — **Type 2**
- [ ] Not started — **GS-26** — Group about to start / contribution due soon — No scheduled reminder job exists. — **Type 1**
- [ ] Not started — **GS-27** — Payout turn approaching — No scheduled reminder job exists. — **Type 1**
- [ ] Not started — **GS-28** — Someone in your group just contributed — No social fan-out logic broadcasts one member's contribution to the rest of the group. — **Type 1**
- [ ] Not started — **GS-29** — Group fully funded this cycle — No logic checks "has every member paid this cycle yet." — **Type 1**
- [ ] Not started — **GS-30** — Group cycle fully completed — No cycle-completion detector exists distinct from individual payout completions. — **Type 1**
- [ ] Not started — **GS-31** — New member joined your group — No fan-out to existing members when someone new joins (only the joining member's own confirmation, GS-02, is wired). — **Type 1**
- [x] Done (2026-07-12) — **GS-32** — Group leadership changed — Built `POST /groups/:groupId/transfer-leadership` (immediate, no accept/decline step, per docs/GROUP_MANAGEMENT_MODEL.md §5), firing `group_leadership_changed` to all active members. — **Type 2**
- [ ] Not started — **GS-33** — Group anniversary — No date-based anniversary job exists. — **Type 1**
- [ ] Not started — **GS-34** — Missed-contribution recovery encouragement — No proactive encouragement job exists distinct from the reactive GS-08 "recovered" confirmation. — **Type 1**
- [ ] Not started — **GS-35** — Contribution due soon (reminder) — No scheduled reminder job exists. — **Type 1**
- [ ] Not started — **GS-36** — Contribution overdue (nudge) — No scheduled reminder job exists. — **Type 1**
- [ ] Not started — **GS-37** — Contribution grace-period notice — No grace-period concept exists in the contribution flow. — **Type 1**
- [ ] Not started — **GS-38** — Payout delayed — No delay-detection logic exists distinct from outright payout failure. — **Type 1**
- [ ] Not started — **GS-39** — Group join request pending approval — Joining is immediate via invite code today; no approval-request workflow exists. — **Type 1**
- [ ] Not started — **GS-40** — Group join request resolved — Same gap as GS-39 — nothing to resolve. — **Type 1**
- [ ] Not started — **GS-41** — First contribution made — Same first-time-detection gap as MM-15. — **Type 1**
- [ ] Not started — **GS-42** — First payout received — Same first-time-detection gap as MM-15. — **Type 1**

## Identity, Trust & Growth (IG) — 10 events

- [ ] Not started — **IG-01** — KYC submitted — `kyc_submitted` is declared in the event schema but never emitted; the KYC record is created automatically at onboarding, not through a distinct user-facing "submit documents" action. — **Type 1**
- [ ] Not started — **IG-02** — KYC approved — Found 2026-07-13: was counted as mapped and working, but the real `/admin/kyc/:kycUserId/approve` endpoint — which genuinely works, approves KYC, and sets a new tier — never calls `emitEvent()`. Same exact situation IG-03/KYC-rejected was in before that got fixed on 2026-07-10. **Real quick win — just needs one `emitEvent()` call.** — **Type 3**
- [ ] Not started — **IG-04** — Phone verified — No separate, trackable "phone verification" step exists as its own action. — **Type 1**
- [ ] Not started — **IG-05** — Account tier changed — Found 2026-07-13: was counted as mapped and working, but `tier_upgraded`/`tier_downgraded` are never emitted. The same KYC-approve endpoint (see IG-02) already sets a new tier — needs a before/after tier comparison (same "only fire on the actual crossing" pattern already used for GS-14/IG-08) to emit this correctly. **Real quick win, pairs naturally with the IG-02 fix.** — **Type 3**
- [ ] Not started — **IG-06** — Identity verification completed — No distinct verification-completion step exists separate from KYC approval. — **Type 1**
- [ ] Not started — **IG-07** — Identity documents uploaded — No document-upload endpoint was found. — **Type 1**
- [x] Done (2026-07-13) — **IG-08** — Trust band change (Emerging → Known → Trusted → Respected → Elder) — Added a band-crossing check to `trust.ts`'s daily computation: fires `trust_band_changed` only when the band actually differs from the previous computation (never on the user's first-ever score). — **Type 3**
- [x] Done (2026-07-13) — **IG-09** — Trust score declining (early warning) — Reused `trust.ts`'s existing `scoreTrend` calculation; fires `trust_score_declining` only the day the trend *becomes* declining, not every day it stays that way (prevents a repeating "bad news" notification through a sustained slump). — **Type 3**
- [x] Done (2026-07-11) — **IG-10** — Streak milestone (on-time contributions in a row) — Added a floor-based milestone check in `metrics.ts`'s `computeAndUpsert()` (lifetime, group_savings streak only — not the rolling 7/30/90-day windows, which would re-fire on the same streak repeatedly). Fires once per new multiple of 5 crossed. — **Type 2**
- [ ] Not started — **IG-11** — First savings cycle completed — Same first-time-detection gap as MM-15, applied to group cycles. — **Type 1**

## Safety & Reassurance (SR) — 14 events

- [x] Done (2026-07-13) — **SR-05** — Account frozen by admin — Added `emitEvent("account_frozen", ...)` to admin.ts's account-freeze endpoint. — **Type 3**
- [x] Done (2026-07-13) — **SR-06** — Account unfrozen by admin — Same fix as SR-05, `emitEvent("account_unfrozen", ...)`. — **Type 3**
- [x] Done (2026-07-13) — **SR-07** — Fraud flag resolved — Added `emitEvent("fraud_flag_resolved", ...)` to admin.ts's fraud-flag-resolve endpoint. — **Type 3**
- [ ] Not started — **SR-09** — New-device login confirmation — No login-device fingerprinting or tracking exists. — **Type 1**
- [ ] Not started — **SR-10** — Security setup incomplete reminder — No "security setup completeness" check exists. — **Type 1**
- [ ] Not started — **SR-11** — Device registered — No device-management feature exists — `device_tokens` only stores push-notification tokens, not a user-facing "your devices" list. — **Type 1**
- [ ] Not started — **SR-12** — Device removed — Same gap as SR-11. — **Type 1**
- [ ] Not started — **SR-13** — PIN changed — No PIN-change endpoint was found. — **Type 1**
- [ ] Not started — **SR-14** — Password changed — No password-change endpoint was found. — **Type 1**
- [ ] Not started — **SR-15** — Biometric setting changed — No biometric-settings endpoint was found. — **Type 1**
- [ ] Not started — **SR-16** — Login from new location — No location-based login tracking exists. — **Type 1**
- [ ] Not started — **SR-17** — Re-authentication required — No step-up authentication flow exists. — **Type 1**
- [ ] Not started — **SR-18** — Account temporarily restricted (pending review) — No distinct "restricted pending review" state exists separate from a full freeze (SR-05). — **Type 1**
- [ ] Not started — **SR-19** — Additional verification required — No step-up verification flow exists. — **Type 1**

## Support & Care (SC) — 5 events

- [x] Done (2026-07-13) — **SC-01** — Support ticket created — Added `emitEvent("support_ticket_created", ...)` to support.ts's ticket-creation endpoint. — **Type 3**
- [x] Done (2026-07-13) — **SC-02** — Agent replied to ticket — Added `emitEvent("support_ticket_replied", ...)` to the agent-reply endpoint; agent's display name resolved at the mapping layer from `initiated_by`. — **Type 3**
- [x] Done (2026-07-13) — **SC-04** — Ticket status updated — Added `emitEvent("support_ticket_status_updated", ...)` to the status-update endpoint; the raw status word is normalized through `safeStatusWord()` before it ever reaches a template — exactly the safety check that function was built for. — **Type 3**
- [x] Done (2026-07-13) — **SC-05** — Ticket resolved — Same endpoint as SC-04, branches to `emitEvent("support_ticket_resolved", ...)` specifically when the new status is "resolved." — **Type 3**
- [ ] Not started — **SC-09** — Ticket taking longer than expected — No SLA-timer job exists for this proactive nudge — the internal, staff-facing SC-08 "SLA at-risk" is a separate concept and isn't wired to trigger this. — **Type 1**

## Reliability & Trust (RT) — 2 events

- [x] Not applicable — **RT-01** — Platform status changed — `maintenanceMode.ts` exists as a full, real state machine (active/maintenance/degraded/emergency) — it's deliberately built to never notify users directly. This is an intentional design choice, not a gap. Not counted in the totals below.
- [ ] Not started — **RT-02** — Proactive incident/outage notice — Same underlying system as RT-01, same deliberate exclusion. — **Type 1**

## Relationship & Lifecycle (RL) — 10 events

- [ ] Not started — **RL-01** — Welcome message after registration — No post-registration welcome trigger exists; registration only records `account_created`, with nothing downstream turning it into a welcome notification. — **Type 1**
- [ ] Not started — **RL-02** — KYC-incomplete gentle reminder — No scheduled reminder job exists. — **Type 1**
- [ ] Not started — **RL-03** — Dormant account re-engagement — No dormancy-detection job exists. — **Type 1**
- [ ] Not started — **RL-04** — Membership milestone reached — No "member since" duration tracker exists. — **Type 1**
- [ ] Not started — **RL-05** — Eligible for Emergency Fund (proactive) — No proactive-eligibility scan exists; Emergency Fund only responds to a user's own request. — **Type 1**
- [ ] Not started — **RL-06** — Emergency Fund request under review — No distinct "under review" intermediate state exists; the flow goes straight from requested to approved/rejected. — **Type 1**
- [ ] Not started — **RL-07** — Referral milestone achieved — No referral tracking exists beyond generating a code at signup; nothing records who was referred or counts milestones. — **Type 1**
- [ ] Not started — **RL-10** — New feature announcement — No announcement/broadcast system exists. — **Type 1**
- [ ] Not started — **RL-11** — Policy / terms update notice — No policy-update broadcast system exists. — **Type 1**
- [ ] Not started — **RL-12** — Birthday celebration — No birthday-date tracking or cron job exists. — **Type 1**

## Savings Goals, Rewards & Referrals (RW) — 7 events

- [ ] Not started — **RW-01** — Personal savings goal progress milestone — No savings-goal feature exists anywhere in the app. — **Type 1**
- [ ] Not started — **RW-02** — Personal savings goal completed — Same gap as RW-01. — **Type 1**
- [ ] Not started — **RW-03** — First savings goal created — Same gap as RW-01. — **Type 1**
- [ ] Not started — **RW-04** — Invitation sent — No invitation-sending feature exists — only a static referral code. — **Type 1**
- [ ] Not started — **RW-05** — Referral reward earned — No referral reward/tracking system exists. — **Type 1**
- [ ] Not started — **RW-06** — Cashback earned — No cashback computation or crediting logic exists. — **Type 1**
- [ ] Not started — **RW-07** — Reward earned — No general rewards ledger exists. — **Type 1**

---

## Summary

| Category | Total | Type 1 (still to build) | Type 3 (still to wire) | Not applicable | Done |
|---|---|---|---|---|---|
| MM | 18 | 17 | 0 | 1 | 0 |
| GS | 37 | 33 | 0 | 0 | 4 |
| IG | 10 | 5 | 2 | 0 | 3 |
| SR | 14 | 11 | 0 | 0 | 3 |
| SC | 5 | 1 | 0 | 0 | 4 |
| RT | 2 | 1 | 0 | 1 | 0 |
| RL | 10 | 10 | 0 | 0 | 0 |
| RW | 7 | 7 | 0 | 0 | 0 |
| **Total** | **103** | **85** | **2** | **2** | **14** |

Cross-check against the 117 real notification events: **28 already work** (not in this file at all) **+ 89 tracked here that still don't** (85 Type 1 + 2 Type 3 + 2 Not applicable) **= 117.** The 14 "Done" rows above are historical record only — they're already counted in the 28 working, not in the 89.

**Quick wins available right now: IG-02 and IG-05** — both are the same real, working KYC-approve endpoint, just missing one `emitEvent()` call each (IG-05 needs a before/after tier comparison too). Same shape of fix as the 11 Type 3 events already done.
