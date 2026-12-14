# Chiuba Financial Intelligence — Execution Roadmap and Progress Record

**Document status:** living execution record. Created 2026-11-02 from the baseline below; phase results are written into Section 8 as each phase is executed and verified.
**Authoritative baseline:** `docs/stage3-review/FINANCIAL_INTELLIGENCE_EXISTING_VS_REQUIRED_MATRIX_2026-11-02.md` (the "matrix": 141 rows M-A01 … M-L09, findings F-01 … F-54, decisions D-S3-01 … D-S3-19). Underlying evidence: `…_ARCHITECTURE_MAP_2026-11-02.md` ("map") and `…_AUDIT_2026-11-02.md` ("audit"). The matrix is the single execution baseline; nothing here replaces it with a new architecture, and no new broad audit was performed.
**Git baseline:** HEAD `2fa05a4`; 227 pre-existing working-tree entries recorded before any change (list saved outside the repository); none of them is reverted or overwritten by this programme.

---

# 0. Purpose and product principles

Chiuba is building **trust infrastructure through useful financial services**. Financial activity becomes structured evidence; evidence becomes behavioural understanding; behavioural understanding supports trust; trust contributes to an explainable Financial Identity. The aim is **not to manufacture scores** but to build a reliable, longitudinal, explainable understanding of financial behaviour. Priorities, in order: evidence integrity and accuracy → correct interpretation → longitudinal memory → Financial Capacity as its own layer → individual Group Behaviour vs collective Group Health → explainable Trust → Capital Intelligence with Capital Dwell Time correctly scoped → a traceable Financial Identity. Nothing is built merely because it may be useful in a distant future.

## 0.1 The five settled decisions (working requirements)
1. **Unknown ≠ good.** Insufficient evidence is *unknown*, never good, zero-risk or perfect. Confidence reflects evidence quality, quantity and recency.
2. **Failure attribution.** Confirmed provider, platform or administrative failures never become personal defaults. Original history is preserved; corrections/exemptions are recorded transparently (append-only).
3. **Grace period.** The existing **three days** (`GRACE_PERIOD_DAYS`) stays. Existing cycles keep their stored `grace_ends_at`. (D-S3-17 is therefore resolved by this instruction; the 24-hour alternative is not adopted.)
4. **Capital Dwell Time** = duration and *observable state* of capital within Chiuba's measurable boundaries (idle, circulating, committed, deployed, withdrawn, where evidence supports it). No assumption that stationary capital is unproductive or earns yield. **Observer-only** until validated.
5. **Financial Identity** is not one opaque composite: verified facts, observed history, calculated assessments and unknowns are kept separate, each with evidence, dates, confidence and model version.

## 0.2 Change-control rule (how "do not change frozen policy" is honoured)
CLAUDE.md freezes scoring, ranking, eligibility, payout flow, Trust, Group Behaviour, Group Health, EF debt, notifications, analytics and the ledger, and the register forbids changing any score formula, weight, threshold, band, eligibility or leadership policy without founder approval. This programme is explicitly authorised (in this conversation) to correct the intelligence layer; every change is therefore classed:

| Class | Meaning | Allowed? |
|---|---|---|
| **A — Additive evidence / read model** | new module or table; no existing output changes; no decision reads it | Yes |
| **B — Settled-decision correction** | implements one of the five settled decisions (unknown ≠ good; failure attribution; Capital observer-only; FI domains; 3-day grace kept) | Yes, narrowly, with tests |
| **C — Correctness fix with no policy effect** | integrity, paging, naming, reproducibility, fail-visibility | Yes |
| **D — Changes a weight, threshold, band, ranking, eligibility or leadership outcome** | would alter who is eligible/ranked | **No cut-over.** Built as shadow/versioned output where useful; recorded as *pending founder approval* |
| **E — Legal, security, irreversible or customer-facing behaviour** | e.g. identity-field locking, BVN/NIN re-hashing, uniqueness rules | **Escalated, not implemented** |

Money movement, ledger code, RPCs, eligibility rules and feature switches are never modified. Migrations may be **written** (tracked, unapplied) but are never run against any database.

## 0.3 Judgement on the remaining open decisions
*Reasoning, assumptions, consequences and affected matrix IDs. None changes a frozen policy; items touching eligibility are shadow-only.*

| ID | Judgement | Reasoning / assumption | Consequence | Matrix IDs |
|---|---|---|---|---|
| D-S3-01 | **Yes:** group-obligation evidence is its own dimension (derived classes, counts with denominators, recovery additive, original default permanent). **Not** fed into Trust/Group Behaviour weights now | Founder principle 1 (distinct dimension); weights are policy (class D) | New read model; Trust records it as shadow evidence only | M-A12, M-B03…B08, M-F01…F06, M-H09 |
| D-S3-02 | **Payout receipt is neutral** (no positive signal). Post-payout conduct is recorded as neutral *facts* (obligations continued, EF debt, rotation completion), never judged | Founder principle 2; a withdrawal is not poor conduct | The `+0.5` payout signal stops; group-savings context bonus from payouts disappears | M-B09, M-B16 |
| D-S3-03 | **Capacity classifies money by source and nature.** Genuine inflow = external deposits, peer transfers, resolved suspense credits; excluded: payouts, refunds, reversals, fee reversals, rewards, EF disbursements and their circulation counterparts (contributions, EF repayments). Third-party ownership of deposits is **unprovable** and stays labelled | "Money received ≠ earned ≠ owned"; symmetrical treatment avoids penalising honouring obligations | Capacity values change (settled decision 1 and classification) | M-D01…D09 |
| D-S3-04 | **Admin dissolve and confirmed provider/admin failures are not member behaviour; KYC outcomes are identity facts, not behaviour** | Settled decision 2; matrix F-05 | Fewer negative/positive signals attributed to members | M-B02, M-B17, M-I09 |
| D-S3-05 | Minimum sample: **3** assessable obligations; **3** credits for stability/rhythm; existing **5** signals for metrics cold start | Aligns with existing "established" threshold (3 cycles) and cold-start constants; no new policy number is invented | "Unknown" below those, stored as NULL where the column allows | M-C07, M-D04, M-F14 |
| D-S3-06 | Settled decision 4 | — | Observer-only module; no consumer | M-E05, M-E07 |
| D-S3-07 | **Escalated (class E):** keyed hashing needs key management and a migration plan for existing hashes; uniqueness affects onboarding | Security / irreversible | Not implemented; proposal only | M-I05, M-I06 |
| D-S3-08 | Settled decision 5 | — | New four-part record; legacy composite labelled "legacy" | M-J01…J09 |
| D-S3-09 | **No change to the 30-day Trust window or the +0.10/−0.08 caps** (class D); lifetime obligation evidence is recorded in Trust's `inputs_snapshot` as shadow; a time-bound cap is documented as pending approval | Changing cap dynamics changes every score | Shadow only | M-H07, M-H08, M-H11 |
| D-S3-10 | **No change to `group_health_score` or its gate** (class D); unknown members are counted and a collective obligation read model is added as shadow | Gate decides early-payout eligibility | Additive | M-G01…G09 |
| D-S3-11 | **Eligibility, ranking, promotion and leadership rules unchanged** (class D); validated by characterisation tests; corrected dimensions available for a future approved cut-over | Register forbids change without approval | Guard tests | M-L01…L06 |
| D-S3-12 | Keep `emergency_loan_limit`/`emergency_access` dormant | No lending policy exists | none | M-H12 |
| D-S3-13 | Obligation/schedule/EF immutability already delivered by Stage 1. Add reproducible event hash, fork detection, visible emission failure (class C). Signal-row immutability (decay job redesign) **deferred** | Redesign touches scoring jobs | Partial | M-A05, M-C06 |
| D-S3-14 | Keep designed-but-unbuilt signals; **define** post-payout conduct, reinvestment, discipline, leadership effectiveness and participation in Section 6 *without populating columns* until evidence exists | Avoid building for a distant future | Definitions only | M-B09…B13, M-B18 |
| D-S3-15 | **Partially escalated:** identity record reads existing verified facts additively; locking customer-editable verified fields is customer-facing (class E) | — | Not changed | M-I03, M-I04 |
| D-S3-16 | Merchant part **deferred**; payer capture awaits the provider payload (D-S1-08) | — | none | M-A16, M-E06 |
| D-S3-17 | **Resolved by settled decision 3:** keep three days | — | none | §6 definitions |
| D-S3-18 | **Resolved in principle by settled decision 2:** append-only exemption records | — | Unapplied migration + module | M-A12, M-B17 |
| D-S3-19 | **Deferred** (referral) | — | none | M-K01…K10 |

---

# 1. Source documents and baseline version

| Document | Role | Version marker |
|---|---|---|
| Matrix | execution baseline | 723 lines at read time; 141 rows; totals EV 36 · ED 43 · PI 18 · MS 16 · DD 12 · UN 3 · DF 13 |
| Map | evidence and component detail | 1,064 lines; F-33…F-45, D-S3-14…16 |
| Audit | verification and synthetic runs | 241 lines; F-01…F-32, D-S3-01…13 |
| CLAUDE.md, register | policy constraints | read in session; register sections E, H |
| Stage 1 design (`STAGE1_EVIDENCE_PROTECTION_DESIGN.md`), `CAPITAL_INTELLIGENCE_METHODOLOGY.md`, `OBLIGATION_INTENT_INTELLIGENCE.md` | cited references | read for the cited sections |

**Reading note (honest scope):** the matrix was read in full. The map and the audit were authored in this same working session and were re-checked by section headings and by the rows the matrix cites; their full text was not re-read line-by-line again before planning.

---

# 2. Existing components to PRESERVE (not rebuilt)

Ledger and idempotency (M-A01, A03, A04, A19) · Stage 1 obligation/schedule/EF evidence log and monitors (M-A07, A09, A10, A17) — verified on Chiuba-dev only; **no claim of installation elsewhere** · membership status history (M-A13) · evidence-based rotation completion (M-A14, L09) · `groupReputation.ts` / `computeGroupReputation` (preserved, corrected and reconnected, never replaced) · Trust engine arithmetic and history (M-H01, H05, H06, C08) · Capital Intelligence allocation mechanics (M-E01, E02) · Financial Identity evidence references, snapshots and the no-decision-consumer rule (M-J05, J08, L08) · Cross-Account Intelligence (M-I07) · device binding (M-I08) · decision snapshots and release gate (M-C10, L07) · Emergency Fund debt model and permanent Trust penalty (M-A10, H05) · existing referral code, reward logic and tables (untouched, deferred, M-K01…K10) · dormant Trust loan outputs (M-H12).

# 3. Defects to CORRECT (exact defect → smallest safe correction)

See each phase in Section 5. Summary: events integrity (F-33) → P1; counters drift visibility (F-20) → P2; payout/admin/KYC attribution (F-03, F-05) and default source (F-06) → P3; consistency/recovery/small-sample (F-07, F-08, F-09, F-14, F-26) → P4/P5; capacity classification, paging (F-21, F-45) → P5; `30_day` window and mislabelled fields (F-15, F-16), Reputation reconnect (F-48), Health unknowns (F-18) → P6; weighted capital metrics and reversal-now semantics (F-22) → P7; Trust evidence flags (F-10 documented, F-11 verified) → P8; Identity confidence and four-part record (F-24…F-27, F-31 partly) → P9.

# 4. Missing connections to BUILD, and genuinely missing capabilities

| Item | Smallest implementation | Phase |
|---|---|---|
| Consumption of the Stage 1 log (F-46) | `lib/obligationClassification.ts` (pure + reader) | P2 |
| Derived timeliness classes (M-A12) | same | P2 |
| Exemption record (D-S3-18) | `supabase/migrations/20261102100000_group_obligation_exemptions.sql` (**written, not applied**) + `lib/obligationExemptions.ts` | P2 |
| Group-obligation dimension (M-B03…B08, M-F01…F06) | `lib/groupObligationEvidence.ts` | P3 |
| Exposure / committed / available view (F-44) | `lib/financialExposure.ts` | P5 |
| Collective obligation read model (M-G01, G02, G05) | `lib/groupHealthEvidence.ts` | P6 |
| Capital state observer (settled decision 4) | `lib/capitalDwell.ts` | P7 |
| Four-part Financial Identity record (settled decision 5) | `lib/financialIdentityRecord.ts` | P9 |
| Evidence sufficiency helper (settled decision 1) | `lib/evidenceSufficiency.ts` | P4 |

---

# 5. Execution order, phases and boundaries

**Dependency order:** evidence → classification → metrics → Group Behaviour & Group Health → Trust & Capital Intelligence → Financial Identity → decision consumers. Phases follow the matrix remediation order (Section 12 of the matrix); step 10 (referral) is deferred and replaced by P11 (deferred register).

Common rules for every phase: read the assigned matrix rows; inspect the current implementation and working tree; write/update focused tests alongside the change; run the isolated tests named; verify acceptance; record results in Section 8; mark complete only when all acceptance criteria pass; proceed. No commit, push, deploy, switch change, live-data access, migration run, or PostgreSQL start (database-backed checks are documented as prerequisites if memory is insufficient).

## P1 — Evidence protection and integrity
**Layer:** Financial evidence · **Status:** Complete
- **Matrix rows:** M-A01…A07, A09, A10, A13, A14, A17, A19 (preserve/verify); M-A05 (correct)
- **Findings / decisions:** F-33, F-41, F-46 (preserve part); preserves F-20 evidence
- **Exact defect:** `events.hash` includes `Date.now()` that is not stored (cannot be recomputed); `verifyChainIntegrity` checks linkage only and cannot see forks; event-emission failure only logs.
- **Smallest safe correction / build:** Class C: hash input uses the stored `created_at` timestamp (new rows only, 'v2' prefix) so a row can be re-hashed; add `eventHashFor`, `verifyEventContent`; extend `verifyChainIntegrity` additively with fork and content counters; report emission failure as a bookkeeping failure (system event). No schema change.
- **Files:** backend/src/lib/events.ts; tests/intelligence/events-integrity.isolated.test.ts; isolation manifest
- **Focused tests:** new isolated test (hash reproducibility, tamper detection, fork detection, failure visibility, idempotency preserved); regression: tests/evidence, tests/reliability, tests/decisionSnapshots, tests/reconciliation
- **Acceptance criteria:** a new event's stored fields recompute to its hash; a tampered payload is detected; a fork is reported; failure to insert reports a bookkeeping failure and still returns the old shape; Stage 1 evidence tests unchanged-passing; TypeScript clean.
- **Boundaries:** no schema change; old events untouched; Stage 1 tables untouched; no new dependency.

## P2 — Obligation history and derived classifications
**Layer:** Obligation classification / evidence consumption · **Status:** Complete
- **Matrix rows:** M-A08, A11, A12, A18, C09, F06
- **Findings / decisions:** F-20, F-38, F-46, F-47, F-53; D-S3-17/18
- **Exact defect:** No intelligence reads `group_obligation_events`; derived timeliness classes (early / on time / late within grace / late after grace undetected / missed unrecovered / recovered / missed in flight / unknown) were designed but never built; counters cannot be checked against evidence; no way to record a non-personal cause.
- **Smallest safe correction / build:** Class A/B: new pure module `obligationClassification.ts` (stored `due_at`/`grace_ends_at`, ledger `payment_at_ledger`, Africa/Lagos calendar day; original miss always retained; unassessable = unknown) plus a read-only loader for the Stage 1 log; `obligationExemptions.ts` + an **unapplied** migration for an append-only exemption table; `reconcileCountersWithEvidence` (read-only drift report).
- **Files:** backend/src/lib/obligationClassification.ts, obligationExemptions.ts; supabase/migrations/20261102100000_group_obligation_exemptions.sql (unapplied); tests/intelligence/obligation-classification.isolated.test.ts; isolation manifest
- **Focused tests:** pure unit tests for every class, three-day grace parameterised by stored value (and by a different stored value), legacy unknown, recovery preserves the original default, exemption overlay preserves history, counter drift, loader with fake DB
- **Acceptance criteria:** all eight classes derived correctly; recovered keeps `originalDefault=true`; no date is assumed for null `due_at`; exemption never deletes/edits history; module reads only; TypeScript clean.
- **Boundaries:** no write to the Stage 1 tables; migration written but not applied; no consumer wired to decisions.

## P3 — Behavioural signals and the group-obligation dimension
**Layer:** Behavioural signals · **Status:** Complete (with listed limits)
- **Matrix rows:** M-B01…B18
- **Findings / decisions:** F-01…F-06, F-34, F-37, F-49, F-52
- **Exact defect:** Missed/late/recovered obligations and obligation size are not evidence; payout is a positive signal; admin dissolve is charged to every member; KYC approval/rejection enters as behaviour; default metrics count payment attempts.
- **Smallest safe correction / build:** Class A: `groupObligationEvidence.ts` — per member/group summary from P2 classes (counts with denominators, rates or unknown, recovery duration, consecutive defaults, obligation amount and exposure; minimum 3 assessable). Class B/C narrow corrections: stop the payout positive signal (D-S3-02), stop the admin-dissolve member signal (settled decision 2), stop scoring KYC outcomes as behaviour (D-S3-04). F-06/F-37/F-34 documented: superseded by the dimension; enrichment and unpopulated columns unchanged.
- **Files:** backend/src/lib/groupObligationEvidence.ts; payoutEngine.ts; routes/admin.ts; tests/intelligence/group-obligation-evidence.isolated.test.ts
- **Focused tests:** dimension unit tests (denominators, unknown, originals after recovery, exemptions); static/behavioural tests that the three signals are no longer emitted; regression: groupSavings, transactions group-savings-core, notification event mapping
- **Acceptance criteria:** dimension returns unknown below minimum; a recovery adds evidence and leaves the default; payout/dissolve/KYC code paths emit no behavioural signal but still emit their events; regression green.
- **Boundaries:** no new `behavioral_signals` rows or rule ids; no Trust weight change; events and notifications untouched.

## P4 — Time-based metrics and insufficient-evidence handling
**Layer:** Behavioural metrics / time-based memory · **Status:** Complete (scoped)
- **Matrix rows:** M-C01…C08, C10
- **Findings / decisions:** F-07, F-08, F-26 (helper), D-S3-05
- **Exact defect:** `consistency_score` is 1.0 with fewer than two signals; recovery counts any next positive; no shared notion of sufficiency.
- **Smallest safe correction / build:** Class B: `evidenceSufficiency.ts` (assessSample, confidence from quantity/quality/recency) and `metrics.ts` stores `consistency_score`/`recovery_score`/`predictability` as NULL (unknown) when the window has fewer than the existing minimum signals. Recovery redefinition is documented as superseded by obligation-level recovery (P2/P3); Trust's formula is unchanged.
- **Files:** backend/src/lib/evidenceSufficiency.ts, metrics.ts; tests/intelligence/metrics-unknown.isolated.test.ts
- **Focused tests:** metrics pipeline with fake DB: one signal → consistency NULL; six signals unchanged; helper unit tests; Trust regression harness
- **Acceptance criteria:** one-point windows are unknown not 1.0; windows at/above minimum are numerically unchanged; helper deterministic; TypeScript clean.
- **Boundaries:** windows, decay, streak maths unchanged; no schema change (columns nullable).

## P5 — Financial Capacity, source classification and exposure
**Layer:** Financial Capacity · **Status:** Complete (scoped)
- **Matrix rows:** M-D01…D11
- **Findings / decisions:** F-09, F-21, F-42, F-44, F-45
- **Exact defect:** All credits are income; contributions count as spending; one credit = perfect stability; two credits = perfect rhythm; ledger fetched unpaged (1,000-row cap); no owed/committed/available view.
- **Smallest safe correction / build:** Class B/C: `capacity.ts` pages the ledger, joins `transactions.transaction_type/status`, treats genuine inflow as deposits, peer transfers and resolved suspense credits only, excludes payouts/refunds/reversals/fee reversals/rewards/EF disbursements and the matching group circulation (contributions, EF repayments) and reversed/failed debits, and reports unknown (NULL) stability/rhythm/outflow-consistency below three data points; exclusion totals go to `inputs_snapshot`. New `financialExposure.ts` (owed, committed, available, with unknown flags).
- **Files:** backend/src/lib/capacity.ts, financialExposure.ts; tests/intelligence/capacity-classification.isolated.test.ts
- **Focused tests:** fake-DB capacity pipeline: payout vs salary no longer identical; one deposit → unknown stability; >1,000 entries all read; reversed debit excluded; exposure unit tests
- **Acceptance criteria:** all listed behaviours; a payout does not raise capacity; pagination reads every row; exposure shows unknown when data absent.
- **Boundaries:** formula weights unchanged; dormant outputs left dormant; merchant analysis excluded; frozen-account handling documented, not changed (status vocabulary UNK).

## P6 — Group Behaviour and Group Health
**Layer:** Group Behaviour; Group Health · **Status:** Partially complete (class D items shadow)
- **Matrix rows:** M-F01…F14, M-G01…G09
- **Findings / decisions:** F-14…F-18, F-48, F-54
- **Exact defect:** 30-day Group Behaviour row is lifetime counters; Reputation reads stored labels and names payment completion 'participation'; Health counts unknown members as high-risk with no unknown signal and no collective obligation view.
- **Smallest safe correction / build:** Class A/C (class D items shadow): `groupBehavior.ts` 30-day window uses dated obligation events when available; `groupReputation.ts` preserved and reconnected (additive fields: `originalDefaults`, `paymentCompletionRate`, classification summary; `participation` kept for API compatibility); `groupHealth.ts` returns `unknownCount` additively; new `groupHealthEvidence.ts` collective read model (shadow).
- **Files:** groupBehavior.ts, groupReputation.ts, groupHealth.ts, groupHealthEvidence.ts; tests/intelligence/group-intelligence.isolated.test.ts
- **Focused tests:** fake-DB tests for the 30-day window, Reputation additive fields, composition unknowns, collective read model; regression: groupSavings health/renewal tests
- **Acceptance criteria:** a miss older than 30 days is absent from the 30-day row and present in lifetime; Reputation API unchanged plus new fields; `group_health_score` formula unchanged.
- **Boundaries:** lifetime Group Behaviour score, payout ranking inputs, Health score and the gate are NOT changed (class D, pending approval).

## P7 — Capital Intelligence and Capital Dwell Time
**Layer:** Capital Intelligence · **Status:** Complete (observer)
- **Matrix rows:** M-E01…E09
- **Findings / decisions:** F-22, F-23
- **Exact defect:** Retention metrics unweighted and destination-mixed; later reversals not re-tagged; no observable-state view; dwell undefined.
- **Smallest safe correction / build:** Class A (observer-only): `capitalDwell.ts` — amount-weighted dwell by observable state (idle, committed to group obligations, circulating via internal transfer, deployed to services/fees, withdrawn) from lots and deployments; a deployment whose transaction is reversed *now* is treated as reversed; no yield or productivity inference; no consumer. Existing RPC, tables and `capital_retention_metrics` unchanged.
- **Files:** backend/src/lib/capitalDwell.ts; tests/intelligence/capital-dwell.isolated.test.ts
- **Focused tests:** pure unit tests for each state, weighting, reversal-now, idle with no deployments, empty input; static test that nothing in decision modules imports it
- **Acceptance criteria:** states and weights correct; observer-only guard passes; SQL untouched.
- **Boundaries:** SQL not executed (no PostgreSQL); cursor safety (M-E08) stays Verify-with-database.

## P8 — Trust Engine calculations and memory
**Layer:** Trust Engine · **Status:** Complete (shadow evidence)
- **Matrix rows:** M-H01…H12
- **Findings / decisions:** F-10, F-11, F-12, F-13
- **Exact defect:** Trust cannot show whether its inputs were sufficient or what lifetime obligation evidence exists; rise/fall caps are per computation; recovery/severe mechanisms inert.
- **Smallest safe correction / build:** Class A/C: Trust's `inputs_snapshot` gains an `evidence` block (signal sufficiency, capacity knowns, obligation summary as shadow, model note). Score formula, weights, bands, caps unchanged (class D: time-bound caps pending approval; inert recovery/severe documented as Verify).
- **Files:** backend/src/lib/trust.ts; tests/intelligence/trust-evidence.isolated.test.ts
- **Focused tests:** fake-DB Trust runs: score identical to before for identical inputs (characterisation), snapshot contains evidence block, fail-open when obligation read fails
- **Acceptance criteria:** numeric Trust outputs unchanged for identical inputs; snapshot additive; no new decision reads the shadow block.
- **Boundaries:** no formula/weight/threshold/band change.

## P9 — KYC, verified identity and Financial Identity
**Layer:** KYC and verified identity; Financial Identity · **Status:** Complete (scoped; identity-security items escalated)
- **Matrix rows:** M-I01…I11, M-J01…J09
- **Findings / decisions:** F-24…F-32, F-35
- **Exact defect:** Identity has no verified facts; confidence is row presence; composite implies identity; no domain separation.
- **Smallest safe correction / build:** Class A/B: `financialIdentityRecord.ts` builds the four-part record (verified facts from KYC tables, observed history, calculated assessments with window/confidence/version/evidence refs, unknown list); legacy composite shown as such. `financialIdentity.ts` confidence uses sufficiency (quantity/quality/recency) instead of row presence. Hashing, uniqueness, field locking and liveness-match retention are class E: escalated, not implemented.
- **Files:** financialIdentityRecord.ts, financialIdentity.ts; tests/intelligence/financial-identity-record.isolated.test.ts
- **Focused tests:** record builder with fake DB (all four parts, unknowns explicit); confidence cases (one deposit no longer 'high'); no secrets/hashes in the record
- **Acceptance criteria:** four parts distinct; every assessment has date, confidence, version and evidence reference where one exists; no BVN/NIN/hash exposed.
- **Boundaries:** no route added; composite weights unchanged; no auth-flow change.

## P10 — Validate downstream decision consumers
**Layer:** Decision consumers · **Status:** Complete
- **Matrix rows:** M-L01…L09, C10
- **Findings / decisions:** F-17, F-19, F-39, F-40, F-43
- **Exact defect:** Decisions must not silently change or silently consume shadow/observer outputs.
- **Smallest safe correction / build:** Class A: guard tests (decision modules do not import observer/shadow modules; Financial Identity not a consumer) and a full regression of rules, ranking, payout, leadership and snapshot suites.
- **Files:** tests/intelligence/decision-consumers.isolated.test.ts
- **Focused tests:** static import guard; existing groupSavings/rules/decision-snapshot/transactions suites
- **Acceptance criteria:** guard passes; regression green; eligibility outcomes unchanged by this programme except through the three explicitly named signal corrections.
- **Boundaries:** no eligibility/ranking/leadership code touched.

## P11 — Deferred register
**Layer:** Deferred · **Status:** Deferred (retained)
- **Matrix rows:** M-K01…K10, A02, B13, D11, E06, E09, F04
- **Findings / decisions:** F-51, F-36 (blocked)
- **Exact defect:** n/a
- **Smallest safe correction / build:** No implementation: deferral retained in Section 7.
- **Files:** none
- **Focused tests:** n/a
- **Acceptance criteria:** every deferred row/finding retains DEFERRED with reason.
- **Boundaries:** referral and lending untouched.


---

# 6. Definitions recorded for dimensions without implementation (D-S3-14)

*Definitions only — no column is populated and no score uses them.* **Conduct after a payout:** neutral facts — obligations still being met in the same and other groups, EF debt state, rotation completion; never "spent vs saved". **Reinvestment:** continued participation in group savings after a payout (rejoining/renewal), not a judgement of any withdrawal. **Financial discipline:** fulfilment timing of *inferred* recurring obligations (`obligations.ts`), kept labelled as inferred. **Leadership effectiveness:** outcomes under a leader (collective fulfilment, retention, completion) reported with the group's context, never attributed without it. **Participation beyond payments:** no product surface produces such evidence today; stays unpopulated until the product records it.

---

# 7. Deferred work and explicit exclusions

Referral and group-invitation intelligence (including M-K01…M-K10, F-51, D-S3-19) · merchant cash-flow intelligence, merchant accounting, inventory finance, working-capital assessment (incl. merchant part of D-S3-16) · lending products and decisions (Financial Identity is never a decision engine) · partial contribution payments · seasonal/resilience models (M-D11) · transaction state history (M-A02) · participation signals needing absent product surfaces (M-B13) · payer capture pending provider payload (M-A16, D-S1-08) · BVN/NIN keyed hash and uniqueness, identity-field locking, liveness match retention (escalated, class E) · time-bound Trust caps, GBM consistency semantics, Health composition and any eligibility/ranking change (class D, pending founder approval) · signal-row immutability (decay job redesign) · correction path for contributions/payouts (needs a money-record policy) · hosted/PostgreSQL verification of SQL (cursor ordering M-E08).

---

# 8. Phase results (filled as executed)

### P1 — Evidence protection and integrity
- **Status:** Complete
- **Files created/modified:** modified backend/src/lib/events.ts; created tests/intelligence/events-integrity.isolated.test.ts
- **Tests run:** events-integrity (8 tests) pass; Stage 1 evidence + reliability + decision-snapshot + guard batch: 24 files, 394 pass (the 2 manifest-guard failures in that batch were my own manifest listing files not yet created; fixed and re-run green)
- **Defects confirmed and fixes:** F-33: hash was not recomputable (Date.now() unstored), verifier saw links only, emission failure only logged. Fixed additively (v2 hash from stored fields, fork and content counters, bookkeeping report). Mutation M1 detected.
- **Limitations / unverified:** legacy events cannot be told from altered ones (reported as unverified, never verified); concurrent-emit fork is DETECTED not prevented
- **Migrations written (unapplied):** none
- **Safety boundaries preserved:** yes

### P2 — Obligation history and derived classifications
- **Status:** Complete
- **Files created/modified:** created lib/obligationClassification.ts, lib/obligationExemptions.ts, supabase/migrations/20261102100000_group_obligation_exemptions.sql (unapplied), tests/intelligence/obligation-classification.isolated.test.ts
- **Tests run:** obligation-classification (12 tests) pass; mutation M2 detected
- **Defects confirmed and fixes:** F-46: no consumer of the Stage 1 log; F-38/F-47/F-53: unknown timing, stored grace, no exemption mechanism. Built read-only derivation, exemption overlay, counter drift report.
- **Limitations / unverified:** reader and classifier verified against a fake database only; the Stage 1 log's real rows were not read; the exemption table has never been created anywhere; nothing records exemptions yet (procedure to approve)
- **Migrations written (unapplied):** 20261102100000_group_obligation_exemptions.sql - WRITTEN, NOT APPLIED, never run
- **Safety boundaries preserved:** yes

### P3 — Behavioural signals and the group-obligation dimension
- **Status:** Complete (with listed limits)
- **Files created/modified:** created lib/groupObligationEvidence.ts, tests/intelligence/group-obligation-evidence.isolated.test.ts; modified lib/payoutEngine.ts, routes/admin.ts, lib/outwardPayments.ts, lib/withdrawalRelease.ts, lib/strandedTransactionRecovery.ts, routes/wallet.ts (behavioural signals removed; events kept)
- **Tests run:** group-obligation-evidence (12 tests) pass; regression batch (intelligence, guard, recovery, transactions, dashboard, notification, contribute route): 26 files, 428 pass, 6 expected-fail; full suite later green. Mutations M3, M4 detected
- **Defects confirmed and fixes:** F-01..F-06: payout +0.5, admin dissolve, KYC outcomes and confirmed provider/admin withdrawal reversals scored as member behaviour; missed/late/recovered/size invisible. Corrected the five attributions; added the distinct dimension.
- **Limitations / unverified:** the dimension is a shadow read model: Trust and Group Behaviour weights are NOT fed (class D, pending approval); the +1.0 contribution signal is unchanged; TRANSFER_FAILED/DEPOSIT_FAILED left because their cause is not confirmed in code; enrichment mutation (F-37) and legacy default metric (F-06) unchanged; repayment/reinvestment/leadership/participation only defined
- **Migrations written (unapplied):** none
- **Safety boundaries preserved:** yes - no money movement, ledger or RPC code touched (signal calls only)

### P4 — Time-based metrics and insufficient-evidence handling
- **Status:** Complete (scoped)
- **Files created/modified:** created lib/evidenceSufficiency.ts, tests/intelligence/metrics-unknown.isolated.test.ts; modified lib/metrics.ts
- **Tests run:** metrics-unknown (7 tests) pass; mutations M6, M8 detected
- **Defects confirmed and fixes:** F-07 (partly): consistency/volatility reported 1.0/0 for fewer than five signals -> NULL (unknown). Numbers at/above the floor verified unchanged.
- **Limitations / unverified:** streak, recovery-definition, trend and decay consolidation NOT changed (recovery handled at obligation level in P2/P3); Trust treats NULL as 0 contribution, so thin-evidence users score lower
- **Migrations written (unapplied):** none
- **Safety boundaries preserved:** yes

### P5 — Financial Capacity, source classification and exposure
- **Status:** Complete (scoped)
- **Files created/modified:** created lib/financialExposure.ts, tests/intelligence/capacity-classification.isolated.test.ts; modified lib/capacity.ts
- **Tests run:** capacity-classification (9 tests) pass; mutation M5 detected
- **Defects confirmed and fixes:** F-21/F-09/F-45/F-44: every credit was income; one credit = perfect stability; ledger read stopped at 1,000 rows; no owed/committed/available view. Fixed: source classification, unknown below 3 points, paged read, exposure read model.
- **Limitations / unverified:** capacity values change for existing users (settled decision 1 + classification); frozen accounts still skipped (status vocabulary unverified); scheduled payments excluded from committed; dormant outputs left dormant; real data not read
- **Migrations written (unapplied):** none
- **Safety boundaries preserved:** yes

### P6 — Group Behaviour and Group Health
- **Status:** Partially complete (class D items shadow)
- **Files created/modified:** created lib/groupHealthEvidence.ts, tests/intelligence/group-intelligence.isolated.test.ts; modified lib/groupBehavior.ts, lib/groupReputation.ts, lib/groupHealth.ts
- **Tests run:** group-intelligence (8 tests) pass; mutation M7 detected; Group Health score characterised at 81 for a fixed scenario
- **Defects confirmed and fixes:** F-15 (30-day = lifetime) fixed; F-48 Reputation preserved and reconnected additively; F-18 unknown members reported (score unchanged); collective view separates removed members.
- **Limitations / unverified:** Group Behaviour consistency (F-14), peer/position/creator terms (F-17), Health composition and the gate (F-18, G04, G09) UNCHANGED - they alter payout ranking or the early-payout gate and need founder approval; Reputation field rename not done (API)
- **Migrations written (unapplied):** none
- **Safety boundaries preserved:** yes

### P7 — Capital Intelligence and Capital Dwell Time
- **Status:** Complete (observer)
- **Files created/modified:** created lib/capitalDwell.ts, tests/intelligence/capital-dwell.isolated.test.ts
- **Tests run:** capital-dwell (7 tests) pass; mutation M9 detected; observer-only guard
- **Defects confirmed and fixes:** F-22: unweighted metrics, later reversals not honoured, no observable state. Observer built per settled decision 4.
- **Limitations / unverified:** SQL/RPC not executed (no PostgreSQL); stored reversal tag and capital_retention_metrics unchanged; cursor ordering (M-E08) untested; no consumer by design; Capital Dwell Time's use still to be validated with real data
- **Migrations written (unapplied):** none
- **Safety boundaries preserved:** yes

### P8 — Trust Engine calculations and memory
- **Status:** Complete (shadow evidence)
- **Files created/modified:** modified lib/trust.ts; created tests/intelligence/trust-evidence.isolated.test.ts
- **Tests run:** trust-evidence (6 tests) pass; characterisation of scores 0.40/0.70/0.90 and the 0.20/0.30 rise cap; mutation M11 detected
- **Defects confirmed and fixes:** F-10..F-13: Trust could not show what it saw; evidence block added to inputs_snapshot (fail-open).
- **Limitations / unverified:** formula, weights, bands, 30-day window and per-computation caps UNCHANGED (class D, pending approval); recovery/severe mechanisms remain inert; one extra read per Trust computation
- **Migrations written (unapplied):** none
- **Safety boundaries preserved:** yes

### P9 — KYC, verified identity and Financial Identity
- **Status:** Complete (scoped; identity-security items escalated)
- **Files created/modified:** created lib/financialIdentityRecord.ts, tests/intelligence/financial-identity-record.isolated.test.ts; modified lib/financialIdentity.ts
- **Tests run:** financial-identity-record (8 tests) pass; mutations M8, M10 detected
- **Defects confirmed and fixes:** F-24/F-26: no verified facts; confidence from row presence. Built the four-part record (no hashes/numbers); confidence now weakest-link over quantity, recency, quality.
- **Limitations / unverified:** BVN/NIN keyed hash, uniqueness, locking edited verified fields, liveness match retention (F-29..F-31, F-35) ESCALATED, not implemented; composite weights and stored class names unchanged; no route exposes the record
- **Migrations written (unapplied):** none
- **Safety boundaries preserved:** yes

### P10 — Validate downstream decision consumers
- **Status:** Complete
- **Files created/modified:** created tests/intelligence/decision-consumers.isolated.test.ts
- **Tests run:** decision-consumers (23 tests) pass; mutations M11, M12 detected; full isolated suite green
- **Defects confirmed and fixes:** none found: eligibility, ranking, promotion, leadership and Health rules verified unchanged; no decision imports a shadow/observer module
- **Limitations / unverified:** guards are source-level; behavioural proof is the existing decision suites
- **Migrations written (unapplied):** none
- **Safety boundaries preserved:** yes

### P11 — Deferred register
- **Status:** Deferred (retained)
- **Files created/modified:** none
- **Tests run:** n/a
- **Defects confirmed and fixes:** n/a
- **Limitations / unverified:** referral, invitation, merchant, lending, payer capture (blocked on D-S1-08), transaction state history, correction path
- **Migrations written (unapplied):** none
- **Safety boundaries preserved:** yes


---

# 9. Completeness reconciliation

Check run by the document builder against the matrix file: **every matrix row ID, finding F-01…F-54 and decision D-S3-01…19 appears in Sections 10–12**.

| Intelligence layer | Execution phase(s) | Matrix rows assigned |
|---|---|---|
| Financial evidence & obligation history | P1, P2 | P1: 12; P2: 6 |
| Behavioural signals | P3 | P3: 17 |
| Time-based memory / behavioural metrics | P4 | P4: 8 |
| Financial Capacity | P5 | P5: 10 |
| Capital Intelligence & Capital Dwell Time | P7 | P7: 7 |
| Group Behaviour | P6 | P6: 21 |
| Group Health | P6 | P6: 21 |
| Trust Engine | P8 | P8: 12 |
| KYC & verified identity | P9 | P9: 20 |
| Financial Identity | P9 | P9: 20 |
| Downstream decision consumers | P10 | P10: 10 |
| Deferred (referral, merchant, lending) | P11 | P11: 18 |

Total matrix rows traced: **141** (assigned across P1–P11: P1=12, P2=6, P3=17, P4=8, P5=10, P6=21, P7=7, P8=12, P9=20, P10=10, P11=18). Financial Capacity (P5) is a separate phase from Capital Intelligence (P7); Group Behaviour and Group Health are separate sub-scopes of P6; no layer is merged into another.

---

# 10. Traceability — every matrix row

*Phase = execution phase; Action = matrix action; Verification = test or evidence; Final status is written when the phase is executed.*

| Row | Requirement | Class (baseline) | Action | Phase | Verification / evidence | Final status |
|---|---|---|---|---|---|---|
| M-A01 | Transaction record with idempotent state machine | EXISTING AND VERIFIED | Preserve | P1 | events-integrity test; Stage 1 evidence suite | Preserved (no change); regression green |
| M-A02 | Transaction state **history** (pending→failed→retried) | MISSING | Defer | P11 | Section 7 (deferred) | Deferred |
| M-A03 | Immutable, hash-chained ledger | EXISTING AND VERIFIED | Preserve | P1 | events-integrity test; Stage 1 evidence suite | Preserved (no change); regression green |
| M-A04 | Accounts, payment references, transaction attempts | EXISTING AND VERIFIED | Preserve | P1 | events-integrity test; Stage 1 evidence suite | Preserved (no change); regression green |
| M-A05 | Event record with provable integrity | EXISTING BUT DEFECTIVE | Correct | P1 | events-integrity test; Stage 1 evidence suite | Complete (v2 hash, fork and content counters, failure reported); legacy events stay unverifiable |
| M-A06 | Obligation row (current state per member per cycle) | EXISTING BUT DEFECTIVE | Preserve (as current state) | P1 | events-integrity test; Stage 1 evidence suite | Preserved as current state |
| M-A07 | Append-only obligation history incl. miss, recovery linked to the miss | EXISTING AND VERIFIED | Preserve | P1 | events-integrity test; Stage 1 evidence suite | Preserved; Stage 1 tests green |
| M-A08 | Consumption of M-A07 by intelligence | MISSING | Connect | P2 | obligation-classification test | Complete (loader + classification consume the log) |
| M-A09 | Schedule, payout-recipient and promotion history | EXISTING AND VERIFIED | Preserve; Connect | P1 | events-integrity test; Stage 1 evidence suite | Preserved; connection to payout conduct not built (defined in §6) |
| M-A10 | Emergency Fund debts and repayments | EXISTING AND VERIFIED | Preserve | P1 | events-integrity test; Stage 1 evidence suite | Preserved (no change); regression green |
| M-A11 | Member counters (made, missed, streak) | EXISTING BUT DEFECTIVE | Correct | P2 | obligation-classification test | Partially complete (read-only drift report; counters still read-then-write) |
| M-A12 | Derived timeliness classes (early, on time, late within grace, late af | MISSING | Build | P2 | obligation-classification test | Complete |
| M-A13 | Membership status history | EXISTING AND VERIFIED | Preserve | P1 | events-integrity test; Stage 1 evidence suite | Preserved (no change); regression green |
| M-A14 | Evidence-based rotation completion (verified vs attested turns) | EXISTING AND VERIFIED | Preserve | P1 | events-integrity test; Stage 1 evidence suite | Preserved (no change); regression green |
| M-A15 | Correction path for a contribution/payout | MISSING | Build (design first) | P11 | Section 7 (deferred) | Not executed - design needed (touches money records); escalated |
| M-A16 | Counterparty/payer on inbound deposits | MISSING | Verify (provider payload), then Build | P11 | Section 7 (deferred) | Blocked - provider payload (D-S1-08) |
| M-A17 | Evidence monitoring (divergence, capture failures, snapshot gaps) | EXISTING AND VERIFIED | Preserve | P1 | events-integrity test; Stage 1 evidence suite | Preserved (no change); regression green |
| M-A18 | Legacy obligations without a due date | EXISTING BUT DEFECTIVE | Correct | P2 | obligation-classification test | Complete in derivation (unknown_timing); live status label unchanged |
| M-A19 | Fee, refund, reversal, reward transaction types kept distinct | EXISTING AND VERIFIED | Preserve | P1 | events-integrity test; Stage 1 evidence suite | Preserved (no change); regression green |
| M-B01 | Idempotent, saturation-aware signal emission | EXISTING AND VERIFIED | Preserve | P3 | group-obligation-evidence test | Preserved (no change); regression green |
| M-B02 | Signal rules for daily money | EXISTING BUT DEFECTIVE | Correct | P3 | group-obligation-evidence test | Partially complete - confirmed provider/admin reversals no longer scored; cause-unconfirmed transfer/deposit failures unchanged **[2026-11-03 (Area C): the remaining cause-unconfirmed failure signals (provider-rejected deposit, webhook failure, ledger-error transfer, manual-review rejection) now pass through a member-cause gate; failure cause recorded on the event payload. Isolated tests only.]** **[2026-11-03 follow-up: member cause now needs supporting evidence (code + migration CHECK); conflicting causes reported and never charged; operational rules await approval (STAGE3_FOLLOWUP section 3)]** |
| M-B03 | **Missed contribution** signal | MISSING | Build | P3 | group-obligation-evidence test | Complete as a distinct dimension (shadow; not a Trust input) |
| M-B04 | **Late contribution** distinguished | EXISTING BUT DEFECTIVE | Correct | P3 | group-obligation-evidence test | Complete in the dimension; the +1.0 contribution signal itself is unchanged |
| M-B05 | **Recovered contribution** as additional evidence | PARTIALLY IMPLEMENTED | Connect | P3 | group-obligation-evidence test | Complete in the dimension |
| M-B06 | Contribution **amount vs obligation** | EXISTING BUT DEFECTIVE | Correct; Build (obligation size) | P3 | group-obligation-evidence test | Partially complete - obligation size/exposure in the dimension; signal unchanged |
| M-B07 | **Timeliness** | DESIGNED BUT DORMANT | Connect | P3 | group-obligation-evidence test | Complete in the dimension (timing classes); signal parameter stays dormant |
| M-B08 | Repayment behaviour | MISSING | Build | P3 | group-obligation-evidence test | Defined only (Section 6); not built |
| M-B09 | Conduct after receiving a payout | DESIGNED BUT DORMANT + PARTIALLY IMPLEMENTED | Verify (definition); Build | P3 | group-obligation-evidence test | Defined only; payout receipt made neutral |
| M-B10 | Reinvestment | DESIGNED BUT DORMANT | Verify (definition) | P3 | group-obligation-evidence test | Defined only (Section 6) |
| M-B11 | Financial discipline | PARTIALLY IMPLEMENTED | Preserve; Verify | P3 | group-obligation-evidence test | Preserved; verification of real data pending |
| M-B12 | Leadership effectiveness | DESIGNED BUT DORMANT | Verify (definition); Build | P3 | group-obligation-evidence test | Defined only (Section 6) |
| M-B13 | Participation beyond payments | DESIGNED BUT DORMANT | Verify (what counts); Defer until a product surface exists | P11 | Section 7 (deferred) | Deferred (no product surface) |
| M-B14 | Free-rider / churn / debt-interference enrichment | EXISTING BUT DEFECTIVE | Correct | P3 | group-obligation-evidence test | Verified, unchanged and documented (needs side-table redesign) |
| M-B15 | Default metrics on signals | EXISTING BUT DEFECTIVE | Correct | P3 | group-obligation-evidence test | Partially complete - superseded by the obligation dimension; legacy default metric unchanged |
| M-B16 | Payout receipt neutral | EXISTING BUT DEFECTIVE | Correct | P3 | group-obligation-evidence test | Complete (payout signal removed; event kept) |
| M-B17 | Admin/KYC events kept out of behaviour | EXISTING BUT DEFECTIVE | Correct | P3 | group-obligation-evidence test | Complete (dissolve and KYC signals removed; events kept) |
| M-B18 | Unpopulated fields/parameters/rules inventory | DESIGNED BUT DORMANT | Verify (keep or retire) | P3 | group-obligation-evidence test | Verified: kept as designed, no change |
| M-C01 | 7/30/90-day and lifetime windows per context | EXISTING AND VERIFIED | Preserve | P4 | metrics-unknown test | Preserved (no change); regression green |
| M-C02 | Consistency/regularity | EXISTING BUT DEFECTIVE | Correct | P4 | metrics-unknown test | Complete (unknown below the existing floor; unchanged at/above) |
| M-C03 | Streaks | EXISTING BUT DEFECTIVE | Correct | P4 | metrics-unknown test | Not executed - documented; streak maths unchanged |
| M-C04 | Recovery | EXISTING BUT DEFECTIVE | Correct | P4 | metrics-unknown test | Not executed in metrics; obligation-level recovery delivered in P2/P3 |
| M-C05 | Behavioural change/trend | PARTIALLY IMPLEMENTED | Correct | P4 | metrics-unknown test | Not executed |
| M-C06 | Recency and decay | EXISTING BUT DEFECTIVE | Correct | P4 | metrics-unknown test | Not executed - decay consolidation/row mutation deferred |
| M-C07 | Insufficient-evidence handling | EXISTING BUT DEFECTIVE | Correct | P4 | metrics-unknown test | Complete for metrics, capacity and Identity confidence; Group Behaviour score is shadow (class D) |
| M-C08 | Score reproducibility | EXISTING AND VERIFIED | Preserve | P4 | metrics-unknown test | Preserved (no change); regression green |
| M-C09 | Obligation-level reproducibility | PARTIALLY IMPLEMENTED | Connect | P2 | obligation-classification test | Complete (classification over dated evidence) |
| M-C10 | Decision explainability | DESIGNED BUT DORMANT | Preserve; Verify (release gate) | P10 | decision-consumers guard + decision regression | Preserved; release gate unchanged |
| M-D01 | Classify each credit: external deposit, peer transfer in, **group payo | PARTIALLY IMPLEMENTED | Connect | P5 | capacity-classification test | Complete |
| M-D02 | Classify each debit: contribution, EF repayment, fee, bill, airtime/da | PARTIALLY IMPLEMENTED | Connect | P5 | capacity-classification test | Complete |
| M-D03 | Genuine-inflow estimate | EXISTING BUT DEFECTIVE | Correct | P5 | capacity-classification test | Complete |
| M-D04 | Small-sample safety | EXISTING BUT DEFECTIVE | Correct | P5 | capacity-classification test | Complete |
| M-D05 | Balance patterns | EXISTING BUT DEFECTIVE | Correct | P5 | capacity-classification test | Verified: balances describe money held; left unchanged (documented) |
| M-D06 | Outstanding obligations, committed amounts, available funds per person | MISSING | Build | P5 | capacity-classification test | Complete as a read model (scheduled payments excluded and listed as unknown) |
| M-D07 | Complete ledger retrieval for capacity | EXISTING BUT DEFECTIVE | Correct | P5 | capacity-classification test | Complete (paged) |
| M-D08 | Frozen accounts handled | EXISTING BUT DEFECTIVE | Correct | P5 | capacity-classification test | Not executed - account-status vocabulary not verified |
| M-D09 | Fees and utility payments classified | PARTIALLY IMPLEMENTED | Connect | P5 | capacity-classification test | Complete |
| M-D10 | Dormant capacity outputs | DESIGNED BUT DORMANT | Verify (use or retire) | P5 | capacity-classification test | Verified: kept dormant |
| M-D11 | Seasonal/resilience | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-E01 | Capital lots and deployments | EXISTING AND VERIFIED | Preserve | P7 | capital-dwell test | Preserved (no change); regression green |
| M-E02 | FIFO as allocation | EXISTING AND VERIFIED | Preserve | P7 | capital-dwell test | Preserved (no change); regression green |
| M-E03 | Reversal awareness | EXISTING BUT DEFECTIVE | Correct | P7 | capital-dwell test | Complete in the observer (reversal read now); stored tagging/SQL unchanged |
| M-E04 | Retention metrics | EXISTING BUT DEFECTIVE | Correct | P7 | capital-dwell test | Complete in the observer (amount-weighted); stored table unchanged |
| M-E05 | **Capital Dwell Time definition** | UNKNOWN / NOT VERIFIED | Verify (founder definition) | P7 | capital-dwell test | Scoped by settled decision 4 and implemented as an observer; use still to be validated |
| M-E06 | Provenance/ownership/earned-vs-borrowed | MISSING | Defer (needs counterparty evidence) | P11 | Section 7 (deferred) | Deferred (needs counterparty evidence) |
| M-E07 | Consumers | DESIGNED BUT DORMANT | Preserve (observer-only) | P7 | capital-dwell test | Preserved: observer-only (guard test) |
| M-E08 | Cursor ordering safety | UNKNOWN / NOT VERIFIED | Verify | P7 | capital-dwell test | Not executed - needs a database concurrency test |
| M-E09 | Merchant/business capital analysis | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-F01 | Fulfilment rate (obligation-level) | EXISTING BUT DEFECTIVE | Correct; Connect (preserve Reputation) | P6 | group-intelligence test | Partially complete - Reputation reconnected additively; Group Behaviour lifetime score unchanged (class D) |
| M-F02 | Default rate | PARTIALLY IMPLEMENTED | Connect | P6 | group-intelligence test | Complete in Reputation obligationEvidence and the dimension |
| M-F03 | On-time and late payment rates | PARTIALLY IMPLEMENTED | Correct (preserve Reputation structure) | P6 | group-intelligence test | Complete in Reputation obligationEvidence and the dimension |
| M-F04 | Partial payment | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-F05 | Recovered defaults | PARTIALLY IMPLEMENTED | Connect | P6 | group-intelligence test | Complete (originalDefaults, recovery in the dimension) |
| M-F06 | Recovery rate and recovery time | MISSING | Build | P2 | obligation-classification test | Complete (recovery duration) |
| M-F07 | Consecutive defaults | EXISTING AND VERIFIED | Preserve | P6 | group-intelligence test | Preserved (no change); regression green |
| M-F08 | Outstanding exposure | PARTIALLY IMPLEMENTED | Connect | P6 | group-intelligence test | Complete (exposure view and dimension) |
| M-F09 | Group completion and renewal | EXISTING BUT DEFECTIVE | Correct | P6 | group-intelligence test | Not executed - rename would break the API; additive aliases added **[2026-11-03 (Area A): lifetime completed-cycle counts (user and group), verified and attested apart, via lib/completedCycles.ts. Isolated tests only; no schema or API rename.]** |
| M-F10 | Participation beyond payment | DESIGNED BUT DORMANT | Verify (what counts) | P6 | group-intelligence test | Defined only (Section 6) **[2026-11-03 (Area D): payout-position, early/reassigned-payout and composition descriptions built (descriptive only). What counts as participation beyond payment remains a founder definition.]** |
| M-F11 | Leadership effectiveness | EXISTING BUT DEFECTIVE | Correct | P6 | group-intelligence test | Not executed - class D **[2026-11-03 (Area D): leader's own obligation record described apart from the group's (describeLeadership). Any use as a leadership rule remains unapproved.]** |
| M-F12 | Historical windows | EXISTING BUT DEFECTIVE | Correct | P6 | group-intelligence test | Complete (30-day window from dated evidence) |
| M-F13 | Individual vs group attribution | EXISTING BUT DEFECTIVE | Correct | P6 | group-intelligence test | Not executed - class D (pending approval) **[2026-11-03 (Area D): per-member share of group defaults described (attributeDefaults), no threshold. Using it for scoring remains unapproved.]** |
| M-F14 | Missing evidence ≠ perfect | EXISTING BUT DEFECTIVE | Correct | P6 | group-intelligence test | Shadow - the dimension reports unknown; the legacy score is unchanged (class D) **[2026-11-03 (Area B): Trust now records which inputs were unmeasured and read as zero (unknown_inputs_read_as_zero), incl. the opposite hazard (failure_ratio). Formula unchanged; changing NULL-reads-as-0 would alter scores and awaits approval.]** **[2026-11-03 follow-up: also found that success_ratio/failure_ratio are computed from tiny samples (<5 signals) and read as a measured perfect record; quantified in STAGE3_FOLLOWUP section 2; no change made, option D awaits approval]** |
| M-F15 | Post-payout obligation performance (added 2026-11-03; additional to the 141 original rows) | PARTIALLY IMPLEMENTED (baseline) | Build | P6 | post-payout-performance test (22) | Complete as an observer (post-payout-v1); isolated tests only **[2026-11-03 follow-up: observer built (lib/postPayoutPerformance.ts), stored as evidence in group_behavior_metrics.inputs_snapshot.post_payout_performance; 22 isolated tests; existing post_payout_continuation boolean unchanged. Detail: STAGE3_FOLLOWUP_2026-11-03.md section 1.]** |
| M-G01 | Collective contribution fulfilment | EXISTING BUT DEFECTIVE | Correct | P6 | group-intelligence test | Complete as a shadow read model |
| M-G02 | Default and recovery patterns | PARTIALLY IMPLEMENTED | Build | P6 | group-intelligence test | Complete as a shadow read model |
| M-G03 | Group maturity | EXISTING AND VERIFIED | Preserve | P6 | group-intelligence test | Preserved (no change); regression green |
| M-G04 | Member composition | EXISTING BUT DEFECTIVE | Correct | P6 | group-intelligence test | Partially complete - unknownCount reported; score unchanged (class D) **[2026-11-03 (Area D): describeComposition reports unknown members apart from low/medium/high. Health score treatment unchanged.]** |
| M-G05 | Retention and churn | MISSING | Build | P6 | group-intelligence test | Complete as a shadow read model |
| M-G06 | Outstanding exposure | PARTIALLY IMPLEMENTED | Connect | P6 | group-intelligence test | Partially complete - exposure view; Health penalty unchanged |
| M-G07 | Removed-member attribution | EXISTING BUT DEFECTIVE | Correct | P6 | group-intelligence test | Complete (removed members reported separately, history kept) |
| M-G08 | Unknown/insufficient evidence | EXISTING BUT DEFECTIVE | Correct | P6 | group-intelligence test | Partially complete - unknownCount; neutral defaults unchanged (class D) **[2026-11-03 (Area D/B): unknown composition and unknown Trust inputs are now separately reportable; neutral defaults unchanged (class D).]** |
| M-G09 | Health as a gate | EXISTING AND VERIFIED | Verify (founder decision) | P6 | group-intelligence test | Verify - founder decision; gate unchanged |
| M-H01 | Inputs and weights (65/35) | EXISTING AND VERIFIED | Preserve | P8 | trust-evidence test | Preserved; characterised by test |
| M-H02 | Behaviour/capacity overlap | EXISTING BUT DEFECTIVE | Correct | P8 | trust-evidence test | Not executed - class D |
| M-H03 | Confidence | EXISTING AND VERIFIED | Preserve; Build (quality dimension) | P8 | trust-evidence test | Partially complete - sufficiency recorded in the snapshot; confidence formula unchanged |
| M-H04 | Recovery treatment | DESIGNED BUT DORMANT | Verify (decide whether to implement) | P8 | trust-evidence test | Verified inert; decision pending |
| M-H05 | Penalties | EXISTING AND VERIFIED | Preserve | P8 | trust-evidence test | Preserved (no change); regression green |
| M-H06 | Age/maturity | EXISTING AND VERIFIED | Preserve | P8 | trust-evidence test | Preserved (no change); regression green |
| M-H07 | Historical windows | EXISTING AND VERIFIED | Verify (founder decision) | P8 | trust-evidence test | Verified unchanged; decision recorded (D-S3-09) |
| M-H08 | Rate limits | EXISTING BUT DEFECTIVE | Correct | P8 | trust-evidence test | Not executed - class D; documented and characterised |
| M-H09 | Group-obligation evidence in Trust | MISSING | Connect | P8 | trust-evidence test | Complete as shadow evidence (not a score input) |
| M-H10 | Existing consumers | EXISTING AND VERIFIED | Verify (after corrections) | P8 | decision-consumers guard + decision regression | Verified (guard + regression) |
| M-H11 | Explainability | EXISTING AND VERIFIED | Correct | P8 | trust-evidence test | Partially complete - evidence block added to the snapshot |
| M-H12 | Dormant outputs | DESIGNED BUT DORMANT | Preserve (keep dormant) | P8 | trust-evidence test | Preserved (kept dormant) |
| M-I01 | BVN/NIN verification | EXISTING AND VERIFIED | Preserve | P9 | financial-identity-record test | Preserved (no change); regression green |
| M-I02 | Liveness | PARTIALLY IMPLEMENTED | Correct | P9 | financial-identity-record test | Escalated - needs a schema change (class E) |
| M-I03 | Verified identity fields kept as verified | EXISTING BUT DEFECTIVE | Correct | P9 | financial-identity-record test | Escalated - customer-facing (class E); record labels edited fields as user-provided |
| M-I04 | Identity correction history | MISSING | Build | P9 | financial-identity-record test | Escalated (class E) |
| M-I05 | Hashing | EXISTING BUT DEFECTIVE | Correct | P9 | financial-identity-record test | Escalated - key management (class E) |
| M-I06 | Uniqueness | MISSING | Build | P9 | financial-identity-record test | Escalated - affects onboarding (class E) |
| M-I07 | Duplicate-identity detection signals | EXISTING AND VERIFIED | Preserve; Verify | P9 | financial-identity-record test | Preserved; effectiveness unverified |
| M-I08 | Device binding | EXISTING AND VERIFIED | Preserve | P9 | financial-identity-record test | Preserved (no change); regression green |
| M-I09 | Separation of identity from behavioural merit | EXISTING BUT DEFECTIVE | Correct | P9 | financial-identity-record test | Complete in the record; KYC outcomes no longer behaviour (P3) |
| M-I10 | Verification timestamps/provider | EXISTING AND VERIFIED | Preserve | P9 | financial-identity-record test | Preserved (no change); regression green |
| M-I11 | Provider payload / NIN-only answer | UNKNOWN / NOT VERIFIED | Verify | P9 | financial-identity-record test | Blocked - VFD |
| M-J01 | Verified facts block | MISSING | Build | P9 | financial-identity-record test | Complete |
| M-J02 | Observed patterns / calculated assessments / unknown as separate domai | MISSING | Build | P9 | financial-identity-record test | Complete |
| M-J03 | Score and weights | EXISTING BUT DEFECTIVE | Correct | P9 | financial-identity-record test | Not executed - composite weights unchanged; labelled legacy in the record |
| M-J04 | Confidence | EXISTING BUT DEFECTIVE | Correct | P9 | financial-identity-record test | Complete |
| M-J05 | Evidence references | EXISTING AND VERIFIED | Preserve | P9 | financial-identity-record test | Preserved (no change); regression green |
| M-J06 | Snapshots/history | PARTIALLY IMPLEMENTED | Correct | P9 | financial-identity-record test | Partially complete - record carries dates/versions; stored history unchanged |
| M-J07 | Versioning | PARTIALLY IMPLEMENTED | Build | P9 | financial-identity-record test | Partially complete - record version and per-assessment versions |
| M-J08 | Consumers | EXISTING AND VERIFIED | Preserve | P9 | financial-identity-record test | Preserved (no change); regression green |
| M-J09 | Not presenting a behavioural score as proof of legal identity | EXISTING BUT DEFECTIVE | Correct | P9 | financial-identity-record test | Partially complete - legacy composite labelled; stored class names unchanged |
| M-K01 | Personal referral code and link | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-K02 | Attribution at sign-up | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-K03 | Client/landing path that delivers the code | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-K04 | Referral invitation by phone | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-K05 | Milestone tracking (phone, KYC, first activity, first contribution, fi | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-K06 | Retention, group participation/completion of referred members | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-K07 | Cohort quality (referred-member behaviour) | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-K08 | Self-referral protection | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-K09 | Duplicate attribution | DEFERRED | Defer | P11 | Section 7 (deferred) | Deferred |
| M-K10 | Reward mechanism | DEFERRED | Defer (unchanged) | P11 | Section 7 (deferred) | Deferred (unchanged) |
| M-L01 | Early payout | EXISTING BUT DEFECTIVE | Correct | P10 | decision-consumers guard + decision regression | Verified unchanged; correction pending approval (class D) |
| M-L02 | Group creation | EXISTING AND VERIFIED | Preserve; Verify | P10 | decision-consumers guard + decision regression | Preserved; verified |
| M-L03 | Joining | EXISTING AND VERIFIED | Preserve | P10 | decision-consumers guard + decision regression | Preserved (no change); regression green |
| M-L04 | Leadership transfer/succession | PARTIALLY IMPLEMENTED | Correct | P10 | decision-consumers guard + decision regression | Verified unchanged; correction pending approval (class D) |
| M-L05 | Payout ranking (activation, succession) | EXISTING BUT DEFECTIVE | Correct | P10 | decision-consumers guard + decision regression | Verified unchanged; correction pending approval (class D) |
| M-L06 | Promotion on default | EXISTING BUT DEFECTIVE | Correct | P10 | decision-consumers guard + decision regression | Verified unchanged; correction pending approval (class D) |
| M-L07 | Decision snapshots | DESIGNED BUT DORMANT | Preserve; Verify (release gate) | P10 | decision-consumers guard + decision regression | Preserved; release gate unchanged |
| M-L08 | Financial Identity as a decision | EXISTING AND VERIFIED | Preserve | P10 | decision-consumers guard + decision regression | Preserved (not a decision input; guard) |
| M-L09 | Rotation completion | EXISTING AND VERIFIED | Preserve | P10 | decision-consumers guard + decision regression | Preserved (no change); regression green |

# 11. Traceability — every finding

| Finding | Phase | Intended action | Test / evidence | Final status |
|---|---|---|---|---|
| F-01 | P3 | Build dimension | group-obligation-evidence test | Addressed as a shadow dimension; Trust/Group Behaviour not fed (class D) |
| F-02 | P3 | Correct via classes | group-obligation-evidence test | Addressed in the dimension; signal unchanged |
| F-03 | P3 | Correct (payout neutral) | group-obligation-evidence test | Corrected (payout signal removed) |
| F-04 | P3 | Build obligation size | group-obligation-evidence test | Partially addressed (obligation size/exposure) |
| F-05 | P3 | Correct attribution | group-obligation-evidence test | Corrected for dissolve, KYC, confirmed provider/admin reversals; cause-unconfirmed failures unchanged |
| F-06 | P3 | Supersede with obligation default | group-obligation-evidence test | Superseded by the dimension; legacy metric unchanged |
| F-07 | P4 | Correct (unknown below minimum) | metrics-unknown test | Corrected (unknown below floor) |
| F-08 | P4 | Documented; obligation-level recovery in P2/P3 | metrics-unknown test | Addressed at obligation level; metric unchanged |
| F-09 | P5 | Correct | capacity-classification test | Corrected |
| F-10 | P8 | Document; class D pending approval | trust-evidence test | Documented and characterised; pending approval (class D) |
| F-11 | P8 | Verify; inert mechanisms documented | trust-evidence test | Verified inert; decision pending |
| F-12 | P8 | Verify; decision recorded | trust-evidence test | Verified; decision recorded |
| F-13 | P8 | Preserve dormant | trust-evidence test | Preserved dormant |
| F-14 | P6 | Shadow (class D) | group-intelligence test | Shadow only (class D) |
| F-15 | P6 | Correct (30-day window) | group-intelligence test | Corrected (30-day window) |
| F-16 | P6 | Additive fields; rename deferred for API | group-intelligence test | Partially (additive aliases); rename deferred for API compatibility |
| F-17 | P6 | Shadow; pending approval | group-intelligence test | Not changed - pending approval (class D) |
| F-18 | P6 | Additive unknown count; score unchanged | group-intelligence test | Partially (unknownCount); score unchanged (class D) |
| F-19 | P10 | Validate; pending approval | decision-consumers guard + decision regression | Validated unchanged; pending approval |
| F-20 | P2 | Connect evidence; counter drift report | obligation-classification test | Evidence connected; drift report built; counters unchanged |
| F-21 | P5 | Correct | capacity-classification test | Corrected |
| F-22 | P7 | Correct (observer, weighted, reversal-now) | capital-dwell test | Observer corrected; stored tagging/SQL unchanged |
| F-23 | P7 | Scope per settled decision 4 | capital-dwell test | Scoped by settled decision 4; use to be validated |
| F-24 | P9 | Build verified-facts block | financial-identity-record test | Corrected (verified-facts block) |
| F-25 | P9 | Record separates domains; composite legacy | financial-identity-record test | Record separates domains; stored composite unchanged and labelled legacy |
| F-26 | P9 | Correct confidence | financial-identity-record test | Corrected |
| F-27 | P9 | Record carries versions; history partial | financial-identity-record test | Partially (record carries versions) |
| F-28 | P10 | Preserve | decision-consumers guard + decision regression | Preserved (guard) |
| F-29 | P9 | ESCALATED (class E) | financial-identity-record test | Escalated (class E) |
| F-30 | P9 | ESCALATED (class E) | financial-identity-record test | Escalated (class E) |
| F-31 | P9 | ESCALATED / partly recorded | financial-identity-record test | Escalated / partly recorded |
| F-32 | P9 | Label as user-provided in record | financial-identity-record test | Labelled as user-provided in the record |
| F-33 | P1 | Correct | events-integrity test; Stage 1 evidence suite | Corrected (additive) |
| F-34 | P3 | Definitions only | group-obligation-evidence test | Definitions recorded; no change |
| F-35 | P9 | ESCALATED (class E); originals read from KYC tables | financial-identity-record test | Escalated (class E); edited fields labelled user-provided |
| F-36 | P11 | Blocked on provider payload | Section 7 (deferred) | Blocked on provider payload |
| F-37 | P3 | Verify; documented | group-obligation-evidence test | Verified, unchanged and documented |
| F-38 | P2 | Unknown timing class | obligation-classification test | Corrected in derivation (unknown_timing) |
| F-39 | P10 | Validate; pending approval | decision-consumers guard + decision regression | Validated unchanged; pending approval |
| F-40 | P10 | Validate; pending approval | decision-consumers guard + decision regression | Validated unchanged; pending approval |
| F-41 | P1 | Preserve | events-integrity test; Stage 1 evidence suite | Preserved |
| F-42 | P5 | Verify; kept dormant | capacity-classification test | Verified dormant |
| F-43 | P10 | Business-correctness tests added per phase | decision-consumers guard + decision regression | Business-correctness tests added for every phase |
| F-44 | P5 | Build exposure view | capacity-classification test | Built (exposure read model) |
| F-45 | P5 | Correct paging | capacity-classification test | Corrected (paged) |
| F-46 | P2 | Connect | obligation-classification test | Connected (loader + classification) |
| F-47 | P2 | Keep three days | obligation-classification test | Kept three days; tested against stored grace |
| F-48 | P6 | Preserve and reconnect | group-intelligence test | Preserved and reconnected additively |
| F-49 | P3 | Preserve | group-obligation-evidence test | Preserved |
| F-50 | P9 | Preserve | financial-identity-record test | Preserved |
| F-51 | P11 | Deferred | Section 7 (deferred) | Deferred |
| F-52 | P3 | Correct/Build obligation size | group-obligation-evidence test | Addressed in the dimension (obligation size) |
| F-53 | P2 | Exemption mechanism | obligation-classification test | Exemption mechanism built (migration unapplied) |
| F-54 | P6 | Shared derivation | group-intelligence test | Partially (shared derivation used by Reputation, dimension and collective view) |

# 12. Traceability — every decision

| Decision | Phase | Disposition in this programme | Final status |
|---|---|---|---|
| D-S3-01 | P2/P3 | Decided: separate dimension (shadow) | Decided (shadow dimension) |
| D-S3-02 | P3 | Decided: payout neutral | Decided and implemented (payout neutral) |
| D-S3-03 | P5 | Decided: source classification | Decided and implemented |
| D-S3-04 | P3 | Decided: not member behaviour | Decided and implemented |
| D-S3-05 | P4/P5 | Decided: unknown; min 3 / 5 | Decided and implemented (min 3 / 5) |
| D-S3-06 | P7 | Settled #4 | Settled #4; observer implemented |
| D-S3-07 | P9 | ESCALATED | ESCALATED - not implemented |
| D-S3-08 | P9 | Settled #5 | Settled #5; record implemented |
| D-S3-09 | P8 | Decided: no cap change; shadow | Decided - no cap change; shadow |
| D-S3-10 | P6 | Decided: shadow | Decided - shadow only |
| D-S3-11 | P10 | Decided: unchanged; validated | Decided - unchanged; validated |
| D-S3-12 | P8 | Decided: dormant | Decided - dormant |
| D-S3-13 | P1 | Partly delivered; rest deferred | Partly delivered; rest deferred |
| D-S3-14 | §6 | Definitions only | Definitions recorded |
| D-S3-15 | P9 | Partly escalated | Partly escalated |
| D-S3-16 | P11 | Merchant deferred | Merchant part deferred |
| D-S3-17 | P2 | Resolved: three days kept | Resolved - three days kept |
| D-S3-18 | P2 | Resolved in principle: exemption records | Resolved in principle - exemption records |
| D-S3-19 | P11 | Deferred | Deferred |

---

# 13. Safety restrictions (apply throughout)

Preserve all pre-existing working-tree changes and backups · `VFD_MOCK_MODE=true` · no connection to production or shared Chiuba-dev · no live-data access · no deploy, commit or push · no feature switch changes · no financial-policy or money-movement change without approval · no migration run against any database (migrations are written unapplied) · database-backed tests only if memory allows (>1,000 MB free), else documented as prerequisites · synthetic tests never described as live verification.

# 14. Progress and final-report template

```
Phase N — status: Planned | In progress | Complete | Partially complete | Blocked | Deferred
Matrix IDs / findings addressed:
Files changed (created / modified):
Tests run (command → exact result):
Defects confirmed and fixes:
Limitations / unverified claims:
Migrations written (unapplied):
Safety boundaries preserved: yes/no + notes
```

# 15. Consolidated final report (2026-11-02)

**Overall:** phases P1-P5, P7-P10 executed and verified; P6 partially (class D items held for approval); P11 deferred. **The Financial Intelligence architecture is NOT declared complete**: items below remain open, escalated, blocked or unverified.

## 15.1 Verification evidence
- `npx tsc --noEmit`: exit 0 (clean) after the final change.
- Full isolated suite (`npx vitest run`, manifest-defined): **107 test files passed; 1,842 tests passed, 6 expected-fail (pre-existing "proposed" tests), 0 failed.** New: 10 files / about 100 tests in `backend/tests/intelligence/`.
- Mutation checks: 12 safeguards deliberately broken one at a time; **all 12 detected** (M10 and M12 were first NOT detected - a test-design gap in my own guard, fixed and re-run). Files restored byte-for-byte after each (checked).
- All tests are ISOLATED (in-memory fake database or pure functions). **None is live-database verification.** No PostgreSQL was started; the PGlite-based Stage 1 tests were part of the full suite.

## 15.2 Confirmed defects fixed
F-33 (event hash/forks/failure visibility) - F-46/F-38/F-47/F-53 (obligation evidence consumed; unknown timing; stored grace; exemption mechanism) - F-03, F-05 (payout, admin dissolve, KYC outcomes, confirmed provider/admin reversals scored as behaviour) - F-07 (one-signal consistency) - F-09, F-21, F-45 (capacity classification, thin evidence, 1,000-row cap) - F-44 (owed/committed view) - F-15 (30-day window) - F-24, F-26 (verified facts; confidence) - F-22 (observer: weighted, reversal-now).

## 15.3 Files
**Created (source):** obligationClassification.ts, obligationExemptions.ts, groupObligationEvidence.ts, groupHealthEvidence.ts, financialExposure.ts, evidenceSufficiency.ts, capitalDwell.ts, financialIdentityRecord.ts. **Created (tests):** tests/intelligence/ (10 files). **Created (migration, unapplied):** supabase/migrations/20261102100000_group_obligation_exemptions.sql. **Modified:** events.ts, metrics.ts, capacity.ts, trust.ts, groupBehavior.ts, groupReputation.ts, groupHealth.ts, financialIdentity.ts, payoutEngine.ts, routes/admin.ts, routes/wallet.ts, outwardPayments.ts, withdrawalRelease.ts, strandedTransactionRecovery.ts, tests/isolation-manifest.json; docs: this roadmap. (payoutEngine, admin, wallet, groupBehavior, groupHealth and the manifest already carried uncommitted changes before this work; only the marked lines were edited, and the rest was left as found.)

## 15.4 Remaining failures, unknowns, unverified
- No failing test. Behavioural changes to scoring inputs (payout/dissolve/KYC/reversal signals; capacity classification and unknowns; metrics unknowns; Identity confidence) alter existing users' stored values on the next computation. This was authorised for settled decisions 1 and 2 and the founder principles, but should be reviewed before any real-user rollout.
- Real-data behaviour of every change is UNVERIFIED (synthetic only). The Stage 1 evidence log has not been read from any real database in this programme.
- SQL (Capital Intelligence RPC, the new migration) was not executed. Cursor safety (M-E08) untested.
- Cause-unconfirmed TRANSFER_FAILED/DEPOSIT_FAILED signals still charge members.

## 15.5 Work still open or held for approval
**Founder-approval (class D, not changed):** Trust time-bound rise/fall caps and 30-day memory (D-S3-09); Group Behaviour consistency, peer/position/creator terms and the payout-ranking input (F-14, F-17, D-S3-11); Group Health composition and gate (D-S3-10); early-payout permanent `missed>0`, promotion on default and leadership eligibility (F-19, F-39, F-40); whether to feed the group-obligation dimension into Trust.
**Escalated (class E):** BVN/NIN keyed hash and uniqueness (D-S3-07); locking verified name/DOB and retaining originals (D-S3-15); liveness match retention (F-31).
**Blocked:** payer capture (D-S1-08); NIN-only answer.
**Not executed:** correction path for contributions/payouts (money-record policy); frozen-account capacity; decay consolidation; streak/trend redefinition; transaction state history; signal-row immutability; Reputation field rename.
**Deferred:** referral and invitation intelligence (D-S3-19), merchant cash-flow, lending, partial payments.
**To approve before use:** who may record obligation exemptions and how a cause is confirmed; installation of the exemption migration and of the Stage 1 evidence tables in any other environment (separately verified process, R-045).

## 15.6 Migrations
One created, **not applied anywhere**: `20261102100000_group_obligation_exemptions.sql`. No migration was run.

## 15.7 Safety boundaries
Preserved: working-tree changes and backups kept; `VFD_MOCK_MODE=true` (backend/.env); no `ENABLE_DECISION_*` setting present; no feature switch changed; no connection to production or Chiuba-dev; no live data read; no PostgreSQL started; no money movement, ledger, RPC or eligibility rule changed; no deployment, commit or push. Referral code, reward logic and tables untouched.

# 16. Stage 3 Completion and Baseline Preservation (2026-11-03)

*This section updates the plan above; it is not a second plan. All finding, decision and matrix identifiers (141 rows, F-01…F-54, D-S3-01…19) are unchanged and unrenumbered; rows touched in this pass carry a bracketed 2026-11-03 note in Section 10 and the original text is kept.*

## 16.1 Verification levels used
1 source inspection · 2 isolated tests with fake database / mocks · 3 local database engine · 4 Chiuba-dev · 5 production. **Everything in this pass reached level 2 at most.** No database was started, connected to or written; no migration applied.

## 16.2 Area A — Lifetime completed-cycle counts (priority one)
- **Capability:** `backend/src/lib/completedCycles.ts` — `countGroupCycles` / `countUserCycles` (pure) and `loadGroupCycleCounts` / `loadUserCycleCounts` (read-only, paged; an unreadable history throws instead of returning zero).
- **Definition (recorded in every result):** a completed cycle is a completed rotation. **Verified** = a Chiuba-run rotation whose stored `evaluateRotationCompletion` evidence shows a distinct, ledger-backed payout transaction for every planned cycle, distinct cycles and recipients, nothing attested (for a user, their own turn is one of them). **Attested** = includes any turn supported only by a leader's pre-Chiuba statement. Reported as separate numbers; never added. **Rejected** = recorded as completed but not proven by its own evidence; not counted, listed with reasons.
- **Reuses, does not rebuild:** `group_rotations`, `group_rotation_members`, the stored `CompletionEvidence`. History is kept: left/removed members' earlier completions and dissolved groups are never filtered out; duplicates are collapsed by rotation key; one credit per rotation per user.
- **Reproducibility:** each result lists the rotation ids behind every number (`sources`), and the re-assessment of any id gives the same class (test).
- **Tests:** `tests/intelligence/completed-cycles.isolated.test.ts` (14).
- **Limit:** the rotation record's stored evidence is trusted as written; re-verification against live `transactions`/`ledger_entries` (level 3-4) is not done here. The existing completion step already did that check when the record was written.

## 16.3 Area B — Unknown must not silently penalise
Trace (source inspection, level 1): evidence → `capacity.ts` (thin evidence → NULL) / `metrics.ts` (cold start → NULL) → `trust.ts` lines reading `?? 0` for `success_ratio`, `consistency_score`, `recency_weighted_score`, `current_streak`, `activity_frequency_score`, `capacity_score`, `cashflow_stability_score`, `income_rhythm_score`, `max_lump_sum_capacity`, and `1 - (failure_ratio ?? 0)` → weighted 65/35 → confidence dampener → band.
- **Points where unknown becomes a number:** every `?? 0` above. Eight lower the score (an unmeasured positive trait scores as an absent one). **One raises it:** an unmeasured `failure_ratio` reads as a perfect record. Both directions are recorded.
- **Done (additive, no score change):** `lib/trustUnknownInputs.ts` + `inputs_snapshot.evidence.unknown_inputs_read_as_zero` lists exactly which inputs were unmeasured and their effect; existing `*_known` flags retained. Tests: `unknown-not-zero.isolated.test.ts` (8) prove measured zero ≠ unknown, and that the formula lines are unchanged.
- **Stopped for approval:** making Trust treat an unmeasured input as neutral/excluded (re-normalising weights) would change scores, bands and everything downstream (early payout, ranking, group create/join). Impact: every user with a NULL capacity or behaviour input (all cold-start and thin-evidence users; the confidence dampener already caps them at 0.15-0.45) would score differently. Not done.
- **Consequence of the earlier Phase 4/5 work to disclose:** consistency/variance/volatility and thin-evidence capacity measures are now NULL instead of a computed number for cold-start users; with the unchanged `?? 0` those inputs contribute 0 where they previously contributed a small number. Affected users are cold-start ones whose scores are already dampened by confidence ≤0.45. Founder to confirm (16.7 item 2).

## 16.4 Area C — Failure attribution safety
- **Separation:** `lib/failureAttribution.ts` — `classifyFailureCause` establishes cause only from evidence (member / provider / platform / maintenance / account_restriction / admin_action / unresolved). A provider rejection with no proof of whose cause it was is **unresolved** and is not charged to the member; only a *proven* member cause charges.
- **Gate wired at the four remaining sites** (`routes/wallet.ts` deposit and transfer, `lib/withdrawalRelease.ts` manual-review rejection, `routes/webhooks.ts` failed webhook): the negative behavioural signal is emitted only through `emitSignalIfMemberCaused`. The failure event, operational outcome and notification are unchanged; the attribution (`cause`, `basis`) is added to the event payload.
- **Append-only record:** `supabase/migrations/20261103100000_failure_attributions.sql` (**written, NOT applied**): cause, basis, evidence, responsible actor (required for a confirmed cause), timestamp, unique idempotency key, update/delete/truncate blocked in ALWAYS mode. A later attribution is a new row; the earlier row and original evidence are untouched. `recordFailureAttribution` / `loadFailureAttributions` / `currentAttribution` exist but are not called from live money paths.
- **Existing exemption logic inspected** (`obligationExemptions.ts` + migration `20261102100000`, unapplied): unchanged and complementary — exemptions overlay *obligations*, attributions describe *failed transactions*.
- **Tests:** `failure-attribution.isolated.test.ts` (13) — unresolved, provider, member-proven, later attribution supersedes, retries/duplicates (one row), actor required, migration append-only, nothing else writes the table.
- **Outcome change to disclose:** these four sites previously emitted a -0.1/-0.2 behavioural signal for every such failure; they now emit none unless a member cause is proven (none of the four can prove one today). Failure ratios for affected users will be marginally lower going forward; no history is rewritten. This applies settled decision 2 and the explicit instruction of this task.
- **Not built:** an operational procedure/route for recording attributions (who may confirm a cause) — a product/operations approval.

## 16.5 Area D — Phase 6 non-policy completion
`lib/groupDescriptiveEvidence.ts` (observer-only; imported by nothing; guard-tested): `describePayoutPositions` (peer/position bands, unknown ≠ late), `describeEarlyPayouts` (scheduled vs reassigned, promotion-after-miss vs paid early access, duplicates collapsed, no inference of fault), `describeLeadership` (creator vs current leader; leader's own record apart from the group's; unknown below floor), `attributeDefaults` (per-member share with denominators; none when no defaults; no threshold), `describeComposition` (unknown members apart from risk classes). Already delivered earlier and preserved: 30-day window from dated evidence, collective read model, `unknownCount`, Reputation additive fields. Tests: `group-descriptive.isolated.test.ts` (8).
**Unchanged on purpose:** Group Health composition formula, Trust formula, early-payout gates, ranking, payout eligibility, promotion, leadership eligibility (`decision-consumers` guards re-run and green). **Not done:** wiring these descriptions into stored rows/API (would be new surface; held for the Decision Snapshot step and approval).

## 16.6 Area E - Baseline accounting (all 142 matrix rows: 141 original + M-F15 added in the follow-up)
Each row sits in exactly one bucket; ids are the original matrix ids. Evidence still needed per bucket is stated; no row is claimed beyond level 2 (isolated tests with a fake database).

**Preserved and verified - 43.** M-A01, M-A03, M-A04, M-A06, M-A07, M-A09, M-A10, M-A13, M-A14, M-A17, M-A19, M-B01, M-B11, M-B14, M-B18, M-C01, M-C08, M-C10, M-D05, M-D10, M-E01, M-E02, M-E05, M-E07, M-F07, M-G03, M-H01, M-H05, M-H06, M-H07, M-H10, M-H12, M-I01, M-I07, M-I08, M-I10, M-J05, M-J08, M-L02, M-L03, M-L07, M-L08, M-L09
*Evidence still needed:* Source inspection and isolated tests (levels 1-2). No database-level proof is claimed; none needed unless the item is changed.

**Corrected and verified (isolated tests only) - 17.** M-A05, M-A18, M-B04, M-B16, M-B17, M-C02, M-D03, M-D04, M-D07, M-E03, M-E04, M-F03, M-F12, M-G01, M-G07, M-I09, M-J04
*Evidence still needed:* Local database-engine run (3) and Chiuba-dev run (4) under the migration protocol; production (5) is outside this programme.

**Connected and verified (isolated tests only) - 20.** M-A08, M-A12, M-B03, M-B05, M-B07, M-C09, M-D01, M-D02, M-D06, M-D09, M-F02, M-F05, M-F06, M-F08, M-F15, M-G02, M-G05, M-H09, M-J01, M-J02
*Evidence still needed:* Levels 3-4 on real tables; the connection has only been exercised against the fake database.

**Implemented but not yet database-verified - 0.** (none)
*Evidence still needed:* Levels 3-4.

**Partially complete - 15.** M-A11, M-B02, M-B06, M-B08, M-B09, M-B10, M-B12, M-B15, M-F10, M-G06, M-H03, M-H11, M-J06, M-J07, M-J09
*Evidence still needed:* The remaining part is named in each row's status; most need a founder definition or approval, the rest levels 3-4.

**Deferred by an existing decision - 16.** M-A02, M-B13, M-D11, M-E06, M-E09, M-F04, M-K01, M-K02, M-K03, M-K04, M-K05, M-K06, M-K07, M-K08, M-K09, M-K10
*Evidence still needed:* Nothing now. The deferring decision (referral/invitation, merchant, lending, etc.) must be lifted first.

**Blocked pending approval - 22.** M-A16, M-C07, M-F01, M-F11, M-F13, M-F14, M-G04, M-G08, M-G09, M-H02, M-H04, M-H08, M-I02, M-I03, M-I04, M-I05, M-I06, M-I11, M-L01, M-L04, M-L05, M-L06
*Evidence still needed:* A founder decision (score outcomes, eligibility, ranking, leadership, gate, composite) or an external provider answer (D-S1-08 VFD).

**Still unknown or unverified - 9.** M-A15, M-C03, M-C04, M-C05, M-C06, M-D08, M-E08, M-F09, M-J03
*Evidence still needed:* A database concurrency test, vocabulary verification against live data, or a design touching money records (escalated); each row's status says which.

(Total classified: 142. The 54 findings and 19 decisions in Sections 11-12 are unchanged.)
## 16.7 Remaining founder decisions
1. Whether Trust should treat an unmeasured input as neutral/excluded instead of 0 (Area B) — changes scores, bands and eligibility outcomes.
2. Confirmation of the cold-start NULL consequence in 16.3.
3. Who may record a failure attribution/exemption and what counts as confirmation (Area C operations procedure).
4. Whether completed-cycle counts, verified vs attested, may ever feed eligibility, ranking or promotion (currently observer-only) — and the completed-group counting question R-049.
5. Participation beyond payment (M-F10), leadership-effectiveness use (M-F11), individual-vs-collective attribution use (M-F13), Health composition unknown treatment (M-G04/G08), Health as gate (M-G09), behaviour/capacity overlap (M-H02), rate limits (M-H08): all class D.
6. Applying migrations `20261102100000_group_obligation_exemptions.sql` and `20261103100000_failure_attributions.sql` to Chiuba-dev (separate protocol step). Stage 1 blockers D-S1-01/02/08 remain OPEN.

## 16.8 Status of Stage 3 and of the Decision Snapshot step
Every baseline item (141 original rows plus the added M-F15) is accounted for in 16.6, but **Stage 3 is not declared complete**: eight buckets above include items that are only isolated-test verified, need founder decisions, or are deferred. The Decision Snapshot extension (task section 6) is **not started**, per instruction, because Areas A-E are not all closed at database level and the founder decisions in 16.7 are open.

## 16.9 Follow-up (2026-11-03): post-payout performance, Trust unknown inputs, attribution safeguards, Phase 6 reconciliation
Full detail and numbers: `STAGE3_FOLLOWUP_2026-11-03.md`. Verification level reached: 1-2 only.
- **Post-payout obligation performance (M-F15, new):** `lib/postPayoutPerformance.ts`; pre / post / overall kept apart; actual ledger payout time vs stored due dates; unknown below the 3-obligation floor; stored as evidence in `inputs_snapshot.post_payout_performance`; the existing `post_payout_continuation` boolean (a membership measure) and every score are unchanged. 22 isolated tests.
- **Trust unknown inputs:** complete table of every unknown-to-zero and unknown/insufficient-to-favourable path with computed effects; unknown capacity equals measured-zero capacity in the score and can move an established user across a band (trusted 0.47 vs respected 0.62); favourable-from-nothing paths exist (absent row; ratios from fewer than 5 signals) but confidence 0.15 keeps cold-start users in `emerging`. Options A-E written; **option D recommended; nothing changed; awaiting approval** (decision 1 below).
- **Failure attribution:** two gaps found and closed in unapplied/new code (member cause needs evidence - code and migration CHECK; conflicting causes reported, never charged). Operational rules are presented as choices for approval, not invented.
- **Phase 6:** reconciled item by item in STAGE3_FOLLOWUP section 4; descriptive work complete; policy parts unchanged and blocked.
- **Founder decisions added to 16.7:** (7) approve Trust option D or another option; (8) operational rules for recording/confirming attributions (STAGE3_FOLLOWUP 3.2); (9) whether the post-payout measure may ever be used beyond description.

---

# 17. Integration and data-flow verification (2026-11-03)
*Full content: `STAGE3_INTEGRATION_DATAFLOW_2026-11-03.md` (dependency map, 28-row evidence-to-consumer traceability record, findings I-01...I-09, lifecycle traces, exposure, decisions, database requirements). Matrix row IDs (141 + M-F15) and all F-/D-S3- IDs are unchanged; the traceability record references them in its last column. Verification level: 1-2 only.*

**Outcome totals (28 evidence flows):** Connected and verified 16; Preserved and verified 2; Blocked pending approval 3; Partially connected 4; Dormant by design 2; Deferred by decision 1.

**Integration defects:** I-01 and I-02 (outputs with no reader) corrected with read-only admin views; I-03 corrected earlier; I-04, I-07, I-08 blocked pending approval (frozen policy); I-05 dormant until the unapplied migrations are applied; I-06 flagged; I-09 not verified. Intentionally unused: Capital Dwell Time (E-17), Decision Snapshots (E-27; Stage 3 evidence is a recorded snapshot dependency, not started).

| ID | Evidence | Outcome | Limitation |
|---|---|---|---|
| E-01 | Contribution payment settled | Connected and verified | Evidence-log trigger exists on Chiuba-dev only (R-045); not run on a real engine in this programme |
| E-02 | Due date and grace period | Preserved and verified | - |
| E-03 | Late / missed / recovered obligation | Connected and verified | Legacy counters, Group Behaviour lifetime score, promotion-on-default and removal read the counters, not the derived classes |
| E-04 | Legacy miss counter -> Group Behaviour score, promotion, removal | Blocked pending approval | Genuine gap: counters are not exemption-aware and not time-aware. Changing them alters frozen policy (needs approval). |
| E-05 | Failure not caused by the member (provider / platform / admin / maintenance / restriction) | Partially connected | Overlay inert until the migration is applied; no automatic attribution -> exemption link (decision 6); who may record is undecided |
| E-06 | Payout transaction and ledger entries | Connected and verified | - |
| E-07 | Payout timing | Connected and verified | Split payouts over several entries use the earliest |
| E-08 | Payout position / peer standing | Connected and verified | Descriptive only; no rule uses the bands |
| E-09 | Early and reassigned payouts | Connected and verified | Intentionally not a decision input |
| E-10 | Post-payout obligation performance | Connected and verified | History-trigger preservation verified by migration text only |
| E-11 | Cycle completion evidence and lifetime completed cycles | Connected and verified | Not persisted (computed on read) - Decision Snapshot dependency |
| E-12 | Behavioural signals | Connected and verified | Admin freeze (-0.3) and risk-flag-created (-0.15) emit negative signals regardless of the user's own conduct (earlier deliberate design); flagged for founder awareness |
| E-13 | Time-based metrics | Partially connected | Unknown becomes 0 inside Trust and the identity composite; success/failure ratios from <5 signals read as measured |
| E-14 | Financial Capacity | Connected and verified | Unknown capacity = measured zero in the Trust number (option D awaiting approval) |
| E-15 | Held / owed / committed / available | Connected and verified | Scheduled payments not included (stated) |
| E-16 | Capital lots and deployments | Connected and verified | No decision consumer by design (settled decision 4) |
| E-17 | Capital Dwell Time states | Dormant by design | Observer-only: idle capital earns no yield; no score/rule reads it |
| E-18 | Group Behaviour row | Partially connected | Missing row reads 0 in ranking and identity composite (frozen): see I-07/I-08 |
| E-19 | Group Reputation | Preserved and verified | - |
| E-20 | Group Health and composition | Blocked pending approval | Unknown-member treatment is class D |
| E-21 | Collective obligation health | Connected and verified | Not an input to the Health score (class D) |
| E-22 | Individual vs collective default attribution; leadership terms | Connected and verified | Use as a rule is unapproved |
| E-23 | Trust inputs and unknown inputs | Blocked pending approval | Unknown reads 0 (and one favourable path); option D awaiting approval |
| E-24 | Verified KYC facts | Connected and verified | - |
| E-25 | Financial Identity (legacy composite) | Partially connected | Composite reads missing capacity/group as 0 (labelled legacy) |
| E-26 | Four-part Financial Identity record | Connected and verified | Not persisted - Decision Snapshot dependency |
| E-27 | Decision snapshots | Dormant by design | Stage 3 evidence (completed cycles, post-payout, identity record) is not yet in snapshots - recorded dependency, not started here |
| E-28 | Referral, invitation, merchant, lending intelligence | Deferred by decision | Out of scope by existing decisions; referral reward mechanism untouched |

**Decision-resolution update (2026-11-03, legacy integration pass).** Analysis complete for I-04, I-06, I-07, I-08 and two new findings; all await founder decisions, nothing implemented or changed. See `STAGE3_FOLLOWUP_2026-11-03.md` Part II (FD-01...FD-07).

| Finding | Status | Decision |
|---|---|---|
| I-04 legacy miss counters (also drive removal; a confirmed system-caused miss still counts toward removal and a bad-intent signal) | Analysis complete - blocked pending approval | FD-01 |
| I-06 admin freeze / risk-flag negative signals | Analysis complete - blocked pending approval | FD-02 |
| I-07 unknown evidence in payout ranking | Analysis complete - blocked pending approval | FD-03 |
| I-08 legacy Financial Identity composite (operator and analytics surfaces only; no decision or member-facing consumer) | Analysis complete - preserve/label now, controlled retirement proposed | FD-04 |
| I-10 NEW: unknown or single-group cross-group consistency read as perfect (cold-start Group Behaviour score 0.2) | Genuine inconsistency - blocked pending approval | FD-03 |
| I-11 NEW: capital_retention_metrics calculated nightly, read by nothing | Genuine defect - CORRECTED (read-only block `capitalRetention` in the admin user view) | FD-07 |
| Trust unknown inputs | Decision report written; extended treatment proposed | FD-05 |
| Attribution operating rules | Proposed policy written | FD-06 |

New read-only module `lib/legacyCounterComparison.ts` (imported by nothing) and 19 characterisation tests (`legacy-conflicts.isolated.test.ts`) pin the current behaviour. Verification level: 1-2.

---

**FD-01 ... FD-07 implementation update (2026-11-03).** Detail: `STAGE3_FOLLOWUP_2026-11-03.md` Part III. Verification level 1-2 only; no migration applied.

| Finding / flow | Update | Status |
|---|---|---|
| I-04 / E-04 legacy miss counters | Kept as compatibility data; full consumer registry (guarded by a test); per-decision comparison against the evidence in the admin user view; **no consumer switched** | Report implemented; switch blocked until Chiuba-dev equivalence shown |
| I-06 / E-12 admin freeze and risk-flag signals | The four admin signals removed (events and audit unchanged); negative behaviour only through a confirmed member finding | Corrected and verified (isolated) |
| I-07, I-10 / E-18 unknown in ranking | Explicit measured / insufficient / missing states and an unknown-aware shadow order in the admin group view; Group Behaviour row records which inputs were measured; ranking unchanged | Implemented as description; ranking change awaits approval |
| I-08 / E-25 legacy identity composite | Labelled legacy in the operator view and source; stored values unchanged; dual-run and retirement plan written | Labelled; retirement awaits approval |
| E-23 Trust unknown inputs | measured / insufficient / unknown stored per input; formula unchanged | Implemented as description; formula decision pending |
| E-05 failure attribution | Maker-checker: three separate permissions, second-person confirmation, conflict review, exemptions and member signal only after settlement, audit trail, member view and challenge route; unapplied migration with database guard | Implemented (isolated); database behaviour NOT verified; compliance review flagged |
| E-16 / E-17 capital retention | Preserved read-only; test forbids any decision use | Preserved and verified (isolated) |
| I-12 NEW duplicate counting in legacy counters | A recovered miss counts as one payment and one miss (2 attempts for 1 obligation); inflates the denominator in ranking consistency, Group Behaviour timing and Health completion; evidence consumers count once | Characterised; belongs to the FD-01 migration; blocked pending approval |

---

**Local database verification update (2026-11-03).** Detail: `STAGE3_LOCAL_DB_VERIFICATION_2026-11-03.md`. Verification level 3 (local PostgreSQL 17.6, disposable cluster `s3verify`, database `s3_verify`, 127.0.0.1:54350); levels 4-5 NOT done.

| Item | Result |
|---|---|
| E-05 failure attribution / exemptions (migrations 20261102100000, 20261103100000) | Applied cleanly to the disposable database (twice; re-runnable); 72/72 engine checks pass (constraints, maker-checker guard, partial unique index, append-only incl. under replica role, grants, idempotency, rollback); 6/6 database-object mutations detected; 19/19 real-module tests against the engine. **Verified at level 3.** |
| F-DB-2 NEW: duplicate exemptions possible | Found by the engine; fixed in the unapplied exemptions migration (unique index) and module | Corrected and verified (level 3) |
| F-DB-1 NEW: intelligence `*_history` tables not DB-enforced append-only (service_role holds UPDATE/DELETE/TRUNCATE; no trigger) | Preservation of inputs_snapshot on update verified; tamper protection ABSENT | Genuine gap in a frozen layer - blocked pending approval |
| F-DB-3 NEW: a member-confirmation signal is not withdrawn if a later conflict resolves away from member | Reported | Founder decision |
| FD-01 comparison, Trust sizing, six-obligation regression, post-payout, history trigger | Verified on the engine with controlled fixtures; legacy counters unchanged; unknown never reported safe | Verified at level 3 (fixtures, not production data) |
| Chiuba-dev application of the migrations | Not done; needs separate authorisation | Pending |

---

# 18. STAGE 3 STATUS: COMPLETE (gate passed 2026-11-03)

Closure reconciliation, per-row table, specific verification, completion gate and open founder decisions: **matrix Section 19** (single source; not duplicated here). Summary: 142 rows reconciled with none renumbered; F-DB-1 applied and verified on Chiuba-dev (migration 20261103110000, recorded once, 90/90 checks); every Stage 3 output carries evidence, observation period, confidence and a calculation version (`lib/intelligenceVersions.ts`); no decision consumer was introduced or switched. **Complete as the evidence, description and integration stage; the legacy decision rules are NOT corrected** (FD-01 staged switch, FD-03, FD-05, F-DB-3, D-S2-08b and the class D/E items are open founder decisions).
Next stage: **Stage 4 - Decision Snapshot**, see `STAGE4_DECISION_SNAPSHOT_HANDOVER_2026-11-03.md` (not started).

---

**Stage 3B plan (2026-11-04).** Stage 3B Operational Closure — dependency-ordered plan, new findings **I-13** (wildcard role defeats the attribution maker-checker; 16 wildcard holders on Chiuba-dev), **I-14** (administrative clearings still emit positive behaviour signals; chargeback-denied emits a negative), **I-15** (a baseline "recovered" obligation loses its original miss; 4 rows on Chiuba-dev), **I-16** (the Chiuba-dev evidence log is a status snapshot with zero dated misses, so counter-versus-evidence equivalence cannot be shown there as-is), the F-DB-3 options, the founder decisions pack and the migration/environment approvals: `STAGE3_FOLLOWUP_2026-11-03.md` **Part IV**. Plan only; nothing implemented or applied. **Stage 3 evidence/integration closure stands (Section 19); Stage 3B must be verified and formally accepted before Stage 4 — Decision Snapshot begins.**

---

**Stage 3B Part 1 update (2026-11-04) — R1-R6 done; isolated tests only (levels 1-2); no database, migration, switch or policy touched.** Detail and the 15-item founder decisions pack: `STAGE3_FOLLOWUP_2026-11-03.md` **Part V**.

| Finding / row | Update | Status |
|---|---|---|
| I-15 (baseline recovered loses its miss; relates to M-F05, M-A11) | classifier corrected: class recovered, original default kept, flags | **Corrected and verified (isolated)** |
| I-13 (wildcard satisfies confirm/resolve; relates to M-B02) | explicit permission key required for confirm and resolve; record unchanged | **Corrected and verified (isolated)**; effective once the attribution tables exist (not on Chiuba-dev) |
| FD-01 / I-16 resolver (relates to M-A11, M-F01) | `lib/obligationResolver.ts` built, **unwired**: one source only, source and sufficiency exposed, counters win when they hold more misses than the evidence | **Built and verified (isolated); no consumer switched** |
| FD-04 operator view (relates to M-J09) | the four-part record is shown first; legacy composite and labels preserved | **Done (isolated)** |
| I-14 | AML-cleared +0.20, fraud-flag-resolved +0.15, dispute-resolved +0.10, chargeback-denied -0.30 characterised exactly; **not changed** | **Open - founder decision D7** |
| F-DB-3, FD-02 extension, all consumer switches, migrations | untouched | Open |
