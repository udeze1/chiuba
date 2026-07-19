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
  * Carry-forward: phone-number-as-account-number parity with OPay (the account NUMBER itself equalling the phone number) remains blocked on VFD's commercial answer, unchanged since 2026-07-17 — see that entry's full reasoning (OPay owns its own bank code, VFD-issued NUBANs sit under VFD's).
  * **Resolved 2026-07-19 (pre-Transfers & Payments VFD API review):** phone-number *resolution* for CHiUBA-to-CHiUBA transfers — as opposed to phone-as-the-actual-account-number above — needs no VFD capability at all and isn't blocked on anything. Confirmed via VFD Tech's Wallets API (`/account/enquiry`, `/transfer/recipient`, transfer payload shape `toAccount`/`toBank`/`toClientId` — no phone field exists or is needed) and VPay's docs (a product independently confirmed to run on VFD MFB's own virtual-account issuance, corroborating the same account model): a single VFD-issued NUBAN per user already correctly serves both external inbound transfers and internal same-bank (`wallet2wallet`) movement — this is baseline VFD architecture, not a partnership-tier feature. "Send by phone number" is purely a CHiUBA-side directory lookup (phone → `profiles.user_id` → `accounts.account_number`, server-side, never sent to VFD) sitting in front of the transfer path that already exists and is already correctly VFD-decoupled (`POST /wallet/transfer` resolves by `accounts.account_number` and moves money via internal ledger only, confirmed by reading the route directly).
  * **Real engineering gap found during this same review, not a VFD blocker**: `paymentProvider.createVirtualAccount()` exists (interface + mock implementation in `VFDPaymentProvider`) but is **never called anywhere** — `POST /auth/signup` generates a synthetic local placeholder number (`generateAccountNumber()`, a random `9XXXXXXXXX`) instead of a real (even mock-mode) VFD-issued NUBAN. Separately, `POST /webhooks/:provider` only ever updates a **pre-existing** `payment_references` row (matched by `provider_reference`) — there is no code path for an unprompted inbound credit landing on a user's virtual account from an external bank transfer CHiUBA never initiated. Both are real, buildable-now (mock-mode-first, same pattern as every other VFD call site) pieces of the Transfers & Payments implementation, not something waiting on VFD sandbox access.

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

* **Reconciliation System — reviewed and hardened 2026-07-19.** Full implementation-first audit of `reconciliation_runs`/`reconciliation_items`/`reconciliation_mismatches`/`settlement_states`/`external_statements` (`backend/src/lib/reconciliation.ts`) against the live DB and a running server — not just schema comparison. The 6-check pipeline (ledger balance, transaction state, group pool, provider settlement, unbalanced transaction, hash-chain integrity) was already real and already scheduled (`reconciliation_run`, 2am WAT daily, confirmed registered in `scheduler.ts` before this pass) — but had never actually been exercised end-to-end since the `settlement_states` unique-constraint fix: live-verified this pass with a real full run, `settlementStatesUpdated: 112` (previously always 0 in every one of the 5 real runs on record). Real bugs found and fixed, all live-verified:
  * **`checkUnbalancedTransactions()` and `checkGroupPools()` were both silently broken by the Group Savings pass** — `process_group_contribution_split` (1 debit + 2 credits: member → pool + emergency fund) shipped after these checks were written, and both still assumed the old 1-debit-1-credit contribution shape / the old "full contribution amount enters the pool" math. Every real contribution was being flagged a false-positive CRITICAL `unbalanced_transaction`, and every group with real contributions was heading toward a false `pool_balance_mismatch` once its balance diverged from the (wrong) expected value. Fixed: contributions get their own split-shape check (1 debit, N credits summing to it), and pool/Emergency Fund expected balances are now read from each contribution's own stored split (`metadata.emergency_fund_amount`) instead of assumed as a flat percentage.
  * **The Emergency Fund account itself was never reconciled at all** — `checkGroupPools()` only ever checked `group_pool` accounts. Extended to verify `group_emergency_fund` balances against skims-minus-disbursements, and to flag a missing EF account the same way a missing pool account is flagged (new `missing_emergency_fund_account` mismatch type). Found live: **9 real active/forming groups had a pool account but no Emergency Fund account** (created before `create_group_with_pool` was extended to open one) — meaning `/groups/contribute` 404'd for every one of them, unconditionally. Backfilled (migration `20260730b`) using the exact same account shape the RPC itself uses; confirmed live afterward — critical count dropped from 28→19 immediately from this fix alone.
  * **`POST /admin/transactions/:txId/reverse` was live-broken** — it wrote a compensating `creditAccount()` ledger entry pointing `transaction_id` at a freshly-generated `reversalTxId` that was never inserted into `transactions`, violating `ledger_entries_transaction_id_fkey` (added in the Wallet & Ledger pass) on every call. `wallet.ts`'s withdrawal-reversal and `utilities.ts`'s utility-reversal paths already had the correct pattern (insert the `transactions` row first, documented inline with the exact same comment) — the generic admin reversal endpoint was the one path that migration's own "no other call site does this" claim missed. Fixed to match.
  * **Actor-spoofing bug in `POST /reconciliation/mismatches/:mismatchId/resolve`** — trusted a client-supplied `resolvedBy` body field for the audit trail instead of the authenticated admin's own `req.userId`. Fixed; every other admin-mutation endpoint in the codebase already used `req.userId` correctly, this was the one outlier.
  * **No FK constraints on any of the five tables' cross-references** (`reconciliation_items.transaction_id`/`ledger_entry_id`/`external_statement_id`, `reconciliation_mismatches.transaction_id`, `settlement_states.transaction_id`, `external_statements.transaction_id`) — all soft, unenforced pointers since these tables predate the migrations folder. Verified live: 0 orphans across all six. Added real FKs (migration `20260730`), same pattern as the `ledger_entries.transaction_id` FK from the Wallet & Ledger pass.
  * **`reconciliation_runs` had no abandoned-run recovery** — unlike `scheduler_runs`, nothing ever flipped a crashed run's `status='running'` row to `failed`. Found live: 3 of 5 recorded runs stuck `running` forever (from a killed process, same zombie-nodemon class of issue already known on this machine). Added `cleanupAbandonedReconciliationRuns()`, called at scheduler startup alongside the existing `scheduler_runs` cleanup; the 3 stale rows were closed out live.
  * **No lock on manual reconciliation runs** — `POST /reconciliation/run` called `runReconciliation()` directly, bypassing `scheduler.ts`'s distributed lock entirely (that lock only ever covered the *scheduled* `reconciliation_run` job). A concurrent manual trigger could race the 2am job or another admin's call. Added a partial unique index (`reconciliation_runs_one_active`, migration `20260730c`) enforcing at most one run in flight at a time, mirroring `scheduler_runs`' own pattern; `runReconciliation()` now throws a clear "already in progress" error on the 23505 instead of proceeding.
  * **No way for a resolved mismatch to stay resolved** — `resolveMismatch()` only ever flipped one run's mismatch row; the exact same issue on the exact same transaction got re-flagged CRITICAL on every subsequent run forever, with no way to permanently accept a known exception. Found live against two real, already-individually-documented exceptions from the Wallet & Ledger hardening pass (an orphaned pre-immutability-trigger deposit; a deliberate hash-chain tamper-test fixture — both explain themselves via their own `transactions.metadata.data_integrity_note`). Fixed: `writeMismatch()` now checks for a prior resolved mismatch on the same `(transaction_id, issue_type)` and auto-resolves (still logged, for audit continuity — just excluded from the run's mismatch/critical counts) rather than re-alarming forever. The two known exceptions were resolved live; confirmed on the next run they no longer count toward `criticalCount` while a real, unresolved issue (see carry-forward below) still does.
  * **New `GET /reconciliation/mismatches`** (admin-gated, filterable by severity) — the manual reconciliation workflow previously had no way to see the current open work queue across runs, only per-run drill-down via `getRunDetails()`.
  * **Architecture decision** (asked explicitly this pass): `settlement_states` stays a separate table from `transactions`, not merged in — documented in `reconciliation.ts`. `transactions.status` is CHiUBA's own operational view; `settlement_states.final_state` is an independently-computed verdict from comparing that view against the ledger and external truth, and the two can legitimately disagree (that disagreement is the entire point of reconciliation existing). Merging them risks a future code path setting the "verdict" inline during normal processing, quietly defeating the independent-check property the audit design depends on; keeping them separate also keeps slow batch-reconciliation writes off the hottest table in the app. The join is a cheap 1:1 now that `settlement_states.transaction_id` is unique + FK'd.
  * **Carry-forward, real and unresolved, needs a human decision, not more engineering**: 16 "forming"-status test groups (`ZZ_TEST_GROUP_*`/`ZZ_TEST_GROUP_QUICKWIN_*`) have neither a pool nor an Emergency Fund account — unlike the 9 backfilled above, there's no evidence they ever went through the real `create_group_with_pool` path at all (that RPC is a single atomic function; a `groups` row existing with zero accounts shouldn't be reachable through it), so backfilling would mean guessing at settings no atomic operation ever validated. Left flagged (`missing_pool_account`, critical) rather than silently deleted or backfilled — same "investigate and document, don't silently drop" precedent as the Wallet & Ledger pass's dead test accounts. These 16 are now the entire legitimate content of every reconciliation run's critical count until someone decides delete vs. backfill vs. ignore.
  * Carry-forward: Fees, Cashback, Referral rewards remain what `docs/WHAT_NOT_DONE_YET.md` already says — no computation logic exists yet, so there is nothing for reconciliation to check; the moment any of them starts moving money through `creditAccount()`/`debitAccount()`, they inherit `checkTransactionStates()`'s coverage automatically (it's type-agnostic), and `checkUnbalancedTransactions()` needs one line added to classify their entry shape, same as `emergency_fund_disbursement` got this pass.

* **Transfers & Payments — production build, 2026-07-19.** Full first-principles build closing the review order's last gap (module 4). Architecture: one VFD virtual account per user, permanent, provisioned only after identity verification succeeds — no placeholder account numbers. Internal CHiUBA transfers stay pure ledger-to-ledger (confirmed already correct going in, untouched); external transfers and inbound credits go through the `PaymentProvider` abstraction. All pieces live-verified against a running server and the real dev DB (two real test users signed up through the actual `/auth/verify-identity` flow, real deposit/transfer/withdrawal/inbound-webhook calls, real reconciliation re-run).
  * **Onboarding / account provisioning** — `paymentProvider.createVirtualAccount()` existed but was never called anywhere; `POST /auth/verify-identity` (the one real onboarding entry point — confirmed by reading the actual frontend, `POST /auth/register` is unused by the app) now calls it after BVN/NIN verification succeeds and threads the real (mock-mode) account number through an extended `create_user_onboarding` RPC (`CREATE OR REPLACE`, migration `20260731`, new `accounts.provider`/`provider_reference` columns). Auth user is rolled back if virtual-account creation fails, same as an RPC failure. **Live-verified**: two real test users signed up, both show `provider='vfd'` and a real mock NUBAN (`90XXXXXXXX` shape), not the old synthetic `9XXXXXXXXX` placeholder.
  * **Inbound external credits (the core missing piece)** — `POST /webhooks/:provider` previously only ever updated a pre-existing `payment_references` row; there was no path for money landing on a user's virtual account that CHiUBA never initiated. New branch in `webhooks.ts` (`handleInboundCredit`): resolves the destination virtual account number (new `WebhookEvent.destinationAccountNumber` field — provider-shape TODO on the real VFD field name, flagged for sandbox verification) against `accounts.account_number` + `provider='vfd'`, credits the ledger, then runs `enforceRules()` *after* the credit (funds already landed — a failed compliance check flags/audits, never rejects money that already arrived). **Live-verified**: a simulated inbound webhook credited the right account, fired `transfer_completed` + `first_transaction_completed`, and a replay of the identical webhook correctly no-op'd (`alreadyProcessed: true`, no double-credit) via the same `payment_references` idempotency the rest of the file already had.
  * **Fee engine** — configurable, not hardcoded: new `fee_rules` table (admin-editable via `GET/POST/PATCH /admin/fees`), `backend/src/lib/fees.ts`'s `calculateFee()` as the single decision point (same shape as `rules.ts` for allow/block). CHiUBA→CHiUBA transfers never call it at all — hardcoded free. A withdrawal fee posts as a **separate** `transaction_type: 'fee'` transaction (the type was already provisioned, just never exercised — fits `checkUnbalancedTransactions`'s existing single-entry classification with zero reconciliation changes). **Live-verified**: a withdrawal with an active ₦50 flat rule produced two correctly-linked transactions and the exact expected balance; deactivating the rule restored ₦0-fee behavior identically to pre-existing behavior.
  * **Manual-review hold (MM-08)** — built as a companion piece during this pass: a configurable risk-policy engine (`risk_policies` table, `backend/src/lib/riskPolicy.ts`'s `evaluateRiskPolicy()`, admin CRUD at `/admin/risk-policies`), wired into `enforceRules()` as a new `requiresManualReview` verdict distinct from a hard block (`allowed: true`, but held). Seeded with a ₦1,000,000 threshold + hold on `watch`/`review` risk states. `POST /wallet/withdraw` holds the transaction `pending` with zero ledger writes when this fires. **Live-verified**: a withdrawal from a `risk_state='watch'` test account correctly held (202, `requiresManualReview: true`, confirmed 0 ledger entries, balance unchanged).
  * **Notifications wired this pass, live-verified**: MM-02 (deposit failed — reuses `transfer_failed` with a `payload.type` discriminator, same convention `transfer_completed` already used), MM-05 (transfer failed, now populating the `balance`/`shortfall` template variables the mapping already expected), MM-08, MM-15 (first-ever transaction), MM-28 (first transfer completed). **Built and wired, not yet live-fired** (real large deposit / real 30-min-stuck transaction never occurred in testing): MM-16 (large/unusual deposit, ₦500k or 5× trailing-30-day-average threshold), MM-22 (stuck pending — reconciliation's existing `checkTransactionStates()` detection now also notifies, guarded by a `stuckNotifiedAt` metadata flag so it doesn't re-alert daily).
  * **Full detail in `docs/WHAT_NOT_DONE_YET.md`** — MM-02/05/08/15/28 moved to Done, MM-16/22 stay Type 1 (built, unverified) per that file's own "built isn't verified" convention.
  * **Intelligence pipeline** — confirmed generic/signal-source-agnostic before building anything (`metrics.ts` filters `behavioral_signals` by `signal_core`, never by event origin) — no pipeline changes needed, only `emitSignal()` calls at each new/fixed call site. **Live-verified**: real `behavioral_signals` rows landed for every tested path (deposit, transfer sent/received, withdrawal ×2, inbound webhook credit).
  * **Carry-forward, genuinely blocked on VFD, not engineering**: whether VFD's real individual-customer account-creation endpoint accepts NIN-only verification (no BVN) — their documented self-serve API mandates BVN specifically for `/client/individual`; their full docs site (`vbaas-docs.vfdtech.ng`) had a broken TLS cert chain this session, unreachable from here. `createVirtualAccount()`'s real-mode branch needs this answered before going live. Separately: the real VFD webhook payload's actual field name for a credited virtual account number (`destinationAccountNumber` on `WebhookEvent` is a reasonable placeholder, not verified against real docs) — same sandbox-access blocker already tracked elsewhere in this file.
  * **Carry-forward, explicit product decisions, not built this pass**: Phone-number-based transfer resolution (`recipientPhone` alongside `recipientAccountNumber` in `POST /wallet/transfer`) was implemented and then deliberately reverted mid-session — account-number-only is the current, intentional state; revisit only on an explicit future decision to bring it back.
  * **Intelligence Layer coverage audit (2026-07-19, follow-up pass) — 6 real gaps found and fixed, all live-verified.** User asked to confirm no money path bypasses Events → Signals → the rest of the pipeline; a fresh line-by-line pass (not relying on the build-time notes above) found: (1) **MM-02 was never actually wired** — the CLAUDE.md/`WHAT_NOT_DONE_YET.md` entries from the build pass claimed it was done, but `/wallet/deposit`'s provider-rejection branch had no `emitEvent()` call at all. Fixed, plus a new `DEPOSIT_FAILED` signal rule id (the branch had been reusing `DEPOSIT_SUCCESS`'s id, which would have misattributed failures under the success rule). (2) `/wallet/transfer`'s ledger-failure branch emitted `transfer_failed` but never a signal — added, with a new `TRANSFER_FAILED` rule id. (3) **A transfer's recipient never got a signal at all** — only the sender did, pre-existing since before this session's build pass; a user could receive money indefinitely with zero effect on their own Trust/Capacity pipeline. Fixed — recipient now gets a `stability` signal on receipt. (4) `POST /admin/transactions/:txId/reverse` (generic admin reversal, any transaction type) never called `emitSignal` at all, unlike `wallet.ts`'s own withdrawal-failure reversal which correctly feeds a negative `recovery` signal — an admin-reversed transaction was invisible to the Trust Engine. Fixed, same `WITHDRAWAL_REVERSED` shape. (5) `webhooks.ts`'s "still-pending transaction, webhook confirms failed" branch (reachable in practice only by deposits, per how `payment_references` rows get created for every other type) updated the transaction row and returned — no event, no notification, no signal, ever. Fixed, reusing the deposit-failure shape. (6) **Manual-review release didn't exist as a code path at all** — the build pass's own carry-forward note said as much, but re-reading it during this audit made clear a permanently-unresolvable hold *is itself* a money path that bypasses the pipeline (it can never reach a completion event). Built `backend/src/lib/withdrawalRelease.ts` (`releaseHeldWithdrawal`/`rejectHeldWithdrawal`, mirroring `/wallet/withdraw`'s own debit → VFD → success/failure/fee/event shape exactly) plus `POST /admin/withdrawals/:transactionId/release`, `POST /admin/withdrawals/:transactionId/reject`, `GET /admin/withdrawals/manual-review`. **Live-verified end-to-end**: a real held withdrawal released → real debit, real VFD call, real `withdrawal_completed` event and `engagement` signal recorded; a second held withdrawal rejected → 0 ledger entries, balance unchanged, real `transfer_failed` event and signal recorded. Group Savings' contribution/payout event/signal wiring was spot-checked (19 existing `emitEvent`/`emitSignal` call sites in `groups.ts`) but not re-audited line-by-line — out of this pass's scope (wallet-level money movements only), already verified in the frozen Group Savings production-readiness pass.

This same policy applies to any other architecture, layer, framework, engine, integration, design system, doc set, or test suite already marked complete in project docs or memory, not only the items named above.

Change Policy

* Do not redesign, refactor, or expand frozen work as its own task.
* The only two valid reasons to touch frozen work:
  1. Fixing a real bug (something behaves incorrectly against its own stated design).
  2. Implementing a new product feature that explicitly depends on it (e.g. wiring a real emitEvent() call because a new feature now needs that event to fire).
* Work blocked by a product feature that doesn't exist yet, or by an external provider API not yet available (VFD sandbox, push/SMS/WhatsApp/email credentials, etc.), stays in the backlog — see `docs/WHAT_NOT_DONE_YET.md` — not built ahead of time and not silently worked around.
* From this point forward: build on top of the frozen baseline. Revisiting completed work "while we're in there" is scope creep, not thoroughness.