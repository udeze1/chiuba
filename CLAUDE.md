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
  * Carry-forward note for the Group Savings module review: `POST /groups/contribute` and the payout route both exist and correctly use the same `transferBetweenAccounts` primitive as wallet-to-wallet transfers (verified, not rebuilt) — but neither calls `enforceRules()`, even though `"contribution"` and `"payout"` are both tracked CBN-outflow types and both listed in `RESTRICTED_ACTIONS` (the AML risk-state gate). Today, an AML-restricted user can still move money through group savings, and CBN tier daily limits don't apply to contributions at all. Wire this in before the module ships. Separately: zero frontend screens call either endpoint — `GroupDashboardScreen`'s "Add Money" button and payout schedule are still mock-data (`data/groupSavingsData`), not wired to these real endpoints.

This same policy applies to any other architecture, layer, framework, engine, integration, design system, doc set, or test suite already marked complete in project docs or memory, not only the items named above.

Change Policy

* Do not redesign, refactor, or expand frozen work as its own task.
* The only two valid reasons to touch frozen work:
  1. Fixing a real bug (something behaves incorrectly against its own stated design).
  2. Implementing a new product feature that explicitly depends on it (e.g. wiring a real emitEvent() call because a new feature now needs that event to fire).
* Work blocked by a product feature that doesn't exist yet, or by an external provider API not yet available (VFD sandbox, push/SMS/WhatsApp/email credentials, etc.), stays in the backlog — see `docs/WHAT_NOT_DONE_YET.md` — not built ahead of time and not silently worked around.
* From this point forward: build on top of the frozen baseline. Revisiting completed work "while we're in there" is scope creep, not thoroughness.