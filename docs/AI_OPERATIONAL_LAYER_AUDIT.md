# CHiUBA Operational Dashboard & Systems Audit — For AI-Assisted Operational Layer Planning

**Status:** Read-only audit. No code, schema, database, dashboard, or workflow changes were made in the course of producing this document. Nothing here is authorized to be built — it is the required first step before any AI-assisted technical/operational layer work begins, per explicit instruction.

**Context:** Produced following the recent CTO/cofounder transition, to give a precise, current, code-verified picture of what CHiUBA's Operational Dashboard and the systems behind it already do — before any decision is made about where an AI layer could safely add monitoring, investigation, reconciliation assistance, security analysis, architecture assistance, or operational intelligence, **without duplicating or disrupting what already exists.**

**Methodology:** Compiled from (1) direct reads of the project's own architecture/gap-tracking docs (`docs/OPS_DASHBOARD_ARCHITECTURE.md`, `docs/WHAT_NOT_DONE_YET.md`, `docs/RECOMMENDATIONS.md`, `docs/KNOWN_TECHNICAL_DEBT.md`, `docs/INFRASTRUCTURE_ARCHITECTURE.md`, plus the relevant `docs/archive/*.md` review files), and (2) independent, direct reads of the real current source code — the full `ops-dashboard/src` frontend, `backend/src/routes/admin.ts` (3,314 lines), `backend/src/lib/rules.ts` (963 lines), `backend/src/lib/reconciliation.ts` (1,679 lines), `backend/src/lib/treasury.ts` (707 lines), `backend/src/lib/trust.ts`, `backend/src/routes/support.ts` (1,232 lines), `backend/src/lib/fraud.ts`, `backend/src/lib/systemIntelligence.ts`, `backend/src/lib/maintenanceMode.ts`, the notification platform's core files, and more — specifically so that **every claim below is checked against what the code actually does today, not just what a doc says it does.** Several real doc-vs-code discrepancies were found this way; they're called out explicitly under "Corrections found" below rather than silently folded in, since they matter for planning accuracy.

---

## Corrections found during this audit (read before anything else)

Several existing project documents and one piece of standing memory turned out to be stale relative to the current live code. These aren't criticisms of the project's process — they're exactly the kind of drift this audit exists to catch — but they matter for planning:

1. **`docs/OPS_DASHBOARD_ARCHITECTURE.md` is stale.** It opens with "Status: draft, pending approval. No frontend code has been written for this yet." The dashboard is fully built — 12 real pages, live API integration, a real (if partial) permission-gated action set. The doc was a pre-build plan; the real build both **omits** several of its proposed sections (Users & Trust, Transactions & Treasury detail, Compliance & Fraud, Admin & Access all have zero dashboard pages) and **adds** a major feature it never mentions (the Existing-Group Migration workflow, 2 pages). Do not use that doc as ground truth for "what the dashboard does" — use Section A below instead.
2. **`rule_execution_log` does not "only log blocks."** CLAUDE.md's frozen-baseline note says this deliberately; the real code (`rules.ts`) also logs `flag` decisions (the free-rider and Emergency-Fund-reliance detection loops). Only pure *allows* go unlogged.
3. **Session/device revocation is now real**, contradicting this session's own standing memory and an earlier frozen-baseline carry-forward note that called it unbuilt. `authMiddleware` now correlates a JWT's session ID against `sessions.is_active`; removing a device (`DELETE /auth/devices/:deviceId`) actually invalidates its session on the next request. `docs/KNOWN_TECHNICAL_DEBT.md`'s "No session/device revocation" entry (carried from the frozen Security Architecture review) is stale on this specific point.
4. **Chargeback resolution *is* permission-gated** (`resolve_chargebacks`), contradicting `docs/OPS_DASHBOARD_ARCHITECTURE.md`'s claim that it "currently has no extra gate beyond 'any admin.'"
5. **The admin permission taxonomy has grown to ~23–24 keys**, not the 16 CLAUDE.md's frozen-baseline note cites (`manage_admins`, `freeze_user`, `review_kyc`, `flag_transactions`, `reverse_transactions`, `freeze_group`, `dissolve_group`, `seed_group`, `remove_member`, `migrate_group`, `manage_fees`, `manage_risk_policies`, `manage_referral_policies`, `release_withdrawal`, `manage_aml_cases`, `resolve_fraud`, `manage_disputes`, `manage_risk_flags`, `manage_system`, `manage_system_state`, `manage_broadcasts`, `log_actions`, `manage_support`, `resolve_chargebacks`). `migrate_group` and `manage_referral_policies` postdate the module's own header comment.
6. **Scheduled-job count has grown past the documented 24.** `docs/INFRASTRUCTURE_ARCHITECTURE.md`'s 24-job table (dated 2026-07-21) is the last fully-documented snapshot; later notes independently mention 33 and then 41 registered jobs as more were added (`migration_checkpoint_expiry`, `birthday_tracking`, `scheduled_payments`, `usage_prediction`, `monthly_money_summary`, `stranded_transaction_recovery`, and others). Treat the 24-row table in Section B as a snapshot, not a current count.
7. **One real doc-vs-doc conflict, unresolved by this audit**: whether chargeback "refunded" resolution actually moves money. `docs/KNOWN_TECHNICAL_DEBT.md` still lists this as unfixed (status-only, no real credit); `docs/WHAT_NOT_DONE_YET.md`'s later, corrected entry says it was fixed and now performs a real, idempotent refund via `chargePlatformExpense()`. This audit could not independently adjudicate which is current from documentation alone — **recommend a direct code check of `support.ts`'s chargeback-resolve handler before relying on either claim.**

---

## A. Current Operational Dashboard Map

### A.1 What exists today, page by page

The `ops-dashboard` (React + Vite + Tailwind + react-router-dom + recharts) has **12 pages** behind a login gate, organized under 4 sidebar sections (Overview / Groups / Support / System) — a materially narrower nav than the 9-section structure `docs/OPS_DASHBOARD_ARCHITECTURE.md` originally proposed.

| Page | Route | Displays | Backed by | Actions | Permission | Automated / Manual |
|---|---|---|---|---|---|---|
| **Login** | `/login` | Email/password form | `POST /auth/login` + an `GET /admin/groups?limit=1` client-side admin-access probe | Sign in | none (public) | Manual entry; automated verification |
| **Overview** | `/` | System Health strip (7 scores from `system_state_metrics`); ledger-invariant status chips; 30-day transaction-volume & user-growth charts; failed-tx recovery rate; a merged "Behavioral Intelligence Feed" (latest 20 insights across Financial/Community/Users/Trust domains) | `GET /system/metrics`, `GET /analytics/invariants/status`, `GET /analytics/kpis`, `GET /analytics/intelligence/{financial,community,users,trust}` | "Run Analytics Now" (forces `POST /analytics/run` then `POST /system/intelligence/run`) | reads ungated beyond `requireAdmin`; `/system/intelligence/run` gated `manage_system`, `/analytics/run` **not** permission-gated at all (an inconsistency with its sibling button) | Metrics generation automated (scheduled); button is a manual on-demand rerun |
| **Group Health Monitor** | `/groups` | All groups — health score, band (resilient→unhealthy), members, cycle, defaults; sort/filter by band/status/has-defaults | `GET /admin/groups` (confirmed the sort/filter enhancement the architecture doc once called "net-new" has since shipped) | "+ Seed Group" → admin-created group bypassing the normal trust-gate | read ungated; seed gated `seed_group` | Health score automated; seeding manual |
| **Group Detail** | `/groups/:id` | Full group record, pool balance, member list w/ contribution/miss history, group-behavior scoring, risk composition, health trend chart, admin action history. **Note:** the backend also returns Emergency Fund debt fields (`efBalance`, `outstandingEfDebt` per member) that the frontend silently drops — fetched but never rendered. | `GET /admin/groups/:id` | Freeze/Unfreeze, Dissolve (refunds every member's net contribution — real money movement), Remove Member for Default (explicit manual stand-in for automated overdue-detection, which doesn't exist yet) — all reason-required, all logged | `freeze_group`, `dissolve_group`, `remove_member` respectively (3 independent keys, no built-in tier relationship) | Scoring automated; every intervention manual, reason-gated, audited |
| **Existing-Group Migrations (List + Detail)** | `/migrations`, `/migrations/:id` | Onboarding an offline ROSCA/ajo group onto CHiUBA — checkpoint status, member claims (visually separated "historical/claimed" amber zone vs. "future/CHiUBA-computed" green zone), leader search-and-resolve (real KYC'd users only, never free text), dispute resolution | `GET /admin/groups/migrate/checkpoints`, `/:id` | Start migration, add member claim, link claim to real account, resolve dispute, one-way Activate (blocked until every member is linked/confirmed/dispute-free) | all `migrate_group` (deliberately gated even on GET, since claim data is sensitive real-world history) | Entirely manual, guided, gate-checked — not automated |
| **Support Tickets (List + Detail)** | `/support/tickets`, `/:id` | SLA summary tiles; ticket list (status/type/priority/assignee); detail: thread, attachments, escalation history, linked chargeback, valid-next-state buttons | `GET /support/admin/tickets`, `/sla`, `/:id` | Reply, Assign, Escalate, Status transition (fixed state machine) | reads ungated; reply/assign/escalate/status all gated `manage_support` | SLA calc, priority scoring, auto-routing, fraud auto-escalation all automated backend-side; this page is the manual agent workflow on top |
| **Chargebacks** | `/support/chargebacks` | Case list (tx id, amount, status), deep-linkable from a ticket | `GET /support/admin/chargebacks` | Resolve (refunded/denied/closed, required notes) | resolve gated `resolve_chargebacks` | Case creation auto-linked to tickets; resolution fully manual with mandatory justification |
| **System Health** | `/system/health` | Same 7-score strip as Overview; System Events queue (severity/status, filterable); Risk Clusters queue (confidence %, detection reason, filterable) — explicitly labeled "Layer 20 — cross-layer event stream aggregated from Ledger, Transactions, Fraud & AML, Reconciliation, Events, Infrastructure" | `GET /system/metrics`, `/events`, `/risk-clusters` | Investigate/Resolve an event; "Run risk-cluster scan"; Resolve a cluster (optional note) | mutations gated `manage_system` | Ingestion & clustering automated (11 real call sites across Layers 4/5/7/11/14/19); investigation/resolution manual; scan re-triggerable on demand |
| **Operational Outcomes** | `/system/operational-outcomes` | Resolved-or-pending state of every financial operation — status/friction-type/recovery-type/suspense-flag; stat tiles (Shown/Needs Review/Not Happy Path/Reversed) | `GET /admin/operational-outcomes` | Release / Reject a suspense-flagged, pending-review **withdrawal only** (no other operation type has any resolution action here, despite the table tracking all of them) | read ungated; release/reject gated `release_withdrawal` | Outcome recording fully automated, append-only; release/reject is the one manual chokepoint |
| **Maintenance Mode** | `/system/maintenance` | Current platform state (NORMAL/MAINTENANCE/DEGRADED/EMERGENCY); recent state events; full immutable transition history with duration-in-prior-state | `GET /maintenance/status`, `/history` | "Change State" (reason-required, restricted to the real valid-transition graph) — explicit warning it affects every deposit/withdrawal/transfer/contribution/payout/airtime/data/bill route platform-wide | gated `manage_system_state`, **deliberately not seeded onto any role but Superadmin** | Fully manual, single global switch; gates 8 real money-movement routes |

### A.2 The permission taxonomy actually enforced (as found in code — 23–24 keys, not 16)

`hasPermission(role, key)` — a role with `permissions: {"*": true}` (Superadmin) bypasses every check. Per the one archived review this audit could confirm, **only Superadmin is known to be live-seeded with real permissions today**; the other three named roles (`support_admin`, `compliance_officer`, `risk_officer`) were seeded with a *reasonable starter* set, not a validated real org policy (tracked as `RECOMMENDATIONS.md` R-009). In practice, this means almost every gated action below is currently reachable by exactly one kind of admin account until a deliberate role/permission decision is made.

Keys actually surfaced in the dashboard: `seed_group`, `freeze_group`, `dissolve_group`, `remove_member`, `migrate_group`, `manage_support`, `resolve_chargebacks`, `release_withdrawal`, `manage_system`, `manage_system_state`.

Keys that exist, gate real backend routes, and have **zero dashboard page**: `manage_admins`, `freeze_user`, `review_kyc`, `flag_transactions`, `reverse_transactions`, `manage_fees`, `manage_risk_policies`, `manage_referral_policies`, `manage_aml_cases`, `resolve_fraud`, `manage_disputes`, `manage_risk_flags`, `manage_broadcasts`, `log_actions`.

### A.3 The single most important structural finding

**The ops-dashboard frontend is a strict subset of the admin backend, not a mirror of it.** Of the 72 routes in `admin.ts` alone (plus more in `index.ts` and `support.ts`), roughly half have no dashboard page at all — they're only reachable by a direct authenticated API call today (curl/Postman), never through a point-and-click surface:

- **Highest financial risk, completely invisible in the UI**: `POST /admin/transactions/:txId/reverse` (the single highest-risk action in the whole backend, per the architecture doc's own framing), transaction flagging, fee reversal, Suspense resolve/refund. (Arguably the *current safer* state, since a raw API call has more inherent friction than a button — but it also means zero dashboard-side confirmation-typing, audit visibility, or dual-control on top of what the API already has.)
- **Compliance/regulatory-adjacent, invisible**: KYC approve/reject/document-review, AML case assign/resolve, fraud-flag resolve, Disputes (open/assign/resolve/close), Risk Flags, user freeze/unfreeze. **STR (Suspicious Transaction Report) review has zero admin routes at all** — not just no UI; the backend itself has no `str_reports` route despite the fraud engine auto-drafting these on CRITICAL severity. This is a named regulatory-exposure gap in `docs/OPS_DASHBOARD_ARCHITECTURE.md` §1.3, still open.
- **Governance/access-control, invisible**: `GET /admin/audit` (the full admin action audit log — explicitly recommended by the architecture doc to be exposed broadly, "transparency here is a feature, not a risk" — still has no page), role creation, admin grant/revoke. **The single most consequential capability in the entire admin surface — who gets power — has no UI at all.**
- **Also invisible**: fee-rule/risk-policy/referral-policy configuration, settlement batch viewing, platform broadcasts, and the entire **Product Analytics / Experiment Analytics / Prediction Intelligence** sub-layer (all live backend routes, zero nav entry).
- **Reconciliation and Treasury have essentially zero dedicated dashboard surface.** The only visibility into either is two derived aggregate scores (`ledger_integrity_score`, `reconciliation_score`) shown as tiles on Overview/System Health — both computed from only the *single most recent* reconciliation run's critical count, not from the open-mismatch queue, run history, settlement disputes, or treasury liquidity ratio. An operator today cannot see *what* is wrong, only that a score dropped — they'd have to query the API or database directly to see an actual mismatch, run detail, or liquidity figure.

---

## B. Existing Capabilities (what's already live, deterministic, and working)

### B.1 Transaction Engine & Ledger
- Exactly **9 Postgres functions** contain any `INSERT INTO ledger_entries` — a closed, provably-exhaustive money-moving surface, confirmed via direct `pg_proc` introspection.
- `ledger_entries` is immutable: RLS blocks `UPDATE`/`DELETE` for every role, plus a `BEFORE UPDATE OR DELETE` trigger enforces it regardless of role.
- Transaction state machine: `pending → processing → success | failed | reversed`, with corrections only ever via a compensating `reversal`/`fee_reversal` transaction, never an edit.
- A real, working **idempotency/replay-safety layer** (`idempotency.ts`): unique-constrained keys, transparent resolution to the real winner on a concurrent race, and — after a systemic defect class was found and fixed across 9 call-site families — every replay now reports the transaction's **real current status** rather than blindly claiming success. Several system-triggered paths (stranded-transaction recovery, referral rewards, chargeback refunds, fee reversal, Suspense staging) are genuinely **self-healing** on replay (they check real ledger existence, not just a claim row, and complete the interrupted movement if needed).
- `payoutEngine.ts`/`emergencyFundDebt.ts` replay handling is **detection-only, not self-healing** — a genuinely stuck payout now correctly reports failure instead of a false success, but nothing automatically completes it. It surfaces only via the 30-minute stuck-pending reconciliation check.

### B.2 Reconciliation
- A **9-check pipeline** (`reconciliation.ts`), grown from the originally-documented "6/8 checks": ledger balance, transaction states (stuck-pending + missing-ledger), group pools, provider settlement, unbalanced-transaction shape, hash-chain integrity, Emergency Fund debt consistency, MFB mirror self-consistency, and external-partner-balance comparison (mock-mode only today, pending real VFD access).
- Runs nightly (2am WAT), enforced single-run-at-a-time via a partial unique index, with startup-time abandoned-run recovery.
- Findings write to `reconciliation_items`/`reconciliation_mismatches`, deduplicate against permanently-accepted exceptions, and exclude test-fixture data via a `ZZ_TEST%` filter (on most, not all, checks — see gaps).
- **The only automated escalation on a critical finding is a `console.error` plus a System-Intelligence event ingest — no paging, email, or push notification exists for a reconciliation crisis.**
- A known, documented blind spot: `checkTransactionStates()` never examines `status='failed'` transactions — exactly the state a stranded double-failure transaction sits in.

### B.3 Treasury & Liquidity
- `totalFloat`, `availableFunds`, `availableLiquidity`, and `liquidityRatio` are all computed from an explicit account-type inclusion list (new account types default to *excluded* until deliberately added).
- Hourly snapshot job feeds three tables plus a `liquidity_intelligence` table of human-readable advisory insight strings (deposit-volume trends, reserve pressure, settlement delay, etc.) — **advisory text only; nothing acts on it automatically.**
- `"stressed"`/`"critical"` liquidity states produce only a `console.error` — same alerting gap as reconciliation.

### B.4 Trust Engine (the safety-critical system)
**Confirmed 100% deterministic, formula-based, zero ML/probabilistic component**, and — this is the load-bearing fact for the user's explicit constraint — **there is no code path anywhere, admin or otherwise, that can directly write to a user's trust score.** The only writer is the deterministic recompute pipeline itself (`triggerTrust()`).
- Formula: `behavioralScore` (6 fixed-weight inputs, weights summing to 1.0) × a diminishing-returns circle multiplier, combined with `capacityScore` (4 fixed weights) via an exact, documented 65/35 split, plus a cross-context stability bonus.
- **Confidence dampening**: the raw score is multiplied by a confidence factor keyed to signal count + account age, so a brand-new account's early "perfect" ratios can't buy trust immediately.
- **Hard caps, all fixed constants**: a velocity cap (max score gain per computation), a max single-drop cap, an age-based maturity cap (e.g., hard-capped under 30 days old regardless of behavior), and a post-violation recovery-mode cap.
- A separate, monotonic **Emergency Fund debt penalty** that only ever grows — repayment does not restore trust.
- Every row stamps a model/computation version and a full `inputs_snapshot` JSON — genuinely reconstructable after the fact.
- **One explicit, currently-inert reservation for a future non-deterministic component**: a `reliability_prediction` field exists in the schema, stubbed at 0, with an in-code comment stating "V2 ONLY... requires 1000+ users... Rule-based trust score is sufficient for MVP." This is the one place the codebase itself already earmarks room for something ML-shaped — and it is explicitly not active today. (See Section D.)
- Recomputed nightly (1:55am WAT) for every active account.
- **A distinct second concept worth flagging**: the admin route that shows a user's "trust" (`GET /admin/users/:userId`) actually reads from `financial_identity_snapshots.trust_score` — a different table from the Trust Engine's own `trust_engine.chiuba_trust_score`. This audit did not trace how (or whether) the two stay consistent; worth understanding before any AI layer is told "this is the trust score."
- **Nowhere on the ops-dashboard is the Trust Engine's band/score shown directly** — the only "trust"-adjacent dashboard field is `group_trust_band` (a different, Group-Behavior-layer value) on the Group Detail page's member rows.

### B.5 Rule Engine
- `enforceRules()` is the sole allow/block gate for 13 action types (deposit, transfer, withdraw, contribution, payout, early_payout, group_create, group_activate, group_join, group_lead_transfer, airtime, bill, data), running a fixed, ordered rule set — first match wins, and any internal exception fails **closed** (never silently allows).
- Reads already-computed Trust/Risk/Capacity/KYC-tier signals; **never re-derives them itself** — signal producers don't act on their own output, and the rule engine doesn't compute scores.
- Two background loops (free-rider detection, Emergency-Fund-reliance detection) follow one consistent pattern: detect from existing signals → log a `flag_*` decision → notify the group leader → **never auto-block**.
- `rankPayoutOrder()` — the platform's one payout-ranking implementation — is also owned here, explicitly documented as "the only place authorized to decide payout order," with Trust/Behaviour treated as information providers, not decision-makers.

### B.6 Fraud / AML — deterministic, rule-based, zero ML
Four real, live, automatically-firing detectors (`fraud.ts`), each a fixed statistical threshold, not adaptive: velocity breach (>10 outgoing tx/hour), structuring (3+ transfers of ₦45–49k in 24h, just under the CBN reporting line), round-tripping (money returned by the same counterparty within 2h), and abnormal spike (>3× or >10× a user's own 30-day average). Severity ≥3 auto-escalates to an AML case; severity ≥4 auto-drafts an STR (never auto-submitted).
- Sanctions/watchlist screening runs at onboarding and on a 30-day re-screening cadence; a match is CRITICAL-tier by design. **This audit could not verify whether the live screening provider is a real external watchlist API or the mock provider** — worth a direct answer before assuming real coverage exists.
- A separate `risk_profiles.risk_state` computation decay-weights recent signals and combines behavioral + identity risk via `max()`, not average — a sanctions match alone can push a user to `restricted` regardless of transaction history.
- **What is explicitly not automated**: reviewing/approving any AML case, submitting an STR to CBN, and — critically — **there is no platform-wide automatic circuit breaker anywhere in the codebase.** Layer 20's risk-cluster detection does not automatically trigger a Maintenance Mode transition; every real freeze/restriction beyond the deterministic per-transaction rules is a human decision.

### B.7 Support / Tickets
- Real state machine (`open → in_progress → resolved → closed`, plus defined reopen paths), server-enforced transitions.
- Automated on creation: deterministic priority scoring, deterministic team routing, auto chargeback-case creation for specific issue types (always ticket-linked, never orphaned), background fraud auto-escalation, and a proactive SLA-breach-detection job (every 15 min) alongside on-demand SLA computation.
- Chargeback resolution as `denied` feeds one deterministic Trust Engine signal (`-0.3` reliability); `refunded`/`closed` deliberately emit nothing, since neither is evidence about the user's own behavior.

### B.8 System Intelligence (Layer 20)
- Fully deterministic. `ingestSystemEvent()` is a flat, no-inference append fired from 11 confirmed real call sites across Ledger, Transactions, Fraud/AML, Reconciliation, Events/Notifications, and Infrastructure.
- `detectRiskClusters()` runs 4 hardcoded count-over-threshold patterns (fraud concentration, ledger-integrity breach, support-volume spike, reconciliation crisis), deduplicated per hour.
- `computeSystemMetrics()` produces the one weighted global health score shown on the dashboard, every 30 minutes.
- Confirmed by design: this layer only *reads* other layers' source-of-truth tables — no duplicate-calculation risk with Trust/Behavioral scoring.

### B.9 Maintenance Mode
- A real, working 4-state machine (NORMAL/MAINTENANCE/DEGRADED/EMERGENCY) — notably, this was **silently non-functional for its entire history** until a recent fix (a casing mismatch meant every transition attempt failed silently, and the mode had zero effect on any route). Now genuinely gates 8 real money-movement routes, leaves admin/read routes untouched, and is immutable-by-trigger at the database level.
- Purely manual trigger, gated to a permission key deliberately unseeded on any role but Superadmin.

### B.10 Notification Platform
- A real Canonical Event Registry (137 IDs, 123 real/user-facing, 14 internal-only), a mapping layer from raw audit events onto registry IDs (each mapping self-labeled `VERIFIED` or `INFERRED` confidence — a genuinely honest built-in marker), a Delivery Decision Engine (priority tier → generate/suppress gate → preference gate → channel selection → queue), and a worker with real retry/escalation/dead-letter/expiry logic.
- As of the last full code-level re-audit, wiring gaps are essentially closed (0 "needs wiring") — what remains is either deliberately unwired (no double-emit), deferred by product scope (Cashback, Savings Goals), not-applicable under the current product model, or **built-but-never-live-fire-confirmed** (9 named events with real code but no observed real trigger yet).
- One confirmed-live cosmetic defect: `GS-32` (leadership-changed) never receives its `new_leader_name` template variable — fires reliably, renders with a blank name.
- Push/SMS/WhatsApp/email are mock-mode-only; no real provider credentials integrated yet.
- **No dashboard page exists for browsing or managing actual notification deliveries** — an admin's only notification-adjacent visibility is System Health's events/risk-clusters and Operational Outcomes' resolved-state list.

### B.11 Security
- BVN/NIN: one-way SHA-256, confirmed non-recoverable (no `pgcrypto` installed).
- RLS enabled platform-wide (three historical gaps — `users`, `identity_verification`, `authentication` — found and fixed).
- Session/device revocation is real and enforced (see Corrections #3 above).
- CORS remains fully unrestricted (no origin allowlist) — confirmed still open.
- Production boot refuses to start with mock webhook-signature verification still enabled.
- No secrets vault/KMS — a service-role key that bypasses RLS sits in a plaintext `.env`.

### B.12 Infrastructure
- 24+ scheduled cron jobs (Africa/Lagos-pinned), coordinated by a distributed lock with crash-recovery cleanup on startup.
- Structured JSON logger exists but is inconsistently adopted (156 raw `console.*` calls remain across 35 files).
- **No APM, no error-tracking SaaS, no external alerting of any kind** — confirmed absent (no Sentry/DataDog/New Relic/PagerDuty/Slack webhook anywhere).
- No hosting target chosen, no CI/CD, no backup-automation visibility, no process supervisor — all open, human/vendor decisions, not engineering gaps.
- A standing, unresolved **"untracked schema baseline"** risk: the live database has repeatedly been found with tables/RLS states that predate any tracked migration — the tracked migrations folder alone cannot reproduce the live schema.

---

## C. Missing Capabilities / Gaps

Organized by what kind of gap it is — this framing matters directly for Section D, since only some of these are AI-assistable.

### C.1 Dashboard-surface gaps (backend exists, no UI)
Everything listed in A.3: User detail, Transaction Explorer/Reversal, AML Cases, Fraud Flags, Disputes, Risk Flags, KYC Queue, STR Review (backend doesn't exist either), Fee/Risk/Referral-Policy management, Settlement Batches, Compliance Governance, Admin & Role Management, Audit Log viewer, Broadcasts, Product Analytics/Experiments/Predictions, and any real Reconciliation/Treasury detail view (today: two aggregate tiles only).

### C.2 Alerting gap (the single most consistent gap across every subsystem)
Reconciliation criticals, treasury liquidity stress, and unhandled application errors all currently produce **only a `console.error` and, for reconciliation/treasury, a passive System-Intelligence table row.** Nothing pages, emails, or Slacks anyone. This is a named, already-recognized gap (`RECOMMENDATIONS.md` R-025, "Automated external alerting"), explicitly blocked only on a provider decision (Slack vs. PagerDuty vs. email), not an engineering unknown.

### C.3 Detection-only, not self-healing
`payoutEngine.ts`/`emergencyFundDebt.ts` replay logic correctly detects a stuck state but does not complete it — a real stuck payout still needs a human to notice and finish it manually, and there's no active alert pointing them at it.

### C.4 No cross-account / collusion detection
`fraud.ts`'s own `NetworkContext` type (shared-device clusters, cross-account links) is defined but its enrichment function is an explicit no-op stub, labeled "Reserved for Phase 2." A ring of coordinated accounts spreading defaults across multiple identities is invisible to every existing single-account-scoped defense.

### C.5 No systemic guard against a recurring bug class
The same "missing UNIQUE constraint under an upsert's `onConflict`, silently failing" bug has been found and fixed **three separate times in three different layers**, each time only because a human happened to manually trace one specific thread. No automated check exists to catch this class going forward (`RECOMMENDATIONS.md` R-005, High priority).

### C.6 No cross-layer producer→consumer verification suite
The team has already scoped this themselves, in writing, as the **highest-priority item** in `RECOMMENDATIONS.md` (R-008): a permanent, re-runnable suite that traces every "User Action → Event → Signal → Metrics → Capacity → Group Behavior → Trust → Financial Identity → Analytics → Dashboard" chain for scale mismatches, silent failures, orphaned outputs, and broken lineage — exactly the class of bug that has been found by hand in *every single* prior layer review. Deliberately gated by the team until the backend is fully frozen and stable — which, per CLAUDE.md's extensive freeze log, it now is.

### C.7 No FAQ/knowledge-base content
`RECOMMENDATIONS.md` R-016 — real content doesn't exist; the gap is explicitly named as "content authorship," not infrastructure.

### C.8 STR (Suspicious Transaction Report) review has no admin surface at all
Not just missing UI — no backend route exists to list, review, or mark an auto-drafted STR as submitted to CBN. Named as a regulatory-exposure priority in the architecture doc.

### C.9 checkTransactionStates()'s blind spot on `status='failed'`
Confirmed still open, still undetected by any automated mechanism.

### C.10 No trust/risk "explain this score" surface for operators
The Trust Engine's own `inputs_snapshot` makes every score reconstructable, but there's no route or dashboard page that actually presents "here's why this user's trust score is what it is" to a human — an operator today can't see this without querying the database directly.

---

## D. Recommended AI Integration Points

**Governing principle, stated up front and non-negotiable per the constraint given for this audit: an AI layer should investigate, summarize, draft, and flag — feeding into the existing deterministic systems as an assistant — and should never be given write access to Trust, Risk, Capacity, or Rule-Engine decisions, and never be the thing that directly sets a TrustScore, blocks a transaction, resolves an AML case, or submits an STR.** Every recommendation below is scoped to respect that.

1. **Operational narrative/briefing layer over data that already exists.** The Overview page's Behavioral Intelligence Feed, System Events, Risk Clusters, reconciliation mismatches, and Treasury's own `liquidity_intelligence` advisory text are all already generated — an AI layer could synthesize them into a daily or on-demand plain-language ops briefing ("here's what actually needs attention today and why"), strictly read-only, sourced only from real rows, never inventing a figure. This directly fills the alerting gap (C.2) without becoming a new alerting *system* — it becomes the missing "provider" R-025 is waiting on.

2. **Investigation-assistant for AML/Fraud/Compliance case review.** Given a specific fraud flag or AML case and the deterministic evidence already gathered (velocity/structuring/round-trip/spike signals, sanctions match, cross-account evidence where it exists), an AI layer drafts a human-readable case summary and suggested next steps for a compliance officer — never auto-resolves, never auto-submits an STR. Plugs directly into the STR-review gap (C.8), which is already named as a regulatory-exposure priority.

3. **The System Integration & Intelligence Verification Suite (C.6 / `RECOMMENDATIONS.md` R-008).** The team has already pre-approved this exact category of work as their own next milestone. An AI-assisted build (and ongoing maintenance) of these cross-layer consistency checks is a strong, low-risk fit — provided the checks themselves remain deterministic assertions run by code, with AI helping *write and extend* them rather than making runtime judgment calls.

4. **A recurring schema/constraint-consistency scanner** (C.5) — cross-referencing every `.upsert(...).onConflict(...)` call site against real `pg_constraint` state, to catch the exact bug class that's already recurred three times. A bounded, mechanical, highly AI-assistable build.

5. **Reconciliation/treasury triage assistance.** Once C.2's alerting exists in some form, an AI layer is well-placed to add a plain-language "what broke and why" explanation layer on top of the raw mismatch/liquidity data — never inventing numbers, always citing the real underlying row.

6. **Engineering assistance building out the missing dashboard pages (C.1).** This is scoped, well-specified frontend/backend work against an API surface that already exists and is already permission-gated — a strong fit for AI-assisted implementation, explicitly *not* new decision-making logic.

7. **Read-only natural-language query/explain layer over admin data**, including a genuine "why is this trust score what it is" explain surface (C.10) that narrates the Trust Engine's own `inputs_snapshot` rather than re-deriving anything — this is explainability *of* the deterministic system, never a parallel scoring path.

8. **Cross-account/collusion pattern research (C.4).** The team's own doc explicitly calls for "a dedicated design pass once there's a real signal this is an active risk" — an AI-assisted investigation into shared-device/synchronized-default/referral-ring patterns (advisory-only, feeding evidence to a human, never auto-flagging or auto-blocking) is a reasonable way to do that design pass, given this is a canonical pattern-detection problem AI tooling is well suited to.

9. **Support triage and content assistance** — draft-reply suggestions for agents (never auto-send), and FAQ content authoring (C.7), which is explicitly blocked today only on "someone has to write it."

10. **Notification event-verification assistance** — helping construct the specific data/date conditions needed to confirm the 9 built-but-never-live-fired events (GS-06/08/27/35/36/37/43, MM-16/22) actually trigger under real conditions, the same kind of large, mechanical-but-judgment-requiring cross-check the team's own `WHAT_NOT_DONE_YET.md` process already does by hand.

### The one explicit future decision point to flag, not act on

`trust_engine`'s schema already reserves a `reliability_prediction` field, explicitly commented as "V2 ONLY... requires 1000+ users... Rule-based trust score is sufficient for MVP." This is the *one* place in the entire codebase already earmarked for a future non-deterministic component. It is not active, and this audit is not recommending activating it. If CHiUBA ever decides to pursue it, the constraint should be the same one governing everything else in this section: advisory-only, clearly separated from the deterministic score, never replacing or directly writing to `trust_engine.chiuba_trust_score` — but that is a decision for later, made deliberately, not a byproduct of this audit.

---

## E. Things to explicitly NOT build (they already exist)

- **A second fraud/AML detection engine.** Velocity, structuring, round-tripping, spike detection, sanctions screening, and auto-STR-drafting are already live, deterministic, and auditable. Don't build a parallel ML fraud model that competes with or bypasses it — extend it via the investigation-assistant pattern in D.2 instead.
- **A second Trust/Risk/Capacity scoring system.** Already deterministic, versioned, and reproducible, with zero direct-write path today. No AI component should ever be given write access to `trust_engine`, `capacity_metrics`, `behavioral_metrics`, `group_behavior_metrics`, or `risk_profiles`.
- **A second support-ticket system.** Full state machine, SLA engine, and chargeback linkage already exist — the team's own `RECOMMENDATIONS.md` R-011 already flags the risk of "two systems doing the same thing" for exactly this area.
- **A second notification/alerting pipeline.** The Canonical Event Registry, Delivery Decision Engine, and ~137-event system already exist and are mostly wired — extend it (e.g., to close the alerting gap) rather than building a parallel channel.
- **A second reconciliation/ledger-integrity checker from scratch.** The 9-check pipeline and the separate 4-invariant `checkLedgerInvariants()` are extensively audited and frozen. If closing the `status='failed'` blind spot or building the Verification Suite, extend/wrap the existing pipeline — don't replace it.
- **A second admin permission/RBAC system.** The ~23-24-key `hasPermission` taxonomy already exists. Any AI-layer action capable of mutating anything must be gated through this same system, never a new one.
- **A second audit-log system.** `admin_actions`/`writeAuditLog`/`rule_execution_log` already exist. Any AI-taken or AI-assisted action must write through these, not a new shadow log.
- **A broad, general-purpose company chatbot with wide data access.** Given the explicit TrustScore-determinism constraint and the sensitivity of the underlying data (hashed BVN/NIN, the financial ledger, KYC records), any AI integration should be scoped, mostly read-only, and permission-gated exactly like every existing admin capability — not one assistant with broad standing access.
- **Automatic STR submission, automatic AML/fraud case resolution, or any automatic freeze/restriction beyond what `enforceRules()` already does deterministically.** These require human sign-off today by design. AI should draft and assist for regulatory-facing actions — never execute them.

---

*This document is the deliverable for the audit-first step, produced per explicit instruction not to implement anything until reviewed. Nothing in Sections D or E is authorized to be built from this document alone — it is the starting point for that decision, not the decision itself.*
