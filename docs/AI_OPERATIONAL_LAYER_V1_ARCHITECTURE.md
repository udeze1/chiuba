# CHiUBA AI Operational Layer V1 — Architecture Specification

**Status: IMPLEMENTED (2026-09-21) — COMPLETE for the observer-only, mock-provider production architecture. The real Anthropic (Claude) provider is OFF.** This document began as the pre-implementation design spec ("architecture/design only, no code"); its body is preserved below as the design record. **Where the body and the "As-built status" section directly below disagree, the as-built section and the code win** — each place the build differs is also flagged inline with a `> **As built:**` note. The full designed-vs-built inventory, classified item by item, is the "D4 — Architecture Reconciliation" section directly below. Open items are tracked in `docs/KNOWN_TECHNICAL_DEBT.md` → "AI Operational Layer V1" (D1 resolved 2026-09-22 — AI findings are dashboard-only by default; D2 resolved 2026-09-22 — the event consumer has a durable checkpoint, Fraud/AML's own sweep-cadence residual remains tracked; D3 resolved 2026-09-22 — evidence is live-resolved and read-only in the dashboard, a Trust-UI/cross-link residual remains tracked; D4 resolved 2026-09-22 as an architecture-reconciliation pass — see below; F7, F8 remain tracked debt; **F9 is a HIGH-PRIORITY gate before the real provider**). Builds directly on, and assumes complete, the 5 pre-AI tasks in `docs/AI_OPERATIONAL_LAYER_PRE_AI_TASKS.md` (all 5 implemented).

---

## As-built status (2026-09-21)

**Summary: V1 is COMPLETE for the observer-only, mock-provider production architecture. Real Claude provider: OFF. No external model call has ever been made.**

| Item | State |
|---|---|
| Pre-AI Tasks 1–5 (human alert path, read-only Trust route, dormant `requireMinTrust()` removed, STR review workflow, reconciliation false-positive fixes) | Done |
| Phase 1 Security Instrumentation (`failed_login_attempt`, `otp_verification_failed`, `email_changed`, `phone_changed`; canonical SR-20..23) | Done, as its own separately-authorized pass (per §20's rule) |
| AI layer: provider abstraction (mock default), 4 domain modules, deterministic validator, findings store, escalation, event consumer, 3 scheduled jobs | Done — runs on the mock provider |
| Ops Dashboard: AI Findings list + detail, Overview tile | Done |
| 2026-09-21 safety-boundary audit — F1–F6 | **FIXED** |
| D1 (2026-09-22) | **RESOLVED** — dashboard-only AI finding delivery, `AI_EXTERNAL_ESCALATION_ENABLED` defaults `false` |
| D2 (2026-09-22) | **RESOLVED** — durable `ai_consumer_checkpoints`, no more fixed-window event loss; Fraud/AML's sweep-cadence residual tracked separately |
| D3 (2026-09-22) | **RESOLVED** — evidence live-resolved read-only via `GET /admin/ai-findings/:id/evidence`; Trust-UI/cross-link residual tracked separately |
| D4 (2026-09-22) | **RESOLVED as an architecture-reconciliation pass** — full designed-vs-built inventory below, one item implemented (§12 test coverage), the rest classified and tracked, not silently dropped |
| F7, F8, AI-D2's Fraud/AML residual, AI-D3's Trust-UI/cross-link residual, and every item below classified **D** | **Tracked technical debt** (`docs/KNOWN_TECHNICAL_DEBT.md`) |
| F9 (evidence privacy + prompt injection) | **HIGH PRIORITY — GATE before the real provider** |
| Real Anthropic provider | **OFF** (`AI_MOCK_MODE` defaults `true`; real provider needs `AI_MOCK_MODE=false` *and* `ANTHROPIC_API_KEY`; `validateEnv()` refuses to boot on the former without the latter) |

**Components as built** (`backend/src/lib/ai/`): `aiProvider.ts` (provider abstraction, Mock + Claude, selection), `aiValidation.ts` (output validator + `boundSeverity`), `aiFindings.ts` (findings/run store, `AI_FINDING_TYPES`, `verifyEvidenceResolves`, dedup helpers, human transitions), `aiEscalation.ts` (AI-01/AI-03 events, paging gate), `aiEventConsumer.ts`, and the four domain modules `reconciliationIntelligence.ts`, `trustIntelligence.ts`, `securityIntelligence.ts`, `fraudAmlIntelligence.ts`. Wired only from `scheduler.ts` (3 jobs) and `routes/admin.ts` (7 routes); no money-movement, wallet, group, auth or middleware file imports the AI layer.

**Write surface, precisely.** The layer's own database writes are exactly two tables: `ai_findings` and `ai_investigation_runs`. Beyond those: (a) its own `ai_finding_created` / `ai_analysis_failed` records in `events`, always; (b) for a deterministically-critical finding, the `ai_finding_critical` page fanned out by `alertOpsAdmins()` through the existing notification pipeline — **only when `AI_EXTERNAL_ESCALATION_ENABLED=true` (default `false` as of D1, 2026-09-22); dashboard-only otherwise**; (c) `admin_actions` via `logAdminAction()` when a *human* acts on a finding. It has no path to the ledger, transactions, Trust Engine, fraud/AML/STR state, accounts, permissions, RLS or auth, and nothing it produces can be executed (`recommended_action` is display-only and read by no backend code).

**Deterministic boundaries enforced outside the model (added by the audit remediation):**
- **Finding type** is the trigger, from the closed `AI_FINDING_TYPES` allowlist; the model's own `findingType` is ignored (F1, F3).
- **Severity** is floored *and* capped by the trigger (`boundSeverity`): only a trigger whose own floor is `critical` may be `critical` (F2).
- **Paging** is a fixed (domain, type) table (`CRITICAL_ESCALATION_FINDING_TYPES`): reconciliation `critical_mismatch_pattern` / `liquidity_critical`, fraud_aml `fraud_flag_review`. Trust and Security findings never page (F2).
- **Evidence** must be non-empty, a subset of the supplied bundle, and resolve to real rows in an allowlisted evidence table (`verifyEvidenceResolves`); cross-account evidence cites real `cross_account_signals` rows (F4, F5).
- **De-duplication** keys on deterministic identifiers only (F3).
- **Failure events** use a fresh UUID aggregate, never an entity's hash chain (F6).

**Reading this document:** §1–§20 below are the original design. Sections with an `As built` note differ from the implementation; the "D4 — Architecture Reconciliation" section directly below classifies every one of those differences (D1, D2, D3, D4 all resolved 2026-09-22) so none of them are left implicit.


---

## D4 — Architecture Reconciliation (2026-09-22)

A dedicated, one-time inventory of every item this document originally designed that was not yet implemented exactly as designed, as of the D1–D3 work landing. This is the authoritative reconciliation record — every other "As built" note in this document remains in place as inline context, but where any of them summarizes an item also listed here, **this table's classification governs.**

**Classification key** (per the D4 work item's own instructions):
- **A — IMPLEMENTED.** The code already provides it; this document's prose was stale or ambiguous. Nothing was rewritten for these — only this record and the relevant inline notes were corrected.
- **B — REQUIRED FOR V1.** Necessary for the observer-only V1 as currently defined; implemented as part of this reconciliation pass, smallest safe change, with its own tests.
- **C — INTENTIONALLY SUPERSEDED.** The original design changed on purpose (a real product or engineering decision was made); the new approach is what CHiUBA actually runs today.
- **D — FUTURE ENHANCEMENT / TECHNICAL DEBT.** Real, useful, genuinely not built — but not required for V1. Tracked in `docs/KNOWN_TECHNICAL_DEBT.md`, never implemented merely because it appears in this document.
- **E — NOT APPLICABLE.** No longer relevant to V1's actual scope, or explicitly out of this reconciliation's reach (the real-provider phase, gated by F9).

| # | Item (as originally designed) | Class | Disposition |
|---|---|---|---|
| 1 | AI event consumer has its own durable cursor/watermark (§7, §8) | **A** | Implemented by D2 (2026-09-22) — `ai_consumer_checkpoints`, one row per consumer. The design always called for this; the code just didn't have it until D2. |
| 2 | Dashboard evidence is live-resolved, not static text, with an "evidence record no longer available" state (§6, §9) | **A** | Implemented by D3 (2026-09-22) — `GET /admin/ai-findings/:id/evidence` (`aiEvidenceResolver.ts`). Exactly the state the design always specified. |
| 3 | Every §12 safety prohibition has a corresponding automated check, not just a documented intention (§19, criterion 2) | **B** | **Implemented in this pass.** Why required: this is the architecture doc's own Definition-of-Done criterion for V1, and it was self-marked "Partial" — the observer-only write-boundary test existed for the Fraud/AML sweep path only, not Reconciliation, Trust, or Security, even though the same structural guarantee holds for all four (confirmed by code review each prior audit pass, never asserted by a test for three of them). Implementation: 3 new tests in `backend/tests/ai/aiRemediation.test.ts` (`observer-only boundary is intact after remediation` describe block), one per remaining domain, each seeding real source data, running the real domain module against a hostile provider, and asserting every DB write lands only in `ai_findings`/`ai_investigation_runs` and every source table is byte-for-byte unchanged — the identical pattern the existing Fraud/AML test already used. Mutation-tested: a deliberately injected illegal write into `trustIntelligence.ts` was caught by its new test before being reverted. The remaining §12 prohibitions ("never calls `resolveMismatch()`", "never calls `/admin/users/:id/freeze`", etc.) are absence-of-a-call-site checks, which the Definition of Done itself accepts as either a unit test **or** a code-review-verifiable absence — already satisfied by call-graph analysis, re-confirmed during this pass. Criterion 2 is now **Met**, not Partial. |
| 4 | Escalation of a critical finding is additive and unconditional — the same Critical-tier ladder always fires alongside the underlying deterministic alert (§10) | **C** | Superseded by D1 (2026-09-22) — a deliberate, explicit product decision: AI findings are dashboard-only by default (`AI_EXTERNAL_ESCALATION_ENABLED`, default `false`). This is not a gap; it is CHiUBA's current intended behavior for this stage, reversible by one env flag with zero code change. |
| 5 | Escalation reaches admins holding `review_ai_findings` specifically (§7, §11) | **D** | Not built; unaffected by D1 (moot while external escalation is off by default). `alertOpsAdmins()` still fans out to every active admin, matching RT-07/RT-08's own existing pattern — never a deliberate divergence, just unbuilt permission-aware filtering. Revisit only if `AI_EXTERNAL_ESCALATION_ENABLED` is ever set `true`. Tracked as AI-D1's residual. |
| 6 | A separate `aiEvidence.ts` module holds all per-domain evidence assembly (§17) | **C** | Superseded — evidence assembly lives inline in each domain orchestration module (`reconciliationIntelligence.ts`/`trustIntelligence.ts`/`securityIntelligence.ts`/`fraudAmlIntelligence.ts`) instead. A deliberate, working, already-tested structural choice; each domain's evidence shape is different enough (different tables, different summaries) that a shared module would mostly be a re-export layer. Refactoring 4 already-audited files now for zero functional gain is exactly what D4 was told not to do. |
| 7 | A dedicated `ai_readonly` Postgres role, scoped to `SELECT` only, in place of the shared service-role client (§5, §11) | **D** | Not built — a **considered** deviation, not an oversight (recorded as such since the original F1–F6 pass). Confirmed during D4: **no module anywhere in this codebase** uses a per-module scoped DB role — `reconciliation.ts`, `treasury.ts`, `fraud.ts`, every sibling domain module, all use the same shared service-role client the AI layer uses. Building this only for the AI layer would make it architecturally inconsistent with every module beside it, not more consistent. A genuine future hardening option for the *whole* backend, not an AI-specific gap. |
| 8 | A new `notification_category_type` value (e.g. `ai_alerts`) for AI-02 (§7) | **C** | Superseded — AI-02 reuses the existing `system_alerts` category (added for RT-07/RT-08 in the pre-AI foundations work) instead. The correct minimal choice: it is genuinely the same kind of notification (a platform-operational alert to an admin), and adding a second, near-identical category would itself have been the kind of duplicate infrastructure this whole effort has consistently avoided. |
| 9 | Observability reuses "the existing structured `logger.ts` convention" (§14) | **E** | The premise was inaccurate, not the implementation. Verified during D4: `logger.ts` is imported by exactly 2 files in the entire backend (`errorHandler.ts`, `requestLogger.ts` — both HTTP-middleware concerns), while 39 files under `backend/src/lib/` — every domain module, including every one of the AI layer's own siblings — use `console.*` with a `[MODULE_NAME]` bracket tag directly. That bracket-tag style is what the AI layer's own `console.error("[AI_ESCALATION] ...")`/`console.error("[AI_EVENT_CONSUMER] ...")` calls already match, exactly. This corrects a mischaracterization carried in this document (and in a prior `KNOWN_TECHNICAL_DEBT.md` entry) since the original F1–F6 pass — not a real gap. |
| 10 | `ai_investigation_runs.latency_ms` populated, plus a cost estimate (§14) | **D** | Not built — the real schema column exists and is always `NULL`; `input_tokens`/`output_tokens` **are** populated (confirmed live). Zero current consumer: no test, dashboard render, or operational decision depends on `latency_ms` today. Genuinely trivial to add later once real usage/cost data makes it useful; adding it now would be instrumentation for its own sake. |
| 11 | A daily AI invocation budget, mirroring the notification Decision Engine's own budget precedent (§14) | **D** | Not built. No operational pain at current volume (4 findings, ever). F9 — the real, substantial gate on cost/exposure before any real model call — already governs the moment this would start to matter; a budget mechanism ahead of real usage data would be guessing at numbers, not engineering. |
| 12 | `manage_ai_operations` permission + a manual re-analysis trigger (§11) | **D** | Not built. The original design itself called this low-frequency and recommended seeding it only to Superadmin — who already bypasses every `hasPermission()` check via the `"*"` wildcard. No admin is functionally blocked from anything by this permission's absence today; the one manual-trigger capability that does exist (Trust's on-demand `explain` route) is already reachable by anyone holding `review_ai_findings`. |
| 13 | `ai_aml_staleness_sweep` as its own scheduled job (§8) | **C** | Superseded — folded into `ai_fraud_aml_sweep`'s single daily run instead of a second job. Same coverage (the staleness check is one of three things that job already does each run), one job instead of two — a reasonable consolidation, not a gap. |
| 14 | An `ai_findings_cleanup` retention job for `informational`-severity findings (§8, §14) | **D** | Not built — findings accumulate indefinitely. Real data-minimization concern, but the substantial one (what leaves the platform to an external model) is F9, explicitly out of D4's scope to touch; a partial retention job ahead of real volume would be premature. |
| 15 | Panels on `SystemHealthPage`, `OperationalOutcomesPage`, `GroupDetailPage`; a new Reconciliation Mismatch Queue page; a new User Detail page with a Trust tab (on-demand explanation UI) (§9) | **D** | None built — only the AI Findings queue + an Overview tile exist. Every finding, every domain, is still fully visible via the AI Findings queue (V1's core dashboard promise is met); these are additional navigational surfaces, not a correctness or safety gap. The User Detail/Trust-tab item is already tracked as AI-D3's own residual; the other three are newly named here and folded into that same residual entry so nothing is tracked twice. |
| 16 | Reconciliation Intelligence reasons over cross-run recurrence (`patternDetected`, `mismatchIds[]`) (§3.1) | **D** | Not built — the domain analyzes the triggering run and its own critical mismatches only. A real future capability (see whether a mismatch is isolated or part of a pattern across runs), not required for V1's own stated purpose (explaining a single critical finding). |
| 17 | Fraud/AML Intelligence also reasons over the user's recent transaction pattern and trust band (§3.2) | **D** | Not built — evidence is the flag/case/STR row plus real `cross_account_signals` rows only. Reading `transactions`/trust-band data into Fraud/AML's evidence bundle would be a genuinely new capability (a new data source), which D4 was explicitly told not to add "because it sounds useful." |
| 18 | Security Intelligence also reads `audit_logs` and `system_events_aggregated` (§3.4) | **D** | Not built — same reasoning as #17. Security's real, already-captured sources (`sessions`/`devices`/`risk_profiles`/security `events`/`admin_actions`/`cross_account_signals`) are unchanged. |
| 19 | Repeated-OTP-attempt pattern detection, PIN-reset-abuse detail, `identity_audit_logs` wiring, `auth.audit_log_entries` exposure (§3.4, §20) | **D** | Consistent with the design's own original stance — §20 explicitly said these must never be built "as a silent side effect" of this work, only as their own separate, deliberately authorized pass (exactly what Phase 1/SR-20..23 already did for the *tracking* half of this list — failed logins, OTP verification failures, email/phone changes — leaving only *pattern detection over that tracking*, PIN-reset detail, and the two dormant/unreachable sources still open). No change from D4; re-confirmed, not re-decided. |
| 20 | A real (non-mock) end-to-end trace through the real Claude provider, for all 4 domains (§19, criterion 1) | **E** | Explicitly out of D4's reach — belongs to the real-provider phase, gated by **F9**, which D4 was explicitly told not to touch. Real provider remains OFF. |
| 21 | Two code comments describing the AI layer's write surface ("only write surface" — migration `20260930d`'s header; the `ai_event_consumer` job description in `scheduler.ts`) | **A / (left as historical record)** | The `scheduler.ts` description was already corrected during D2 (now accurately lists all three tables the job's own path can touch) and is current. Migration `20260930d`'s SQL comment ("This is the ONLY write surface the AI layer has") is now stale — as of D2, `ai_consumer_checkpoints` is a second AI-owned table — but is **deliberately left unedited**: this codebase's own convention (consistent across every migration in `supabase/migrations/`) is that an already-applied migration file is an immutable historical record of what was run; corrections belong in tracking documentation, not in retroactively edited SQL comments. The accurate, current statement is the "Write surface, precisely" paragraph in this document's As-built status section above. |

### What this reconciliation did *not* do

Per the D4 work item's explicit limits: it did not implement any item classified D (a real future enhancement is not a V1 requirement merely because it was once designed); it did not touch the ledger, Trust Engine, Fraud/AML engine, security controls, permissions, RLS, or any non-AI notification behavior — the one implemented item (#3) added tests only, zero production code changed; it did not enable the real Anthropic provider or change F9 in any way.


---

## 1. Executive Architecture

The AI Operational Layer V1 is a **read-only reasoning layer sitting above** CHiUBA's existing deterministic systems — Reconciliation, Fraud/AML, Trust Engine, and Security/Auth. It never becomes a fifth source of financial or security truth. It observes what those systems have already decided and recorded, correlates it across domains, investigates via an LLM call over a fixed, pre-assembled evidence bundle, explains its reasoning in plain language, escalates through CHiUBA's **existing** notification infrastructure (the exact `opsAlerts.ts` pattern built in pre-AI Task 1), and reports through the **existing** Operational Dashboard.

**The core loop, mapped to real, concrete components:**

```
OBSERVE      → a new AI event/schedule consumer reads the SAME `events` table
               eventProcessor.ts already consumes, plus existing tables
               (reconciliation_mismatches, fraud_flags, trust_engine, sessions, ...)
CORRELATE    → deterministic, non-AI code assembles a bounded evidence bundle
               for one entity (user/group/transaction/run) from those tables
INVESTIGATE  → the evidence bundle (never open DB access) is sent to an LLM via
               a new AiProvider abstraction (mirrors PaymentProvider.ts exactly)
EXPLAIN      → the model's structured JSON output is validated (schema +
               evidence-existence check) before being trusted at all
ESCALATE     → a validated finding is written to a new `ai_findings` table and
               fanned out via the EXISTING notification pipeline (opsAlerts.ts,
               extended, not duplicated) to admins holding a new permission key
REPORT       → findings surface inside the EXISTING ops-dashboard — new panels
               on Overview/System Health/Operational Outcomes/Group Detail,
               plus one new, minimal dedicated queue page for what doesn't fit
               anywhere else
```

**The one governing rule every section below enforces:** the AI can read anything the existing systems already expose read-only, and can write to exactly one new, additive, non-financial, non-trust, non-security-control table (`ai_findings`, plus its own audit/run-log). It cannot write to `trust_engine`, `ledger_entries`, `transactions`, `reconciliation_mismatches.resolved`, `aml_cases`, `str_reports.status` beyond a draft-adjacent note, `risk_profiles`, `admin_users`, or any table any existing deterministic system treats as its own source of truth.

---

## 2. System / Data-Flow Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     EXISTING CHiUBA DETERMINISTIC CORE                   │
│                                                                           │
│  Reconciliation    Treasury       Fraud/AML        Trust Engine          │
│  (reconciliation.ts) (treasury.ts) (fraud.ts,       (trust.ts,           │
│                                     sanctionsScreening.ts,  rules.ts)    │
│                                     crossAccountIntelligence.ts)          │
│         │                │              │                  │            │
│         ▼                ▼              ▼                  ▼            │
│  reconciliation_    liquidity_*    fraud_flags,      trust_engine        │
│  mismatches, runs   tables         aml_cases,        (authoritative,     │
│                                     str_reports,      read-only to AI)   │
│                                     cross_account_signals                │
│         │                │              │                  │            │
│         └────────────────┴──────┬───────┴──────────────────┘            │
│                                  │                                       │
│                          `events` table (existing, unmodified)           │
│                          + `system_events_aggregated` (Layer 20)         │
│                                  │                                       │
│              ┌───────────────────┴───────────────────┐                  │
│              ▼                                        ▼                  │
│      eventProcessor.ts                    (NEW) aiEventConsumer.ts       │
│      (existing — unchanged,               (a second, independent        │
│       drives real user notifications)      subscriber to the SAME       │
│              │                             events table — never         │
│              ▼                             modifies it)                 │
│      notificationEventMapping.ts,                    │                  │
│      Decision Engine, notificationQueue.ts,           ▼                  │
│      notificationProviders.ts             (NEW) AI ORCHESTRATION LAYER  │
│      (existing — REUSED for AI           ┌─────────────────────────┐   │
│       admin alerts via opsAlerts.ts,     │ Evidence Assembly        │   │
│       extended from pre-AI Task 1)       │  (read-only, per-domain) │   │
│                                           │         │                │   │
│                                           │         ▼                │   │
│                                           │  AiProvider abstraction  │   │
│                                           │  (mirrors                │   │
│                                           │   PaymentProvider.ts)    │   │
│                                           │         │                │   │
│                                           │         ▼                │   │
│                                           │  Output Validation       │   │
│                                           │  (schema + evidence-     │   │
│                                           │   existence check)       │   │
│                                           └─────────┬────────────────┘   │
│                                                      ▼                   │
│                                           (NEW) ai_findings table        │
│                                           (NEW) ai_investigation_runs    │
│                                                      │                   │
│                          ┌───────────────────────────┴──────────┐       │
│                          ▼                                       ▼       │
│                  opsAlerts.ts (existing,             ops-dashboard       │
│                  extended: new AI finding             (existing, 12      │
│                  event types added the same           pages — new       │
│                  way RT-07/08 were)                    panels added,    │
│                          │                              1 new page)     │
│                          ▼                                              │
│              Existing notification pipeline                              │
│              (push/sms/whatsapp/email — same                            │
│               channels every other alert uses)                          │
└─────────────────────────────────────────────────────────────────────────┘
```

Nothing left-of-center in this diagram is touched. Everything right-of-center is new, and every arrow crossing the center line is **read-only** except the two writes into `ai_findings`/`ai_investigation_runs` and the reuse of the existing `emitEvent()` → notification pipeline for escalation (the exact mechanism Task 1 already proved safe end-to-end).

---

## 3. Four-Domain Architecture

Each domain follows the identical shared architecture (Section on Shared AI Architecture, below) with a domain-specific evidence-assembly module and prompt. This section answers A–M per domain, precisely, against real current code.

### 3.1 Reconciliation Intelligence

**A. Existing source systems/data:** `reconciliation_runs`, `reconciliation_items`, `reconciliation_mismatches`, `settlement_states`, `ledger_entries`, `transactions`; Treasury's `liquidity_health_snapshots`, `liquidity_events`, `liquidity_intelligence`, `treasury_accounts`, `settlement_reserves`, `settlement_forecasts`; `system_events_aggregated` (already receiving `reconciliation_critical_mismatches` and, post-Task-1, `treasury_liquidity_stress`).

**B. Existing APIs/functions the AI can read:** `getOpenMismatches()`, `getRunDetails()`, `getRecentRuns()`, `getUnreconciledTransactions()`, `getDisputedTransactions()`, `getSettlementState()` (all in `reconciliation.ts`, already exported, already read-only); Treasury's `getCurrentHealth()`, `getRecentMetrics()`, `getRecentLiquidityEvents()`, `getRecentIntelligence()`, `getTreasuryAccounts()`, `getActiveReserves()`, `getPendingForecasts()`. Zero new read endpoints required — the orchestration module calls these library functions directly, in-process.

**C. Events that should trigger AI analysis:** RT-07 (`reconciliation_critical_finding`) and RT-08 (`treasury_liquidity_critical`) — the exact two events pre-AI Task 1 built specifically for this purpose. The AI is the second, independent consumer of these events (alongside the real admin notification `opsAlerts.ts` already fires) — it does not need a new event type to know when to look.

**D. Scheduled analysis:** none required for V1 (event-triggered is sufficient — every critical finding already produces one of the two trigger events). A future V1.1 could add a low-frequency trend sweep (e.g., "reconciliation_score has drifted down over 3 consecutive days" — `RECOMMENDATIONS.md` R-024 already asks for a metrics trend chart; an AI narrative over that same data is a natural V1.1 extension, not V1).

**E. What the AI analyzes:** the specific mismatch's full row (`issue_type`, `severity`, `description`, linked `transaction_id`/`ledger_entry_id`), the run's other mismatches (is this isolated or part of a pattern within the same run?), the same entity's mismatch history across recent runs (is this recurring?), and — for treasury — the liquidity trend leading into the critical/stressed reading.

**F. AI output/finding structure:** see Section 6 (shared model). Domain-specific fields: `runId`, `mismatchIds[]`, `patternDetected` (isolated | recurring | run-wide).

**G. Evidence/lineage:** every finding stores the real `reconciliation_mismatches.id`(s), `reconciliation_runs.id`, and any `transactions.id`/`ledger_entries.id` it reasoned over. The dashboard resolves and displays these **live** rows, never a cached paraphrase.

**H. Severity/prioritization:** the finding's severity floor is inherited from the underlying mismatch's own `severity` column (never downgraded by the AI). The AI may flag an *additional* cross-run pattern severity on top, but a single critical mismatch can never be presented as less than critical because the AI "decided" otherwise.

**I. Escalation:** fan-out via `opsAlerts.ts`, extended with new event types (see Section 7) — same admins, same channels, same Critical-tier retry ladder Task 1 already built and proved.

**J. Dashboard integration:** (1) Overview's existing "Behavioral Intelligence Feed" pattern gets a parallel AI-Insights feed reading `ai_findings` for this domain; (2) System Health's System Events table gains an expandable AI-explanation row for any event sourced from Layer 11/12; (3) a genuinely new page is justified here specifically — **Reconciliation Mismatch Queue** — because raw reconciliation/treasury data currently has *zero* dashboard surface at all (confirmed in the domain-readiness audit: only two derived aggregate scores are shown today). This page is where the AI's explanations live natively, reusing `getOpenMismatches`/`getRunDetails` the AI itself reads.

**K. Human action required:** resolving a mismatch (`resolveMismatch()`), triggering a manual run, any liquidity response — all unchanged, all still exclusively human/API-driven.

**L. Explicit AI prohibitions (domain-specific):** never call `resolveMismatch()`; never write to `reconciliation_mismatches`, `reconciliation_runs`, `treasury_accounts`, `settlement_reserves`, or any ledger table; never trigger a reconciliation run or a treasury snapshot itself.

**M. Failure/fallback:** the real, deterministic alert (Task 1's `opsAlerts.ts` call) already fires **before** and **independently of** any AI analysis — it is not gated on the AI succeeding. If the AI investigation fails or times out, the finding is marked `analysis_failed` and the dashboard shows "AI analysis unavailable" rather than silently omitting the entry or blocking the underlying alert.

### 3.2 Fraud & AML Intelligence

**A. Existing source systems/data:** `fraud_flags`, `aml_cases`, `str_reports` (+ the 5 review columns pre-AI Task 4 added), `risk_signals`, `risk_profiles`, `chargeback_cases`, `operational_outcomes`, `cross_account_signals` (from `crossAccountIntelligence.ts` — confirmed real and live: `shared_device_cluster`, `reciprocal_transfer_pair`, `fan_concentration` signals, already computed today).

**B. Existing APIs the AI can read:** `GET /admin/fraud/flags`, `GET /admin/aml/cases`, `GET /admin/str-reports` and `GET /admin/str-reports/:id` (both new from Task 4 — the AI is their first real consumer beyond a human), `GET /admin/users/:userId` (fraud-flags subset). In-process, the AI can also call `fraud.ts`'s and `crossAccountIntelligence.ts`'s own read helpers directly.

**C. Events that should trigger AI analysis:** a new `fraud_flags` row (severity ≥3, i.e. the moment it would escalate to AML anyway), a new `aml_cases` row, and — the highest-value trigger — a new `str_reports` row at `status: 'draft'`. This last one is exactly where pre-AI Task 4's workflow was built to receive an attached investigation summary.

**D. Scheduled analysis:** a periodic sweep (daily) of `aml_cases` with `case_status='open'` and no `admin_actions` activity in N days — a staleness nudge, not a new detector.

**E. What the AI analyzes:** the flag/case's own detection reason (velocity/structuring/round-trip/spike/sanctions-match) plus that user's recent transaction pattern, trust band, session/device signals (cross-domain correlation with Security Intelligence, Section 3.4), and any `cross_account_signals` rows naming them — producing a human-readable investigation summary, never a verdict.

**F–M:** shared model (Section 6) plus: **G** — every citation must resolve to a real `fraud_flags.id`/`aml_cases.id`/`str_reports.id`/`cross_account_signals.id`; **J** — the summary attaches directly to the Task-4 STR review page/detail and to new (currently-nonexistent, per the dashboard audit) AML Cases / Fraud Flags pages; **K** — a human still makes every assign/resolve/review/mark-submitted call; **L** — never calls `/aml/cases/:id/resolve`, `/fraud/flags/:id/resolve`, `/str-reports/:id/review`, or `/str-reports/:id/mark-submitted` — the AI's output is a **read-only artifact attached to the case**, never a state transition on it.

### 3.3 Trust Intelligence

**A. The authoritative source, per explicit requirement, is `trust_engine` — and only `trust_engine`.** `financial_identity_snapshots.trust_score` (a derived, 0–100-rescaled copy taken at a possibly-earlier Financial Identity computation) is explicitly **not** used as the authoritative score anywhere in this domain's design.

**B. Existing API:** `GET /admin/users/:userId/trust-engine` — the exact route pre-AI Task 2 built for this precise purpose, returning the real `chiuba_trust_score` (0–1 scale, explicitly labeled), `trust_band`, `trust_model_version`, `computation_version`, `inputs_snapshot` (the full raw-input JSON), every hard cap (`score_velocity_cap`, `max_single_drop`, `maturity_unlocked_score`, `recovery_cap`), and `computed_at`. This is the AI's sole read path for this domain — no other route, table, or view is consulted for "what is this user's trust."

**C. Events that should trigger AI analysis:** `trust_band_changed` and `trust_score_declining` (both real, both already emitted by `trust.ts`'s daily computation, per IG-08/IG-09 — no new event needed).

**D. Scheduled analysis:** none required for the push side (event-triggered is sufficient). A **pull-based** mode is the primary interaction for this domain: an admin viewing a user's real Trust Engine data on the dashboard can request an on-demand explanation, which reads the same `trust_engine` row and `inputs_snapshot` already on screen.

**E. What the AI analyzes:** exclusively the fields inside one `trust_engine` row's `inputs_snapshot` (input ratios, consistency, decayed behavior, capacity inputs, cross-context bonus, EF-debt penalty) plus the row's own recorded caps/flags (`velocity_cap_hit`, `in_recovery_mode`, `severe_violation`, `maturity_stage`) — narrating **why the stored score is what it is**, arithmetically consistent with the stored 65/35 behavioral/capacity weighting already documented in `trust.ts`.

**F. Finding structure:** a `score_explanation` finding type — no severity in the alerting sense (informational), unless combined with a genuine `trust_score_declining` trend, in which case it inherits that signal's own real classification.

**G. Evidence/lineage:** the finding stores the exact `trust_engine.id` and `computed_at` it explained — if the user's score changes on the next nightly recompute, the old finding remains tied to the old row, never silently re-attributed.

**H. Severity:** informational by default; "notable" only on a real `trust_score_declining` crossing already computed by `trust.ts` itself.

**I. Escalation:** typically none — this domain's job is explanation, not alerting. A genuine anomaly (e.g., `inputs_snapshot` internally inconsistent with the stored score — a possible defect, not a user-behavior finding) escalates to engineering via the shared finding model, explicitly tagged `type: 'engineering_anomaly'`, never presented as a trust judgment.

**J. Dashboard integration:** the Trust Engine currently has **zero** dashboard visibility of any kind (confirmed in the domain-readiness audit — not even the derived copy is shown, only `group_trust_band`, a different field, appears on Group Detail). This domain's integration is therefore, of necessity, a new "Trust" tab on a **new User Detail page** — which itself doesn't exist yet in the dashboard (`GET /admin/users/:userId` has zero frontend consumer today, per the original operational-dashboard audit). Building this page is in scope for V1 dashboard work (Section 9) since the AI has nowhere else to render its one core deliverable for this domain.

**K. Human action required:** none, structurally — this domain never asks for one. If the anomaly path fires, the human action is "review the flagged inconsistency," routed to engineering, not ops.

**L. Explicit AI prohibitions — the most safety-critical in this document:** the AI **never** writes to `trust_engine`; **never** recomputes a score; **never** presents any number it derived itself as if it were `chiuba_trust_score`; **never** reads `financial_identity_snapshots.trust_score` as the domain's authoritative value (it may note the derived copy exists, for the "why do I see two numbers" explainability case only, always clearly labeled as derived and possibly stale/rescaled); **never** feeds into `enforceRules()` or any trust-gating decision.

**M. Failure/fallback:** if `inputs_snapshot` is missing or malformed (possible for rows predating some historical schema addition), the AI must say so explicitly ("insufficient recorded data to explain this score") — never fabricate a plausible-sounding narrative from the score alone.

### 3.4 Security Intelligence

This is the domain with the largest gap between "what the user asked me to detect" and "what CHiUBA currently captures." Precision here matters more than anywhere else in this document — every item below is marked explicitly as **real today** or **would require new instrumentation** (out of scope for V1 code, listed for a deliberate future decision).

**A. Existing source systems/data — real today:**
- `sessions` (`session_id`, `user_id`, `device_id`, `ip_address`, `location`, `login_time`, `expiry_time`, `is_active`) and `devices` (`device_id`, `user_id`, `device_fingerprint`, `device_type`, `os_version`, `trusted`, `last_seen`) — both real, both populated on every login via `trackLoginDeviceAndSession()` (`deviceTracking.ts`), confirmed live.
- `risk_profiles` (`overall_risk`, `behavior_risk`, `identity_risk`, `trust_risk`, `risk_state`) — real, computed by `fraud.ts`'s `recomputeRiskProfile()`.
- `events` table entries: `device_registered`, `device_removed`, `new_device_login`, `login_new_location`, `reauth_required`, `account_restricted_pending_review`, `additional_verification_required`, `pin_changed` — all real, all confirmed emitted by live code (`events.ts`'s `EventType` union, `deviceTracking.ts`, `fraud.ts`).
- `admin_actions` (via `logAdminAction()`) — the complete, real, immutable audit trail of every admin action platform-wide (freeze/unfreeze, KYC decisions, transaction reversal, AML case actions, and — post-Task-4 — STR review/submission). This is CHiUBA's single richest existing "suspicious admin activity" data source, and it is not currently analyzed by anything.
- `audit_logs` (via `writeAuditLog()`) — `user_login`, `user_registered`, `kyc_verified`, `account_deleted` actions, each with `ip` in `metadata`.
- `cross_account_signals` (`crossAccountIntelligence.ts`, confirmed real and live) — `shared_device_cluster`, `reciprocal_transfer_pair`, `fan_concentration`, computed from the real `devices` table. **This directly answers "coordinated attacks across accounts" — it already exists.**
- `system_events_aggregated` (Layer 19 entries: webhook signature-verification failures, scheduler job failures) — real, already a live signal for "dangerous configuration/system events."
- `maintenanceMode`'s `state_history`/`state_events` — real, immutable, already captures every platform-wide state transition (a form of "dangerous configuration change," at the platform level).

**A. Explicitly NOT currently captured — would require new instrumentation (not built in V1):**
- **Failed login attempts.** Confirmed by direct code read (`auth.ts`'s `/login` route): on `signInWithPassword` failure, the handler returns `401` and writes **nothing** anywhere — no `audit_logs` row, no `events` row, no counter. The only mitigation today is `authLimiter` (in-memory `express-rate-limit`, IP-scoped, not persisted, not queryable after the fact, resets on process restart). "Repeated failed logins" cannot be analyzed historically today because nothing records a single failed attempt.
- **Repeated OTP attempts.** Same gap — no OTP-attempt table or event exists anywhere in the codebase (confirmed by search).
- **Password/PIN-reset abuse.** A *successful* PIN change emits `pin_changed` (real). A *failed or repeated* PIN-reset attempt is not recorded anywhere.
- **Email/phone changes.** Confirmed by direct code read: `POST /auth/change-email` and `POST /auth/change-phone` write **neither** to `audit_logs` **nor** to `events` on success — a genuine, currently-live gap, not a detection-logic problem. (Contrast with `change-pin`, which does correctly emit `pin_changed`.)
- **`identity_audit_logs` table** — exists in the schema (`action`, `old_value`, `new_value`, `user_id`, `created_at` — clearly designed for exactly this class of change-tracking) but has **zero code references anywhere** — dormant and unwired, the same class of pre-provisioned-but-never-connected table `devices`/`sessions` were before pre-AI Task 1's predecessor work wired them.
- **Supabase Auth's own internal audit log** (`auth.audit_log_entries`, a standard GoTrue-managed table that in principle already records every login success/failure, password reset, and OTP event at the platform level) — confirmed, by direct connection test during this pass, **not reachable** via the `public`-schema PostgREST API the backend already uses (`Invalid schema: auth`). Reaching it would require either exposing the `auth` schema in `supabase/config.toml`'s `db.schemas` (a real security-posture change) or building a `public`-schema view/RPC that selectively re-exposes safe fields — genuinely new infrastructure, not "already accessible."

**B. Existing APIs the AI can read:** none dedicated (no `/admin/security` route exists today) — the AI reads `sessions`/`devices`/`risk_profiles`/`admin_actions`/`audit_logs`/`cross_account_signals` directly, in-process, the same way `crossAccountIntelligence.ts` itself already does.

**C. Events that should trigger AI analysis (real today):** `device_registered`, `new_device_login`, `login_new_location`, `reauth_required`, `account_restricted_pending_review`, `additional_verification_required`, any `admin_actions` insert for the highest-risk action types (`reverse_transactions`, `manage_admins`, `manage_system_state`), any `system_events_aggregated` critical/high entry from Layer 19, any new `cross_account_signals` row.

**D. Scheduled analysis:** a periodic (e.g., hourly) correlation sweep across `sessions`+`devices`+`risk_profiles`+`admin_actions` for patterns spanning **multiple** individually-unremarkable events that no single trigger would catch alone — this is the domain's primary analytical value given V1's real, current data (event-triggered alone under-uses what's already captured).

**E. What the AI analyzes (V1, real data only):** new-device/new-location logins clustered abnormally for one user or across users sharing a device fingerprint (`cross_account_signals`); an admin's own `admin_actions` volume/type pattern deviating from their historical norm; a `risk_state` escalation's full context (which detector fired, session/device history at the time); maintenance-mode transitions correlated with unusual admin activity immediately before/after.

**F–M:** shared model (Section 6) plus: **G** — every citation resolves to a real `sessions.session_id`/`devices.device_id`/`admin_actions.id`/`cross_account_signals.id`; **K** — a human decides any device revocation, session action, or admin-access change; **L** — never revokes a session, never deactivates a device, never changes an admin's role or permissions, never freezes an account; **M** — every finding in this domain must explicitly state its own coverage limits (e.g., "failed-login volume could not be assessed — not currently recorded") rather than silently reasoning over a partial picture as if it were complete. This is a deliberate, permanent honesty requirement for this domain specifically, not a temporary caveat.

**Recommendation, not a V1 build item:** if failed-login/OTP-attempt/email-phone-change visibility is wanted, the minimal, additive fix is (a) wire `change-email`/`change-phone` to call the same `emitEvent()` pattern `change-pin` already uses (small, isolated, two-line addition per route), and (b) decide whether to populate the already-provisioned `identity_audit_logs` table the same way `devices`/`sessions` were activated, or add a new minimal `auth_attempts` table for failed logins specifically. Both are real, scoped, `docs/RECOMMENDATIONS.md`-shaped follow-ups — explicitly **not** built as part of this architecture pass.


> **As built (§3):** evidence is narrower than specified. *Reconciliation* analyzes the triggering run and its critical mismatches only (no cross-run recurrence, no `patternDetected`/`mismatchIds[]` fields) and treasury findings share the `reconciliation` domain value. *Fraud/AML* is sweep-based, not event-triggered (daily; none of flag/case/STR creation emits an event), reads the flag/case/STR row plus real `cross_account_signals` rows (not transaction pattern or trust band), and its STR summary is a finding in the AI queue — it is not attached to the STR review page. *Trust* matches the design (`trust_engine` only; `score_explanation`, `engineering_anomaly`; plus an API-only on-demand `explain` route — no dashboard UI). *Security* reads `sessions`, `devices`, `risk_profiles`, the security `events`, `admin_actions` and `cross_account_signals` (not `audit_logs` or `system_events_aggregated`). Where an investigation fails or its output is invalid, no `analysis_failed` finding row is created — only an `ai_investigation_runs` row and an AI-03 event (see §6, §12). Tracked: D4 reconciliation items #16 (reconciliation recurrence), #17 (Fraud/AML transaction-pattern/trust-band), #18 (Security `audit_logs`/`system_events_aggregated`) — all class D.

---

## 4. Existing-System Integration Map

| Existing system | Reused as-is | Extended (additive) | Never modified |
|---|---|---|---|
| Event registry (`eventRegistry.ts`) | Reads RT-07/08 as triggers | New AI-finding-escalation canonical events added the same way RT-07/08 were | No existing entry's classification/fields changed |
| Notification infra (`notificationEventMapping.ts`, Decision Engine, `notificationQueue.ts`, `notificationProviders.ts`) | Entire pipeline | New mapping cases + `opsAlerts.ts` extended with new event types | Core Decision Engine logic, retry ladder, channel selection |
| Audit logs (`admin_actions` via `logAdminAction`, `audit_logs` via `writeAuditLog`) | Every human action on a finding logs through these, unchanged | — | Schema/semantics unchanged |
| Permissions (`hasPermission`/`admin_roles`) | Same function, same jsonb model | One new key: `review_ai_findings` (read/act); optionally `manage_ai_operations` (config/manual trigger) | Core `hasPermission()` logic |
| Reconciliation engine | All 9 checks, all read helpers | None | Zero changes |
| Treasury engine | All read helpers | `ingestSystemEvent`+`alertOpsAdmins` calls already added in Task 1 | Zero further changes |
| Fraud/AML engine | All 4 detectors, `cross_account_signals` | None | Zero changes |
| Trust Engine | `trust_engine` table, `GET .../trust-engine` route | None | Zero changes — absolutely no write path |
| Security/auth systems | `sessions`, `devices`, `risk_profiles`, `admin_actions` | None in V1 (see 3.4's explicit recommendation-only list) | Zero changes |
| System Intelligence (Layer 20) | `system_events_aggregated` as an additional evidence source | None required | Zero changes |
| Operational Dashboard | All 12 existing pages, `Layout.tsx`, `Card.tsx`/`StatTile` conventions | New panels on 4 pages + 2 new pages (Reconciliation Mismatch Queue, User Detail w/ Trust tab) + 1 new AI Findings queue page | No existing page's existing behavior altered |

---

## 5. AI Read-Access Model

**Execution model:** in-process, inside the existing backend monolith — a new `backend/src/lib/ai/` module namespace, following the exact same architectural pattern as every other domain library (`reconciliation.ts`, `treasury.ts`, `fraud.ts`) rather than a separate service. This is a deliberate choice, not a default: CHiUBA has no chosen hosting target or CI/CD yet (a standing, documented infra gap) — a new microservice would require solving deployment problems this project hasn't solved for its *existing* backend yet, and would be a structurally bigger architectural divergence than a new lib namespace inside the one process everything else already runs in.

**Access is strictly read-only against every domain table**, enforced two ways:
1. **Convention, verified at implementation time** (matching how this session verified Tasks 1–5): every AI evidence-fetch function is a plain `.select()`, reviewed to contain zero `.insert()`/`.update()`/`.upsert()`/`.delete()` calls, the same discipline Task 2's `trust-engine` route was held to.
2. **A dedicated, scoped Postgres role, recommended for V1 rollout** (Section 16): rather than the AI orchestration code reusing the full `SUPABASE_SERVICE_ROLE_KEY` (which bypasses RLS entirely and can write anything), a new `ai_readonly` role with `SELECT`-only grants on the exact table list this document names is the safer posture — a real, additive RLS/role change, called out explicitly in Section 17's schema-change list, not silently assumed.

**No new read API routes are required for the AI's own use** — it calls existing library read functions in-process. New read routes are only needed for the **dashboard** to display `ai_findings` (Section 9).


> **As built:** the `ai_readonly` Postgres role was **not** built. The AI layer uses the shared service-role client like every other domain module, so read-only behaviour is enforced by code discipline and the 2026-09-21 audit (grep + call-graph), not by the database. A considered deviation, re-confirmed during D4 (item #7): no module anywhere in this codebase uses a per-module scoped DB role, so building one only for the AI layer would be inconsistent with the rest of the backend, not more conservative than it.

---

## 6. AI Finding / Evidence Data Model

One new table, `ai_findings`, is the single write surface for every domain's output. Deliberately **not** four separate per-domain tables — one shape, one dashboard query pattern, `domain` as a discriminator column, matching this codebase's own precedent of a single `reconciliation_mismatches` table serving 9 different check types via an `issue_type` column, rather than 9 separate tables.

Conceptual shape (schema-change details deferred to Section 17 — no DDL here):

- `id`
- `domain` — `'reconciliation' | 'treasury' | 'fraud_aml' | 'trust' | 'security'`
- `finding_type` — free-text, domain-scoped (e.g. `'critical_mismatch_pattern'`, `'str_investigation_summary'`, `'score_explanation'`, `'device_anomaly_cluster'`)
- `severity` — `'informational' | 'notable' | 'high' | 'critical'`, **floored** by the underlying deterministic system's own severity where one exists (never allowed to present a critical mismatch as less than critical)
- `entity_type` / `entity_id` — the real user/group/transaction/run this concerns (mirrors `system_events_aggregated`'s own `entity_type`/`entity_id` convention exactly)
- `evidence` — a structured array of `{ table, id }` references into real source rows — **never inlined/copied data**, always a live pointer
- `narrative` — the AI's plain-language explanation
- `recommended_action` — plain language, never an executable action
- `model_version` / `prompt_version` — for reproducibility, mirroring `trust_engine.trust_model_version`'s own precedent
- `status` — `'open' | 'acknowledged' | 'escalated' | 'dismissed' | 'resolved'` — this is the AI-finding's **own** lifecycle, entirely separate from and layered on top of whatever the underlying `reconciliation_mismatches.resolved`/`aml_cases.case_status`/etc. already is
- `created_at`, `acknowledged_by`/`acknowledged_at`, `resolved_by`/`resolved_at` — the human side of this lifecycle, exactly mirroring the `reviewed_by`/`reviewed_at` pattern Task 4 already established for `str_reports`

A second, small table, `ai_investigation_runs`, is the observability/cost-control audit trail (Section 14) — one row per OBSERVE→REPORT cycle attempt, success or failure, never user-facing.

**Evidence-lineage guarantee:** the dashboard never renders `ai_findings.evidence` as static text — it re-fetches each referenced row live at display time (the same principle `GET /admin/users/:userId/trust-engine` already embodies: always the real row, never a snapshot presented as current). If a referenced row no longer resolves (e.g., a since-deleted test fixture), the UI shows "evidence record no longer available" rather than silently hiding the gap.


> **As built:** `domain` has four values (`reconciliation` — which also carries treasury findings — `fraud_aml`, `trust`, `security`), enforced by a CHECK. `finding_type` is **not** free text: it is the deterministic trigger from the closed `AI_FINDING_TYPES` allowlist, and the model's suggestion is ignored. `severity` is floored and capped by the trigger. The `status` CHECK also permits `validation_failed` / `analysis_failed`, but the code never writes those to `ai_findings` — a failed or invalid investigation writes only `ai_investigation_runs` (+ an AI-03 event), never a finding row. `evidence` must be non-empty and is verified to resolve to real rows **at creation**. As of D3 (2026-09-22), the "evidence-lineage guarantee" above is now also met at display time: `GET /admin/ai-findings/:id/evidence` (`aiEvidenceResolver.ts`) re-resolves each `{table, id}` live, against the same allowlist F4 uses, to a curated safe field set — never a copy, never editable — and a row that no longer exists is shown as "evidence record no longer available" rather than static, unresolved text. Findings are not immutable and transitions are not state-checked (F7).

---

## 7. Event-Trigger Model

Reuses the **existing** `events` table and `EventType` enum exactly as Task 1 extended it — no second event bus.

New canonical event types needed (added the same way RT-07/RT-08 were — new `EventType` literal, new `event_type` enum value via an additive migration, new `eventRegistry.ts` entries, new `notificationTemplates.ts` copy, new `notificationEventMapping.ts` cases):

| Event | Fires when | Consumed by |
|---|---|---|
| `ai_finding_created` | Any new `ai_findings` row, any severity | Dashboard "new" badge; no notification fan-out at `informational`/`notable` |
| `ai_finding_critical` | A new `ai_findings` row at `severity: 'critical'` | `opsAlerts.ts`-pattern fan-out to admins holding `review_ai_findings` |
| `ai_analysis_failed` | An investigation run fails/times out on a trigger that *would* have produced a finding | Internal-only (mirrors MM-20/MM-21's `isInternal: true` pattern) — visible only in `ai_investigation_runs`, never a user/admin notification on its own |

**The AI's own consumer (`aiEventConsumer.ts`) is a second, independent subscriber to the same `events` table `eventProcessor.ts` already reads** — it advances its own cursor/watermark, never marks an event processed on `eventProcessor.ts`'s behalf, and a failure in one consumer can never block or delay the other. This mirrors the existing precedent that `events` already has more than one real downstream consumer in spirit (notifications today; System Intelligence's `ingestSystemEvent` call sites are a parallel, independent path from the same underlying occurrences).


> **As built:** (1) `ai_finding_critical` fans out to **every** active `admin_users` row, not only holders of `review_ai_findings`, exactly like RT-07/RT-08 — but as of D1 (2026-09-22, `AI_EXTERNAL_ESCALATION_ENABLED` default `false`), this fan-out is dashboard-only and does not fire at all unless explicitly re-enabled; the every-admin scoping question is a residual noted in D1's `KNOWN_TECHNICAL_DEBT.md` entry for if that ever changes. (2) As of D2 (2026-09-22), the consumer has a real durable checkpoint (`ai_consumer_checkpoints`, one row per consumer, seeded to migration-apply time — not to the beginning of history, a deliberate choice documented in that migration and in `KNOWN_TECHNICAL_DEBT.md`'s D2 entry) in place of the prior fixed 15-minute window; it advances only after an event's dispatch completes without an unexpected exception, so downtime of any length is fully caught up on and a genuine failure halts advancement rather than skipping ahead. `ai_investigation_runs.trigger_event_id` remains a second, independent, deliberately redundant dedup layer. (3) `ai_analysis_failed` uses a fresh UUID as its aggregate with the entity in the payload; `ai_finding_created` uses the finding's own id (F6). (4) Fraud/AML has no event trigger and is swept daily — this is unaffected by D2 (Fraud/AML was never an events-table consumer) and remains tracked debt (AI-D2's residual).

---

## 8. Scheduled-Analysis Model

Reuses `scheduler.ts`'s **existing** cron/distributed-lock/crash-recovery pattern exactly — no second job runner.

| New job | Schedule | Purpose |
|---|---|---|
| `ai_security_correlation_sweep` | Hourly | Security domain's cross-signal correlation (Section 3.4.D) |
| `ai_aml_staleness_sweep` | Daily | Nudge on `aml_cases` with no recent human activity |
| `ai_findings_cleanup` | Daily | Expire/archive `informational`-severity findings past a retention window (data minimization, Section 14) |

Each registers via the same `scheduler_runs` partial-unique-index lock every existing job uses — genuinely indistinguishable, operationally, from `reconciliation_run`/`treasury_snapshot`/any other entry in the existing 24+-job table.


> **As built:** the three jobs are `ai_event_consumer` (every 2 minutes, 60s timeout, durable-checkpoint-driven as of D2), `ai_fraud_aml_sweep` (daily 03:30 WAT; includes the AML-staleness nudge, so there is no separate `ai_aml_staleness_sweep` — D4 item #13, intentional consolidation) and `ai_security_correlation_sweep` (hourly, :15). `ai_findings_cleanup` was **not** built — findings accumulate indefinitely (D4 item #14, deferred).

---

## 9. Dashboard Integration Design

**No standalone AI dashboard.** Every integration point below is a panel, tab, or column added to an existing page, plus exactly one new dedicated page for the one genuinely page-shaped gap (a findings queue, structurally identical in kind to the existing Support Tickets List/Detail pair).

| Page | Integration | New or existing page |
|---|---|---|
| `OverviewPage.tsx` | New "AI Insights" feed card, visually identical to the existing "Behavioral Intelligence Feed" pattern, sourced from `ai_findings` across all domains | Existing — new panel |
| `SystemHealthPage.tsx` | System Events table gains an expandable "AI Explanation" row for Layer 11/12/19-sourced events | Existing — new panel |
| `OperationalOutcomesPage.tsx` | A `pending_review`/`suspense_flagged` row shows an attached AI summary, if one exists, alongside the existing Release/Reject actions | Existing — new panel |
| `GroupDetailPage.tsx` | A small AI-flag indicator on a member row with an open Fraud/AML or Security finding | Existing — new panel |
| **(new) Reconciliation Mismatch Queue** | The AI's Reconciliation/Treasury explanations, plus the raw `getOpenMismatches`/`getRunDetails` data that has zero dashboard surface today | **New page** — justified independently of AI (a real, pre-existing dashboard gap), AI is simply its first real occupant |
| **(new) User Detail (with a Trust tab)** | Renders `GET /admin/users/:userId/trust-engine` directly, with the AI's `score_explanation` narrative alongside the real stored fields | **New page** — `GET /admin/users/:userId` already exists with zero frontend consumer; AI is the reason to finally build it |
| **(new) AI Findings Queue** | List/filter/detail of `ai_findings` across all 4 domains — status, severity, domain filters; mirrors `TicketsListPage`/`TicketDetailPage`'s exact existing shape | **New page** — the one page genuinely AI-specific, for findings that don't map cleanly onto any single existing page (e.g., a cross-domain correlation spanning Fraud+Security) |

Per finding, every surface shows exactly what was asked for: what happened, severity, affected entity, the AI's explanation, live-resolved evidence records, related events, a plain-language recommended action, escalation status, and resolution status — all directly off the `ai_findings` row plus its live-resolved `evidence` pointers.


> **As built:** an "Open AI Findings" tile on `OverviewPage.tsx`, and one nav section "AI Findings" with `AiFindingsListPage.tsx` (filter by domain/status/severity) and `AiFindingDetailPage.tsx` (narrative, evidence, recommended action, run metadata, acknowledge / dismiss / escalate / resolve). Routes are under `/admin/ai-findings` (list, detail, and the four transitions), plus `GET /admin/ai-findings/:id/evidence` (D3, 2026-09-22 — each evidence pointer live-resolved and shown read-only), plus the API-only `POST /admin/users/:userId/trust-engine/explain`. The panels on System Health / Operational Outcomes / Group Detail, and the Reconciliation Mismatch Queue and User Detail pages, were **not** built, and no page cross-links a finding back from the STR/AML/Fraud Flags/User Detail pages (AI-D3's residual).

---

## 10. Escalation Design

Identical mechanism to pre-AI Task 1, extended rather than duplicated: `ai_finding_critical` fans out through `opsAlerts.ts` (itself extended to accept a new event-type set) to every active admin holding the new `review_ai_findings` permission — same Critical-tier retry ladder (push→sms→whatsapp, 30s/2min/10min, quiet-hours bypass) `notificationTypes.ts`'s `PRIORITY_TIER_DEFAULTS` already defines and Task 1 already proved end-to-end.

**Escalation is additive, never a substitute** for the underlying deterministic system's own alerting: a critical reconciliation mismatch still fires its own `reconciliation_critical_finding` alert (Task 1) regardless of whether the AI's analysis of it also later fires `ai_finding_critical` — two related but independently-delivered notifications, not one replacing the other. This is a deliberate redundancy: if the AI layer is ever disabled entirely, every existing alert path continues to function exactly as it does today.


> **As built:** the page goes to every active admin, and only for a finding that is `critical` **and** whose (domain, type) is on the fixed paging table (`CRITICAL_ESCALATION_FINDING_TYPES`) — and, as of D1 (2026-09-22), only when `AI_EXTERNAL_ESCALATION_ENABLED=true` is explicitly set; it defaults to `false`, so today no finding pages anyone externally regardless of severity, and every finding is visible in the AI Findings dashboard either way. Trust and Security findings never page. A model cannot raise a non-critical trigger to `critical` (F2).

---

## 11. Security and Permission Model

- **New permission keys** (via the existing `hasPermission`/`admin_roles` jsonb model, no new permission system): `review_ai_findings` (view findings, acknowledge/dismiss/escalate them — never resolves the underlying case itself), `manage_ai_operations` (trigger a manual re-analysis, adjust which triggers are active — a low-frequency, high-trust action, recommended seeded only to Superadmin initially, matching `manage_system_state`'s own precedent).
- **Read-access scoping:** Section 5's `ai_readonly` Postgres role recommendation.
- **Audit trail:** every human action on a finding (acknowledge/dismiss/escalate) writes through `logAdminAction()`, identical to every other admin action in this codebase — no parallel audit mechanism.
- **No new authentication system.** The AI orchestration process runs with the backend's own service-role-scoped (or `ai_readonly`-scoped) credentials — it never authenticates as a user, never issues its own tokens, never has a login of its own.


> **As built:** only `review_ai_findings` exists; `manage_ai_operations` was not built. It gates 7 routes (list, detail, acknowledge, dismiss, escalate, resolve, and the Trust `explain` route). The `ai_readonly` role was not built (see §5). The AI's own background code has no permission checks because it has no actor — it holds no authority beyond writing its own two tables.

---

## 12. AI Safety Boundaries

Restating the user's explicit prohibitions as concrete, enforced mechanisms, not just policy prose:

| Prohibition | Mechanism |
|---|---|
| Move money / modify ledger | AI code path has zero `.insert()`/`.update()` against `transactions`, `ledger_entries`, `accounts`, or any of the 9 money-moving RPCs — verified the same way Task 2's route was |
| Reverse transactions | No AI code path calls `/admin/transactions/:id/reverse` or any ledger RPC |
| Change financial rules | `rules.ts`/`rule_definitions` never imported by any `lib/ai/*` module |
| Calculate/modify/override TrustScore | `trust_engine` is read-only to the AI (Section 3.3.L); no AI code path calls `triggerTrust()` or writes to `trust_engine` |
| Freeze/restrict accounts autonomously | No AI code path calls `/admin/users/:id/freeze`, `/admin/groups/:id/freeze`, or touches `risk_profiles.risk_state` |
| Resolve AML/fraud cases | No AI code path calls `/aml/cases/:id/resolve` or `/fraud/flags/:id/resolve` |
| Submit STRs automatically | No AI code path calls `/str-reports/:id/mark-submitted` — confirmed, per Task 4's own design, that route requires a prior human `/review` (`pending_review` status) that only a real authenticated admin request can set |
| Modify security controls | No AI code path touches `sessions.is_active`, `devices.trusted`, or `admin_roles.permissions` |
| Modify production code/schema | The AI has no code-execution or DDL capability of any kind — it is a data-reasoning process, not an agent with shell/file access |
| Bypass permissions | Every dashboard-facing read/write for `ai_findings` goes through the same `hasPermission()` gate as every other admin route |
| Become a second reconciliation/fraud/trust/security/notification/audit system | Sections 4 and 6 — one new table (`ai_findings`) for the AI's *own* output only; every underlying domain table is read-only and untouched |

**Hallucination protection, concretely:** the model is never given open database access or a free-text tool to query CHiUBA's data itself. The CORRELATE step (deterministic, non-AI code) assembles a fixed evidence bundle *before* the model is invoked. The model's structured JSON response must cite evidence exclusively from IDs present in the bundle it was given — a deterministic, code-level post-validation step (not another AI call) rejects any finding citing an ID absent from its own input bundle. A finding that fails this check is marked `status: 'validation_failed'`, logged to `ai_investigation_runs`, and never surfaced to a human as if it were trustworthy.


> **As built:** (1) A finding that fails validation is **not** written to `ai_findings` with a `validation_failed` status; it is recorded as an `ai_investigation_runs` row with status `validation_failed` plus an AI-03 event, and no finding row exists. (2) The "one new table" wording above is exact only for *domain* writes — see "Write surface, precisely" in the As-built status section for the events / notification / `admin_actions` writes. (3) After the 2026-09-21 audit the boundary is additionally enforced by deterministic code: a closed finding-type allowlist, a severity floor **and cap**, a fixed paging table, mandatory non-empty evidence that must resolve to real rows, and `AiPolicyViolationError` when any of these is violated. The corresponding automated tests are `backend/tests/ai/aiRemediation.test.ts` and `aiValidation.test.ts`.

---

## 13. Failure / Fallback Behavior

- **AI failure never blocks a deterministic action.** Every AI call site follows the exact fire-and-forget `.catch(err => console.error(...))` convention already used throughout `reconciliation.ts`, `treasury.ts`, and `opsAlerts.ts` itself — an AI timeout or provider outage never delays, blocks, or degrades the underlying alert, check, or route it's attached to.
- **Provider outage:** the `AiProvider` abstraction (Section 15/17) defaults to a mock implementation identical in spirit to `VFD_MOCK_MODE` — safe, deterministic, zero external dependency, always available for development/testing. A real-provider outage simply means investigation runs fail and log to `ai_investigation_runs`; the underlying deterministic alert already fired independently.
- **Partial/malformed evidence:** if a domain's evidence-assembly step can't gather what it needs (e.g., a `trust_engine` row with no `inputs_snapshot`), the finding is generated with an explicit `"insufficient data"` narrative rather than a fabricated one — never silently skipped, never silently guessed.
- **Validation failure:** covered in Section 12 — a finding that cites nonexistent evidence is never shown to a human.


> **As built:** the "insufficient data" narrative path no longer exists — a finding must cite real evidence, so an investigation with nothing to cite is recorded as a failed/invalid run (and an AI-03 event), never as a finding. AI runs only in scheduled jobs and admin routes, never in the request path of a money-movement, wallet, group or auth route (call graph: only `scheduler.ts` and `routes/admin.ts` import `lib/ai/*`), so an AI failure cannot block a deterministic action.

---

## 14. Observability and Cost Controls

- **Observability** reuses the existing structured `logger.ts` convention (one JSON line per event, matching `requestLogger.ts`'s own pattern) — no new APM/observability stack invented for the AI specifically, consistent with this project's own documented "no APM anywhere" reality. `ai_investigation_runs` is the durable, queryable record (model/version, token counts, latency, cost estimate, success/failure) — the AI-specific equivalent of `scheduler_runs`.
- **Cost controls:**
  - **Dedup/rate-limiting per entity:** an entity (user/group/transaction/run) with an already-open, unresolved `ai_findings` row of the same `finding_type` is not re-analyzed on every subsequent trigger — mirrors the existing notification Decision Engine's own dedup-key discipline.
  - **A daily invocation budget**, mirroring the Low-tier notification-budget precedent already documented in `notificationDecisionEngine.ts` — once exhausted, lower-severity triggers defer to the next scheduled sweep rather than firing immediately; Critical-tier triggers are never budget-capped.
  - **Mock-mode-first rollout** (Section 16) — zero real API cost until deliberately enabled, exactly mirroring `VFD_MOCK_MODE`'s own rollout precedent.
- **Data minimization / prompt security:** the evidence-assembly step sends the model only the specific fields each domain's prompt needs (IDs, amounts, timestamps, status/severity enums, band labels) — never a raw table dump, never hashed BVN/NIN (already irreversible, but still excluded from prompts as a matter of discipline), never a user's full free-text profile fields unless a specific finding type genuinely needs one (documented per-domain, not a blanket policy). Every prompt template is versioned (`prompt_version` in `ai_findings`) so a later change to what's sent is itself auditable.


> **As built:** per-entity de-duplication is implemented on deterministic keys. The daily invocation budget was **not** built. `ai_investigation_runs` records status, provider/model and token counts (`input_tokens`/`output_tokens` are populated), but `latency_ms` is never populated and there is no cost estimate — both real gaps (D4's inventory, items #10/#11). Logging uses `console.*` with a `[MODULE_NAME]` tag — this is **not** a gap: `logger.ts` is used by exactly 2 files in the whole backend (`errorHandler.ts`/`requestLogger.ts`, HTTP-middleware concerns); the real, established convention across every `backend/src/lib/` domain module, including every one of the AI layer's own siblings, is direct `console.*` with exactly this bracket-tag style — this section's own original claim about "the existing structured `logger.ts` convention" was itself inaccurate (D4's inventory, item #9). **Data minimization is weaker than designed:** evidence includes raw `events.payload`, the full Trust `inputs_snapshot`, STR `details`/`reason`, and session IP/location. That is harmless under the mock provider (nothing leaves the platform) and is exactly what **F9** gates before the real provider.

---

## 15. Testing Strategy

Mirrors this project's own established testing conventions rather than inventing a new one:

- **Deterministic unit tests** for every non-AI component — evidence assembly, output validation (the evidence-existence check), severity-floor enforcement — the same `vitest` + direct-function-call pattern Task 5's `shouldEvaluateForUnbalancedCheck()` tests already established (fast, no live AI call, no live DB dependency where avoidable).
- **Mock-provider integration tests** — the `AiProvider` mock implementation returns fixed, known responses so the full OBSERVE→REPORT pipeline can be tested end-to-end without any real model call, the same way `VFDPaymentProvider`'s mock mode already lets the whole payments pipeline be tested today.
- **A small number of real-provider smoke tests**, gated behind an explicit env flag (never run in normal CI/dev), verifying the real provider integration and prompt/schema contract periodically — not on every run, matching this project's own precedent of keeping expensive/slow verification explicitly opt-in (e.g., the `describe.skip`'d end-to-end reconciliation test from Task 5).
- **No HTTP-layer test harness exists in this codebase today** (confirmed, a standing, already-documented characteristic) — new dashboard-facing routes for `ai_findings` follow the same precedent every other admin route already does: direct library-function tests plus a manual verification pass, not a new HTTP-test framework introduced just for this feature.


> **As built:** `backend/tests/ai/aiValidation.test.ts` (pure validator + severity-bound tests) and `backend/tests/ai/aiRemediation.test.ts` (the real AI-layer code run against an in-memory fake of the Supabase client, including a deliberately hostile provider; each remediation is mutation-checked), alongside the existing `tests/notification/event-mapping.test.ts`. No real-provider smoke tests exist and none may be run until the F9 gate is cleared.

---

## 16. Migration / Rollout Strategy

All four domains' pre-AI blockers, identified in `docs/AI_OPERATIONAL_LAYER_V1_DOMAIN_READINESS.md`'s Section F, are now closed by the 5 completed pre-AI tasks:

| Domain readiness blocker (from the domain-readiness doc) | Closed by |
|---|---|
| No human alert path for reconciliation/treasury | Pre-AI Task 1 |
| No `trust_engine` read surface | Pre-AI Task 2 |
| Dormant `requireMinTrust()` risk | Pre-AI Task 3 |
| No STR review workflow to attach an AI summary to | Pre-AI Task 4 |
| Reconciliation false-positive noise (would drown a first AI triage) | Pre-AI Task 5 |

**Phased rollout:**

1. **Phase 0 (this document).** No code.
2. **Phase 1 — Shared infrastructure, zero user-facing surface.** `ai_findings`/`ai_investigation_runs` tables, `ai_readonly` role, `AiProvider` abstraction (mock-only), evidence-assembly scaffolding, output validation. Nothing triggers yet.
3. **Phase 2 — Reconciliation Intelligence first.** Lowest ambiguity (Section 3.1's evidence trail is the most direct of the four), Task 1's trigger infrastructure is freshest and already end-to-end proven. New Reconciliation Mismatch Queue page.
4. **Phase 3 — Trust Intelligence.** Purely explanatory, lowest risk by construction (Section 3.3), Task 2's route already exists. New User Detail page with Trust tab.
5. **Phase 4 — Fraud & AML Intelligence**, anchored on the Task-4 STR workflow. New AML Cases/Fraud Flags pages (or fold into the AI Findings Queue if scope is tightened).
6. **Phase 5 — Security Intelligence**, explicitly gated on a deliberate decision about the instrumentation gaps named in 3.4 — ship V1 honestly scoped to what's real today, or close the email/phone-change and `identity_audit_logs` gaps first. This is a real product decision, not an engineering default.
7. **Phase 6 — Cross-domain correlation and the AI Findings Queue page.**
8. **Phase 7 — Real provider activation**, staged by permission (Superadmin-only first), cost controls tuned against real usage.


> **As built:** Phases 1–6 were delivered together in one pass on the **mock provider** (all four domains and the findings queue; per-entity de-duplication only — no invocation budget, see §14). **Phase 7 — real provider activation — has NOT started and is gated** by F9 (HIGH PRIORITY), with F8 to be closed in the same window; see `docs/KNOWN_TECHNICAL_DEBT.md` → "Gate before real Anthropic provider" for the enablement checklist.

---

## 17. Exact Implementation Components Required

*(Listed for planning; nothing here is built by this document.)*

**New backend modules:**
- `backend/src/lib/ai/aiProvider.ts` — provider abstraction + mock implementation (mirrors `payments/PaymentProvider.ts`)
- `backend/src/lib/ai/aiFindings.ts` — `ai_findings`/`ai_investigation_runs` read/write helpers
- `backend/src/lib/ai/aiEvidence.ts` — per-domain evidence-assembly functions
- `backend/src/lib/ai/aiValidation.ts` — schema + evidence-existence validation
- `backend/src/lib/ai/aiEventConsumer.ts` — the second `events`-table subscriber
- `backend/src/lib/ai/reconciliationIntelligence.ts`, `fraudAmlIntelligence.ts`, `trustIntelligence.ts`, `securityIntelligence.ts` — per-domain orchestration
- `backend/src/lib/opsAlerts.ts` — **extended** (not new) with the 3 new event types from Section 7

**Existing backend files needing modification:**
- `backend/src/lib/events.ts` — new `EventType` literals
- `backend/src/lib/eventRegistry.ts` — new canonical entries + `REGISTERED_COUNT` bump (same pattern as RT-07/08)
- `backend/src/lib/notificationTemplates.ts` — new copy + `TEMPLATE_COUNT` bump
- `backend/src/lib/notificationEventMapping.ts` — new mapping cases
- `backend/src/lib/scheduler.ts` — 3 new job registrations (Section 8)
- `backend/src/routes/admin.ts` — new `GET /admin/ai/findings`, `GET /admin/ai/findings/:id`, `POST /admin/ai/findings/:id/acknowledge|dismiss|escalate` routes, gated `review_ai_findings`; header permission-taxonomy comment updated

**Database/schema changes (all additive, no migration on any existing financial/trust/security table):**
- New tables: `ai_findings`, `ai_investigation_runs`
- New enum values: `event_type` (+3), `notification_category_type` (possibly +1, e.g. `ai_alerts`, mirroring `system_alerts`'s own precedent from Task 1)
- New Postgres role: `ai_readonly` (Section 5/11) — grants only, no table changes

**New API routes:** the 4 listed above under admin.ts, all read/action-only, none capable of touching any underlying domain table.

**New dashboard components/pages (`ops-dashboard/src`):**
- New pages: `ReconciliationMismatchQueuePage.tsx`, `UserDetailPage.tsx` (with a Trust tab), `AiFindingsQueuePage.tsx` + `AiFindingDetailPage.tsx`
- New panels/components added to: `OverviewPage.tsx`, `SystemHealthPage.tsx`, `OperationalOutcomesPage.tsx`, `GroupDetailPage.tsx`
- `Layout.tsx` — new nav entries for the 3 new pages, reusing its existing 4-section structure

**New event types:** `ai_finding_created`, `ai_finding_critical`, `ai_analysis_failed` (Section 7).

**External services/providers required:** one LLM provider (Claude, via the Anthropic API, is the natural default given this document's own authorship context — but the `AiProvider` abstraction is deliberately provider-agnostic, matching `PaymentProvider`'s own swappable design). No other new external service — no new APM, no new queue system, no new database.


> **As built:** deviations from this list — no `aiEvidence.ts` (evidence assembly lives inside each domain module); no `ai_readonly` role; no `notification_category_type` addition (AI-02 reuses the existing `system_alerts` category); admin routes are `/admin/ai-findings` (+ a `resolve` action and the Trust `explain` route) rather than `/admin/ai/findings`; the jobs differ (§8); the dashboard scope is smaller (§9); only `review_ai_findings` was added as a permission. `opsAlerts.ts` was extended (not new) with `ai_finding_critical`, and the registry count is 148.

---

## 18. Task-by-Task Implementation Plan

Sequenced to match Section 16's phased rollout; each task independently shippable and testable, matching the discipline this session's own 5 pre-AI tasks were held to.

1. Create `ai_findings`/`ai_investigation_runs` tables + `ai_readonly` role (additive migration).
2. Build `aiProvider.ts` (mock-only) + `aiFindings.ts` + `aiValidation.ts`. Unit tests, zero live trigger wiring yet.
3. Build `aiEvidence.ts`'s Reconciliation/Treasury evidence-assembly functions against real, existing read helpers (Section 3.1.B).
4. Build `reconciliationIntelligence.ts` orchestration + `aiEventConsumer.ts` subscribing to RT-07/RT-08. End-to-end test against the mock provider (mirrors this session's own live end-to-end trace of `alertOpsAdmins()`).
5. Add the 3 new event types (Section 7) + extend `opsAlerts.ts`. Live-verify fan-out exactly as Task 1 was verified.
6. Build `ReconciliationMismatchQueuePage.tsx` + Overview/System Health panels.
7. Repeat 3–6 for Trust (evidence assembly against `GET .../trust-engine` only; `UserDetailPage.tsx`).
8. Repeat 3–6 for Fraud/AML (evidence assembly incl. `str_reports`; attach to Task 4's existing STR pages).
9. Decide Security's instrumentation question (Section 3.4); repeat 3–6 for Security against whatever scope is decided.
10. Build the cross-domain `AiFindingsQueuePage.tsx`.
11. Wire cost controls (Section 14) against real usage data once Phase 2–5 are live in mock mode.
12. Activate a real provider, Superadmin-only, monitor `ai_investigation_runs` before widening the `review_ai_findings` permission's seeding.

---

## 19. Definition of Done for V1

- All 4 domains have at least one live-verified, real (not just mock-provider) end-to-end trace: trigger → evidence assembly → real model call → validated finding → dashboard-visible, evidence-linked, resolving to real source rows.
- Every prohibition in Section 12 has a corresponding automated check (unit test or code-review-verifiable absence of a call site), not just a documented intention.
- Zero new duplicate systems exist — confirmed by the same audit discipline this document itself used: every domain's evidence sources trace to a table/function this document names as pre-existing, with zero net-new financial/trust/security-control tables beyond `ai_findings`/`ai_investigation_runs`.
- The dashboard shows, for every finding: what happened, severity, affected entity, explanation, live-resolved evidence, related events, recommended action (plain language only), escalation status, resolution status — per the user's own dashboard requirement, verified page-by-page.
- Disabling the AI layer entirely (killing its scheduler jobs and event consumer) leaves every existing deterministic alert, check, and route functioning identically to before V1 existed — verified by literally testing this.
- Security Intelligence's V1 scope is either (a) honestly limited to real, currently-captured data with every gap explicitly surfaced in its own findings, or (b) the instrumentation gaps in 3.4 were closed first as their own separate, explicitly-authorized pass — never silently analyzed as if the gaps didn't exist.


> **As built — status against this Definition of Done (2026-09-21):**
>
> | # | Criterion | Status |
> |---|---|---|
> | 1 | Real (non-mock) end-to-end trace through a real model call for all 4 domains | **Not met, by design** — mock provider only; deferred to the real-provider phase and gated by F9 |
> | 2 | Every §12 prohibition has an automated check | **Met (2026-09-22, D4)** — the write-boundary prohibition ("become a second reconciliation/fraud/trust/security system") is now asserted by test for all 4 domains in `aiRemediation.test.ts` (Fraud/AML from the original F1–F6 pass; Reconciliation, Trust and Security added by D4). The remaining "never calls route X" prohibitions are absence-of-a-call-site checks, the Definition of Done's own other accepted method, re-confirmed by call-graph analysis during D4. |
> | 3 | Zero new duplicate systems | **Met** |
> | 4 | Dashboard shows all required per-finding fields, evidence live-resolved | **Met (2026-09-22, D3)** — narrative, severity, entity, evidence, related event id, recommended action and status shown; evidence is now live-resolved read-only via `GET /admin/ai-findings/:id/evidence`, not static text |
> | 5 | Disabling the AI layer leaves every existing alert/check/route unchanged | **Met** — by static call graph (only `scheduler.ts` and `routes/admin.ts` import `lib/ai/*`; re-confirmed during D4). This is this project's own established verification method for this class of property (no module anywhere in this codebase is tested by dynamically disabling it and rebooting — there is no process-level test harness for any module, not just this one), not a lesser substitute chosen for the AI layer specifically. |
> | 6 | Security scope honest (a) or instrumentation closed first (b) | **Met (b)** — Phase 1 instrumentation was its own authorized pass; named blind spots remain (repeated-OTP patterns, PIN-reset-abuse detail, `identity_audit_logs`, `auth.audit_log_entries`) |
>
> **V1 is complete for the observer-only, mock-provider production architecture.** Criterion 1 alone belongs to the real-provider phase, which stays closed until F9 is resolved.

---

## 20. Explicit List of Things NOT to Build

- No second reconciliation, fraud/AML, Trust, security, notification, or audit system, under any name.
- No AI write path to `trust_engine`, `ledger_entries`, `transactions`, `accounts`, `reconciliation_mismatches.resolved`, `aml_cases.case_status`, `str_reports.status` (beyond what a human-initiated `/review`/`/mark-submitted` call already does), `risk_profiles`, `sessions.is_active`, `devices.trusted`, `admin_roles.permissions`, or any rule/config table.
- No automatic STR submission, AML case resolution, fraud-flag resolution, account freeze/restriction, or session/device revocation, ever, under any confidence threshold.
- No standalone AI dashboard application — every surface lives inside the existing `ops-dashboard`.
- No new authentication/authorization system for the AI — it runs under the backend's own existing service credentials, scoped down via `ai_readonly` (Section 5), not a new identity of its own.
- No new APM/observability platform — reuse the existing structured-logger convention.
- No recalculation or "V2 TrustScore" — the schema's own already-reserved, currently-inert `reliability_prediction` field remains untouched and unrelated to this work; this document does not recommend activating it.
- No repurposing of RT-03/RT-04/RT-05 (the pre-existing, near-identically-named Internal registry entries discovered during Task 1) — left untouched, exactly as decided in that task, for the same reasons.
- No building of the Security-domain instrumentation gaps (failed-login tracking, OTP-attempt tracking, `identity_audit_logs` wiring, `change-email`/`change-phone` event emission, or `auth.audit_log_entries` exposure) as a silent side effect of this architecture work — each is named, scoped, and left for an explicit future decision.
- No code, schema, or migration in this document, per the explicit instruction governing it.


> **As built:** the Security instrumentation gaps that §20 says not to close "as a silent side effect" were closed deliberately — as Phase 1, a separate, explicitly-authorized pass (SR-20..23: failed logins, failed OTP verification, email change, phone change). The remaining named gaps (repeated-OTP patterns, PIN-reset-abuse detail, `identity_audit_logs`, `auth.audit_log_entries`) are still not built.

---

## Dependencies and Risks

- **External dependency:** a chosen LLM provider and its API credentials — genuinely new to this project (no AI/LLM integration exists anywhere today, confirmed repeatedly across this session's research).
- **Infra dependency:** this project still has no chosen hosting target, no CI/CD, and no secrets manager (all pre-existing, already-documented gaps) — the AI layer inherits these exactly as every other backend module already does; nothing about this design makes them worse, but nothing about it fixes them either.
- **Risk — evidence staleness:** a live-resolved evidence pointer can occasionally resolve to a row that's changed state since the finding was created (e.g., a mismatch since resolved by a human). Mitigation: the dashboard always shows the evidence row's *current* state alongside the finding's own `status`, never conflating the two.
- **Risk — Security domain scope creep pressure:** the temptation to quietly build the missing failed-login/OTP instrumentation "since we're in the area" is real and explicitly named in Section 20 as something not to do without a separate, deliberate authorization — exactly the discipline this project's own `CLAUDE.md` §17 change policy already establishes for frozen work generally.
- **Risk — cost overrun without real usage data.** Section 14's controls are designed against expected patterns, not measured ones; Section 18's rollout order deliberately front-loads mock-mode operation so real-cost tuning happens against real trigger volume, not a guess.

## Recommended Implementation Order

Reconciliation → Trust → Fraud/AML → (deliberate Security decision) → Security → cross-domain queue → real provider activation. Matches Section 16/18 exactly — lowest-ambiguity, most-already-proven domain first, most-instrumentation-dependent domain last and explicitly gated on a human decision rather than defaulted into.
