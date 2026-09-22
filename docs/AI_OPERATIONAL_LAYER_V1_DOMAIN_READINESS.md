# AI Operational Layer V1 — Domain Readiness (Reconciliation / Fraud & AML / Trust)

**Status:** Read-only follow-up to `docs/AI_OPERATIONAL_LAYER_AUDIT.md`. No code, schema, or architecture changes made. Every claim below was re-verified directly against current source (`reconciliation.ts`, `treasury.ts`, `rules.ts`, `trust.ts`, `financialIdentity.ts`, `trustGate.ts`, `compliance.ts`, `fraud.ts`, `admin.ts`) during this pass, not carried over from the prior audit unchecked.

---

## A. Reconciliation

**Existing (production-ready):**
- A real 9-check nightly pipeline (`reconciliation.ts`, 2am WAT), single-run-locked, with startup-time abandoned-run recovery.
- Every check writes structured rows (`reconciliation_items`, `reconciliation_mismatches`) with severity, dedupes against permanently-accepted exceptions, and most checks exclude `ZZ_TEST%` fixture data.
- A single authoritative settlement view (`settlement_states.final_state`) separate from `transactions.status` by design.
- Query functions already exist and are safe to call read-only: `getOpenMismatches()`, `getRunDetails()`, `getRecentRuns()`, `getUnreconciledTransactions()`, `getDisputedTransactions()`, `getSettlementState()`.
- Treasury's `totalFloat`/`availableFunds`/`availableLiquidity`/`liquidityRatio` are correctly computed from an explicit account-type inclusion list; hourly snapshots feed `liquidity_intelligence` (human-readable advisory text, not alerts).

**Gap (fix as normal infrastructure, before AI):**
- **Alerting has exactly one path, and it's not an alert.** A critical reconciliation finding produces a `console.error` and an `ingestSystemEvent()` call into `system_events_aggregated` — confirmed, by direct grep, that `notificationEventMapping.ts` has **zero case** for any reconciliation- or system-event-originated event type. Nothing downstream of `ingestSystemEvent()` ever reaches a human via email, SMS, push, or Slack. This is `RECOMMENDATIONS.md` R-025, already named by the team, blocked only on a provider choice.
- **`checkTransactionStates()` never examines `status='failed'` transactions** — confirmed, no `'failed'` filter branch exists in that function. This is a real, narrow blind spot: a failed transaction that somehow retained ledger entries (exactly the shape of bug reconciliation exists to catch) would not be flagged by this check. Note this is **not** the same as "failed transactions are invisible" — see the nuance below.
- **Two checks (`checkUnbalancedTransactions`, `checkEmergencyFundDebt`) lack the test-fixture exclusion filter** every other check has (`R-040`, `R-039`), producing hundreds of stale false-positive criticals that would drown a real signal if an AI or human were triaging the raw mismatch queue today.
- `runReconciliation()`'s full sweep already exceeds 20 minutes at current test-data scale (`R-038`) — a latency/completeness risk for anything expecting a same-day answer.

**Only a dashboard visibility gap (backend already correct, no engineering fix needed):**
- There is **no dashboard page for reconciliation or treasury data at all** — only two derived aggregate scores (`ledger_integrity_score`, `reconciliation_score`) appear on Overview/System Health, both sourced from only the *most recent* run's critical count, not the open-mismatch queue, dispute list, or liquidity ratio. The underlying data and query functions already exist; nothing needs fixing in the pipeline itself to expose this.

**Failed/stuck transaction visibility — precise finding, not a flat gap:** stuck-pending (>30 min) transactions ARE checked by reconciliation and DO fire a one-time user notification; genuinely `failed`-status transactions are **not** checked by reconciliation's pipeline at all, but ARE tracked separately by Operational Outcomes (`outcomes.ts`, `recordOutcome()`, a first-class `status:"failed"` value) and ARE visible on the existing `OperationalOutcomesPage` dashboard. So failed transactions are not invisible — they're visible through a different system than the one an investigator would naturally check first (reconciliation), which is itself a real cross-system-awareness risk worth naming for both a human ops process and an AI layer.

**AI Operational Layer responsibility (V1):**
- Read the existing `getOpenMismatches`/`getRunDetails`/`getRecentRuns`/liquidity query functions and produce a plain-language "what's actually broken and why" summary — this is the missing alerting *content*, not a new alerting *system*.
- Cross-reference reconciliation's mismatch queue against Operational Outcomes' `failed`/`pending_review` rows so a human sees both failure classes in one place, closing the cross-system-awareness gap above without touching either pipeline.
- Flag (never auto-resolve) the two test-exclusion-filter gaps' actual noise-to-signal ratio on a real run, to help a human decide whether R-039/R-040 are worth prioritizing.

**Must remain human-controlled:**
- Resolving a mismatch (`resolveMismatch()`), triggering a manual reconciliation run against production data, and any liquidity-response action (pausing outflows, adjusting reserves). The AI should never write to `reconciliation_mismatches.resolved` or treasury state.

---

## B. Fraud & AML

**Existing (production-ready):**
- Four deterministic detectors (`fraud.ts`) fire on every relevant transaction: velocity breach, structuring (just under the CBN ₦50k reporting line), round-tripping, and abnormal spike — fixed statistical thresholds, not adaptive, not ML.
- Severity ≥3 auto-escalates to an `aml_cases` row; severity ≥4 auto-drafts an STR into `str_reports` with `status:"draft"` — confirmed via direct code read (`compliance.ts`'s `generateStr()`), including the note baked into the row itself: *"Requires compliance review before submission to CBN."*
- Sanctions/watchlist screening runs at onboarding and on a 30-day re-screening cadence; a match is CRITICAL-tier by design and feeds `risk_profiles.risk_state` via a `max()` combination with behavioral risk (not an average) — so identity risk alone can restrict a user regardless of transaction history.
- `risk_state` escalation into `restricted`/`review` correctly fires real user-facing notifications (re-auth required, account restricted, additional verification required) — this part of the pipeline is genuinely wired end-to-end.

**Gap (fix as normal infrastructure, before AI):**
- **STR review has no workflow anywhere — not a UI gap, a total absence.** Confirmed: zero admin routes reference `str_reports` (list, review, mark-submitted). An STR is auto-drafted into a table with a comment telling a human to review it, and then nothing ever surfaces it to that human. This is a named regulatory-exposure risk in the prior audit and remains fully open.
- **No AML case management workflow reaches a dashboard.** `aml_cases` assign/resolve routes exist and are permission-gated (`manage_aml_cases`), but there is no AML Cases page anywhere in `ops-dashboard`.
- **Sanctions-screening provider status is unverified.** Whether the live screening is a real external watchlist API or the mock provider was not confirmed by any research pass — this needs a direct answer before treating sanctions coverage as real, independent of any AI work.
- **A dead, never-wired second trust/access gate exists and could be miswired later.** `backend/src/middleware/trustGate.ts` exports `requireMinTrust()`, documented confidently as "Layer 18 — Trust Score Gating," reading directly from `financial_identity_snapshots.trust_score` (a derived, scaled, delayed copy — see Section C) — but a full-backend grep confirms it is used **nowhere** as actual route middleware, only in its own file's doc-comment example. This is not currently live risk, but it's exactly the kind of "looks authoritative, reads the wrong source" trap that should be either wired correctly, deleted, or clearly marked deprecated before anyone — human or AI-assisted — reaches for it as the real trust gate. (The real, live trust gate is `enforceRules()` in `rules.ts`, reading `trust_engine` directly.)

**Only a dashboard visibility gap:**
- Fraud Flags list/resolve already has a real backend route (`resolve_fraud` permission) with zero dashboard page.
- Disputes and Risk Flags modules (both built in an earlier review pass, both permission-gated) have zero dashboard page.

**AI Operational Layer responsibility (V1):**
- Given a specific `fraud_flags`/`aml_cases`/`str_reports` row and the deterministic evidence already attached to it, draft a human-readable investigation summary and suggested next step for a compliance officer. Never auto-resolve, never auto-submit an STR, never change `risk_state`.
- Surface a daily/on-demand digest of open AML cases and draft STRs awaiting review — this is the missing "who's supposed to be looking at this" layer, not a new detection engine.
- Advisory-only pattern research into the acknowledged cross-account/collusion blind spot (`fraud.ts`'s `NetworkContext` enrichment is a labeled no-op stub) — feeding evidence to a human, never auto-flagging.

**Must remain human-controlled:**
- Approving/resolving any AML case, submitting any STR to CBN, resolving a fraud flag, and any account freeze/restriction beyond what `enforceRules()` already does deterministically. There is no platform-wide automatic circuit breaker today by design — the AI layer must not become one.

---

## C. Trust

**Existing (production-ready):**
- `trust_engine.chiuba_trust_score` is the real, single source of truth — 100% deterministic (fixed-weight formula, 65/35 behavioral/capacity split, confidence dampening by account age, hard velocity/drop/maturity/recovery-mode caps), recomputed nightly for every active account, versioned (`trust_model_version`, `computation_version`), with a full `inputs_snapshot` JSON per row.
- **Confirmed by exhaustive grep across every route file: there is no code path, admin or otherwise, that can directly write to `trust_engine`.** The only writer is the deterministic recompute pipeline (`triggerTrust()`) itself.
- `enforceRules()` (`rules.ts`) — the one live, wired transaction/action gate — reads `trust_engine` directly, correctly.

**Gap — the TrustScore representation question, now resolved precisely:**
There are **not** two competing scoring systems. There is one real Trust Engine (`trust_engine.chiuba_trust_score`, 0–1 scale) and one **derived, read-only, scaled copy** consumed by the separate Financial Identity layer:
- `financialIdentity.ts` reads `trust_engine.chiuba_trust_score` directly (confirmed at the exact line), scales it 0–1 → 0–100, and stores that as `trust_score_at_computation`/`trust_score` inside `financial_identity_snapshots` as one of several composite inputs — it is a snapshot of a Trust Engine read at computation time, not an independent recomputation.
- The real risk this creates is not "which one is correct" — it's **staleness and scale-confusion**: `financial_identity_snapshots.trust_score` is only as fresh as the last Financial Identity pipeline run (02:00 WAT, after Trust's own 01:55 run) and is on a 0–100 scale where the source is 0–1. This is exactly the "scale mismatch" bug class the team's own `RECOMMENDATIONS.md` R-005 already names as having recurred three times elsewhere in this codebase for the identical reason (an upsert/read boundary crossing a 0–1 ↔ 0–100 scale without a shared constant).
- **This derived copy, not the real Trust Engine, is what `GET /admin/users/:userId` actually returns**, confirmed: `trust_engine`/`chiuba_trust_score` appear **zero times** in `admin.ts`. **No admin route anywhere reads the real Trust Engine table directly.** An operator (or an AI layer reading the same API) asking "what is this user's trust score" today gets a same-day-stale, rescaled derivative, never the actual `trust_engine` row, its band, or its `inputs_snapshot`.
- The dormant `requireMinTrust()` middleware (Section B) compounds this: it also reads only the derived `financial_identity_snapshots.trust_score`, meaning if it were ever wired into a route by someone unaware of this distinction, CHiUBA would have two live gates reading two different freshness/scale representations of what they'd both call "trust."

**Gap — evidence lineage exists but has no read surface:**
`inputs_snapshot` makes every `trust_engine` row genuinely reconstructable — this part is real and solid. But there is no route or dashboard page that presents "here is why this score is what it is" to a human. The raw capability exists in the data; the explain surface does not.

**Only a dashboard visibility gap:**
- The real Trust Engine (`chiuba_trust_score`, `trust_band`, `inputs_snapshot`) is shown **nowhere** in `ops-dashboard` — the only trust-adjacent field visible anywhere is `group_trust_band` on Group Detail, which is a different, Group-Behavior-layer value, not this one.

**AI Operational Layer responsibility (V1):**
- Build the missing "explain this score" narrative layer **directly against `trust_engine.inputs_snapshot`**, never against the derived Financial Identity copy — this is explainability of the deterministic system, not a new scoring path, and specifically must not perpetuate the stale/rescaled representation by accident.
- Flag, for a human decision, the specific staleness/scale-confusion risk above and the dormant `requireMinTrust()` middleware — both are the kind of "quietly wrong someday" issue an AI-assisted review is well suited to surface, but the fix (delete/rewire the middleware, decide whether the Financial Identity snapshot needs a real-time read-through instead of a cached copy) is an engineering/product decision.

**Must remain human-controlled:**
- Nothing about `trust_engine` may ever be directly written by an AI component — not the score, not the band, not a manual override. This includes never wiring any future AI output into `requireMinTrust()` or any new trust-adjacent gate without the same deterministic-only guarantee the real engine has today. The one already-reserved, currently-inert non-deterministic slot in the schema (`reliability_prediction`, explicitly commented "V2 ONLY... Rule-based trust score is sufficient for MVP") remains a future decision point, not something this pass is recommending activating.

---

## D. Critical issues that MUST be fixed before AI

1. **Reconciliation/treasury alerting has no path to a human at all** — before an AI briefing layer can be the "missing alert," someone should confirm this is the intended shape (AI-authored summary as the alert content) rather than building the AI layer on top of a gap nobody has decided how to close for a human-only version either.
2. **The Trust Engine's real data (`chiuba_trust_score`, `trust_band`, `inputs_snapshot`) has zero admin/API read surface today.** An AI explain-layer cannot be built against "what an admin can currently see" — it would need to read `trust_engine` directly, which no existing route does. This is a real, scoped, small fix (one new read route) that should land before or alongside any AI trust-explainability work, specifically so the AI layer and any human dashboard view are reading the same source.
3. **The `requireMinTrust()` dormant middleware should be resolved (deleted, or explicitly marked deprecated) before any AI-assisted work touches trust-gating**, so nobody — human or AI-assisted — ever wires a new feature into the stale/rescaled copy under the belief it's the real gate.
4. **STR review has no workflow of any kind.** If AI-assisted investigation summaries are meant to feed into STR review (Section B), the review workflow itself (list/assign/mark-submitted) needs to exist first — there's currently nothing for an AI-drafted summary to attach to.
5. **The two reconciliation checks missing the test-fixture exclusion filter** (`checkUnbalancedTransactions`, `checkEmergencyFundDebt`) should be fixed, or at minimum their known false-positive rate documented, before any AI layer is asked to triage the raw mismatch queue — otherwise the AI's first real output would be drowned in known-noise, undermining trust in the tool on day one.

## E. Issues that can remain for the AI layer to handle (not blockers)

- The narrow `checkTransactionStates()` `status='failed'` blind spot — real, but narrow, and the cross-reference workaround (checking Operational Outcomes alongside reconciliation) is itself a reasonable V1 AI task rather than a pre-requisite fix.
- The cross-account/collusion detection stub — explicitly already scoped by the team as "needs a dedicated design pass once there's a real signal," which an AI-assisted investigation can contribute to directly.
- Fraud Flags/AML Cases/Disputes/Risk Flags dashboard pages — pure UI-surface gaps over already-correct, already-gated backend data; can be built in parallel with or after AI work, not a precondition for it.
- Sanctions-screening provider verification (real vs. mock) — should be confirmed, but doesn't block AI-layer design since the AI layer's role there is investigation-summary drafting either way.

## F. Final readiness assessment for designing AI Operational V1

**Reconciliation:** Ready to design against, with one real precondition — decide whether the AI-generated briefing *is* the intended fix for the missing-alert gap (Item D.1) before building it, so it's designed as the real alerting content rather than an add-on nobody asked for. The underlying data and read functions are solid and sufficient.

**Fraud & AML:** Ready to design the investigation-assistant pattern against real, existing evidence (fraud flags, AML cases). **Not** ready to design anything STR-adjacent until D.4 (a real STR review workflow) exists — there's nowhere for an AI-drafted summary to go today.

**Trust:** The deterministic core is genuinely safe and ready — confirmed zero write paths, confirmed one real source of truth. But the *explainability* feature specifically cannot be built correctly yet: it needs a direct `trust_engine` read route that doesn't exist (D.2), and should wait for the dormant dual-gate risk (D.3) to be resolved first, so the AI layer is never in a position to have been pointed at the wrong (derived, stale, rescaled) representation from day one.

**Overall:** CHiUBA's three V1 domains are unusually well-prepared for an AI *assistant* layer specifically because every one of them is already deterministic, auditable, and has a real evidence trail (`inputs_snapshot`, `rule_execution_log`, `admin_actions`, `audit_logs`, `operational_outcomes`) for an AI to read from without needing to become a new source of truth itself. The blockers found here are narrow and mostly small, scoped engineering fixes (one new read route, one dead-code resolution, one missing review workflow) — not deep architectural problems. Recommend closing D.2–D.4 specifically before Trust-explainability and STR-assistance design work begins; Reconciliation and general Fraud/AML investigation-assistance can begin design now, in parallel.
