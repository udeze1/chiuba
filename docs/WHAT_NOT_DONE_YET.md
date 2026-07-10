# What's Not Done Yet — Notification Events Checklist

Permanent tracking file for the 75 canonical notification events (out of 131 total) that don't fire yet, verified against the real codebase on 2026-07-10.

**How to use this file:**
- When an event gets implemented, change its status from `- [ ] Not started` to `- [x] Done (YYYY-MM-DD)` — **do not delete the row.** This file is the historical record of what was missing and when it got fixed, not just a live TODO list.
- If a "Feature not built" item gets partially built (the feature exists now, but the event still isn't wired to it), update its **Type** from `1 — Feature not built` to `2 — Feature exists, not wired`, and update **What's missing** to describe the wiring gap instead of the feature gap.
- Full context on the other 56 registry events (the 25 that already work, and the 17 with a different kind of blocker — real business logic that writes to a separate audit trail) lives in the readiness report: `https://claude.ai/code/artifact/292b05e1-db80-4961-b312-d2883254fd1a`

**Legend:**
- **Type 1 — Feature not built yet**: the underlying app feature (savings goals, referral tracking, reminders, etc.) doesn't exist in the codebase at all. Building the notification requires building the feature first.
- **Type 2 — Feature exists, not wired**: the real business logic already runs in production — it just never calls the event-emission function, or nothing watches the data it produces for a notification-worthy moment. Wiring is small; the hard part is already done.

Only **3 of the 75** are Type 2. The other 72 need the underlying feature built first.

**2026-07-10 correction:** GS-19 through GS-24 (the 6 Emergency Fund events) moved into this file today. They were previously counted as "mapped and working" — investigation found the entire Emergency Fund backend is missing (no route, no table, no ledger logic; see GS-19's entry below for the full evidence trail). The readiness report's reachable-mapped count was corrected from 31 to 25 to reflect this.

---

## Money Movement (MM) — 11 events

- [ ] Not started — **MM-08** — Withdrawal pending manual review — No `withdrawal_manual_review_required` event type exists in the schema at all (transfer/utility/payout have one, withdrawal doesn't); no code path holds a withdrawal for manual review. — **Type 1**
- [ ] Not started — **MM-13** — Utility payment pending review — `utility_manual_review_required` is declared in the event schema but no code path ever emits it; no manual-hold step exists in the utilities flow. — **Type 1**
- [ ] Not started — **MM-14** — Proactive low-balance warning — No balance-monitoring job watches a user's balance and warns before it runs out. — **Type 1**
- [ ] Not started — **MM-15** — First-ever transaction — No "is this the user's first transaction" detection logic exists anywhere. — **Type 1**
- [ ] Not started — **MM-16** — Large/unusual inbound deposit — No anomaly-detection logic flags a deposit as unusually large. — **Type 1**
- [ ] Not started — **MM-17** — Airtime/data predicted to run low — No usage-prediction model or tracking job exists for airtime/data balances. — **Type 1**
- [ ] Not started — **MM-18** — Weekly/monthly money summary — No digest-generation job exists (same "digest batching not built" gap already flagged in the notification engine itself). — **Type 1**
- [ ] Not started — **MM-22** — Stuck pending transaction (>30 min) — No timeout-watcher job flags transactions stuck in a pending state. — **Type 1**
- [ ] Not started — **MM-25** — Scheduled payment executed — No "schedule a future payment" feature exists anywhere in the app. — **Type 1**
- [ ] Not started — **MM-26** — Scheduled payment failed — Same as MM-25 — the feature it would report failure on doesn't exist. — **Type 1**
- [ ] Not started — **MM-28** — First transfer completed — Same first-time-detection gap as MM-15, applied to transfers. — **Type 1**

## Group Savings & Belonging (GS) — 29 events

- [ ] Not started — **GS-03** — Group activated (forming → active) — The activation endpoint (`POST /:groupId/activate`) is real and working — checks member count, checks health score, starts the cycle. It just never calls the event-emission function. Updates the database directly, no audit-trail hook. — **Type 2**
- [ ] Not started — **GS-13** — Group pool insufficient, payout blocked — No pre-payout balance-sufficiency check exists as its own path; payouts either complete or fail generically. — **Type 1**
- [ ] Not started — **GS-14** — Group health degraded (resilient → fragile) — `group_health_score` is a real, actively computed and stored field (`groupHealth.ts`) — nothing watches for it crossing into "fragile" to trigger a notification. — **Type 2**
- [ ] Not started — **GS-15** — Group membership changed — No "leave group" endpoint exists at all yet — `group_left` is declared in the event schema but there's no action that would ever produce it. — **Type 1**
- [ ] Not started — **GS-16** — Group dissolved — No "dissolve group" endpoint exists at all yet — `group_dissolved` is declared in the event schema but there's no action that would ever produce it. — **Type 1**
- [ ] Not started — **GS-19** — Emergency Fund requested — **Deferred, entire feature missing.** Investigated end-to-end on 2026-07-10: no route, no database table, no ledger logic anywhere in the backend. `groups.emergency_fund_balance` exists as a column but is never read or written by any code. The event type is declared in the schema and the notification copy is already written and reviewed — nothing to wire because there's nothing on the other end. Also: the frontend `EmergencyFundScreen.tsx` is itself a fully static mockup (hardcoded numbers, no API calls), and its own concept of the feature (an auto-growing pool with cycle bonuses) doesn't match what these 6 events assume (a member request → approval flow) — needs a product decision before backend work starts, not just an implementation. — **Type 1**
- [ ] Not started — **GS-20** — Emergency Fund approved — Same as GS-19: no Emergency Fund backend exists. — **Type 1**
- [ ] Not started — **GS-21** — Emergency Fund rejected — Same as GS-19. Additionally, even once built, this event's copy needs a real `reason` from the rejection decision, the same way IG-03 was fixed on 2026-07-10 — apply the same pattern once the reject endpoint exists. — **Type 1**
- [ ] Not started — **GS-22** — Emergency Fund credited — Same as GS-19. — **Type 1**
- [ ] Not started — **GS-23** — Emergency Fund disbursed — Same as GS-19. — **Type 1**
- [ ] Not started — **GS-24** — Emergency Fund reversed — Same as GS-19. — **Type 1**
- [ ] Not started — **GS-25** — Invited to join a group — No invitation system exists — joining requires entering an invite code directly, not accepting a sent invite. — **Type 1**
- [ ] Not started — **GS-26** — Group about to start / contribution due soon — No scheduled reminder job exists. — **Type 1**
- [ ] Not started — **GS-27** — Payout turn approaching — No scheduled reminder job exists. — **Type 1**
- [ ] Not started — **GS-28** — Someone in your group just contributed — No social fan-out logic broadcasts one member's contribution to the rest of the group. — **Type 1**
- [ ] Not started — **GS-29** — Group fully funded this cycle — No logic checks "has every member paid this cycle yet." — **Type 1**
- [ ] Not started — **GS-30** — Group cycle fully completed — No cycle-completion detector exists distinct from individual payout completions. — **Type 1**
- [ ] Not started — **GS-31** — New member joined your group — No fan-out to existing members when someone new joins (only the joining member's own confirmation, GS-02, is wired). — **Type 1**
- [ ] Not started — **GS-32** — Group leadership changed — No leadership-transfer/reassignment endpoint exists at all — the "leader" role is only ever checked as a permission gate, never changed by any code path. — **Type 1**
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

## Identity, Trust & Growth (IG) — 5 events

- [ ] Not started — **IG-01** — KYC submitted — `kyc_submitted` is declared in the event schema but never emitted; the KYC record is created automatically at onboarding, not through a distinct user-facing "submit documents" action. — **Type 1**
- [ ] Not started — **IG-06** — Identity verification completed — No distinct verification-completion step exists separate from KYC approval (IG-02, already mapped and working). — **Type 1**
- [ ] Not started — **IG-07** — Identity documents uploaded — No document-upload endpoint was found. — **Type 1**
- [ ] Not started — **IG-10** — Streak milestone (on-time contributions in a row) — `current_streak` is a real, actively computed field used internally for behavioral/trust scoring (`trust.ts`) — nothing checks it for crossing a milestone worth celebrating. — **Type 2**
- [ ] Not started — **IG-11** — First savings cycle completed — Same first-time-detection gap as MM-15, applied to group cycles. — **Type 1**

## Safety & Reassurance (SR) — 11 events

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

## Support & Care (SC) — 1 event

- [ ] Not started — **SC-09** — Ticket taking longer than expected — No SLA-timer job exists for this proactive nudge — the internal, staff-facing SC-08 "SLA at-risk" is a separate concept and isn't wired to trigger this. — **Type 1**

## Reliability & Trust (RT) — 1 event

- [ ] Not started — **RT-02** — Proactive incident/outage notice — Same as the already-diagnosed RT-01: `maintenanceMode.ts` exists as a full state machine but is deliberately built to never notify users directly. — **Type 1**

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

| Category | Count | Type 1 (feature not built) | Type 2 (exists, not wired) |
|---|---|---|---|
| MM | 11 | 11 | 0 |
| GS | 29 | 28 | 1 |
| IG | 5 | 4 | 1 |
| SR | 11 | 11 | 0 |
| SC | 1 | 1 | 0 |
| RT | 1 | 1 | 0 |
| RL | 10 | 10 | 0 |
| RW | 7 | 7 | 0 |
| **Total** | **75** | **72** | **3** |

The 3 quick wins (Type 2 — feature already runs in production, just needs an `emitEvent()` call or a threshold-check job): **GS-03**, **GS-14**, **IG-10**.
