P0 STANDING RULE (founder, 2026-12-03): `00_POST_LAUNCH_DAILY_OS/` is the mandatory daily post-launch operating system. At the start and end of every work session read the #1 alert in `01_Daily_Checklist_and_Alerts.md` and warn the founder. Warn proactively when a decision lacks a logged assumption, volume is cited without cohort completion or unit economics, or an edge case happens twice without a system rule. It never replaces the decision register.

READ FIRST (every session): before acting, read `docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`, the SINGLE authoritative record of all founder decisions, approvals, deferrals and policy boundaries for every workstream (KYC Stages 1-3 in Parts 1-4; the money-movement register, with its Stage 1 launch blockers and the Decision Snapshots / Intelligence "Stage 2/3" boundaries, in Annex A, Part 8; the older `docs/FOUNDER_DECISION_REGISTER.md` is SUPERSEDED history and must not be treated as a separate authority) and the stage document for the work at hand (`docs/STAGE2_DECISION_SNAPSHOTS_DESIGN.md`, `docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md`, `docs/stage1-review/FINAL_OUTSTANDING_ITEMS_REPORT.md`). The chat transcript is not the authoritative record: the register and these documents are. Anything not marked approved in the register is not approved. Stage 1 launch blockers (hosted backup + restoration, provider-backed transaction protection) remain OPEN and must not be marked complete from local tests. No score formula, weight, threshold, band, eligibility or leadership policy changes without founder approval.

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

Build on the existing architecture (founder, 2026-12-04, mandatory)

* CHiUBA is developed sequentially: strengthen the existing architecture, never replace it unnecessarily. This covers authentication and account access, identity verification (KYC), Login PIN and Transaction PIN, device binding, activation and signatures, payment authorisation, wallet, ledger and contributions, and the existing fraud, risk and AML components.
* Before changing an existing component: inspect how it works, identify its dependencies and downstream effects, understand why it was designed that way, name the precise gap, choose the smallest compatible change, and test existing functionality and regression paths.
* No second authentication, identity, device-trust or transaction-authorisation mechanism. Never change the meaning of an existing security rule silently: say so and get the founder decision.
* If a real architectural limitation needs a larger change, explain the limitation, alternatives, risks and migration implications before proceeding.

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
* **Transaction Engine (frozen 2026-07-16)** — `transactions`, `transaction_attempts`, `payment_references`, `settlement_batches`, idempotency enforcement (backend + frontend), the full transaction-type enum (`deposit`, `withdrawal`, `transfer`, `contribution`, `payout`, `airtime`, `data`, `bill`, `reversal`, `fee`, `fee_reversal`, plus provisioned-but-unused `utility_payment`, `reward`, `interest`, `refund`, `emergency_fund_disbursement`), wired into the immutable double-entry ledger. `betting` bill payments use the `bill` type, not a distinct enum value. Full review notes: `docs/archive/BACKEND_REVIEW_TRANSACTION_LEDGER_RULES_GROUPS.md`.
* **Wallet & Ledger — Accounts + Ledger Entries (frozen 2026-07-16)** — `accounts`, `ledger_entries`, and the three Postgres RPCs that are the only path allowed to touch them (`process_ledger_credit`, `process_ledger_debit`, `process_wallet_transfer`): row-locked, single-transaction atomic, hash-chained, immutable via a `BEFORE UPDATE OR DELETE` trigger enforced for every DB role. Full review notes and carry-forwards (Cashback & Rewards Engine gated on commercial terms; phone-number-as-account-number parity blocked on VFD's commercial answer): `docs/archive/BACKEND_REVIEW_TRANSACTION_LEDGER_RULES_GROUPS.md`.
* **Rule Engine (`backend/src/lib/rules.ts`, frozen 2026-07-17)** — the platform's sole decision layer; `enforceRules()` is the only place Trust/Risk/Capacity/KYC-tier data becomes an allow/block decision, gating every money-movement and group-lifecycle route. Full review notes and carry-forwards (`rule_execution_log` only logs blocks, never allows, by deliberate design): `docs/archive/BACKEND_REVIEW_TRANSACTION_LEDGER_RULES_GROUPS.md`.
* **Group Savings (frozen/production-ready 2026-07-18)** — full rotation lifecycle (create/join/invite/leave/dissolve/transfer-leadership), schedule/calendar backbone (`group_cycles`, `group_cycle_contributions`), Rule-Engine payout ranking, Emergency Fund (3% auto-skim per contribution), missed-contribution detection + automated removal, free-rider enforcement, discovery, and a real Create Group screen. Full review notes and carry-forwards (Phase 2 member-invites/join-approval not started; Emergency Fund vesting deferred pending percentages): `docs/archive/BACKEND_REVIEW_TRANSACTION_LEDGER_RULES_GROUPS.md`.
* **Reconciliation System (frozen 2026-07-19)** — the 6-check pipeline (ledger balance, transaction state, group pool, provider settlement, unbalanced transaction, hash-chain integrity) in `backend/src/lib/reconciliation.ts`, scheduled nightly, with abandoned-run recovery and a single-active-run lock. Full review notes: `docs/archive/BACKEND_REVIEW_RECONCILIATION_TREASURY_ANALYTICS_ADMIN.md`.
* **Transfers & Payments (frozen 2026-07-19)** — one VFD virtual account per user, provisioned after identity verification; internal transfers stay pure ledger-to-ledger; external transfers/inbound credits go through the `PaymentProvider` abstraction; configurable fee engine; manual-review hold for high-risk withdrawals. Full review notes and carry-forwards (VFD's NIN-only-verification answer and real webhook field names still blocked on sandbox access): `docs/archive/BACKEND_REVIEW_RECONCILIATION_TREASURY_ANALYTICS_ADMIN.md`.
* **Treasury & Liquidity Engine (`backend/src/lib/treasury.ts`, frozen 2026-07-20)** — `totalFloat` correctly includes group pool/emergency-fund accounts; `availableLiquidity` = float − locked reserves − pending outflows; hourly snapshots. Full review notes: `docs/archive/BACKEND_REVIEW_RECONCILIATION_TREASURY_ANALYTICS_ADMIN.md`.
* **Analytics & Intelligence Layer (Layer 15, frozen 2026-07-20)** — the platform's *observer* (KPIs, insights, dashboards), never a second system of record; all 11 given-schema tables live and correctly read-only against their owning layers. Full review notes: `docs/archive/BACKEND_REVIEW_RECONCILIATION_TREASURY_ANALYTICS_ADMIN.md`.
* **Admin & Operations Dashboard (Layer 16, frozen 2026-07-20)** — the platform's real operational control plane (`backend/src/routes/admin.ts`), a 16-key permission taxonomy (`hasPermission`) gating every mutating route. Full review notes: `docs/archive/BACKEND_REVIEW_RECONCILIATION_TREASURY_ANALYTICS_ADMIN.md`.
* **Intelligence History & Reproducibility Hardening (frozen 2026-07-20)** — append-only history tables for `behavioral_metrics`, `capacity_metrics`, `trust_engine`, `group_behavior_metrics`, `behavioral_signals`, plus rule-definition versioning. Full review notes: `docs/archive/BACKEND_REVIEW_RECONCILIATION_TREASURY_ANALYTICS_ADMIN.md`.
* **Customer Support System (Layer 17, frozen 2026-07-21)** — full ticket state machine, SLA engine, priority scoring, auto-routing, fraud auto-escalation, chargeback linkage (`backend/src/routes/support.ts`), real frontend (My Tickets, Ticket Detail, Feedback Centre) and admin UI. Full review notes: `docs/archive/BACKEND_REVIEW_LAYERS_17_21.md`.
* **Notification Inbox (frozen 2026-07-21)** — real `GET/POST /notifications/*` routes, server-resolved deep links, read state via `notifications.read_at`. Full review notes: `docs/archive/BACKEND_REVIEW_LAYERS_17_21.md`.
* **Security Architecture (Layer 18, frozen 2026-07-21)** — verified against a 7-layer spec; RLS enabled platform-wide, BVN/NIN one-way-hashed only (never recoverable), production boot refuses to start with webhook signature verification disabled. Full review notes and carry-forwards (no session/device revocation; CORS unrestricted): `docs/archive/BACKEND_REVIEW_LAYERS_17_21.md`.
* **Infrastructure & DevOps (Layer 19, documented 2026-07-21)** — real environment validation, health checks, rate limiting, structured logging, 24 scheduled jobs with distributed-lock crash recovery; see `docs/INFRASTRUCTURE_ARCHITECTURE.md` for the full picture, including the standing "untracked baseline" risk (live schema drift ahead of tracked migrations). Full review notes: `docs/archive/BACKEND_REVIEW_LAYERS_17_21.md`.
* **System Intelligence & Control (Layer 20, frozen 2026-07-21)** — `system_events_aggregated`/`system_risk_clusters` now genuinely fed by 10 real call sites across Layers 4/5/7/11/14/19, `manage_system` permission gate added. Full review notes: `docs/archive/BACKEND_REVIEW_LAYERS_17_21.md`.
* **Operational Intelligence (`operational_outcomes`, frozen 2026-07-22)** — a system-of-record/audit-trail layer (analogous to Ledger/Transactions), not a scoring module; idempotency, `is_final`/`resolved_at` correctness, and failure-reason capture all fixed and live-verified. Full review notes: `docs/archive/BACKEND_REVIEW_LAYERS_17_21.md`.
* **Maintenance Mode System (Layer 21, frozen 2026-07-22)** — the state machine had never actually worked (a casing mismatch between the code and the live DB CHECK constraint silently rejected every transition since it was built); now real, and now actually gates the 8 real money-movement routes via `blockDuringMaintenance`. Full review notes: `docs/archive/BACKEND_REVIEW_LAYERS_17_21.md`.
* **Frontend Production UX — Bills & Utilities (frozen 2026-07-22)** — Electricity split into its own screen with real DISCOs; real wallet balance/reference across all 5 bill-payment screens (previously mock); dedicated `InlineBanner`/`describePaymentError()` replacing native alerts. Full review notes and carry-forwards (recent/saved billers; real provider verification, blocked on a backend capability that doesn't exist): `docs/archive/FRONTEND_PRODUCTION_PASSES.md`.
* **Frontend real balance/history rollout, Add Money, Feedback Centre (frozen 2026-07-22)** — `HomeScreen`'s Recent Transactions/invitations wired to real endpoints; `BalanceCard`/`ChiubaTransferScreen`/`OtherBankTransferScreen` now read the real live balance (a crash-recovery finding — this was the actual point of the pass and had been missed before the crash); real Add Money → Bank Transfer flow; Feedback Centre reusing the existing support-ticket pipeline. Full review notes: `docs/archive/FRONTEND_PRODUCTION_PASSES.md`.
* **Splash Screen + CHiUBA brand mark (frozen 2026-07-22)** — hand-redrawn vector logo (`assets/branding/chiuba-logo.svg`), reusable `ChiubaLogoMark`/`ChiubaLogoField` components, a real splash screen wired into `App.tsx`'s actual init gate (not a fixed timer racing real auth state). Full review notes and carry-forward (R-035, optional `react-native-svg-transformer` adoption): `docs/archive/FRONTEND_PRODUCTION_PASSES.md`.
* **Profile & Settings Production Pass (frozen 2026-07-22/23)** — the entire Profile/Account/Settings surface rebuilt on real data: real avatar system (upload/camera/gallery, propagated into Group Savings/invitations too), real profile CRUD, real change-email/phone/PIN (with Supabase Auth password kept in sync), `ChangePasswordScreen` deleted (no separate password exists in this app — only the PIN), real notification preferences, real recipient resolution replacing the fabricated-name mock in both transfer screens. Full review notes and carry-forward (R-036, optional avatar Storage cleanup on removal): `docs/archive/FRONTEND_PRODUCTION_PASSES.md`.
* **Emergency Fund Debt Attribution & Recovery (frozen 2026-08-01)** — extends the existing Emergency Fund (Group Savings entry above) with member-level shortfall attribution and recovery: `group_emergency_fund_debts`/`group_emergency_fund_debt_repayments`, two new atomic RPCs (`process_group_payout_with_debt_repayment`, `process_emergency_fund_debt_voluntary_repayment`), automatic default-repayment via payout deduction, member-initiated early repayment, a permanent Trust penalty, a window-scoped Group Behaviour penalty, a live (repayment-reversible) Group Health penalty, cross-group eligibility gating (`enforceRules`'s `group_create`/`group_join`/`group_lead_transfer` actions), 5 new canonical events (GS-44–48), a repeated-EF-reliance detection loop, and extensions to Analytics/Admin/Reconciliation. The frozen Emergency Fund shortfall-cover mechanism, ledger RPCs, and scheduler ordering are untouched — this is purely additive. Full review notes and carry-forwards (no coordinated/collusion detection across accounts — no existing pattern to extend; a sitting leader who defaults elsewhere isn't retroactively demoted): `docs/archive/BACKEND_REVIEW_EMERGENCY_FUND_DEBT.md`.

* **Payments Hardening — Platform Fee, Duplicate-Contribution Protection & Idempotency (frozen 2026-08-04)** — explicitly authorized, scoped change on top of the `v1-freeze-emergency-fund-debt` checkpoint below. `POST /groups/contribute` now charges a separately-configurable platform fee (`fee_rules`, `applies_to='contribution'`, seeded ₦100 flat) via the existing Fee Engine, on top of an unchanged, byte-for-byte-verified 97%/3% pool/EF split; a two-layer duplicate-contribution guard (friendly rejection + an atomic `group_cycle_contributions.transaction_id IS NULL` database claim) makes a second contribution for an already-claimed cycle impossible, live-verified under genuine concurrent requests, never silently converted into an advance payment; deterministic idempotency keys were added to the three previously-unprotected system-triggered money movements (referral rewards, chargeback refunds, automatic group payouts); and `resolveIdempotencyKey()` now generates and logs a server-side key when a client-facing money-movement route's caller omits one, without yet making it mandatory. Full review notes and carry-forwards (admin transaction-reversal idempotency gap; duplicate-tap protection not yet extended beyond contributions to transfer/withdraw/airtime/data/bill; no dedicated revenue ledger account): `docs/archive/BACKEND_REVIEW_PAYMENTS_HARDENING_FEE_IDEMPOTENCY.md`.

* **Platform Accounts — chiuba_operating & mfb_mirror (frozen 2026-08-05)** — explicitly authorized, closes the "no dedicated revenue ledger account" carry-forward from the Payments Hardening entry above, plus every gap `docs/archive/ACCOUNT_ARCHITECTURE_AUDIT.md` identified. Instantiated the `chiuba_operating` and `mfb_mirror` account types (both declared in the original untracked-baseline schema, never previously given a row); three new atomic RPCs (`process_platform_fee_charge`, `process_platform_fee_reversal`, `process_platform_expense`) route every platform fee (contribution, withdrawal), referral reward, and chargeback refund through chiuba_operating instead of the prior one-sided debits/credits — chiuba_operating's debit side is deliberately unchecked (allowed to go negative, representing CHiUBA's own net P&L position), while every customer-facing account remains strictly non-negative, live-verified as true. `feeReversal.ts` was rebuilt against the real separate-fee-transaction model (the old version depended on a `ledger_entries.fee_amount` column no real fee-charging code has ever populated, making it permanently unreachable) and is now live-verified working, including double-reversal rejection. `mfb_mirror` mirrors real external cash movement via `treasury.ts`'s existing `recordLiquidityEvent()`, live-verified on both a real deposit and withdrawal; reconciliation gained an 8th check (`checkMfbMirror`) verifying it against its own liquidity-event history (self-consistency only — real external VFD-statement comparison is blocked on sandbox access, same as the rest of the provider integration). Migration tracking fully repaired (34 untracked versions, 3 same-day filename collisions resolved) with zero production schema change. 90 stray `ZZ_TEST_*` groups deactivated and a permanent test-data exclusion filter added to reconciliation — test transactions/ledger entries/users were deliberately never deleted, since `accounts`/`ledger_entries` both hard-block `DELETE` via RLS for every role and CLAUDE.md §14 requires it regardless. Full review notes and carry-forwards (migration reproducibility gap still needs a real schema rebaseline, not just tracking-table repair; mfb_mirror's external-comparison half still blocked on VFD sandbox access): `docs/archive/BACKEND_REVIEW_PLATFORM_ACCOUNTS_CHIUBA_OPERATING_MFB_MIRROR.md`.

* **Production Financial Hardening — Suspense Flow, Account Deletion Protection, Double-Failure Recovery, Reversal Safety, Accounting Integrity (frozen 2026-08-05)** — explicitly authorized, closes every finding from `docs/archive/FINANCIAL_INTEGRITY_AUDIT_FIRST_PRINCIPLES.md`. Unmatched inbound webhook credits now stage into the previously-dormant `suspense` account (real transaction + ledger entry) instead of vanishing, resolved atomically to a real user via the existing `process_wallet_transfer` RPC or refunded out — Trust/Financial Identity/Behaviour signals fire only on successful resolution, never on staging or refund, live-verified both ways. `DELETE /auth/account` now blocks on any positive balance, in-flight transaction, unresolved Suspense item addressed to the account, active group obligation/EF debt, or open dispute (`lib/accountDeletionGuard.ts`). A new scheduled job (`stranded_transaction_recovery`, every 30 min) deterministically and idempotently recovers the narrow double-failure edge case (debit succeeded, provider failed, the automatic reversal itself also failed) across withdrawal/airtime/data/bill. `transaction_reversals.transaction_id` gained a real `UNIQUE` constraint — and building it surfaced a genuine concurrency bug in the admin generic reversal endpoint (the real money movement ran *before* the row the constraint guards, so two concurrent requests both executed a real credit before the constraint ever engaged), fixed by making that insert the first write, an atomic claim, with the same "let the database be the referee" principle already proven for contribution duplicate-protection. That same endpoint's one-sided admin reversal credit — no matching internal debit — is fixed for withdrawal/airtime/data/bill (funded from `chiuba_operating` via the existing `process_platform_expense` RPC, the same primitive referral rewards and chargeback refunds already use); every other transaction type is now explicitly rejected rather than silently mis-accounted. Live-verified end to end, 40/40 checks, including a direct confirmation that a normal synchronous deposit's intelligence signal is unaffected. Full review notes and carry-forwards (a pre-existing, unrelated `writeAuditLog` UUID mismatch found but left untouched in `provider_webhook_received`, out of this pass's scope): `docs/archive/BACKEND_REVIEW_SUSPENSE_DELETION_RECOVERY_REVERSAL.md`.

* **Final Launch-Readiness Audit — Replay-Safety Closure Across Every Money-Movement Path (frozen 2026-08-05)** — a from-scratch re-trace (per explicit instruction: assume every prior implementation is wrong until independently re-verified) found a systemic defect class across 12 call sites (referral rewards, chargeback refunds, wallet deposit/transfer/withdrawal, group contributions, airtime/data/bill, admin Suspense resolve/refund, automatic group payouts, Emergency Fund voluntary repayment, fee reversals, Suspense-credit webhook staging, scheduled airtime): a transaction claim row inserted before the real money movement, with every retry/replay path unconditionally trusting the claim instead of verifying the ledger. Worst instance: the automatic payout scheduler's own "retried automatically" safety net was silently disabled by this bug, capable of permanently skipping a member's rotation payout. Fixed via a shared `describeIdempotentReplay()` helper (wallet/utilities/groups/admin, 14 call sites) that reports the real status instead of an assumed success, plus self-healing ledger-existence checks on replay for the scheduled/system-triggered paths. Separately, and only after explicit approval (per the freeze-checkpoint process below, since it touches the frozen Transaction Engine): found that `wallet.ts`/`utilities.ts`/`withdrawalRelease.ts`'s real double-failure branches never wrote `manualReviewReason` into `transactions.metadata` (only into the separate `operational_outcomes` table) and, via a jsonb-replace-not-merge bug, wiped the transaction's own `account_id` — meaning the previous pass's Double-Failure Recovery job, "verified 40/40" against synthetic data, could never have found a single real stranded transaction in production. Fixed at all three sites. Live-verified fresh (15/15 checks, `scripts/verify_launch_readiness_replay_fixes.ts`) against real Supabase data, full typecheck clean. Full review notes and carry-forwards (`payoutEngine.ts`/`emergencyFundDebt.ts` fixes are detection-only, not self-healing — a genuinely stuck payout still needs manual completion; `checkTransactionStates()`'s blind spot for `status='failed'` is unchanged; a fresh full reconciliation run and the frozen notification vitest suite were not re-run to completion within this pass): `docs/archive/BACKEND_REVIEW_FINAL_LAUNCH_READINESS_AUDIT.md`.

### FREEZE CHECKPOINT — `v1-freeze-emergency-fund-debt` (2026-08-02)

Git tag `v1-freeze-emergency-fund-debt`, pointing at this commit (the one that adds this freeze entry — feature work landed in the immediately preceding commit, `b09560de40eddcd91eebe5b4f1d36539427e7ad5`). Created after the Emergency Fund Debt Attribution & Recovery feature (above) passed a full production dress-rehearsal simulation — 10 members through a complete 10-cycle rotation with real contribution defaults, Emergency Fund cover, both debt-repayment paths, member removal, leadership transfer, Trust/Behaviour/Group Health scoring, notifications, analytics, and a full reconciliation run, with every account balance, ledger entry, debt conservation identity, eligibility decision, and score verified against real system output — plus a real bug fix (broken `member_name` in the "member left/removed" notification) and a 42/42-passing regression run.

This tag marks the hard baseline for everything frozen as of this commit, most centrally: **business rules (`rules.ts`), Trust, Group Behaviour, Group Health, the payout engine, Emergency Fund Debt, notifications, analytics, and the ledger.**

**Effective from this checkpoint forward, until explicitly lifted by the user:**
- Do not modify any frozen business logic, rules, scoring, payout flow, Trust, Behaviour, Group Health, Emergency Fund Debt, notifications, analytics, or ledger without the user's explicit authorization in that specific conversation. This supersedes §17's general "real bug or explicit new-feature dependency" allowance for these specific areas — even a real bug found in one of them requires the user's go-ahead before touching it, not just a justification after the fact.
- All new work must be additive only — new tables, new functions, new routes, new events, layered on top of this baseline, not edits inside it.
- Any proposed change to logic frozen by this checkpoint must first be written up as a short impact analysis (what changes, what it touches, what could break) and get the user's explicit approval before any code is written — planning and approval come first, not after.

To lift or narrow this freeze, the user must say so explicitly in a future conversation; it does not expire on its own and is not superseded by the general §17 policy.

This same policy applies to any other architecture, layer, framework, engine, integration, design system, doc set, or test suite already marked complete in project docs or memory, not only the items named above.

Change Policy

* Do not redesign, refactor, or expand frozen work as its own task.
* The only two valid reasons to touch frozen work:
  1. Fixing a real bug (something behaves incorrectly against its own stated design).
  2. Implementing a new product feature that explicitly depends on it (e.g. wiring a real emitEvent() call because a new feature now needs that event to fire).
* Work blocked by a product feature that doesn't exist yet, or by an external provider API not yet available (VFD sandbox, push/SMS/WhatsApp/email credentials, etc.), stays in the backlog — see `docs/WHAT_NOT_DONE_YET.md` — not built ahead of time and not silently worked around.
* From this point forward: build on top of the frozen baseline. Revisiting completed work "while we're in there" is scope creep, not thoroughness.
* **After every architecture review, from 2026-07-20 forward**: anything genuinely missing or externally blocked goes into `docs/WHAT_NOT_DONE_YET.md`, same as always. Anything that's an *optional* architectural improvement — better scalability, resilience, maintainability, or future capability, not required for MVP and never blocking — goes into `docs/RECOMMENDATIONS.md` instead of prose carry-forward notes in this file. Recommendations are never implemented automatically; they wait for explicit approval, at which point they move out of that file and into a real frozen-baseline entry here.
### Backups and local test infrastructure (founder rule, 2026-11-28)

* Manual backup = ONE encrypted `pg_dump -Fc` streamed into GnuPG (`.dump.gpg` + `.sha256`); no plaintext dump, no bundle. Keep only the newest 3 locally; the Storage archive stays a one-off file. See `docs/BACKUP_AND_RECOVERY_RUNBOOK.md` section 0.2.
* No local rehearsal clusters or databases after a rehearsal finishes (each deletion still needs explicit founder approval).
* `chiuba-tools\pgsql` and `chiuba-tools\postgrest` are never deleted, but local postgres/postgrest/proxy processes are stopped when testing is done and started only when a test needs them. Once OW-94 is finished, stop them.

### Execution approach (founder directive, 11 December 2026, permanent)

Working principle: **investigate precisely, understand the actual risk, implement the approved safe correction, test, record evidence, move forward.**
* Do not rediscover established facts, reopen a completed workstream without a concrete defect, or produce long documentation, audit or approval packages instead of implementing work.
* Fix existing implementations rather than redesigning; preserve existing architecture; update the authoritative registers only where information materially changes, and do not duplicate it across files.
* Where a founder decision or external dependency is genuinely needed, record the exact decision or dependency and continue with independent work. Never assume founder approval.
* Use small sequential test batches on the 4GB laptop (isolated tests only, never a whole directory that contains live tests); never leave orphaned test processes.
* Keep implementation, verification, documentation and operational readiness distinct. Never mark a finding closed because code or a document exists, and never claim real-money readiness from local tests.
* All hard boundaries are unchanged: no database access, migration application, hosted, backup/restore, provider, deployment, secret/permission change, freeze/recovery activation or Git staging/commit/push/branch/clean/delete without specific founder approval; never touch the backup password; G1 (`requirePinForReplacement`) and R2 stay OFF unless separately authorised.
