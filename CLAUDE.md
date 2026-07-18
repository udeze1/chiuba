Since you’re asking for a reusable document draft, here’s the unified version with the auditability section fully integrated:

CHIUBA — FOUNDATION (CLAUDE.md CORE + FULL STACK + BRAND SYSTEM)

1. What CHIUBA is

CHiUBA is a daily money utility platform + group savings system that digitizes informal financial life in African markets.

It replaces:

* cash handling
* informal savings groups (ajo / esusu / ROSCA)
* fragmented daily money actions

Built for everyday financial behavior, not banking abstraction.

⸻

2. Core Product Function

CHiUBA exists for:

* daily money utilities (send, receive, pay, store)
* group savings systems (rotational contributions, informal trust groups)

Primary goal:

digitize informal financial systems without destroying their social trust structure

⸻

3. Intelligence Layer

CHiUBA is also a behavioral intelligence system:

* learns financial behavior patterns
* maps trust relationships between users
* builds behavioral scoring + insight layer

Rules:

* insights must improve user experience
* never break trust
* data is a byproduct of usefulness, not surveillance

⸻

4. Product Philosophy

* Ndiche Ala → community trust + grounded finance
* 369 system → simplicity → flow → completion
* Steve Jobs principle → simplicity, emotional clarity, invisible complexity

Design rules:

* simplicity over features
* trust over speed
* emotion over complexity

⸻

5. Market Strategy

Launch region:

* Enugu (initial rollout)

Target users:

* traders in informal markets
* market associations
* ROSCA / ajo / esusu groups
* daily income earners

⸻

6. MVP Focus

Starting scope:

* Daily money utilities
* Group savings system

Nothing beyond this in MVP.

⸻

7. Trust System

Trust is built through:

* group-based financial structures
* transparent contribution records
* visible financial behavior history
* social verification inside groups
* complete financial traceability
* audit-ready financial records

⸻

8. Data Philosophy

We collect behavioral data to:

* improve product experience
* understand financial habits
* map trust networks

Rules:

* no exploitative use
* user value first
* trust preservation is highest priority

⸻

9. TECH STACK (FINAL)

Mobile App (Frontend)

* Expo React Native
* NativeWind (Tailwind-style system for UI styling)

Backend (Core System of Truth)

* Supabase
    * authentication
    * PostgreSQL database
    * realtime subscriptions
    * storage (if needed)

Backend Logic Layer

* Node.js (TypeScript recommended)
    * payment logic (Paystack / future providers)
    * group savings rules (ajo/esusu engine)
    * transaction validation
    * webhooks + background jobs
    * fraud checks
    * consistency checks

Development & Testing

* Expo Go / Expo Dev Client
* iPhone used as primary real-world testing device

⸻

10. Architecture Principles

* mobile-first system design
* Supabase = system of record (truth layer)
* Node.js = business logic + orchestration layer
* Expo app = emotional + interaction layer
* offline-resilient thinking where needed
* simple state flow (avoid over-engineering early)
* audit-ready from day one
* immutable financial ledger architecture
* every balance movement must be traceable
* financial history must never be silently modified or deleted

⸻

11. BRAND DESIGN SYSTEM

Core Colors

Primary

* Pure White → dominant base (clean, trust, simplicity, financial clarity)
* Signature Green (CHiUBA Green #07B33B) → primary brand identity (trust, growth, money flow)

Secondary

* Golden Yellow → reward, success, completion moments
* Black → depth, contrast, premium structure (used sparingly)

Color Philosophy

* White = transparency, clarity, honesty
* Green = money flow, trust, life, growth
* Yellow = emotional reward, success, achievement
* Black = structure, authority, premium support color

⸻

12. Design Principles

* one screen = one intention
* no financial jargon in UI
* instant feedback for money actions
* clear success and failure states
* emotional closure after transactions
* UI must feel calm, trustworthy, simple, and premium
* transparency should be visible, not hidden

⸻

13. Non-Negotiables

* no hidden financial behavior
* no unclear balances
* no silent transaction failures
* no confusing group ownership rules
* no unnecessary feature expansion in MVP
* no overwriting financial history
* no direct balance manipulation
* no deletion of ledger records
* no untraceable financial state changes

⸻

14. Auditability & Financial Integrity

CHiUBA must be designed to be audit-ready from day one.

Principles

* Every financial action must be recorded.
* No transaction history can be silently modified.
* No ledger entry can be deleted.
* Every balance change must have a traceable source.
* Every action must have a timestamp and actor.
* Financial records must be reproducible during audits.

Ledger Rules

* The ledger is the source of financial truth.
* Corrections must be made through reversing or compensating entries, never by editing historical records.
* Balance calculations must be derivable from ledger history.
* Transaction history must remain immutable.

Audit Readiness

The system should be built so that:

* internal audits are possible at any time
* external auditors can verify financial records
* regulators can review transaction history when legally required
* financial discrepancies can be traced and investigated

Engineering Rules

Developers must never:

* overwrite financial history
* allow direct balance manipulation
* hide failed transactions
* create untraceable financial state changes

Trust Principle

If an event affects money, it must be permanently recorded, traceable, explainable, and auditable.

Every contribution, payout, transfer, payment, and balance movement must be verifiable.

⸻

Final Reality Check

CHiUBA is structurally:

* Expo + NativeWind = experience layer
* Supabase = financial truth and ledger storage
* Node.js = intelligence and business rules engine
* Audit Layer = immutable financial history and compliance readiness
* Behavioral Intelligence Layer = user behavior understanding and trust mapping
* Design System = pure white + signature green trust language

CHiUBA is not just a fintech application.

It is a trusted daily money utility and group savings platform designed to digitize informal financial systems while preserving transparency, simplicity, accountability, and community trust.

One thing I’d still add later: a “Guiding Principle” at the very top:

“Digitize trust, not just transactions.”

That single sentence captures almost everything you’ve described about CHiUBA. 

15. Backend Engineering Standard

Every backend feature must be built with this mindset — not just onboarding.

Core Principle

Making it work is not enough. Every feature must be built to be correct under failure.

Rules

* Identify every failure scenario before writing code — what happens if step 2 of 5 fails?
* Eliminate partial states — either the full operation succeeds or nothing changes
* Use atomic database operations (Postgres functions/RPC) wherever multiple records must be created or updated together
* Never leave orphaned records — if an auth user is created but application records fail, delete the auth user
* The ledger is always the source of truth — no balance change happens outside of the ledger write
* Events are emitted only after confirmed success — the audit trail records what happened, not what was attempted
* Failed transactions must be recorded, not silently swallowed
* Reversals are entries, not deletions — never edit financial history

Failure Thinking

Before building any flow, ask:
* What if the database write fails halfway?
* What if the external provider (VFD) times out?
* What if the user loses connection mid-transaction?
* What if this same request is sent twice?

Then build so none of those scenarios leave the system in an inconsistent state.

This is not optional. This is what makes CHiUBA trustworthy.

⸻

Addition; CHIUBA Card & Input Design Language

Core Principle

Avoid generic form inputs, plain white boxes, and default mobile UI styling.

All customer-facing screens should use CHIUBA’s card-based fintech design language.

Preferred Card Style

Use:

* Soft green tinted backgrounds
* Subtle green borders
* Large border radius (16-24px)
* Comfortable padding
* Soft visual depth
* Clear visual hierarchy

The design should feel welcoming, trustworthy, and premium.

Input Styling

Whenever possible, inputs should feel like premium cards rather than traditional form fields.

Avoid:

* Thin grey borders
* Tiny input boxes
* Generic default styling
* Empty white rectangles

Prefer:

* Rounded containers
* Subtle background tint
* Strong spacing
* Clear focus states
* Visually substantial inputs

Selection Cards

For selectable options such as:

* Group Saving purposes
* Transfer options
* Airtime amounts
* Data bundles
* Bill categories
* Payment methods
* Wallet selections

Use card-based selection components.

Selected state should clearly display:

* Strong green border
* Light green background
* Visual elevation
* Clear active feedback

Amount Selection

Amount options should appear as responsive card grids.

Example:

₦100 | ₦200 | ₦300

₦500 | ₦1,000 | ₦2,000

Never use long horizontal scrolling rows for amount selection.

Selected cards should visually stand out immediately.

Forms

Forms should not feel like administrative dashboards.

Group related fields inside elegant cards and sections.

Inputs, selectors, and action areas should feel connected and visually cohesive.

Visual Density

Avoid excessive empty whitespace.

The screen should feel rich, complete, and polished without becoming cluttered.

Benchmark

Whenever creating inputs, cards, selectors, or option grids, use the visual quality standard of:

* Opay
* PalmPay
* Moniepoint
* Revolut
* Nubank

Every component should feel customer-ready and production-ready.

⸻

16. Design System Tokens (Implementation Reference)

Color Palette

* Primary Green: #07B33B → dashboard cards, primary buttons, active states, CTA buttons, positive amounts, important actions
* Light Green Background: #EAF9EF → card backgrounds, input containers, transfer cards, selection containers, utility sections, group saving sections
* Border Green: #D4F0DD → all card borders, input borders, selection cards, action cards, transfer cards, utility cards, group saving cards
* Dark Green Text: #0B5D2A → major headings, highlighted financial info, selected items, important labels
* Primary Text: #1F2937 → all body text (replaces generic black)
* Secondary Text: #6B7280 → helper text, descriptions, secondary information

Application Rules

* Use Border Green (#D4F0DD) and Light Green Background (#EAF9EF) consistently across inputs, selection cards, amount cards, tabs, action cards, transfer cards, and interactive containers.
* Keep existing dashboard cards, Quick Actions cards, Pay & Buy cards, and Recent Transaction cards unchanged unless specifically instructed.
* Only update their borders, surrounding containers, and supporting UI elements for consistency.
* Use Primary Text (#1F2937) instead of generic black text throughout.
* Increase typography size, weight, spacing, and visual hierarchy throughout the app.
* Avoid tiny text, tiny buttons, excessive whitespace, weak hierarchy, and developer-style layouts.
* Never use plain grey input fields, weak borders, default styling, or generic black text everywhere.
* Components should feel bold, premium, polished, fintech-grade, trustworthy, and visually rich.
* Every screen should feel intentionally designed, not automatically generated.
* Design for emotional confidence, premium banking quality, and modern fintech aesthetics.

⸻

17. Frozen Baseline & Change Policy

As of 2026-07-10, the following are frozen — stable, production-ready, and complete. They are not open for redesign, refactor, or expansion as general-purpose "improvement" work:

* Notification & Relationship Platform architecture (v1.1) — schema, Delivery Decision Engine, queue/worker, escalation/quiet-hours/expiry logic, 131-event Canonical Event Registry
* Emotional Communication Layer (v2.0) — voice, tone, ritual framework, writing rules, all 117 notification templates
* Notification test suite (backend/tests/) — real integration tests against live Supabase, currently 25/25 passing
* Real event-mapping layer (notificationEventMapping.ts) — currently 25 canonical events genuinely wired to live business logic
* Brand & design system (Sections 11, 16 above) and card/input design language (the section preceding this one)
* **Transaction Engine (frozen 2026-07-16)** — `transactions`, `transaction_attempts`, `payment_references`, `settlement_batches` and their reconciliation integration; idempotency enforcement (backend `findIdempotentReplay`/`insertIdempotentTransaction` + frontend `generateIdempotencyKey`, wired end-to-end across all 8 real money-movement screens, including graceful concurrent-duplicate-request handling verified live); `transactionAttempts.ts`'s provider-call retry wrapper; `fee_reversal` (distinct from `reversal`); the full transaction-type enum, verified live against the database (`deposit`, `withdrawal`, `transfer`, `contribution`, `payout`, `airtime`, `data`, `bill`, `reversal`, `fee`, `fee_reversal`, plus provisioned-but-unused `utility_payment`, `reward`, `interest`, `refund`, `emergency_fund_disbursement`) and its wiring into the immutable double-entry ledger. `betting` bill payments correctly use the `bill` type (`betting` was never a distinct live enum value — a prior doc-only claim, corrected here 2026-07-16). Reviewed, implemented, and live-verified as part of the backend architecture review series.
  * Carry-forward note for the Group Savings module review: ensure group contributions and payouts are fully wired into this Transaction Engine and the ledger — idempotency, fraud/compliance signals, audit logging, notifications, and settlement batching — matching the pattern already proven here, not a separate one.
  * Carry-forward note for whenever Rewards, Interest, Refunds, or the Emergency Fund feature get built: they must generate real transaction records and matching ledger entries using the transaction types already provisioned for them (`reward`, `interest`, `refund`, `emergency_fund_disbursement`) — the engine is ready; those product features are not. Confirmed live 2026-07-16: `chargeback_cases` resolution (`PATCH /support/admin/chargebacks/:caseId/resolve`) can be marked `"refunded"` today — it only updates the case/ticket status, never calls `creditAccount()` or inserts a `refund` transaction. No money moves. Fix this the moment Refunds gets built; until then, "refunded" in that admin flow is a case-status label, not a financial event, and admins should be told that explicitly.
* **Wallet & Ledger — Accounts + Ledger Entries (frozen 2026-07-16)** — `accounts`, `ledger_entries` and the three Postgres RPCs that are the only path allowed to touch them (`process_ledger_credit`, `process_ledger_debit`, `process_wallet_transfer`): row-locked (`SELECT ... FOR UPDATE`, deadlock-safe ordered locking for transfers), single-transaction atomic, balanced double-entry verified live across every real transaction type. Hardened this pass: `ledger_entries.transaction_id` now carries a real FK to `transactions.id` (0 orphans confirmed before adding it); a `BEFORE UPDATE OR DELETE` trigger makes ledger immutability a database guarantee for every role including `service_role`, not just an RLS/app-discipline convention (live-verified: UPDATE and DELETE both rejected via direct SQL and via the same PostgREST + service-role path the backend itself uses); `entry_hash`/`previous_hash` hash-chain is now reproducible from stored row content (the RPCs persist the exact timestamp used in the hash) and verifiable via `verifyLedgerChainIntegrity()` / `verify_ledger_chain_integrity()`, live-tested against a deliberately tampered row; reconciliation gained `unbalanced_transaction` and `hash_chain_integrity` checks alongside the existing ledger-balance and stuck-transaction checks; `settlement_states` — previously silently non-functional (0 rows ever written, `ON CONFLICT` upsert failing for lack of a `UNIQUE` constraint on `transaction_id`) — now actually persists reconciliation verdicts; the idempotency race between `findIdempotentReplay`'s check and the actual insert is closed (`insertIdempotentTransaction()`, wired into all 8 money-movement routes, live-verified under 5 truly concurrent identical requests: exactly one real transaction + one ledger entry, the other four got a graceful replay, not a 500). A critical RLS hole on `accounts` (two permissive SELECT policies OR'd together neutralized the ownership check) was found live-exploitable with only the public anon key and zero authentication, and fixed the same session. Ten dead integration-test accounts and a handful of synthetic/orphaned transaction records — all pre-existing, all traced to a test script that deleted immutable ledger rows before this trigger existed — were corrected and documented, not silently dropped.
  * **Resolved 2026-07-17 (Rule Engine review):** `POST /groups/contribute` now calls `enforceRules(req.userId, "contribution", { amount, groupId })` and `POST /groups/payout` now calls `enforceRules(recipientUserId, "payout", { amount: payoutAmount, groupId })` — gated on the recipient, since payout moves money into their control, not the leader who triggers it. CBN daily/balance limits deliberately still don't apply to payout itself (unchanged, intentional — internal pool→wallet move, not new money entering the regulated system), but AML `risk_state=restricted` now blocks both. Live-verified end-to-end against the real DB and a running server: a restricted member's HTTP `/groups/contribute` and a restricted recipient's HTTP `/groups/payout` both correctly return 403 and write a `rule_execution_log` row with `group_id` populated; normal contribute/payout both still complete successfully (wallet/pool balances update correctly). Same pass found and fixed a real pre-existing bug in `rules.ts`: a pre-KYC user (real `kyc_tier=0` state, not a test artifact) hitting the CBN daily limit was correctly enforced against Tier 1's ₦50,000 (via the `CBN_LIMITS[kycTier] ?? CBN_LIMITS[1]` fallback) but the block was mislabeled with the **Tier 3** rule ID and "Tier 0" in both the log and the user-facing message — the tier used for `ruleId`/messaging didn't match the tier whose limit was actually applied. Fixed via an `effectiveTier` that both paths now share. `rule_execution_log.group_id` was also a real, always-null column before this pass — now populated on every group-related block (`group_join`, `group_activate`, `contribution`, `payout`). Separately, still true and still carried forward: zero frontend screens call either endpoint — `GroupDashboardScreen`'s "Add Money" button and payout schedule are still mock-data (`data/groupSavingsData`), not wired to these real endpoints.
  * Carry-forward: Cashback & Rewards Engine. The Wallet & Ledger and Transaction Engine already support internal reward transactions (the `reward` transaction type is provisioned and flows through the same `creditAccount()` path as every other credit — nothing further to build at the ledger layer). Cashback rules, eligibility, funding source, limits, and campaigns will be implemented after payment-provider integration and commercial terms are finalized. This keeps core-system work from being delayed by a product decision that isn't ready yet — when cashback is ready, it becomes just another transaction flowing through the engine already built, not a new one.
  * Carry-forward: phone-number-as-account-number parity with OPay. Blocked on VFD, not on CHiUBA — pending their response, do not let this stall other layers. Researched and verified 2026-07-17: OPay's account number literally equals the user's phone number (leading `0` stripped) because OPay is its own NIBSS-registered institution with its own bank code (`999992`, "Paycom") — they defined their own numbering scheme for their own bank code. VFD's documented self-serve API returns an opaque, system-generated account number unrelated to phone number, and CHiUBA's VFD-issued virtual accounts sit under VFD's bank code, not a CHiUBA-specific one — so even a phone-derived number wouldn't make "CHiUBA" appear as the destination bank in another bank's transfer flow the way "Opay" does. Whether VFD's enterprise/partnership tier can offer a custom-branded sub-BIN or phone-derived numbering scheme is a commercial question for VFD directly, not something in their public docs. Action: ask VFD this exact question; until they answer, phone number stays the CHiUBA-to-CHiUBA identifier only, and a standard VFD-issued NUBAN (shown under VFD's name) is what's shared for receiving external bank transfers — architecturally correct and shippable regardless of VFD's answer, see the phone-number-architecture review earlier in this series for the full reasoning.

* **Rule Engine (`backend/src/lib/rules.ts`) as the platform's sole decision layer — reviewed and hardened 2026-07-17.** `enforceRules()` is confirmed as the only place that turns Trust/Risk/Capacity/KYC-tier data into an allow/block decision — audited every route and every one of those lib modules directly for this pass: `capacity.ts` is scheduler/metrics-only (never route-called), `trust.ts`/`fraud.ts` never return an HTTP status or otherwise gate a request themselves, and every place a route sets `risk_state`/`kyc_tier`/trust score is an admin or compliance action producing an input for `enforceRules()` to read next time, never a bypass of it. Coverage confirmed live: `deposit`/`transfer`/`withdraw` (wallet.ts), `airtime`/`data`/`bill` (utilities.ts), `group_create`/`group_join`/`group_activate`/`contribution`/`payout` (groups.ts) all gate through `enforceRules()` before executing. `early_payout` was a real `RuleAction` with real enforcement logic (trust-score gate) but no caller anywhere as of 2026-07-17 — **wired 2026-07-18** via `POST /groups/:groupId/request-early-payout` (Group Savings production-readiness pass), strengthened with a same-group contribution-history minimum (`MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT`) on top of the existing trust-score floor. Notifications were checked, not rewired: the Notification Decision Engine (frozen, §17 above) only ever sees events for actions the Rule Engine already allowed, since a blocked action returns before `emitEvent()` is ever called — it is already correctly downstream of the Rule Engine by construction, and forcing it under the Rule Engine directly would be a redesign of frozen, working architecture for no behavioral change. Not touched, per this same policy.
  * **Resolved 2026-07-18 (Group Savings production-readiness pass): automated free-rider / behavioral enforcement loop.** `checkAndFlagFreeRiders()` (`rules.ts`) now runs nightly (`group_free_rider_check`, 1:58am WAT, after `signal_enrichment` and `group_behavior_recompute` have fresh data) and connects `behavioral_signals.free_rider_score` / `group_behavior_metrics.payout_seeking_flag` to a real `rule_execution_log` row (`decision='flag_as_free_rider'`, `group_leader_notified=true`) per user/group pair, deliberately **not** wired to `pause_payout_eligibility` — flag + notify only, matching the conservative `escalate_to_admin` pattern used for AML restriction. New `rule_definitions` row seeded (`FREE_RIDER_FLAG`, migration `20260718c_free_rider_rule_seed.sql`).
  * Carry-forward: **`rule_execution_log` only logs `block`/`flag_as_free_rider` decisions today, never `allow`**, even though the live `rule_decision` enum supports `allow` and the column set (`intent_class`, `context_band`, `kyc_tier_at_execution`, etc.) reads as built for a fuller decision trail. This was a deliberate, pre-existing design (the code comment above `logBlock()` says "Fire-and-forget" specifically for blocks) — not a bug, and not changed this pass. Logging every `allow` would add a DB write to every hot money-movement path (deposit/transfer/withdraw/airtime/data/bill/contribution/payout — 8+ endpoints), which is a real cost/perf tradeoff, not a free correctness improvement. Needs an explicit product decision before building, not an assumption either way.
  * Carry-forward: Fees and scheduled payments still have no `enforceRules()` gate because they have no business logic to gate yet — Emergency Fund and Rewards are now built (Group Savings production-readiness pass, below) and do have real, though narrower, enforcement (the payout route's own shortfall-cover logic and the composite payout-ranking function, respectively — neither needed a new `RuleAction` since neither is a user-initiated action to gate).

* **Group Savings — production-ready (2026-07-18).** Full pass covering the gap identified in the Rule Engine review above: the core rotation lifecycle worked (create/join/invite/leave/dissolve/transfer-leadership/edit-settings, all Rule-Engine-gated, atomic RPCs) but nothing knew when a payment was due or whose turn it was — `current_cycle` never advanced past 1, `payout_position` was never assigned, `/contribute` always hardcoded "on time." Built this pass, all live-verified end-to-end (real test users, a running server, real ledger entries — exact-precision 97/3 split confirmed to the naira across 5 members, automatic-order recipient mismatch correctly rejected, cycle advancement confirmed, missed-contribution detection confirmed, emergency-fund partial-cover-then-safely-block confirmed with a real `emergency_fund_disbursement` transaction):
  * **Schedule/calendar backbone** — new tables `group_cycles` (one row per planned cycle: due date, grace end, assigned payout recipient) and `group_cycle_contributions` (per-member per-cycle status), generated in full at activation, opened one cycle at a time as payouts complete. Migration `20260718_group_savings_production_foundation.sql`.
  * **Payout ranking** — `rankPayoutOrder()` (`rules.ts`) combines Trust + Group Behavioral Intelligence + this-group's own contribution history into one composite score at activation, assigning `payout_position` 1..N — the Rule Engine decides, Trust/Group Behavior only provide inputs, per the guiding principle. `payout_order_type='automatic'` groups now have their leader-triggered payout validated against the assigned recipient (manual-order groups unchanged, leader still picks freely).
  * **Emergency Fund** — real per-group ledger account (`account_type='group_emergency_fund'`, a provisioned-but-unused enum value before this pass), funded automatically by 3% of every contribution (`process_group_contribution_split`, a new atomic 3-account RPC mirroring `process_wallet_transfer`'s ordered-locking/hash-chain pattern), exists specifically to cover payout shortfalls from defaulting members — not a member-request flow (explicit product decision this session). Vesting/reimbursement of a member's own accumulated contribution to the fund is deliberately deferred (explicit instruction) — `group_members.emergency_fund_contributed` tracks the running total now so that feature won't need a backfill later.
  * **Contribution timing** — `/contribute` now classifies `paid_early`/`paid_on_time`/`paid_late`/`recovered` against the real schedule instead of always hardcoding on-time (closes GS-04/05/06/08 for real).
  * **Missed-contribution detection & automated removal** — new nightly job (`group_missed_contribution_detection`, 5am WAT) marks contributions past grace as missed, and is the first real caller of `removeDefaultingMember()` (`groupMembership.ts`) after `CONSECUTIVE_MISSES_BEFORE_REMOVAL` (2) consecutive misses, per `docs/GROUP_MANAGEMENT_MODEL.md` §2's already-decided flow.
  * **Reminders** — new nightly job (`group_reminders`, 8am WAT) fires GS-27/35/36/37, pure date-window queries against the new schedule tables, no new detection logic.
  * **Early payout** — see the Rule Engine entry above; real endpoint, real strengthened gate.
  * **Free-rider enforcement** — see the Rule Engine entry above.
  * **Non-monetary rewards/badges** — new `group_milestones` table, new canonical event `GS-43` (`EVENT_REGISTRY`'s frozen count updated 131→132, a real new product feature per §17's change policy, not a redesign of the existing 131). Streak badges (every 5 on-time contributions), `group_completed` and `perfect_record` badges at full-rotation completion. No new scoring system — reuses Trust/Group Behavior outputs already computed.
  * **Discovery** — new `GET /groups/discover` (public groups, filterable, paginated) and `GET /groups/:groupId/public-preview` (safe non-member detail view, no fabricated ratings — real `group_health_score` is the trust signal). Joining a discovered public group reuses the existing `/groups/join` invite-code endpoint unchanged (a public group's own code is safe to expose in its own public preview) rather than building Phase 2's join-request/approval workflow (`docs/PHASE_TWO_IMPLEMENTATION.md`, still explicitly not started).
  * **Frontend** — every Group Savings screen rewired to real endpoints and the now-orphaned `groupSavingsData.ts`/`leaderDashboardData.ts` mocks deleted: `GroupDashboardScreen`, `AddMoneyGroupScreen` (rebuilt — was actually a wallet-deposit screen mislabeled as group contribution; now pays the group's fixed contribution amount via `/groups/contribute`, not a free-form amount), `EmergencyFundScreen` (rebuilt around the real model, replacing the old "auto-growing pool with cycle bonuses" mock concept), `GroupLeaderDashboardScreen`/Follow-Ups (new `GET /groups/:groupId/follow-ups` + `.../members/:memberId/history` endpoints), `AvailableGroupsScreen`, `GroupDetailsScreen`, `JoinGroupScreen`, `ReviewConfirmScreen`, `JoinSuccessScreen` (payout position is no longer known at join time — it's assigned at activation by the Rule Engine ranking — so the join flow's copy and navigation params were adjusted to stop promising a slot number upfront).
  * **Two real pre-existing bugs found and fixed along the way**: `groups.total_contributions_made`/`total_contributions_missed`/`total_defaults` (group-level aggregates `groupHealth.ts`'s scoring directly reads) were read everywhere, written nowhere — Group Health's performance score had always been landing on the neutral 0.5 fallback; `consecutive_on_time` was only ever incremented, never reset on a miss, so it never actually measured a streak. Also fixed: `POST /groups/create` and `PATCH /:groupId` validated `maxMembers` against `2-100` while the real DB constraint (`groups_valid_member_range`) has always been `5-20` — a group with `maxMembers` between 2 and 4 would fail with a raw, confusing constraint-violation error instead of a clean validation message.
  * Carry-forward: `docs/PHASE_TWO_IMPLEMENTATION.md`'s member-to-member invites and true join-request/approval workflow remain not started, unchanged — this pass's discovery/join bridge deliberately reuses Phase 1's invite-code mechanism rather than building Phase 2 early.
  * Carry-forward: Emergency Fund vesting/reimbursement (a member getting back a share of what they personally contributed to the fund as they complete cycles) — explicitly deferred by product decision this session, pending exact percentages.
  * **Follow-up pass (2026-07-18, same day): real Create Group screen + audit fixes.** A dedicated audit found `ProfileScreen`'s "My Groups" was still a hardcoded mock with no `onPress` at all (fixed — real `GET /groups/mine`, refetches on screen focus, navigates to the real `GroupDashboard`), and confirmed no "Create Group" UI existed anywhere (`SavingPurpose → HowItWorks → "Find a Group"` only ever browsed). Built `CreateGroupScreen.tsx` against user-supplied designs, reusing `POST /groups/create` unchanged (no new endpoint) — Group Details, Contribution Settings (amount presets + Custom, frequency), a custom-built min-5/max-20 slider (no new native dependency), a `DateTimePicker` start date (reusing the same library `DownloadStatementScreen.tsx` already uses), an **informational-only** Payout Order section (no manual-assignment option exposed — the Rule Engine always ranks automatically, so there's no manual code path to wire), and Private/Public visibility. Entry points added from `AvailableGroupsScreen` (empty state + "Can't find a group? Create your own" at the bottom of populated results) and `HowItWorksScreen`.
    * **Three more real bugs found during this pass's live verification, all fixed**: (1) `GroupDashboardScreen` silently ignored `route.params.groupId` entirely — always loaded "first active group from `/groups/mine`" regardless of what was navigated to, meaning a user in more than one group could land on the wrong dashboard after creating/joining one; now prefers the requested group, falling back only when none was specified. (2) `POST /groups/create` never accepted or persisted `location` at all — a real, already-editable column (`PATCH /:groupId`'s cosmetic fields) that was silently `NULL` for every group ever created; `create_group_with_pool` RPC extended with a `p_location` param (migration `20260718e_group_create_location.sql`). (3) `daily` contribution frequency didn't exist anywhere — DB enum, both route validation arrays, and `groupCycles.ts`'s `FREQUENCY_DAYS` all lacked it, so an unrecognized value would have silently fallen back to weekly's 7-day interval; added end-to-end and live-verified (`cycle_started_at` → cycle 1 `due_date` confirmed exactly 1.000 days apart, not 7).

This same policy applies to any other architecture, layer, framework, engine, integration, design system, doc set, or test suite already marked complete in project docs or memory, not only the items named above.

Change Policy

* Do not redesign, refactor, or expand frozen work as its own task.
* The only two valid reasons to touch frozen work:
  1. Fixing a real bug (something behaves incorrectly against its own stated design).
  2. Implementing a new product feature that explicitly depends on it (e.g. wiring a real emitEvent() call because a new feature now needs that event to fire).
* Work blocked by a product feature that doesn't exist yet, or by an external provider API not yet available (VFD sandbox, push/SMS/WhatsApp/email credentials, etc.), stays in the backlog — see `docs/WHAT_NOT_DONE_YET.md` — not built ahead of time and not silently worked around.
* From this point forward: build on top of the frozen baseline. Revisiting completed work "while we're in there" is scope creep, not thoroughness.