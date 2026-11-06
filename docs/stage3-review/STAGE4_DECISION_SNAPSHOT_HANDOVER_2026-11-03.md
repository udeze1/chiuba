# Stage 4 — Decision Snapshot: handover from Stage 3 (2026-11-03)

*GATE (2026-11-04): **Stage 4 must not begin until Stage 3B (operational closure; STAGE3_FOLLOWUP Part IV) is verified and formally accepted by the founder.** Sections below remain the intended starting point.*

*Status: **NOT STARTED.** This is the starting point and the dependency list. Nothing in Stage 4 has been implemented, wired or switched on. `ENABLE_DECISION_SNAPSHOTS` stays OFF.*

## 1. What already exists (Stage 1/2 — preserved, not rebuilt)

Source of truth: `docs/STAGE2_DECISION_SNAPSHOTS_DESIGN.md`, `supabase/migrations/20261101100000_decision_snapshots.sql` (applied to Chiuba-dev), `backend/src/lib/decisionSnapshots.ts`, register section C.

| Piece | State |
|---|---|
| Tables | `decision_snapshots` (header), `decision_snapshot_candidates`, `decision_snapshot_links` (review/correction/superseded_by/appeal), `decision_snapshot_failures`; append-only (ALWAYS triggers), RLS, no API policy |
| Header fields that already fit Stage 3 | `inputs` (jsonb, **hashed into `inputs_hash`** for idempotent replay), `evidence_refs`, `engine_version`, `policy_versions`, `thresholds`, `reason_codes`, `explanation`, `missing_evidence`, `source_timestamps`, `responsible_process`, `decided_at`, `recorded_at` |
| Recording | one SECURITY DEFINER function, same transaction as the decision; deterministic `decision_key`; same key + same content = replay, different content = `DS409`; actioned decisions fail closed, derived (Trust) decisions fail open but visible |
| Wired (switch OFF) | payout order at activation, leadership hand-over, Trust band/maturity (DB trigger), join/create gates, leader succession, payout-transaction link |
| Not wired | promotion-on-default, early-payout eligibility (D-S2-08 policy dependencies), Group Health status decisions, Financial Identity (no decision consumes it) |
| Reserved | TYPE-only `FinancialIdentityDecisionInputs` (D-S2-10): four domains kept separate, composite version, evidence quality, double-count guard — **unused, and must stay unused unless a decision consumer is separately approved** |

**No schema change is needed to carry Stage 3 evidence.** Stage 3 outputs go into the existing columns (below). A migration would be needed only if a founder decision (e.g. D-S2-06 retention/privacy) requires it.

## 2. How each verified Stage 3 output enters a snapshot

Rule: a snapshot is **decision-centred**. A Stage 3 output is recorded **only when a wired decision actually read it**, as (a) the values used, (b) references to the evidence, (c) its calculation version, (d) its unknown/insufficient state. Outputs no decision reads are **not** put in snapshots (that would make them look like inputs). All Stage 3 values go under `inputs.stage3.<name>` (so they are covered by `inputs_hash`), versions under `policy_versions`, evidence ids under `evidence_refs`, unknowns under `missing_evidence`, as-of times under `source_timestamps`.

| Stage 3 output (version from `lib/intelligenceVersions.ts`) | Recorded fields | Evidence refs (traceability) | Unknown / insufficient state | Which decisions may carry it |
|---|---|---|---|---|
| **Financial Capacity** (capacity metrics; `capacity_metrics.inputs_snapshot` exclusions) | capacity score, stability, rhythm, window, flow-classification exclusions | `capacity_metrics` row id + window; exclusion counts | NULL stays NULL; `missing_evidence` names the input; never 0 | Trust band/maturity capture (already reads capacity); nothing else |
| **Capital Intelligence / Capital Dwell** (`capital-dwell-v1`, retention rows) | observation by state, as-of | lot / deployment ids are not copied; counts and the as-of | `sufficient: false` below 3 lots | **None** — observer only (settled decision 4; FD-07). Not recorded in decision snapshots |
| **Group Behaviour** (row + `inputs_snapshot.evidence`) | lifetime score, band, `evidence.cross_group_consistency` (measured/insufficient), `groups_with_data` | `group_behavior_metrics` row id, `computed_at` | `insufficient` flagged; the cold-start 0.2 is recorded **as insufficient** | payout order, succession (already read it) |
| **Group Health** | score, composition counts incl. `unknownCount` | group id, `group_health_score` time | unknown members listed, not folded | early-payout eligibility (when approved) |
| **Trust** | score, band, `confidence`, `inputs_snapshot.evidence.input_states` (`trust-input-states-v1`), `unknown_inputs_read_as_zero` | `trust_engine` row + history id | per input: measured / insufficient / unknown; `reads_as_favourable` flags | Trust band capture (trigger), payout order tie-break, gates |
| **Financial Identity** (`fi-record-v1`) | **only** the four-part record reference: record version, as-of, the unknown list | record id/version; **no composite is recorded as an input** | the record's own `unknown` list | **None today.** Explainable record, not a decision input. Using it for any eligibility/promotion decision needs a new founder decision (D-S2-10) |
| **Lifetime completed cycles** (`completed-cycles-v1`) | `verified`, `attested`, `rejected` counts **kept separate**; the rotation ids behind each | `group_rotations` ids (the audit trail already in `sources`) | `rejected` listed with reasons; never added to verified | leadership / eligibility decisions **only if** a policy uses cycle history (none does today) |
| **Post-payout performance** (`post-payout-v1`) | pre / post / overall buckets, `completedRemaining`, payout instant and its source, observation `from`/`asOf` | payout transaction id, obligation ids per bucket | `split: unknown`, rates `null` below the floor, "nothing due" stated as such | **None today** (observer). Eligible for a future early-payout or promotion snapshot only after D-S2-08b and an explicit decision to consume it |

## 3. What each snapshot must record (checklist the Stage 4 design must satisfy)

1. **What was assessed:** `decision_type`, `category`, subject/group, outcome. 2. **Why and the evidence:** `reason_codes`, `explanation`, `evidence_refs` (obligation / transaction / rotation / history ids). 3. **When and the observation period:** `decided_at`, `source_timestamps` (each Stage 3 output's `asOf`, window start/end). 4. **Calculation, model version and inputs:** `engine_version`, `policy_versions` (the Stage 3 registry entries used, plus Trust `trust_model_version`/`computation_version`), `inputs` (values used), `thresholds`. 5. **Confidence and unknown states:** per-input measured / insufficient / unknown, and `missing_evidence`. 6. **Traceability and reproducibility:** every referenced id resolvable; pure recomputation possible for `classifyAll`, `computePostPayoutPerformance`, `countUserCycles`, `compareDecisions`, `describeRankingEvidence`, `deriveAttribution` from the recorded events; `inputs_hash` stable.

Financial Identity stays an explainable record: a snapshot may reference it, but **no snapshot may record it as a lending, credit or eligibility decision.**

## 4. Dependencies and constraints Stage 4 inherits

* **Computed-on-read, not persisted:** completed cycles, capital dwell, exposure, the four-part record, collective health, descriptive evidence, ranking evidence and the legacy comparison are calculated per request. A snapshot must **store the values at decision time**; it cannot rely on recomputation later (live tables move). Point-in-time consistency: the existing ranking reads through one SQL statement; Stage 3 reads are several statements — record `source_timestamps` and mark such values `read_then_recorded` in `inputs.stage3.consistency`, or add a single-statement read function (a Stage 4 design choice).
* **Legacy consumers still read counters (FD-01):** snapshots must record the **counter values actually used** (D-S2-08c). Do not record evidence-derived values as if they were the inputs of a counter-based decision; show them alongside as `inputs.stage3.legacy_comparison` (informational).
* **Attribution:** the failure-attribution and exemption migrations are **not applied to Chiuba-dev** (separate authorisation). Until they are, a snapshot can neither reference an attribution nor an exemption; record them as `missing_evidence: attribution_unavailable_in_environment`. When applied, a decision that excluded a member must reference the attribution id (member findings only count when confirmed by a second person).
* **Unknown policy is undecided (FD-03/FD-05):** snapshots record the live defaults (missing score read as 0, no-history consistency 0.5, missing Trust = lowest band) **and** the explicit state beside them. Do not change either.
* **Frozen policy:** no snapshot work may change ranking, promotion, removal, early payout, Trust, Health or eligibility.
* **Open before wiring more decisions:** D-S2-08b (permanent block on a miss), D-S2-06 (retention/privacy — snapshots hold personal numbers; still NOT approved), D-S2-07 (explanation access: `view_decisions` permission), the production release gate D-S2-12.
* **History is now immutable** (F-DB-1): snapshots can cite `*_history` row ids as stable evidence references.

## 5. Recommended Stage 4 sequence (for the founder's approval; not started)
1. Design note only: the `inputs.stage3` schema per decision type, the consistency marker, which decisions carry which output (section 2). 2. Add recording of Stage 3 evidence to the **already-wired** decisions (payout order, succession, Trust capture) behind the existing OFF switch, with isolated tests and a recompute-equals-recorded property test. 3. Decide D-S2-08b, then wire promotion and early-payout snapshots. 4. Apply the attribution/exemption migrations to Chiuba-dev (separate authorisation) and add attribution references. 5. Local-engine then Chiuba-dev verification of the recording function with Stage 3 payloads. 6. Retention/privacy decision before enabling in any environment with real users.

## 6. Do-not list
Do not rebuild the snapshot tables or function. Do not enable `ENABLE_DECISION_SNAPSHOTS`. Do not store Financial Identity as a decision. Do not merge verified and attested cycles, or unknown with zero. Do not switch any legacy consumer. Do not touch production.


---

## Update 2026-11-04 (Stage 3B final closure pass) — changes to the facts above
* Section 4, "Attribution": the failure-attribution and exemption migrations **are now applied to Chiuba-dev** (not production). A decision can now reference an attribution id there. `confirm_failure_attribution` is held by `risk_officer`; record and resolve keys are held by nobody yet.
* Section 4, "Legacy consumers still read counters": still true by default. Early-payout and promotion can now read the evidence resolver, but only behind separate switches that are OFF; a snapshot must still record the counter values actually used unless a switch is on, and then it must record the resolver's source, reason and sufficiency (`obligationAssessment` output) as the inputs.
* Administrative signals (AML-cleared, fraud-resolved, dispute-resolved, chargeback-denied) no longer produce behavioural signals; snapshots must not treat them as behaviour inputs.
* Gate unchanged: Stage 3B is **not accepted** (Part VI of the follow-up lists what is unfinished). Stage 4 must not begin.

---

## Update 2026-11-04 (second pass) — further changes to the facts above
* All six legacy-counter consumers can now read the evidence resolver, **each behind its own OFF switch**. A snapshot must still record the counters actually used; if a switch is ever on, it must record the resolver's source, reason, sufficiency and the batch metadata (`obligation_resolver_batch`), never evidence values presented as counters.
* The correction/withdrawal table is **not** on Chiuba-dev. Until approved, a snapshot cannot reference a correction; record `missing_evidence: correction_unavailable_in_environment`. When applied, a snapshot of a decision that relied on a member finding must record both the original and the effective assessment (`effectiveAttribution`).
* The Financial Identity dual-run is an operator-view comparison only; a snapshot must not record it as an input (D-S2-10 still stands).
* Chiuba-dev evidence is baseline-only (I-16); snapshots of any evidence-based decision must say so (`baseline_only: true`).
* Gate unchanged: **Stage 3B is not accepted**; Stage 4 must not begin.

---

## Update 2026-11-04 (third pass) — further changes to the facts above
* The correction/withdrawal table **is now on Chiuba-dev** (`20261104100000`). A snapshot of a decision that relied on a member finding must record BOTH the original and the effective assessment (`effectiveAttribution`) and the correction id, if any.
* Adverse evidence-based decisions require a dated, certain default; a snapshot must record `adverseQualified`, `adverseBaselineOnly`, `adverseUncertain` and whether the decision was downgraded to Unknown. Chiuba-dev evidence is baseline-only: any snapshot there must say `baseline_only: true`.
* The dual-run table is **not** applied; a snapshot must not reference a dual-run record. Trust T1-T5 are undecided: do not record the three-state proposal as an input.
* Gate unchanged: **Stage 3B is not accepted**; Stage 4 must not begin.

---

## Update 2026-11-04 (fourth pass) — further changes to the facts above
* **Trust:** with `TRUST_THREE_STATE_ENFORCEMENT` on, decisions use a band only for a measured state; a snapshot of such a decision must record the three-state result and the input states, not an audit score. **Dependency for Stage 4:** the decision-snapshot ranking re-derives order from raw Trust scores and does not apply the "skip the Trust criterion for the whole set" rule, so with both switches on the recorded and live rankings could differ. Align it before enabling both.
* **Activation:** a decision taken because a consumer was automatically activated must reference the activation row (`intelligence_activation_log`: id, consumer, decision, evidence period, implementation version). The table is not on Chiuba-dev yet; record `missing_evidence: activation_log_unavailable_in_environment` until it is.
* **Conflict resolution:** a snapshot of a resolved attribution should carry `conflict_basis_id` once the compare-and-set migration is applied.
* **Corrections and findings:** a snapshot relying on a member finding records the original AND effective assessment; risk-flag and account-freeze findings are now linked to their signals.
* Gate unchanged: **Stage 3B is not accepted**; Stage 4 must not begin.

---

## Update 2026-11-04 (fifth pass) — further changes to the facts above
* **Trust and snapshots are now aligned.** With `TRUST_THREE_STATE_ENFORCEMENT` on, payout-order snapshots record `inputs.members[].trust_state`, `trust_band_decision`, `trust_reasons`, per-candidate `trust_criterion_skipped` and `trust_band_rank: null`, the audit score only as `trust_score_audit_only`, and `trust_three_state: true` plus the treatment version in `policy_versions`; eligibility snapshots record `trust_state`, `trust_score_used: null`, `trust_band: "none"` and the reason code `TRUST_EVIDENCE_INSUFFICIENT`. With the switch off nothing changes, and a recorded input without the flag always reproduces with the legacy arithmetic. **The earlier Stage 4 dependency (snapshot ranking not applying the skip) is closed.**
* **Two tables are now on Chiuba-dev:** the conflict-resolution basis (`failure_attributions.conflict_basis_id`) and `intelligence_activation_log` (empty). A snapshot of a resolved attribution can carry `conflict_basis_id`; a snapshot of an automatically activated consumer should reference the activation row once any exists (none do).
* **Still not available:** the dual-run table (awaiting the D-S2-06-class retention decision) and the member-notification event GS-51 (proposal only). Record `missing_evidence` for both.
* Chiuba-dev evidence is still baseline-only: any evidence-based snapshot there must say `baseline_only: true`.
* Gate unchanged: **Stage 3B is not accepted**; Stage 4 must not begin.

---

## Update 2026-11-05 (sixth pass) — further changes to the facts above
* **Trust rows on Chiuba-dev predate the evidence block** (3,033 of 3,033 lack recorded input states; newest 2026-10-09). A snapshot taken with `TRUST_THREE_STATE_ENFORCEMENT` on in such an environment would record every person as `insufficient`. Do not enable the switch, or rely on three-state snapshots, until Trust has been recomputed with current code and the readiness script is clean.
* **Readiness is visible:** `GET /admin/intelligence/readiness`. A snapshot of an automatically activated consumer should still reference the activation row (none exist).
* **Derived-data retention is undecided** for decision snapshots and dual-run history alike (one rule is proposed for the class); snapshots contain other members' scores, so a person's copy needs a redaction rule before any access route is opened. Switch `ENABLE_DECISION_SNAPSHOTS` stays OFF.
* Gate unchanged: **Stage 3B is not accepted**; Stage 4 must not begin.

---

## Update 2026-11-05 (seventh pass, delegated window) — facts that change the handover
* **Decision Snapshot is already implemented and now aligned.** It existed (atomic single writer, idempotency, immutable tables, versions, missing-evidence lists, links, explainers, monitors, 8 triggers live on Chiuba-dev, `ENABLE_DECISION_SNAPSHOTS` OFF). This pass added only the missing alignment: the contributing/non-contributing component statement per decision and `explainDecision`. Not added: Trust confidence band and observation-period start are not captured by the ranking-inputs function (`decision_payout_ranking_inputs`); capturing them needs a database function change, recorded as remaining work. Early-payout and promotion-on-default decisions are still not snapshotted (policy unresolved: D-S2-02 / D-S2-08).
* **Trust:** insufficient evidence no longer stores early payout / emergency access / loan limit. The stored band remains the audit-calculated band until `TRUST_THREE_STATE_ENFORCEMENT` is switched on deliberately.
* **Admin accounts on Chiuba-dev:** 54 test accounts deactivated; alerts are no longer addressed to them. 3 role-less test accounts remain (the verification scripts that created the accounts are guard-protected and cannot run on Chiuba-dev, so none will reappear).
* **Migrations:** only `20261104110000` (dual-run) is unapplied, deliberately. A further proposed migration (`supabase/proposed/20261105100000_intelligence_activation_evaluations.sql`) awaits approval.
* Gate unchanged: Stage 3B is not accepted; Stage 4 must not begin.


---

## Update 2026-11-05 (eighth pass) — Decision Snapshot is aligned; what Stage 4 inherits
* **Done:** components contributed / not contributed, kind and state, confidence and observation period (where recorded), evidence sufficiency (as captured), rule / engine / block versions, the consuming decision, and the explanation, all from the stored snapshot. Historical snapshots are unchanged; an old snapshot says what it did not capture.
* **Still not snapshotted (policy unresolved):** early-payout eligibility and promotion-on-default (D-S2-02 / D-S2-08). **Still off:** `ENABLE_DECISION_SNAPSHOTS`; retention (D-S2-06) awaits counsel; snapshot access routes are not opened.
* **Evidence reality on Chiuba-dev:** 3,029 of 3,033 Trust rows are insufficient (no measured failure ratio); only real customer activity changes that. Do not read an empty confidence field as "low": it means unknown.
* **Migrations (as of 2026-11-05):** applied through `20261105110000`; held: `20261104110000`. *(Superseded 2026-11-06: `20261105100000` has since been applied; see the final closure pass below.)*

---

## Final closure pass (2026-11-06): what Stage 4 inherits
* Stage 3 engineering is closed (follow-up document Part XVI). **Do not start customer-facing work before B-SEC-01 is applied and production is audited.**
* Migrations: applied to Chiuba-dev through `20261105110000` **and** `20261105100000` (activation evaluation record; writer OFF); held: `20261104110000` (counsel); proposed, not applied: `supabase/proposed/20261106100000_revoke_api_role_table_writes.sql` (B-SEC-01).
* Chiuba-dev holds **234** trust-change decision snapshots created by the Trust recomputation (database trigger), 0 capture failures; application-level snapshot recording is still OFF.
* A fresh environment can be built from `supabase/baseline` (proven equal to Chiuba-dev: 4,761 objects, 0 differences); regenerate it after every applied migration.
* Still gated by people / counsel: attribution appointments, dual-run retention, GS-51 wording, reference-data curation.
