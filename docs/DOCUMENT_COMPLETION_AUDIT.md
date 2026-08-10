# CHiUBA — Document Completion Audit

**Scope:** `docs/WHAT_NOT_DONE_YET.md`, `docs/RECOMMENDATIONS.md`, and their directly-referenced dependency docs (`docs/GROUP_MANAGEMENT_MODEL.md`, `docs/PHASE_TWO_IMPLEMENTATION.md`, `docs/INFRASTRUCTURE_ARCHITECTURE.md`) audited against the live codebase, live database schema, and this session's own freshly-verified work (Cycle/Circle Semantic Correction, Intelligence History Trigger Repair + Hardening, KYC provider audit, money-movement architecture trace — all performed earlier in this same session, against real Supabase data).

**Method note on evidence tiers.** Three different confidence levels appear below, and each finding says which applies:
1. **Freshly re-verified this pass** — I read the live code/schema myself, in this audit.
2. **Freshly re-verified earlier this session** — I traced and live-tested it (real Supabase writes, real assertions) in an earlier task in this same conversation; not re-run today, but genuinely code-verified, not recalled from a doc.
3. **Per the document's own self-audit** — `WHAT_NOT_DONE_YET.md` in particular is unusually rigorous about re-auditing itself (it has caught its own false claims 4 separate times — 2026-07-10, 07-13b, 07-18, 07-30). Where I did not independently re-trace an item, I say so explicitly and cite the document's own evidence rather than presenting it as my own finding.

**Critical dating fact, found in this pass:** both documents' last entries are dated **2026-08-01**. This session's own work since then — Cycle/Circle Semantic Correction, Intelligence History Trigger Repair, Intelligence History Trigger Hardening, the Payments Hardening / Platform Accounts / Production Financial Hardening / Final Launch-Readiness Audit passes recorded in `CLAUDE.md` — is **not reflected in either document**. `CLAUDE.md`'s frozen-baseline log is current; these two tracking docs are not. This is itself a finding (see §6).

---

## 1. Executive Summary

CHiUBA's backend is substantially complete for MVP scope (Daily Money Utilities + Group Savings) and unusually well self-audited — both tracking documents have repeatedly caught and corrected their own false "done" claims, which is a genuine strength, not a weakness, of this project's process.

**What's actually done:** the full transaction/ledger engine, wallet, Group Savings core lifecycle (create/join/leave/dissolve/invite/transfer-leadership/contribute/payout), Emergency Fund (both the automatic pool and the newer member-level debt attribution/recovery), the Rule Engine, Trust/Financial Identity/Group Behavior/Group Reputation intelligence layers, the notification platform's mapping/queue/decision-engine machinery, KYC onboarding (BVN/NIN, mock-provider), device/session bookkeeping, admin/ops dashboard, and — as of this session — a corrected Cycle/Circle vocabulary and a hardened intelligence audit-trail (all 6 history triggers, not just the 2 that had already broken).

**What's genuinely still open**, in priority order:
1. **Six notification events are built and wired but have never been observed firing under real conditions** — not a code gap, a verification gap (GS-06, GS-08, GS-27/35/36/37, GS-43, MM-16, MM-22).
2. **Automated member removal's policy (not its code) is explicitly flagged unsafe to trust unattended** against real members — a product/ops decision, not an engineering task.
3. **Two features are deliberately deferred**, not forgotten: Cashback (blocked on VFD commercial terms) and Personal Savings Goals (explicitly out of MVP scope, code reverted).
4. **Session-revocation enforcement** (R-019) — bookkeeping exists, request-layer enforcement doesn't.
5. **The "System Integration & Intelligence Verification Suite"** — the single highest-priority item in `RECOMMENDATIONS.md`, explicitly scheduled for *after* backend freeze, not yet started, and per this pass's finding, still not started.

**Nothing found in this pass required a code, schema, or document change** — this is an audit only, as instructed.

---

## 2. Completion Matrix

*(High-signal items only — the full 118-event notification breakdown is in `WHAT_NOT_DONE_YET.md` itself and is not duplicated row-by-row here; §9 covers the intelligence-signal items in full.)*

| Document Requirement | Status | Evidence | What Remains | Dependencies |
|---|---|---|---|---|
| Group Savings core lifecycle (create/join/leave/dissolve/invite/transfer-leadership) | DONE | `backend/src/routes/groups.ts`; `GROUP_MANAGEMENT_MODEL.md` build confirmed; CLAUDE.md §17 frozen 2026-07-18 | — | — |
| Contribution → payout ledger flow | DONE | `process_group_contribution_split`/`process_wallet_transfer`/`process_group_payout_with_debt_repayment` RPCs, traced live this session | — | — |
| Cycle vs. Circle terminology | DONE (as of this session) | `20260915_cycle_circle_semantic_correction.sql`, live-verified 14/14 this session | — | — |
| Intelligence history audit trail (6 tables) | DONE (as of this session) | `20260916`/`20260917` migrations, 28/28 + 12/12 live checks this session | — | — |
| Group Reputation | DONE | `backend/src/lib/groupReputation.ts`, live-verified 33/33 earlier this session | — | — |
| Emergency Fund (automatic pool) | DONE | GS-22/23 live-verified 2026-07-18 per doc | — | — |
| Emergency Fund Debt (attribution/recovery) | DONE | GS-44–48, 10/10 real-job test scenarios per doc | — | — |
| Missed-contribution detection + auto-removal (code) | DONE | `groupMissedContributionDetection`, `removeDefaultingMember()` | — | — |
| Auto-removal *policy* (threshold/warning/appeal) | NEEDS VALIDATION | Doc's own 🚩 HIGH FLAG, 2026-07-18 | Real user feedback / market research | Product/ops decision, not code |
| GS-06/GS-08 (late/recovered contribution timing) | NEEDS VALIDATION | Code path shared with live-verified GS-04/GS-07; no test file covers the late/recovered branch (confirmed this pass — grepped all 15 test files) | A real late/recovered contribution needs to actually occur under test | None — pure test-writing |
| GS-27/35/36/37 (reminder jobs) | NEEDS VALIDATION | `group_reminders` job exists, real `emitEvent()` calls exist; no test manipulates dates to confirm firing (confirmed this pass) | Date-manipulated test | None |
| GS-43 (milestone/badge) | NEEDS VALIDATION | `awardMilestone()`/`group_milestones` real and wired; no test crosses a streak/rotation threshold (confirmed this pass) | Test that completes a real rotation or streak | None |
| MM-16 (large deposit) | NEEDS VALIDATION | Logic real, threshold ₦500k/5×avg; last real test deposit was ₦75,000 | A real >₦500k test deposit | None |
| MM-22 (stuck pending) | NEEDS VALIDATION | Detection real (`checkTransactionStates()`); no transaction has ever actually sat stuck 30+ min under test | A real stuck-transaction test scenario | None |
| MM-27 (utility payment failed) | OBSOLETE (by design) | Doc's 2026-07-30 note: deliberately left unwired — MM-12 already covers the one real reversal path; wiring both would double-emit | — | — |
| RW-01/02/03 (Personal Savings Goals) | OBSOLETE / DEFERRED | `20260831_revert_savings_goals.sql` — code was built then explicitly reverted, out of MVP scope per CLAUDE.md §6 | A future product decision to re-scope MVP | Product decision |
| RW-06 (Cashback) | BLOCKED | No code; explicitly deferred pending VFD commercial terms | VFD's commercial answer | External/provider |
| GS-39/40 (Join-request workflow) | DONE | Explicit scoped go-ahead, built 2026-07-30, separate from the still-gated `PHASE_TWO_IMPLEMENTATION.md` | — | — |
| Phase 2 (self-serve group creation, member-to-member invite, public directory) | NOT DONE (deliberately) | `PHASE_TWO_IMPLEMENTATION.md` line 7: "Do not build... until the user explicitly says Phase 2 starts" | Explicit user go-ahead | Product decision |
| Session/device revocation enforcement (R-019) | PARTIALLY DONE | Bookkeeping done (`devices`/`sessions`, `DELETE /auth/devices/:id`); `authMiddleware` never checks `sessions.is_active` | Add the check, decide on latency tradeoff, thread session ID into JWT | Design decision, no external blocker |
| CORS allowlist (R-020) | NOT DONE | `app.use(cors())`, default/open, confirmed unchanged | Real production origin list | Needs the deployed domain(s) — not knowable from code |
| System Integration & Intelligence Verification Suite | NOT DONE | `RECOMMENDATIONS.md`'s own top entry: explicitly not to be started until backend is frozen + Maintenance Mode complete | Full build | Both preconditions are now met per CLAUDE.md's freeze log — see §11 |
| Upsert-missing-UNIQUE-constraint guard (R-005) | NOT DONE | No startup/scheduled check exists (confirmed this pass — no reference to `pg_constraint` introspection anywhere in `backend/src`) | Small standalone script or scheduler check | None |
| KYC provider abstraction (VFD → Mono/Danjo) | PARTIALLY DONE | `KYCProvider` interface exists, cleanly separated from `PaymentProvider`; audited exhaustively earlier this session | 3 hardcoded `"vfd"` string literals, no `name` field on interface, no async/webhook path, no liveness/selfie field | None architecturally — additive only |
| VFD real (non-mock) integration | BLOCKED | `VFDPaymentProvider.ts` — every method either mocks or throws "not yet configured" | Real VFD sandbox credentials | External/provider |
| Reconciliation mismatches / `ZZ_TEST` cleanup | NOT DONE (tracked) | `docs/KNOWN_TECHNICAL_DEBT.md`, added this session, non-blocking | A dedicated cleanup pass | None |

---

## 3. DONE

- **Notification platform machinery** — queue (retry/escalation/dead-letter/expiry), decision engine (dedup, preference gate, quiet hours), 132-event registry, 118-of-118 real events mapped and reachable (5 deliberately excluded — see §6). Per the document's own fresh, programmatic 2026-07-30 audit ("Needs Wiring: 0"), which cross-checked `eventRegistry.ts`/`notificationTemplates.ts`/`notificationEventMapping.ts` against each other and against live business-logic call sites — not a recalled claim.
- **Group Savings core lifecycle** — create, join (invite-accept and join-request-approve), leave (forming-only, by design), dissolve (forming-only, by design), leader-invite, leadership transfer. Live-verified per `CLAUDE.md`'s Group Savings frozen-baseline entry (2026-07-18) and this session's own dress-rehearsal-style verification of the Emergency Fund Debt extension (10-member, 10-cycle simulation).
- **Emergency Fund** (automatic pool: 3% skim, auto-disbursed on shortfall) — GS-22/GS-23 live-verified to the naira, 2026-07-18.
- **Emergency Fund Debt Attribution & Recovery** (member-level shortfall attribution, two repayment paths, Trust/Behaviour/Health penalties, GS-44–48) — 10/10 real-job scenarios, per `docs/archive/BACKEND_REVIEW_EMERGENCY_FUND_DEBT.md`.
- **Cycle/Circle semantic correction** — `group_behavior_metrics`/`trust_engine`/`financial_identities`/`financial_identity_snapshots` (and their 2 history tables) renamed from misleading "cycle" to correct "circle" terminology; Group Reputation's confidence-tier documentation corrected; GS-30/IG-11 registry names and copy corrected; wire-level `event_type` strings deliberately preserved for backward compatibility. **Freshly re-verified this session**, 14/14 live checks, full reconciliation run showed zero regressions attributable to this change.
- **Intelligence history audit-trail integrity** — the 2026-08-02 Emergency Fund Debt schema change had silently broken `group_behavior_metrics`/`trust_engine`'s `BEFORE UPDATE` history triggers since real deployment (found and fixed this session); the same explicit-column-list hardening was then extended to the 4 other history triggers (`behavioral_metrics`, `capacity_metrics`, `behavioral_signals`, `rule_definitions`) that hadn't yet drifted but shared the identical latent risk. **Freshly re-verified this session**, 28/28 + 12/12 live checks, plus a full reconciliation run and a targeted re-run of every notification test that could plausibly interact with the change.
- **Group Reputation** — per-group, per-member (user_id, group_id)-scoped reputation, 7 components, pure read-model, no duplicate tracking. **Freshly re-verified this session**, 33/33 live checks including group-isolation and authorization edge cases.
- **KYC onboarding (BVN/NIN)** — real route (`POST /auth/verify-identity`), real sanctions screening, real tier-grant logic, cleanly separated `KYCProvider` abstraction. **Freshly re-verified this session** by full code trace; frontend has zero provider awareness (confirmed by tracing `VerifyIdentityScreen.tsx` → generic `apiRequest`).
- **Referral Program** (RW-04/05, RL-07, RW-07), **Device Management** (SR-09/11/12/16), **Step-Up Re-Auth** (SR-17/18/19), **Scheduled Payments** (MM-25/26), **Identity Documents** (IG-07), **Birthday** (RL-12), **Group Join-Request** (GS-39/40) — all per the document's own detailed 2026-07-30 build notes, each citing specific migrations, live-verification steps, and in several cases a real production bug found and fixed along the way (e.g., `risk_profiles`' INTEGER-vs-float column bug, the UTC-midnight birthday-date bug).
- **RLS platform-wide** — confirmed this pass: 24 migrations `ENABLE ROW LEVEL SECURITY`, zero `DISABLE ROW LEVEL SECURITY` in the entire migration history.
- **R-017, R-034** (Notification Inbox real data, real wallet balance in transfer screens) — both in `RECOMMENDATIONS.md`'s own "Implemented Recommendations" section, dated and described.

## 4. PARTIALLY DONE

- **KYC provider swap-readiness.** The `KYCProvider` interface and `getKYCProvider()` selector already exist, cleanly separated from `PaymentProvider` (which stays VFD-only in your stated plan). What's missing, precisely: (1) `KYCProvider` has no `readonly name: string` field (unlike `PaymentProvider`), so 3 call sites in `auth.ts` hardcode the literal string `"vfd"` into audit records instead of reading it dynamically; (2) the interface assumes a synchronous request/response — if Mono/Danjo's real flow is async/webhook-based, this would need extending, not rewriting; (3) `KYCVerificationResult` has no field for liveness/selfie data, even though `identity_verification.liveness_score`/`.selfie_verified` columns already exist unused in the schema. None of this requires an architecture change — genuinely additive.
- **Session/device revocation (R-019).** Bookkeeping half done (real `devices`/`sessions` rows, `DELETE /auth/devices/:id` sets `is_active=false`). Enforcement half not done: `authMiddleware` never reads `sessions.is_active`; a removed device's still-valid JWT keeps working until natural expiry. `POST /auth/logout` is a server-side no-op.
- **Operational Intelligence feeding Trust/Behavioral signals (R-026).** The EF-debt-specific slice was wired this session's predecessor pass (a dedicated weighted penalty in Trust/Group Behaviour/Group Health, sourced from `group_emergency_fund_debts` directly). The broader ask — every `operational_outcomes` `friction_type`/`recovery_type` combination feeding Behavioral Intelligence via a real weighting decision — remains fully open, per the recommendation's own "Partial progress" note.
- **VFD provider integration.** `PaymentProvider`/`VFDPaymentProvider` abstraction is real and complete at the interface level; every concrete method is mock-only or throws. This is architecturally done (a real provider is a fill-in-the-TODOs exercise, confined to one file by design) but functionally not usable in production without VFD sandbox credentials.

## 5. NOT DONE

- **The System Integration & Intelligence Verification Suite** (`RECOMMENDATIONS.md`'s top entry). No trace of it anywhere in `backend/src` (confirmed this pass — no cross-layer contract-verification harness exists). Its own stated precondition (backend layers reviewed and frozen) is, per `CLAUDE.md`'s own freeze log, now satisfied — this is flagged in §11 as the top recommended next action.
- **CORS allowlist (R-020).** `backend/src/index.ts` still calls `app.use(cors())` with no origin restriction — confirmed unchanged this pass.
- **Upsert-missing-UNIQUE-constraint systemic guard (R-005).** Despite being the same bug class found and fixed 3 separate times, no preventive check exists yet.
- **Phase 2 group features** (self-serve creation, member-to-member invite, public directory) — deliberately not started; the doc's own gate is explicit and has not been lifted.
- **Real customer/meter verification before bill payment (R-033).** No provider-lookup integration exists for DISCO/cable/betting account validation.

## 6. OBSOLETE / SUPERSEDED

- **GS-19, GS-20, GS-21, GS-24, RL-06** (Emergency Fund request/approve/reject/reversed, and "under review") — the entire member-request/approval model these assumed was superseded by the 2026-07-18 product decision (automatic, not member-initiated). Correctly marked "Not applicable" in the source doc, not "Not started" — this audit confirms that framing is correct and should not be re-litigated.
- **RW-01/02/03** (Personal Savings Goals) — code was built, then deliberately reverted (`20260831_revert_savings_goals.sql`) as out-of-MVP-scope. Not a gap; a closed product decision.
- **`WHAT_NOT_DONE_YET.md`'s own summary table (§"Summary", lines 200-212)** is stale relative to the document's own later prose. The table claims 69 "Type 1, still to build" — but the document's own subsequent 2026-07-30 notes report 7 of those 9 remaining features built and shipped that same day. **This is the document contradicting itself** (an earlier section vs. its own later, more authoritative section) — the later prose is the correct source, per the document's stated convention of appending corrections rather than rewriting.
- **Both tracking documents relative to `CLAUDE.md`.** Neither document has an entry newer than 2026-08-01, while `CLAUDE.md`'s frozen-baseline log continues through this session's Cycle/Circle and Intelligence History work. This isn't a contradiction in content — nothing in either doc is factually wrong about post-08-01 work — it's a **staleness gap**: a reader of `WHAT_NOT_DONE_YET.md`/`RECOMMENDATIONS.md` alone would not know these later passes happened. `CLAUDE.md` is the current source of truth for anything after 2026-08-01.

## 7. NEEDS VALIDATION

Every item here has real, live code — the open question is exclusively "has this been observed working under real/adversarial conditions," never "does the code exist":

- **GS-06** (contribution paid late), **GS-08** (contribution recovered) — shared code path with live-verified GS-04/GS-07; confirmed this pass that no test file exercises the late/recovered branches.
- **GS-27, GS-35, GS-36, GS-37** (payout-approaching / due-soon / overdue / grace-period reminders) — real scheduled job, real event calls; confirmed this pass no test manipulates dates to verify correct-day firing.
- **GS-43** (milestone/badge) — real `awardMilestone()`/`group_milestones`; confirmed this pass no test crosses a streak or full-rotation threshold.
- **MM-16** (large/unusual deposit) — real logic, real threshold; last real test deposit (₦75,000) was under it.
- **MM-22** (stuck pending >30 min) — real detection in `checkTransactionStates()`; no transaction has ever actually sat stuck under test.
- **Automated member-removal policy** — distinct from the above: the *code* fires correctly at the 2-miss threshold (per the doc), but the *policy itself* (is 2 the right number for every contribution frequency? is there a warning or appeal path?) has had zero real-user validation. This is a product/ops question the codebase cannot resolve by itself, flagged with an explicit 🚩 in the source document.
- **VFD real-mode behavior generally** — every real-mode code path (deposit confirmation, real virtual-account creation, real webhook payload shape, NIN-only account provisioning) is a documented assumption pending VFD sandbox access (`docs/VFD_SANDBOX_REQUEST.md`), not yet independently confirmable by CHiUBA regardless of code quality.

## 8. BLOCKED / EXTERNAL DEPENDENCIES

**Provider response needed:**
- VFD sandbox credentials — blocks real-mode verification of deposits, withdrawals, airtime/data/bill, webhooks, and virtual-account creation (`docs/VFD_SANDBOX_REQUEST.md` has the full question list).
- VFD's answer on NIN-only virtual account creation and exact webhook field names.
- Cashback (RW-06) — blocked on VFD's commercial terms, not engineering.

**Credentials/config needed:**
- Real production CORS origin list (R-020) — not knowable from the codebase; needs the actual deployed domain(s).
- Real log-aggregator target (R-022's dependency) — needed before the `console.*` sweep is worth doing once rather than twice.
- Real alerting provider choice (R-025) — Slack/PagerDuty/email, an external-integration decision, not an engineering gap.

**Regulatory clarification:** none newly found in this pass beyond what's already tracked (VFD's BVN/NIN account-opening constraints, previously audited this session and already reflected in `docs/VFD_SANDBOX_REQUEST.md`).

**Business/product decisions needed (no external party, but not coding work):**
- Automated member-removal policy (threshold/warning/appeal) — needs real user/market feedback.
- Phase 2 group features — needs an explicit go-ahead, already gated by design.
- R-011 (user-facing dispute flow), R-012 (paused vs. frozen group state), R-029 (social-resolution workflow), R-009 (real admin role/permission mapping) — each genuinely needs a product-owner decision, not more engineering investigation.

**Pure engineering work, no external blocker (should not be miscategorized as "waiting on something"):**
- R-005 (upsert-constraint guard), R-019's enforcement half, R-020's mechanical CORS change (once origins are known), the 6 NEEDS VALIDATION test-writing items in §7, the System Integration & Intelligence Verification Suite.

---

## 9. Intelligence & Signal Map

*Format: SOURCE → COMPUTATION → STORAGE → CONSUMER → DOWNSTREAM EFFECT. Cycle-level and circle-level are marked explicitly wherever both concepts are near each other, per this audit's semantic requirement.*

### Group Reputation (per-member, per-group — genuinely cycle-scoped)
- **SOURCE:** `group_cycle_contributions`, `group_cycles`, `group_emergency_fund_debts` — all strictly scoped to one `(user_id, group_id)` pair.
- **COMPUTATION:** `backend/src/lib/groupReputation.ts`'s `computeGroupReputation()` — pure function, no caching, no new tables. Formula: `raw = onTimeRate×0.40 + participation×0.35 + recoveryQuality×0.15 − outstandingDefaultPenalty(0.25)`.
- **STORAGE:** none — computed live on every request. No staleness risk by construction (nothing to go stale).
- **CONSUMER:** `GET /groups/:groupId/my-reputation`, `GET /groups/:groupId/members/:memberId/reputation`, `GroupDashboardScreen.tsx`'s `MyReputationCard`, `GroupLeaderDashboardScreen.tsx`.
- **DOWNSTREAM EFFECT:** display only today — does not feed Trust, Group Behavior, or any automated decision. This is correct scope per the original design (a group-local reputation signal, deliberately not mixed into cross-group intelligence).
- **Real-world fidelity:** genuinely measures **cycle-level** behavior (individual contribution occurrences within one group) — confirmed by direct trace, not inferred from naming. **Freshly re-verified this session**, 33/33 live checks.
- **History/audit trail:** N/A by design (computed live, not stored) — no drift risk possible.

### Group Behavior Intelligence (cross-group — genuinely circle-scoped, as of this session's correction)
- **SOURCE:** `group_members.status` (`completed`/`abandoned`/`active` counts across ALL of a user's groups), `group_emergency_fund_debts`.
- **COMPUTATION:** `backend/src/lib/groupBehavior.ts`'s `computeGroupBehaviorForUser()` — a `group_members.status='completed'` row only exists when a group's **entire rotation** finishes (set exactly once, in `payoutEngine.ts`'s `nextCycle > totalCyclesPlanned` branch — the single, confirmed circle-completion trigger point in the whole codebase).
- **STORAGE:** `group_behavior_metrics` (lifetime + 30_day windows), fields **renamed this session** from `cycles_completed`/`cycle_multiplier`/etc. to `circles_completed`/`circle_multiplier`/etc. — the rename corrects a real terminology defect: this data always measured circles (complete rotations), never individual cycles.
- **CONSUMER:** `trust.ts` (reads `circle_multiplier` as a dampening factor), `financialIdentity.ts` (reads `circles_completed` as a 20%-weighted component).
- **DOWNSTREAM EFFECT:** directly shapes both global Trust Score and Financial Identity's composite score.
- **Real-world fidelity:** now correctly named for what it's always measured. **Freshly re-verified this session** — traced every consumer, confirmed zero remaining "cycle"-named references to this circle-level data anywhere in `backend/src` or the frontend.
- **Staleness risk:** **was real and severe until this session.** The `BEFORE UPDATE` history trigger on `group_behavior_metrics` had been silently aborting every UPDATE since the 2026-08-02 Emergency Fund Debt schema change — meaning both the audit trail AND the live scores themselves were frozen for 235+ previously-active users. **Fixed and live-verified this session** (28/28 checks) — this was the single most significant intelligence-integrity defect found in this whole audit's evidence trail, and it predates this audit; it was found and closed in an earlier task this session, not left open.
- **History/audit trail:** now genuinely append-only and correct (explicit-column-list trigger, hardened this session), including the 3 Emergency Fund Debt columns that caused the original break.

### Trust Engine
- **SOURCE:** `behavioral_metrics`, `capacity_metrics`, `group_behavior_metrics` (circle-level, see above), `trust_engine`'s own prior row (for recovery-mode/clean-streak state).
- **COMPUTATION:** `backend/src/lib/trust.ts`'s `triggerTrust()` — reads circle-level Group Behavior data correctly (post-rename), scoped per user, dampened by `circle_multiplier` for diminishing returns on very established users.
- **STORAGE:** `trust_engine` (30_day/lifetime windows) + `trust_engine_history` (audit trail, hardened this session).
- **CONSUMER:** `groupHealth.ts`, `payoutEngine.ts`'s ranking, `rules.ts`'s enforcement gates, Financial Identity, notifications (IG-08/IG-09 band/trend changes).
- **DOWNSTREAM EFFECT:** gates real money-movement decisions (payout ranking, group creation/join eligibility, manual-review triggers) — this is a load-bearing signal, not cosmetic.
- **Real-world fidelity / staleness:** same finding as Group Behavior above — was frozen for the same population until this session's fix. Now confirmed live-updating (14/14 checks this session, including a real `updated_at` change that was previously impossible).
- **History/audit trail:** hardened this session, same as Group Behavior.

### Financial Identity
- **SOURCE:** Trust, Behavioral Metrics, Capacity, Group Behavior (circle-level), fraud flags.
- **COMPUTATION:** `financialIdentity.ts`'s `computeFinancialIdentity()` — weighted composite; reads `group_behavior_metrics.circles_completed` (post-rename) correctly.
- **STORAGE:** `financial_identities` (current), `financial_identity_history` (class/trajectory transitions), `financial_identity_snapshots` (daily), `financial_identity_evidence`, `financial_identity_traits`.
- **CONSUMER:** admin dashboard, no automated money-movement decision reads it directly today (confirmed by this session's trace — it's a synthesis/reporting layer, not yet a gating layer).
- **Real-world fidelity:** was fed stale Group Behavior inputs during the frozen period above (same root cause, one layer downstream) — self-corrects automatically now that the source is fixed, no separate remediation needed. **Freshly re-verified this session**, 14/14 checks confirm `total_circles_completed` propagates correctly end-to-end.

### Behavioral Signals / Metrics / Capacity Metrics
- **SOURCE:** raw platform events (`emitSignal()` call sites across ~19 locations per `RECOMMENDATIONS.md`'s R-026 finding).
- **COMPUTATION/STORAGE:** `behavioral_signals` → `behavioral_metrics` (time-decayed aggregation) and `capacity_metrics` (cashflow-based).
- **CONSUMER:** Trust Engine directly.
- **History/audit trail:** these two tables' `BEFORE UPDATE` triggers were confirmed **not** broken (column counts still match their triggers exactly) — but share the identical positional-copy pattern that broke Group Behavior/Trust, and were **preemptively hardened this session** (explicit column lists) before any future schema change could break them the same way. This is a genuine finding: these two would have been the *next* to silently break, not a hypothetical risk.
- **Gap (per R-026):** `operational_outcomes`' richer friction/recovery taxonomy doesn't feed this layer except for the one EF-debt-specific slice wired separately — a user's "self-recovered" vs. "admin-assisted" vs. "written-off" failure history is invisible to Behavioral Intelligence today. Real, open, needs a product weighting decision.

### Rule Engine / `rule_definitions`
- **SOURCE:** admin-edited enforcement rules.
- **COMPUTATION:** `rules.ts`'s `enforceRules()` — the sole allow/block decision layer.
- **STORAGE:** `rule_definitions` + `rule_definitions_history` (versioned on every real enforcement-field change, via a deliberate `WHEN`-clause allowlist — **confirmed this session** to correctly exclude cosmetic fields like `description`).
- **History/audit trail:** hardened this session (explicit column list), though it hadn't yet drifted. The `WHEN`-clause allowlist itself is tracked as R-037 — correct today, needs a manual update if a new enforcement field is ever added.

---

## 10. Architecture Impact

| Item | Classification |
|---|---|
| GS-06/08/27/35/36/37/43, MM-16/22 live-fire verification | No architectural change — test-writing only |
| Automated member-removal policy tuning | No architectural change — config/threshold + possibly a warning-state addition |
| Session revocation enforcement (R-019) | Small additive change — one field read in `authMiddleware`, one column threaded through login |
| CORS allowlist (R-020) | Small additive change — config only |
| Upsert-constraint guard (R-005) | Small additive change — new standalone script |
| KYC provider swap (Mono/Danjo) | Small additive change — new provider class + `name` field on existing interface; **no rewrite of the abstraction itself**, confirmed by this session's dedicated audit |
| Operational Intelligence → Behavioral signal weighting (R-026) | Surgical modification — new scoring dimension in existing formulas, needs a real weighting decision first |
| System Integration & Intelligence Verification Suite | Significant, but additive — a new, permanent, standalone verification layer; does not modify any existing module |
| Phase 2 group features | Significant — new permission model, new UI, new discovery flow (already fully designed in `PHASE_TWO_IMPLEMENTATION.md`, explicitly gated) |
| Personal Savings Goals (if ever reinstated) | Significant — genuinely new product concept, not an extension of existing tables |
| Cashback | Unknown until VFD commercial terms exist — cannot be classified yet |

**Do not exaggerate complexity** (per instruction): the two largest-sounding items in this table — the Verification Suite and Phase 2 — are both **additive**, not modifications of frozen, working code. Neither requires touching the ledger, Trust formula, or any frozen business logic.

---

## 11. Recommended Execution Order

Dependency-aware, safest-first:

1. **Write the 8 missing live-fire tests** (GS-06/08/27/35/36/37/43, MM-16/22) — zero risk, zero dependencies, closes the single largest "NEEDS VALIDATION" bucket, and would have caught the intelligence-history freeze earlier had similar test discipline existed there.
2. **Start the System Integration & Intelligence Verification Suite.** Its own stated precondition (backend frozen) is now met per `CLAUDE.md`'s freeze log — this is the highest-priority item in `RECOMMENDATIONS.md` and this audit found no reason it's still blocked.
3. **Bring a real user/product decision to the automated member-removal policy** before it runs unattended at any meaningful scale — this is the one item in this whole audit with genuine user-safety exposure if left as-is.
4. **R-005 (upsert-constraint guard)** — cheap, and the same bug class has already caused silent data loss 3 separate times; a fourth occurrence is a real, foreseeable risk, not hypothetical.
5. **Session-revocation enforcement (R-019)** — the remaining real security gap with no external blocker.
6. **Sync `WHAT_NOT_DONE_YET.md`/`RECOMMENDATIONS.md`** with everything CLAUDE.md already records past 2026-08-01, so the next reader of these two files isn't working from a stale picture — a documentation task, not code.
7. Everything else in §8's "business/product decisions needed" bucket, whenever the relevant product owner is available — none of it blocks the above.

---

## 12. Final Launch/Completion Checklist

- [ ] 8 live-fire verification tests written and passing (GS-06/08/27/35/36/37/43, MM-16, MM-22)
- [ ] Automated member-removal policy reviewed with real user/market input; warning/appeal path decided
- [ ] R-005 upsert-constraint guard built
- [ ] R-019 session-revocation enforcement built
- [ ] R-020 CORS allowlist set (needs real production domain)
- [ ] VFD sandbox credentials obtained; every `VFDPaymentProvider.ts` TODO filled in; real webhook payload shape confirmed
- [ ] KYC provider decision finalized (stay VFD / move to Mono or Danjo) and, if moving, the `name` field + async-path decision made
- [ ] `WHAT_NOT_DONE_YET.md`/`RECOMMENDATIONS.md` brought current with post-2026-08-01 work
- [ ] System Integration & Intelligence Verification Suite built and run at least once
- [ ] Cashback (RW-06) — explicit decision to keep deferred, or VFD terms settled
- [ ] Reconciliation mismatches / `ZZ_TEST` data cleanup pass (tracked in `docs/KNOWN_TECHNICAL_DEBT.md`)

---

## WHAT I SHOULD DO NEXT

1. Write the 8 missing live-fire verification tests (GS-06/08/27/35/36/37/43, MM-16, MM-22) — no dependencies, closes the largest open bucket.
2. Begin the System Integration & Intelligence Verification Suite — its stated precondition is now met.
3. Bring the automated member-removal policy question to you/product for a real decision — this is the one item with genuine user-safety exposure.
4. Build the R-005 upsert-constraint guard — cheap insurance against a bug class that has already cost 3 silent-failure incidents.
5. Update `WHAT_NOT_DONE_YET.md`/`RECOMMENDATIONS.md` to reflect everything `CLAUDE.md` already records past 2026-08-01.

*No code, schema, migration, formula, or document was changed in the production of this audit.*
