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

* **Treasury & Liquidity Engine (`backend/src/lib/treasury.ts`) — reviewed and hardened 2026-07-20.** All 5 given-schema tables (`treasury_accounts`, `liquidity_events`, `settlement_reserves`, `settlement_forecasts`, `liquidity_health_snapshots`) plus 3 legitimate additions from the same original build (`treasury_snapshots`, `liquidity_metrics`, `liquidity_intelligence` — org-level position history, daily aggregates, generated insights) already existed live, created before this migrations folder tracked them; not architecture drift, verified column-for-column against the given schema. The hourly `treasury_snapshot` scheduler job and the `/treasury/*` admin-gated endpoints were already correctly wired. Real bugs found and fixed, all live-verified against the real dev DB and a running server:
  * **`totalFloat` silently excluded all group money.** `computePosition()` filtered `accounts` to `owner_type='user'` only — confirmed live this excluded all 19 `group_pool` + 19 `group_emergency_fund` accounts (`owner_type='group'`, a distinction that didn't exist when treasury.ts was first built, predating Group Savings). Every liquidity snapshot since Group Savings shipped understated CHiUBA's real float by whatever sat in group pools at that moment. Fixed: `totalFloat` now sums every active account CHiUBA custodies, regardless of owner_type. **Live-verified**: a real snapshot run correctly picked up the real ₦101,500 sitting in group pool/emergency-fund accounts that a pre-fix run would have missed.
  * **`payout_disbursed` double-counted the fix above.** A group payout is a pool-account → member-wallet reallocation, both already inside the accounts CHiUBA custodies — no real cash leaves the business. The event was debiting the float treasury account as if it were an external outflow (correct-looking only by coincidence, while totalFloat was *also* wrongly excluding pool accounts — fixing one without the other would have made things worse). Fixed: `recordLiquidityEvent()` now has three classes (credit/debit/neutral), not two; `payout_disbursed` (and the never-yet-used `reconciliation_adjust`, whose sign is inherently ambiguous) are neutral — recorded for audit, balance untouched. **Live-verified**: calling `payout_disbursed` directly against the real float account confirmed zero balance change.
  * **Phantom `reversal_credit` on every failed-then-reversed withdrawal.** `withdrawal_processed` (the float debit) only ever fires on VFD *success* — but both `wallet.ts`'s `/wallet/withdraw` and its `withdrawalRelease.ts` twin fired `reversal_credit` (a credit) on the *failure* path too, with no matching debit ever posted for that attempt. Every failed withdrawal was silently inflating the float treasury account by the attempted amount. Removed both erroneous calls; `reversal_credit` is now reserved for genuine reversals of a previously-*completed* debit (see the admin-reversal fix below).
  * **`liquidity_metrics` had never once written a row.** 42 successful `treasury_snapshot` runs existed (`treasury_snapshots` had 42 rows) but `liquidity_metrics` had 0 — `computeDailyMetrics()`'s `upsert(onConflict: "org_id,date_bucket")` was silently failing every single run (confirmed live: `42P10`, no unique or exclusion constraint matching). Exact same bug class as the `settlement_states` fix from the Wallet & Ledger pass. Fixed with a real `UNIQUE(org_id, date_bucket)` constraint (migration `20260801_treasury_liquidity_hardening.sql`; 0 existing rows, no dedup needed). **Live-verified**: first-ever row written, second same-day run correctly updated it in place instead of erroring.
  * **Two real external money paths had zero treasury integration.** Inbound webhook credits (`webhooks.ts`'s `handleInboundCredit` — unprompted external deposits landing on a user's VFD virtual account, per the Transfers & Payments frozen baseline) credited the ledger but never touched treasury at all. Airtime/data/bill payments (`utilities.ts`, real external VFD outflows, same accounting class as a withdrawal) had **no** treasury references anywhere in the file. Fixed: `handleInboundCredit` now fires `deposit_received`; a new `utility_payment_processed` debit event type fires from `executeUtilityPayment()`'s shared success path (covers airtime, data, and bill in one place).
  * **`settlement_forecasts` had no way to correlate back to its transaction.** `wallet.ts`'s synchronous `/wallet/deposit` flow holds the forecast id in a local variable and resolves it inline — fine for that one path, but `webhooks.ts`'s async deposit-confirmation branches (a deposit left pending by a crash/timeout, later resolved by a provider webhook) had no way to find the matching forecast at all; those forecasts stayed `status='pending'` forever, permanently invisible to `generateIntelligence()`'s `settlement_delay` driver. Fixed: added `settlement_forecasts.transaction_id` (FK to `transactions.id`), threaded through `createSettlementForecast()`, and added `fulfillSettlementForecastByTransaction()`/`markForecastFailedByTransaction()` for the async path. **Live-verified**: a real forecast created against a real transaction id resolved correctly via the new by-transaction lookup.
  * **Admin's generic reversal never touched treasury**, unlike `withdrawalRelease.ts`'s own reversal path. Fixed: `POST /admin/transactions/:txId/reverse` now fires `reversal_credit`, but only when reversing a transaction type that actually debited float on success (`withdrawal`/`airtime`/`data`/`bill`) — not blindly for every type, since reversing a transfer/contribution/payout/fee never touched float in the first place.
  * **The three explicitly-requested schema additions**: `treasury_accounts.provider`/`provider_account_reference` (multi-banking-partner support; backfilled `provider='vfd'` on the 3 existing accounts), `settlement_reserves.released_at`/`release_reason` (threaded through `releaseSettlementReserve()`, now a required param, and all 6 real call sites — `wallet.ts` ×3, `withdrawalRelease.ts` ×3 — with accurate per-site reasons), `liquidity_health_snapshots.available_liquidity` (redefined the same day — see the follow-up pass below).
  * **Confirmed correctly separate, not a gap**: `settlement_batches`/`settlementBatch.ts` groups already-completed deposit/withdrawal transactions by day for banking-partner reconciliation reporting — a different concept from treasury's per-transaction `liquidity_events`. Firing a liquidity event when a batch closes would double-count cash movements already recorded when those transactions originally completed; deliberately left unwired to treasury.
  * Carry-forward, genuinely blocked on VFD: `provider_account_reference` stays `NULL` — no real VFD settlement/nostro account reference exists yet, same VFD-sandbox blocker already tracked elsewhere in this file.
  * **Follow-up pass, same day: `available_liquidity` properly redefined as a derived metric.** MVP approved; two follow-up tasks requested. `available_liquidity` (added above as `totalFloat − lockedReserves`, i.e. a duplicate of `availableFunds`) is now genuinely distinct: **Available Liquidity = Total Float − Locked Settlement Reserves − Pending Confirmed Outflows** (`TreasuryPosition.availableLiquidity`, computed once in `computePosition()` from values already fetched there — no new balance query, no independently-tracked number). Extended to all three places treasury position is recorded: `liquidity_health_snapshots.available_liquidity` (corrected), plus two new columns, `treasury_snapshots.available_liquidity` and `liquidity_metrics.available_liquidity` (migration `20260802_treasury_available_liquidity.sql`). Health calculation use: if pending outflows genuinely exceed available funds (a real shortfall, not just a low ratio), `healthStatus` is now forced to `"critical"` regardless of what `liquidityRatio` alone would have classified it as — the reported/persisted value stays floored at 0 (matching the existing `availableFunds` display convention) but the unfloored raw value drives this override. **No reconciliation-drift risk**: confirmed by reading every reader of these three tables — `analytics.ts`'s `getPlatformKPIs()` is the only other consumer, and it's a pure pass-through `select("*")` for a dashboard, nothing derives further application state from these stored numbers. **Live-verified**: a real snapshot with 0 pending outflows confirmed `availableLiquidity === availableFunds`; a synthetic pending withdrawal at 60% of available funds confirmed the subtraction (`483,500` from `1,208,750 − 725,250`) across all three tables identically; a second synthetic withdrawal pushing pending outflows past available funds confirmed flooring at 0 **and** the critical-override firing (ratio alone would have classified `"stressed"` at 0.63 — the shortfall correctly escalated it to `"critical"`); cleanup confirmed values return to baseline.
  * **New process, starting this pass**: recommendations that are optional improvements (not bugs, not blockers) now go to `docs/RECOMMENDATIONS.md` instead of living as prose carry-forward notes in this file. Three items reclassified there from the review above: `R-001` (cross-check treasury float against VFD's real balance — was the "PaymentProvider interface decision" carry-forward), `R-003` (provision `partner_float` ahead of a second banking partner), `R-004` (reserve release + liquidity accounting for the rare webhook crash-recovery path — was the "self-healing, out of scope" carry-forward). `R-002` (align `account_type` naming to the schema's `operational`) replaces the old "recommendation, not acted on" bullet. None of these are implemented; they wait for explicit approval per `RECOMMENDATIONS.md`'s own rule.

* **Analytics & Intelligence Layer (Layer 15, `backend/src/lib/analytics.ts`) — reviewed and hardened 2026-07-20.** Approved as MVP-complete architecture: this layer is explicitly the *observer* of the platform (analytics, KPIs, insights, dashboards, forecasting), never a second system of record — trust scoring, liquidity, financial totals, and community health all belong to their own frozen layers (Trust Engine, Treasury, Ledger, Group Savings respectively). All 11 given-schema tables existed live, column-for-column matching (`financial_metrics` carries 5 legitimate extra columns from migration `20260703`); `analytics_events`/`event_metric_lineage`/`analytics_entity_map` correctly wired for financial/user/community/trust metrics. **Duplicate-analytics audit (the review's central ask) — confirmed clean, no drift risk found**: `liquidity_metrics`/`liquidity_health_snapshots` are read-only here (owned and written exclusively by Treasury, `analytics.ts`'s own header comment says so and no write call exists); `trust_metrics`/`trust_intelligence` copy `financial_identity_snapshots.trust_score` (itself copied from `trust_engine.chiuba_trust_score`, traced line-by-line) rather than recomputing trust; `financial_metrics` reads `transactions` directly (the Ledger); `community_metrics` reads `groups`' own maintained aggregates (Group Savings) rather than duplicating `groupHealth.ts`'s own score formula — different purpose (KPI dashboard vs. payout-ranking input), same underlying source facts, no independent computation. Layer 20 (`systemIntelligence.ts` — system health/observability) confirmed entirely separate from Layer 15 (business/financial/user/trust/community analytics), no conflation. `ops-dashboard` (a real, already-built React app, not a scaffold) confirmed to be a genuine, non-mock consumer of these KPIs.
  * **The central finding, found live and fixed**: `financial_metrics`, `user_metrics`, `community_metrics`, and `trust_metrics` had **zero rows, ever** — confirmed via direct count query before any fix. Root cause: the original schema defined plain indexes (`create index idx_x_org_date on x(org_id, date_bucket)`) where every one of `analytics.ts`'s `.upsert(..., { onConflict: "..." })` calls needed a real `UNIQUE` constraint on those exact columns — a plain index doesn't satisfy `ON CONFLICT`, so every upsert has thrown `42P10` and returned via the catch-and-log path, forever, platform-wide. This cascaded into all 4 corresponding `*_intelligence` tables also being permanently empty, since every `generate*Intelligence()` function reads its metrics table first and returns immediately if empty — so the entire business-KPI and insight-generation side of this layer has never worked, in the platform's whole history. Only `ledger_invariants` (16 real rows) ever worked, because `checkLedgerInvariants()` uses a plain `INSERT`, not an upsert. Third occurrence of this exact bug class in this codebase (after `settlement_states` in the Wallet & Ledger pass and `liquidity_metrics` in the Treasury pass) — see the new high-priority recommendation in `docs/RECOMMENDATIONS.md` about systematically guarding against it. Fixed via real `UNIQUE` constraints on all 4 tables (migration `20260804_layer15_metrics_unique_constraints.sql`; 0 existing rows in each, no dedup needed). **Live-verified end-to-end**: a full `runDailyAnalytics()` run correctly populated all 4 metrics tables and all 4 intelligence tables in one pass; re-run 2 more times the same day to confirm idempotent upsert-in-place (row count stayed at 1, not tripled).
  * **Trust intelligence scale-mismatch bug, found live and fixed.** `generateTrustIntelligence()`'s thresholds (`trust_score < 0.3`, `trust_change < -0.05` / `> 0.05`) were written assuming a 0-1 scale (matching `trust_engine`'s own native scale and `trust.ts`'s 0.20/0.40/0.60/0.80 band cutoffs) — but `trust_metrics.trust_score` is genuinely on a 0-100 scale, inherited from `financial_identity_snapshots.trust_score` (which `financialIdentity.ts` stores as `chiuba_trust_score * 100`). Confirmed live: a real test user with `chiuba_trust_score=0.0146` (genuinely near the bottom, "emerging" band) produced `trust_metrics.trust_score=1.4625` — `highRisk` could never have fired for this or any real user (any score ≥0.3/100 trivially clears the old threshold), while `declining`/`improving` would have fired on almost any nonzero day-over-day noise (0.05 out of 100 is negligible). Fixed thresholds to `< 30` / `< -5` / `> 5`, surgically within `analytics.ts` only — Trust Engine and Financial Identity are untouched, both frozen and correct on their own native scales. **Live-verified**: after the fix, the same real low-score user correctly triggered a `high_risk_users` insight ("1 user(s) have trust score below 30/100") — proof the fix closes the gap, not just passes a type-check.
  * **`revenue` hardcoded to `0`, found live and fixed.** A real fee engine (`fee_rules`, `transaction_type='fee'`) has existed since the Transfers & Payments pass; `computeFinancialMetrics()` never summed it. Fixed to sum success `fee` transactions the same way deposits/withdrawals are already summed (`fee_reversal` correctly excluded — a reversed fee isn't revenue).
  * **WAT vs UTC day-boundary misalignment, found live and fixed.** Every scheduler job is registered in `Africa/Lagos` (WAT, UTC+1), but every `date ?? new Date().toISOString().slice(0, 10)` default in `analytics.ts` used the raw UTC calendar date, and `dayStart`/`dayEnd` windows were plain UTC-midnight boundaries. A job firing at WAT midnight (= 23:00 UTC the previous day) stamped metrics with yesterday's UTC date and queried a day-window shifted an hour from the real WAT day — silently excluding each WAT day's first hour of transactions from every daily metric (financial, user, community, trust) and every "today" read query (fraud trends, group four-trades, group KPIs). Fixed with two shared helpers (`watDateBucket()`, `watDayRange()`) applied consistently across all 9 call sites — no DST in Lagos, a fixed +1 offset is always correct.
  * **`checkLedgerInvariants()` lineage gap, found live and fixed.** The only one of the 5 metric-computing functions that didn't participate in event/metric lineage (no `emitAnalyticsEvent`/`linkEventToMetric` calls), despite writing to a metrics table just like the other 4. Fixed: one lineage event per run, linked to each of the 4 invariant rows it writes. **Live-verified**: `event_metric_lineage` rows for `ledger_invariants` went from 0 to 4 in one run.
  * **Architectural extensions built this pass** (explicitly requested, scoped lean per "extend slightly, don't redesign"):
    - **Product Analytics** — `product_metrics` (daily screen/feature usage + unique users), `product_funnels` (admin-defined step sequences), `product_funnel_metrics` (daily per-step entered/completed/drop-off). Reuses `analytics_events` as raw ingest (`source_layer='product'`) — no parallel event store. New user-facing `POST /product-analytics/track` endpoint and admin endpoints under `/analytics/product/*`. "Journey" is deliberately not a new stored concept — `getUserJourney()` replays a user's own `analytics_events` chronologically, since the data already exists. Scheduled daily at 00:05 WAT. **Live-verified**: tracked real test events, ran the rollup, confirmed `product_metrics` and a real 2-step funnel's `product_funnel_metrics` (entered/completed/drop-off) computed correctly.
    - **Experiment Analytics** — `experiments` (registry), `experiment_assignments` (sticky hash-based bucketing), `experiment_results` (daily per-variant conversion rollup, attributed via `analytics_events` — no parallel event store). Deliberately dormant: no real experiment exists and nothing calls `assignVariant()` from a real feature, since CHiUBA has no feature-flagging system yet to attach one to — same provisioned-ahead-of-need category as the `reward`/`interest`/`refund` transaction types. Admin endpoints under `/analytics/experiments/*`. Scheduled daily at 00:10 WAT (a no-op until a real experiment exists). **Live-verified**: created a real test experiment, confirmed sticky variant assignment (same variant on repeat calls), confirmed conversion attribution and rate calculation.
    - **Prediction Intelligence** — single `predictions` table (prediction, confidence, predicted-vs-actual outcome, accuracy). "Model learning history" is deliberately not a separate table — it's an accuracy-over-time query against the same table, same don't-duplicate-state principle used everywhere else in this layer. Wired to one real, concrete example: `rules.ts`'s `checkAndFlagFreeRiders()` (an existing nightly job) now logs a `free_rider_risk` prediction when it flags a member; `groupMembership.ts`'s `removeDefaultingMember()` resolves it `was_accurate=true` when that member is later actually removed. The reverse case — a flagged member who is *not* removed — is deliberately left unresolved; see `docs/RECOMMENDATIONS.md`, "accuracy" for a flag that didn't result in removal is a product definition question (did it correctly identify risk even without removal, or was it a false positive?), not an engineering gap. **Live-verified**: logged and resolved a test prediction end-to-end, confirmed `getPredictionAccuracy()` correctly computes a 100% rate on the one resolved row.
  * Carry-forward, pre-existing, out of this layer's scope: `checkLedgerInvariants()` is correctly *detecting* a real, standing `float_balance_consistency` deviation (₦391,000) and 1 orphan ledger entry in this dev DB — the same class of pre-existing test-data artifact already documented in the Wallet & Ledger pass's "10 dead integration-test accounts" note. Ledger/Wallet is frozen; this layer's job is to surface the discrepancy, not silently absorb it, and fixing the underlying data is out of Layer 15's scope.
  * Carry-forward, dev-environment characteristic, not a code defect: most scheduled jobs (`daily_analytics`, `financial_identity_pipeline`, etc.) have only fired a handful of times in this dev environment's history — confirmed by direct testing that each pipeline works correctly when actually invoked; this machine's server uptime rarely spans an exact cron window (same root cause as the already-documented nodemon/Windows zombie-process pattern), not something fixable in application code.

* **Admin & Operations Dashboard (Layer 16, `backend/src/routes/admin.ts`) — reviewed and hardened 2026-07-20.** A large, already-substantially-built module confirmed as the platform's genuine operational control plane: every one of the 14 given-schema tables exists (`kyc_submissions` is the schema's name for what's really `kyc_profiles`, a pre-existing Auth/Identity table — not a gap, just a naming mismatch; `treasury_snapshots` is correctly read-only here, owned exclusively by Treasury). **Duplicate-responsibility audit came back clean**: user ops, transaction ops, group ops, KYC, fee rules, risk policies, withdrawal manual review, AML cases, and fraud flags all read/write through their owning subsystem's real tables and RPCs — nothing in this file recalculates a trust score, a liquidity figure, or a risk score; every money-touching action (group dissolve refunds, fee reversal) uses the same atomic ledger primitives every other layer uses, never a direct balance edit. RLS on all 14 tables already matched the established `backend_service_role` + JWT-claims-`org_id` convention — confirmed correct, not touched.
  * **Critical finding: a real, live privilege-escalation vulnerability.** Only 3 of ~40 mutating routes (`seed_group`, `dissolve_group`, `remove_member`) had any permission check at all — every other action, including `POST /admin/roles` (create a role), `POST /admin/grant` (grant admin access), and `POST /admin/revoke/:adminUserId` (revoke admin access) themselves, was reachable by any active admin regardless of their own role. Only one role ("Superadmin", `{"*":true}`) existed live, so nothing had exploited this yet — but the schema's own 4-role design (`super_admin`/`support_admin`/`compliance_officer`/`risk_officer`) makes this a live hole the moment a lower-tier role is actually assigned to someone, which is the entire point of having roles at all. Fixed: designed a 16-key permission taxonomy (documented in `admin.ts`'s header comment) and gated all ~24 mutating routes behind `hasPermission(req.adminRole, key)`; added a self-revocation guard on `/revoke` (can't lock yourself out); seeded the 3 missing roles with a reasonable starter permission mapping (migration `20260805_seed_admin_role_hierarchy.sql` — see `RECOMMENDATIONS.md` R-009, this mapping is a starting point pending real product/ops input, not a fixed policy). **Live-verified**: `hasPermission()` correctly denies `manage_admins` to every seeded non-superadmin role while allowing their own domain's actions; Superadmin's `{"*":true}` continues to bypass every gate, so nothing regressed for the one real admin user in this DB.
  * **Two entire modules were completely dormant** — `disputes`/`dispute_actions` and `risk_flags` existed live with zero code anywhere reading or writing them (confirmed via a precise, false-positive-free search of the whole backend). Built both, admin-only, mirroring the already-proven `aml_cases` assign/resolve pattern: Disputes (`GET/POST /admin/disputes`, `.../assign`, `.../resolve`, `.../close`, logging every transition to `dispute_actions`) as an internal case tracker distinct from `support.ts`'s real ticket system and `chargeback_cases`' financial-dispute flow — not a second user-facing complaint system, see `RECOMMENDATIONS.md` R-011 for whether one should exist later. Risk Flags (`GET/POST /admin/risk-flags`, `.../resolve`) as the manual, admin-initiated, cross-entity (user/transaction/group) counterpart to the automated `fraud_flags` pipeline (Layer 7, frozen, untouched). **Live-verified**: a full open→assign→resolve→close dispute cycle and a create→resolve risk-flag cycle both round-tripped correctly against the real DB.
  * **Systemic Intelligence Layer gap, found by literally tracing the review's own example flows**: every admin state-changing action (freeze/unfreeze, KYC approve/reject, AML resolve, fraud flag resolve) already emitted a notification event and logged an audit row, but none emitted a behavioral signal — real, significant events about a user were invisible to Trust/Behavioral Intelligence, exactly the gap "Freeze User → User State → Rule Engine → Trust → ..." was designed to surface. Fixed comprehensively: added 12 new `RULES.*` entries + matching `rule_definitions` rows (migrations `20260806`, `20260807`, `20260807b`, `20260807c`) and wired `emitSignal()` into account freeze/unfreeze, group freeze/unfreeze/dissolve, KYC approve/reject, AML case clear (only `"cleared"` — `"escalated"`/`"closed"` don't establish a proven fact about the user either way), fraud flag resolve, dispute resolve, risk flag create/resolve (only `entity_type='user'`, see R-010), and `groupMembership.ts`'s `removeDefaultingMember()` (covers both the manual admin trigger here and the future automated detection job, since both call the same function). Also fixed KYC approve's missing `kyc_approved`/`tier_upgraded` events — **IG-02 and IG-05**, tracked in `WHAT_NOT_DONE_YET.md` since 2026-07-13 as a known "quick win," closed out this pass (that file's Type 3 bucket is now empty). **Real bug found and fixed while wiring this**: `emitSignal()` deliberately no-ops when `eventId` is falsy (guards against an orphaned signal with no event to link to, via `behavioral_signals`' real FK to `events`) — the AML-case-clear and `member_removed` signals were both initially wired with `eventId: null` and no matching `emitEvent()` call, so they would have silently never recorded anything despite looking correctly wired; both fixed by emitting a real event for the affected user first. **Also found and fixed, pre-existing and unrelated to this layer but surfaced by this same verification**: `RULES.DEPOSIT_FAILED`/`RULES.TRANSFER_FAILED` (added in the Transfers & Payments Intelligence Layer coverage audit) had no matching `rule_definitions` rows at all — every one of their 3 real call sites (`wallet.ts` ×2, `webhooks.ts` ×1) has been failing on a live FK violation, silently swallowed by their own `.catch()`, since that pass shipped (migration `20260808_deposit_transfer_failed_rule_definitions.sql`). **Live-verified end-to-end**: all 9 new admin signals plus the AML/member-removed fix confirmed writing real `behavioral_signals` rows with real event linkage; confirmed a frozen account's `accounts` row is correctly excluded by the `.eq("account_status","active")` filter every money-movement route already uses — the "Rule Engine" leg of the freeze flow isn't a missing `enforceRules()` call, it's structurally enforced at the account-lookup level, which is stronger (impossible to bypass) than a gate that could be forgotten on a new route.
  * **KYC → Trust, Risk → Trust deliberately not wired** — confirmed by tracing `trust.ts`'s actual inputs: `kyc_tier` and `risk_state` are not read by the trust-score formula at all, by design (Trust, Compliance/KYC, and Risk are independent Rule Engine inputs per the Rule Engine review's own architecture — `enforceRules()` reads all three separately, they were never meant to merge into each other). This pass makes KYC/AML/fraud/dispute/risk-flag events *observable* to the signals/metrics pipeline; it does not and should not change what `trust.ts`'s scoring formula weighs — that would be a real redesign of frozen, working architecture, not a bug fix.
  * Carry-forward: none genuine. Every gap found this pass was buildable now and was built; the only follow-ups are the 4 recorded as `RECOMMENDATIONS.md` R-009–R-012 (role-permission mapping refinement, risk-flag/dispute signal coverage for non-user entities, a user-facing dispute flow, a softer "paused" group state) — all explicitly optional, none blocking, none affecting anything already shipped.

* **Intelligence History & Reproducibility Hardening (2026-07-20).** A prior read-only audit (`INTELLIGENCE_AUDIT.md`) found that `behavioral_metrics`, `capacity_metrics`, `trust_engine`, and `group_behavior_metrics` are upserted in place (one row per user+window, confirmed live via zero triggers existing on any of them before this pass) — every recompute silently overwrote the previous state, with no way to answer "what was this score on a past date" once it had been recomputed since. This pass stops that data loss; it is explicitly not a feature build.
  * **Part 0 verification, one real gap found and fixed.** Cross-checked every `RULES.*` UUID (`signals.ts`, `a1b2c3d4-000X` namespace, 24 entries) and every `ENFORCEMENT_RULES.*` UUID (`rules.ts`, `b1c2d3e4-000X` namespace, 13 entries) against live `rule_definitions` rows. 36 of 37 existed; `ENFORCEMENT_RULES.WITHDRAWAL_MANUAL_REVIEW` (`b1c2d3e4-0013`, the real, already-live gate behind `wallet.ts`'s withdrawal manual-review hold) had a migration file on disk (`20260731d_withdrawal_manual_review_rule_seed.sql`) that had never actually been applied, and was itself broken as written (`scope='wallet'` isn't a valid `rule_scope` enum value — the correct value, matching every other CBN/compliance-gate rule, is `'all'`). Fixed the migration and applied it live — this closes a real, live audit-trail gap: without it, every time that gate actually fired, its `rule_execution_log` insert would fail on an FK violation, silently swallowed by the caller's own `.catch()`.
  * **Part 1 — append-only history.** Added `behavioral_metrics_history`, `capacity_metrics_history`, `trust_engine_history`, `group_behavior_metrics_history`, and `behavioral_signals_history` (migration `20260720_intelligence_history_hardening.sql`), each a `BEFORE UPDATE` trigger copying the pre-overwrite row into an append-only table with `valid_from`/`valid_to`/`change_reason`/`changed_by_job`, RLS matching the existing `financial_identity_history` pattern (service-role write, user reads own). Backfilled every live row as its initial historical snapshot. `financial_identities` deliberately did not get a new generic history table — it already has a purpose-built pair (`financial_identity_history` on class/trajectory change + daily `financial_identity_snapshots`); adding a third would duplicate, not harden.
  * **Part 2 — rule versioning.** `rule_definitions` already had unused `version`/`effective_from`/`effective_until` columns since the table's creation — confirmed live that no application code has ever read or written them (`signal_value` is baked into each `behavioral_signals` row permanently at emission time and never re-read, so no live scoring code depends on rule weight staying fixed — this was forward-looking hardening, not a fix for an active bug). Since `rule_definitions.id` is a hard FK target and the exact UUID constants hardcoded in `signals.ts`/`rules.ts`, versioning could not mean a new row per version without breaking every call site — instead, a `BEFORE UPDATE` trigger (gated by a `WHEN` clause on decision-relevant columns only, e.g. `signal_value`, `is_active`, `max_transaction_limit`, not cosmetic fields) archives the closed version into `rule_definitions_history` and bumps `version`/`effective_from` on the live row. All 37 live rules confirmed at `version=1` (nothing has ever changed one) — this is what "Backfill all current rules as Version 1" already meant, no data movement needed.
  * **Part 3 — score input snapshots.** `trust_engine` and `group_behavior_metrics` already captured `inputs_snapshot` (jsonb) at computation time (`trust.ts`, `groupBehavior.ts`) — found, not built. `behavioral_metrics` and `capacity_metrics` had no equivalent column (migration `20260720b_metrics_capacity_inputs_snapshot.sql`, wired in `metrics.ts`/`capacity.ts`). Note on what's actually load-bearing here: `capacity_metrics`'s inputs are hash-chained, trigger-immutable `ledger_entries`, so its score was already exactly reproducible from `window_start`/`window_end` alone — `inputs_snapshot` there is a convenience, not a strict requirement. `behavioral_metrics`'s `decayed_behavior_score` derives its weight from each signal's age *relative to the computation's own `nowMs`*, not from `behavioral_signals.signal_weight` (a parallel, independent calculation from the weekly decay job's) — so it doesn't depend on that column's in-place mutation either, but capturing the exact per-signal values used still makes a historical row self-explaining from one query, per the stated requirement, rather than requiring the formula to be re-derived by hand.
  * **Part 1/2/3 bug found and fixed during the same pass:** the Part 1 migration created `behavioral_metrics_history`/`capacity_metrics_history` via `LIKE <table>` *before* Part 3 added `inputs_snapshot` to the live tables — `LIKE` captures columns at creation time only, so the two history tables silently fell out of sync, and their triggers' positional `INSERT ... SELECT (OLD).*, ...` began rejecting every UPDATE outright (`42601`, confirmed via a direct live write test) the moment `inputs_snapshot` was added to the live row. No data was lost — the mismatch failed the write atomically, before anything was persisted. Fixed by dropping and recreating both history tables fresh (migration `20260720c_fix_history_table_column_drift.sql`). **Lesson recorded for future schema changes**: adding a column to any of the six tables under history tracking needs a matching, same-migration `ALTER TABLE <table>_history ADD COLUMN` (or a full recreate) — otherwise this exact failure mode recurs silently.
  * **Part 4 — reproducibility proof, live-verified against the real dev DB (`backend/scripts/verify_intelligence_reproducibility.ts`).** 14/14 checks passed: (a) a real rule-weight change on `CONTRIBUTION_SUCCESS` correctly incremented its version, the closed version's exact prior value was preserved byte-for-byte in `rule_definitions_history`, and reverting it created a further new version rather than silently overwriting the chain; (b) for `behavioral_metrics`, `capacity_metrics`, `trust_engine`, and `group_behavior_metrics`, a real recompute for a real test user was deterministic (identical score from identical underlying inputs) and non-destructive (the pre-recompute state was independently recoverable from the matching `_history` table afterward, not merely re-derivable). One adaptation from the spec, stated transparently rather than silently reinterpreted: "recompute the historical score using historical rule versions" doesn't correspond to a real code path today, since no live scoring code reads `rule_definitions` at computation time — the proof instead demonstrates the two guarantees that are actually real in this codebase: rule versioning is correct and durable, and score computation is both deterministic and loss-free independent of whether anything consumes rule versions yet.
  * **Part 5 — documentation.** This entry. `docs/RECOMMENDATIONS.md`'s existing "System Integration & Intelligence Verification Suite" entry (written by a concurrent session earlier the same day, same scope, same "do not build yet" framing) was relocated to the top of that file and retitled to the exact heading specified, rather than duplicated — content preserved, one line added connecting it to this pass's new reproducibility guarantees as something that suite should verify, not just assume.
  * Carry-forward: none genuine — every table identified in Part 0 as needing history got it, the one missing rule was found and fixed, and the proof script passed live. `docs/RECOMMENDATIONS.md`'s top entry (System Integration & Intelligence Verification Suite) remains explicitly not-yet-started, by design, per its own stated trigger condition (after all backend layers are reviewed and frozen).

* **Customer Support System (Layer 17) — reviewed and hardened 2026-07-21.** Full-stack production pass: backend was already substantially built (`backend/src/routes/support.ts`, 999 lines; `backend/src/lib/supportIntelligence.ts` — a real ticket state machine, SLA engine, priority scoring, auto-routing, fraud auto-escalation, chargeback linkage), but the frontend was mostly stubs and the backend had real, live gaps. All 5 given-schema tables (`support_tickets`, `ticket_messages`, `ticket_attachments`, `ticket_escalations`, `chargeback_cases`) confirmed live column-for-column matching the spec, correct indexes and FKs on every `ticket_id` reference — part of this repo's pre-migrations-folder untracked baseline, no drift.
  * **Real gaps found and fixed, all live-verified** (`backend/scripts/verify_layer17_support.ts`, 18/18 checks passing against a running server + the real dev DB, including real Supabase-auth test users, not mocks):
    - **Admin routes never called `hasPermission()`** — same privilege-escalation class as the pre-fix Layer 16 finding, just in a different file that pass didn't touch. Every `/support/admin/*` mutation was reachable by any active admin regardless of role. Added `manage_support` (ticket status/assign/reply/escalate) and `resolve_chargebacks` (open/resolve a chargeback case) to the permission taxonomy, gated all 6 mutating routes, and extended the `support_admin` role (seeded in the Layer 16 pass, previously had no matching keys to hold) with both. **Live-verified**: a real admin with no permissions gets a 403; `support_admin` succeeds.
    - **Chargeback resolution never emitted an event.** `PATCH /admin/chargebacks/:caseId/resolve` cascaded to `support_tickets.status='resolved'` via a raw `update()` that bypassed `PATCH /admin/tickets/:id/status` entirely — no `emitEvent()`, so the user never got their "ticket resolved" notification (SC-05) even though their ticket really was resolved. Fixed to emit the same `support_ticket_resolved` event that route emits. **Live-verified**, filtered strictly to after the resolve call so it can't be satisfied by an unrelated status-transition event.
    - **Zero `emitSignal()` calls existed anywhere in the support/chargeback flow** — Trust/Behavioral Intelligence was completely blind to support outcomes. Scoped deliberately narrow after considering the full "fraud reports, chargebacks, repeated disputes, resolution outcomes" list in the request: only a **denied** chargeback emits a signal (`CHARGEBACK_DENIED`, `a1b2c3d4-0025`, `reliability` core, negative) — it's the one outcome that says something real about the user (their claim was found unfounded). `refunded` confirms the platform/provider was at fault, not the user; `closed` is ambiguous/withdrawn; generic ticket escalation is an operational routing decision, not evidence about the user. All three correctly emit no signal — avoids fabricating intelligence from outcomes that don't actually indicate anything, and avoids duplicating the automated free-rider/fraud pipelines that already own those domains. **Live-verified**: a real denied chargeback produced a real negative `behavioral_signals` row (polled for, since `emitSignal` is correctly fire-and-forget, matching every other call site's contract).
    - **Four registered-but-never-fired events**: `eventRegistry.ts` already defined SC-03 (user reply reopens), SC-06 (assigned), SC-07 (escalated), SC-08 (SLA breach) as Internal events (the Decision Engine hard-rejects generating user-facing copy for these, by design — they're for staff/audit visibility, e.g. via each ticket's `events` history, not a new notification channel), but no code path ever called `emitEvent()` for any of them. Added all 4 new `event_type` enum values and wired every call site. **Live-verified**: real assign/escalate/reopen calls each produced their event with the correct `aggregate_id`/payload.
    - **SLA breach was only ever computed on-demand** (`GET /support/admin/sla`), never proactively detected. Added `runSLABreachDetection()`, scheduled every 15 minutes, idempotent via an `events`-table existence check so a ticket already flagged doesn't re-alert every run. **Live-verified**: runs cleanly against real open tickets.
    - **The `ticket-attachments` Storage bucket didn't exist at all** — `GET /support/upload-url` has called `supabase.storage.from("ticket-attachments")` since the route was written; every real call has been failing since day one. Provisioned (private, 5MB cap, PNG/JPG/PDF, matching the existing `statements` bucket's security posture — no direct client access, everything server-mediated). Attachment reads previously returned the raw stored `file_url` directly to clients — for a private bucket, this isn't a working URL at all. Fixed: `file_url` now stores the storage *path*; reads (`signAttachmentUrls()`) exchange it for a fresh 15-minute signed URL server-side on every fetch, same "client never sees a raw storage reference" principle already used for Download Statement. **Live-verified end-to-end**: real signed-upload-URL generation, a real PUT to it, a real attachment record, and a real signed *read* URL returned from ticket detail.
    - **`chargeback_cases.transaction_id`** — `NOT NULL`, no FK, unlike every other money-adjacent reference hardened in prior passes. Added (0 orphans confirmed live first).
  * **Frontend was mostly non-functional, now real.** `MyTicketsScreen` was 100% hardcoded mock data with no backend call at all, despite a real `GET /support/tickets` existing — rewired to real fetch, filters, and refetch-on-focus. **There was no ticket-detail/thread screen anywhere in the codebase** — built `TicketDetailScreen` (message thread, reply box enforcing the closed-ticket rule server already validates, attachments, chargeback status) from scratch, wired into navigation. `ContactSupportScreen`'s attachment dropzone was decorative (no picker library anywhere in the app, nothing ever sent) — wired to `expo-document-picker` (installed this pass) against the real upload-url → signed-PUT → attachment-record flow, with attachment failure surfaced as a soft warning rather than blocking the ticket-creation success path (the ticket genuinely was created either way). `HelpSupportScreen`'s quick-help search was inert (now filters the real topic list client-side), "Call Us" had no handler (now opens the dialer), and "Start Live Chat" promised 24/7 live chat with **no live-chat/websocket infrastructure anywhere in this codebase** — rewired honestly to the real ticket flow rather than either building a real-time chat system (a materially different, unspecified feature) or leaving a button that lies about what happens when pressed. "FAQs" stays decorative — no content or backend exists for it, and authoring real FAQ copy is a product-content task, not an engineering gap (see `RECOMMENDATIONS.md` R-016).
  * **The admin side had a fully-built backend API with zero UI anywhere** — `ops-dashboard` (the real internal React admin app, Layer 16) had no support-ticket or chargeback pages at all despite every admin endpoint (list/detail/assign/reply/escalate/resolve/SLA/workload) already existing. Built `TicketsListPage` (with live SLA summary tiles), `TicketDetailPage` (reply/assign/escalate/status transitions, chargeback linkage, attachments via signed URLs, escalation history), and `ChargebacksListPage` (resolve modal enforcing required notes), matching the existing `Card`/`Badge`/`StatTile` component conventions and the plain-hooks-no-Redux pattern the rest of the dashboard actually uses (Redux Toolkit is a dependency but genuinely unused elsewhere too — not a Layer 17-specific gap).
  * Carry-forward: none genuine — every real gap found was buildable now and was built. Four recorded as `RECOMMENDATIONS.md` R-013–R-016, all explicitly optional: batching the SLA engine's per-ticket queries (a pre-existing N+1 pattern, now run twice as often via the new scheduler job — correct results, just more round-trips than necessary), pagination on the one unbounded admin chargebacks list route, field-level encryption for ticket content (a real design decision, not implied by the given schema's plain-text columns), and real FAQ content (a product-content task).
  * **Follow-up pass, same day: final end-to-end workflow verification found and fixed one severe, platform-wide bug — not a Layer 17-scoped issue, but found only because this pass traced the real notification path instead of stopping at "an event was emitted."** `processPendingEvents()` (`eventProcessor.ts`) — the function that turns a raw `events` row into an actual `notifications`/`notification_deliveries` row, fully built, idempotent, tested — was only ever reachable via a manual `POST /events/process` admin endpoint. **No scheduled job called it, for any event type, platform-wide, ever.** 189 events sat permanently `pending` (some `processed` rows existed only from past ad-hoc manual/dev calls) before this was found. Fixed: registered `event_processing` as a new every-minute scheduler job, positioned immediately before `notification_dispatch` so a freshly-generated notification has a queued delivery ready the same tick. **Live-verified**: the entire 189-event backlog drained to 0 pending in the first run after the fix; a fresh real support ticket reply now correctly produces a real `notifications` row (SC-02) and a real `notification_deliveries` row that reaches `status='delivered'` on the `in_app` channel. This is squarely the "fixing a real bug" exception to the frozen-baseline Change Policy (§17) — a missing scheduler registration, not a redesign of anything the Notification Platform actually decided.
  * **One further downstream finding, reported not fixed (out of both Layer 17's and this fix's scope): even a `status='delivered'` `in_app` notification is never actually seen by a real user.** `NotificationInboxScreen` (the bell-icon screen every "in_app"-primary notification is meant to surface through) is 100% hardcoded mock data (`const NOTIFICATIONS: Notification[] = [...]`) — no `apiRequest` import, no real fetch, confirmed by direct read. Distinct from `NotificationsScreen` (`account/`), which is a preferences-toggle screen, not an inbox, and also doesn't persist its toggles anywhere real. Combined with `push`/`sms`/`whatsapp`/`email` all being explicitly mock-mode-only with no real provider credentials (`notificationProviders.ts`'s own header comment: "Mock mode active until real provider credentials are received... None are integrated yet"), the practical consequence for Layer 17 specifically: **a real user has no passive way to learn a support agent replied.** Their only path today is manually reopening `MyTicketsScreen`/`TicketDetailScreen` (both real, both correctly wired this pass). Recorded as `RECOMMENDATIONS.md` R-017 (now implemented — see the entry immediately below) — wiring a real notification inbox is a genuine, separate feature build, not a small mechanical fix like the scheduler registration was, and reaches well beyond Layer 17's own tables into the Notification Platform's frontend — not undertaken in that same pass without being asked.

* **Notification Inbox — production wiring (2026-07-21).** Closes R-017 above, same day. `notifications`/`notification_deliveries`/`device_tokens`/`notification_preferences` confirmed live (untracked baseline, same class as several other tables in this repo — no tracked migration creates them, but all four exist with exactly the columns `notificationTypes.ts` already declared) via direct schema query before writing any code. RLS already correctly user-scoped (`notifications_user_read_own`, `deliveries_user_read_own`) — confirmed, not built. Realtime is not enabled on these tables at the database level (`pg_publication_tables` checked directly) and no `@supabase/supabase-js` dependency exists anywhere in the mobile app — confirmed before deciding against a websocket subscription.
  * **Backend**: new `backend/src/routes/notifications.ts` (`GET /notifications` paginated + server-resolved deep links, `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all`), mounted with `authMiddleware` like every other user-facing router. Migration `20260722_notification_inbox_read_state.sql` adds `notifications.read_at` — a genuinely new read-state column, not a repurposed one: `notification_deliveries.opened_at` exists but only in_app-primary notifications (priority normal/low) ever get an in_app delivery row at all — critical/high tier (push primary, per `PRIORITY_TIER_DEFAULTS`) never do, so a per-channel marker can't represent "has the user seen this" uniformly across every priority tier a user might receive.
  * **Deep-link resolution is computed server-side**, not guessed client-side from copy or category: the route joins each notification's source `events` row (via the already-nullable `notifications.event_id`) to read `aggregate_type`/`aggregate_id`/`payload`. `aggregate_type='group'` → `GroupDashboard`/`EmergencyFund` (the latter for the 6 real Emergency Fund canonical IDs specifically); support tickets deep-link via a real `ticketId`, added to `support.ts`'s event payloads this pass (previously only the formatted display ref existed in payload, e.g. `"#TK-2026-4E9997"`, not a usable identifier) — a small, safe, additive fix, same class as adding a missing field found genuinely absent. Money-movement notifications route to the `Activity` tab (id-less, already accepts an optional category filter) rather than the heavy `TransactionDetails` screen, which requires a fully-materialized transaction object no notification payload provides — attempting that would have meant a fragile extra fetch-then-navigate; not built. Categories with no real deep-link target (promotions, receipts, monthly statements, generic account/support-preference updates) correctly resolve to no navigation — tap only marks read, not a guess.
  * **Icon/type mapping**: the 9 hand-designed visual types in `NotificationInboxScreen.tsx` (`auto-debit`, `payout`, `emergency`, `low-balance`, `bonus`, `group`, `transfer-sent`, `transfer-received`, `system`) are preserved exactly, per instruction — mapped onto the ~130 real canonical event IDs via `notifications.category` (the existing `NotificationCategory` enum) with a small set of ID-specific overrides (`MM-01/03/04/06` need transfer direction, which the category alone doesn't carry; `GS-19..24`/`RL-05/06` are Emergency Fund events specifically, matching the mock data's own "emergency" example — confirmed against `eventRegistry.ts`'s real event names before assuming, since the mock's "Payout protected... Emergency Fund stepped in" example could have been misread as a general security alert). `security_alerts` deliberately reuses the `low-balance` warning visual (amber) — there's no dedicated "alert" icon in this set, and no new icon was added per the preserve-exactly instruction.
  * **A real mistake made and corrected in the same pass, left in for the record.** While closing the domain-coverage gaps the earlier verification listed, found that `admin.ts`'s generic transaction-reversal route reuses the same `withdrawal_reversed` event type as `wallet.ts`'s provider-failure reversal, and both map to the same MM-07 copy regardless of which transaction type was actually reversed — mislabeling every admin reversal of a non-withdrawal transaction. Built a fix (branch on `payload.reversedBy`, MM-19 vs MM-07) and wrote a passing unit check for it — then, before documenting it, found `docs/WHAT_NOT_DONE_YET.md`'s own MM-19 row already recorded this **exact same observation** and explicitly marked it **Not applicable**: "already covered by the existing MM-07 mapping, no separate event or fix needed here." A prior session had already made this call deliberately — reusing MM-07's generic copy for both scenarios was the considered decision, not an oversight. **Reverted the change**, restored the single always-MM-07 mapping, and updated the verification script accordingly. Documented here as a reminder to check this file's existing per-event reasoning before treating an observation as a new finding, not just a summary of the correct end state.
  * **"Real-time updates" implemented as refetch-on-focus + a 25-second poll while the inbox screen is open** — not a Realtime/websocket subscription. Matches the exact reasoning `notificationQueue.ts` itself already documents for choosing a frequent cron lane over a persistent Realtime consumer ("introducing a persistent websocket consumption path is meaningfully more operational risk... Section 3 itself already prefers reusing proven infra over new machinery pre-launch") — the mobile app has zero direct Supabase communication today (backend-mediated only, confirmed no `@supabase/supabase-js` dependency), and adding one for a single screen would be a real architectural change, not a data-wiring task.
  * **Filtering**: `category`/`unreadOnly` query params are real and supported server-side, but no new filter UI was added to the inbox screen itself, per the explicit "preserve the exact current UI/UX" instruction. Recorded as `RECOMMENDATIONS.md` R-018 (Low) — the capability exists whenever the product wants the UI for it.
  * **`HomeScreen`'s bell-icon badge** — previously an unconditional static dot regardless of actual state — now reflects a real `GET /notifications/unread-count` check on focus.
  * **Live-verified** (`backend/scripts/verify_notification_inbox.ts`, 15/15 checks passing against a running server + the real dev DB, real Supabase-auth users, not mocks): the MM-07-only mapping (both scenarios, confirming the revert), a real ticket-created + agent-reply flow producing real `notifications` rows with correct title/body/deep-link (`SC-02` correctly resolves to `TicketDetail` with the real ticket ID), unread state starting `false`, mark-one-read (and its idempotency on a repeat call), mark-all-read, the unread-count endpoint, and cross-user RLS isolation (a second user's notification list never contains the first user's rows). Also hit and cleared two more stale `scheduler_runs` locks during this pass (same known nodemon-ungraceful-restart-kill class documented in the Layer 17 entry above and in memory) — an operational dev-environment characteristic of this machine, not a defect in the new code; confirmed via `Get-Process` that the stuck instance IDs were no longer running before clearing.
  * Carry-forward: none genuine for the inbox itself. The underlying event-emission coverage gaps this pass's investigation surfaced (security/device alerts SR-09 through SR-19, KYC granular events IG-01/04/06/07/11, proactive low-balance MM-14/17, promotions/announcements broadcast RL-10/11/12) were all found to already be fully and accurately tracked in `docs/WHAT_NOT_DONE_YET.md` before this pass — independently confirmed, not re-added, nothing was missing from that file's own accounting.

This same policy applies to any other architecture, layer, framework, engine, integration, design system, doc set, or test suite already marked complete in project docs or memory, not only the items named above.

Change Policy

* Do not redesign, refactor, or expand frozen work as its own task.
* The only two valid reasons to touch frozen work:
  1. Fixing a real bug (something behaves incorrectly against its own stated design).
  2. Implementing a new product feature that explicitly depends on it (e.g. wiring a real emitEvent() call because a new feature now needs that event to fire).
* Work blocked by a product feature that doesn't exist yet, or by an external provider API not yet available (VFD sandbox, push/SMS/WhatsApp/email credentials, etc.), stays in the backlog — see `docs/WHAT_NOT_DONE_YET.md` — not built ahead of time and not silently worked around.
* From this point forward: build on top of the frozen baseline. Revisiting completed work "while we're in there" is scope creep, not thoroughness.
* **After every architecture review, from 2026-07-20 forward**: anything genuinely missing or externally blocked goes into `docs/WHAT_NOT_DONE_YET.md`, same as always. Anything that's an *optional* architectural improvement — better scalability, resilience, maintainability, or future capability, not required for MVP and never blocking — goes into `docs/RECOMMENDATIONS.md` instead of prose carry-forward notes in this file. Recommendations are never implemented automatically; they wait for explicit approval, at which point they move out of that file and into a real frozen-baseline entry here.