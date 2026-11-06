# Stage 3 Focused Follow-up (2026-11-03) — Post-Payout Performance, Trust Unknown Inputs, Failure-Attribution Rules, Phase 6 Reconciliation

*Companion to `FINANCIAL_INTELLIGENCE_EXECUTION_ROADMAP.md` (Section 16) and `FINANCIAL_INTELLIGENCE_EXISTING_VS_REQUIRED_MATRIX_2026-11-02.md` (addendum). Verification level for everything here: **1 source inspection and 2 isolated tests with a fake database. Nothing was run against a local database engine, Chiuba-dev or production.** No migration was applied, no policy was changed.*

---

## 1. Post-Payout Obligation Performance

### 1.1 What already existed (inspected, not assumed)

| Component | What it does | Verdict |
|---|---|---|
| `group_behavior_metrics.post_payout_continuation` (`groupBehavior.ts`) | Boolean: (memberships with `payout_collected` AND status `completed`, plus prior completed circles) ÷ payouts received ≥ **0.50** | **Works as designed but measures something else**: whether the *membership* reached "completed" (the member stayed to the end of the rotation). It does not look at any obligation, due date or payment time, and it hides the numbers behind a 50% cut-off. Its second use, `payout_seeking_flag`, depends on it. **Kept exactly as is.** |
| `post_payout_large_outflow` (migration column on `behavioral_metrics`) | Column exists in history tables | Never written by any code (grep found only migration references). **Genuinely absent** as a measure; unrelated to obligations. Left alone. |
| `group_obligation_events` + `classifyObligation` | Every obligation's due date, grace, payment time, miss, recovery | **Works, sufficient.** The missing "consumption" step was joining it to the payout. |
| Verified payout transaction + its ledger entries | The real payout instant, and proof money moved | **Works** (`ledgerBackingProblem`, used by rotation completion). Reused. |
| `group_rotations` / `rotationEndCycle` | Rotation cycle range | **Works**; used to bound "the obligations that remained in *this* rotation". |
| Contribution counters, `consecutive_on_time` | Lifetime counters | Not time-aware; not used. |
| Rotation completion (`evaluateRotationCompletion`) | Whole-rotation completion evidence | Works; used for the "overall" dimension's rotation outcome. |

**Defect found:** none in the above beyond the label mismatch (the boolean is about *staying*, not about *paying*). **Disconnected:** obligation evidence and payout time were never combined. **Absent:** any obligation-level measure after the payout.

### 1.2 What was built (`backend/src/lib/postPayoutPerformance.ts`)

- `computePostPayoutPerformance` (pure) splits the member's obligations for the rotation containing the payout by the **actual ledger payout time** against each obligation's stored **due date** (never a cycle number): *pre* = due at or before the payout; *post* = due after.
- Per bucket, separately observable: due, on-time/early, late (within grace / after grace), missed (never recovered), recovered (original miss kept), in flight, outstanding (= missed + in flight), awaiting a decision, not yet due, personal defaults (after confirmed non-personal exemptions).
- Third dimension, **overall**: dated obligations of the rotation, how many were fulfilled, rotation outcome, and `allFulfilled` (null while any is undecided).
- `completedRemaining`: true (all post-payout obligations paid, recovered counts as paid), false (some outstanding), null (none due, still undecided, or payout time unknown).
- Rates carry numerator/denominator and are **null (unknown) below the same 3-obligation floor** used elsewhere; the counts stay visible. "Nothing was due after the payout" is reported as nothing to observe — neither good nor bad.
- Evidence kept apart from interpretation: `obligationIds` per bucket and the payout source/transaction are the evidence; `interpretation` is a separate plain sentence; `notes` state the limits (future obligations not yet created are not counted).
- `loadPostPayoutPerformance(userId)` (read-only): finds the user's payouts, **rejects any payout the ledger does not back** (listed as unverified, never used), takes the earliest ledger entry time as the payout instant, resolves the rotation range (`resolveRotationRange`; unresolved is reported, not guessed), reuses `loadObligationEvents` / exemptions / `classifyAll`.
- Stored as **evidence** in `group_behavior_metrics.inputs_snapshot.post_payout_performance` for the lifetime window (existing jsonb column — **no schema change**), fail-open. The linear Group Behaviour score, `post_payout_continuation`, Trust, weights, bands, ranking, eligibility and payout rules are untouched (source-level guard test).

### 1.3 Tests (`tests/intelligence/post-payout-performance.isolated.test.ts`, 22)
Payout timing (due-date split; early payment of a later obligation; late payment of an earlier one), pre/post separation, on-time/late/missed/recovered/outstanding, recovery keeps original miss, exemptions, not-yet-due/awaiting, nothing-due, below-floor, unknown payout time, undated obligations, duplicate rows and duplicate events, reproducibility and input immutability, overall vs post separation, rotation-range resolution, loader with a ledger-backed payout, unverified payout excluded, other members never mixed, guards (boolean/50% rule unchanged, score maths does not reference it, only `groupBehavior.ts` imports it).

### 1.4 Limits (stated, not hidden)
- Obligation rows for cycles not yet opened do not exist, so "remaining obligations" is exactly the obligations that exist; a member's later cycles appear as they are opened.
- The payout instant is the first ledger entry time of the payout transaction; if a group's payout were split across entries over days, the earliest is used.
- Isolated-test verification only. Needs a local-engine and Chiuba-dev run on real payouts (level 3-4) before anyone relies on the figures.
- A founder question for later (not decided here): whether/how this measure may ever be used beyond description (e.g. in Group Behaviour weighting). Currently observer-only.

---

## 2. Trust unknown-input reconciliation (no change made)

### 2.1 Every point where "not measured" becomes a number (`trust.ts`, formula unchanged)

| Input (weight) | Missing reads as | Effect on score |
|---|---|---|
| `success_ratio` (.25 of behaviour) | 0 | **lowers** |
| `consistency_score` (.20) | 0 | lowers |
| `recency_weighted_score` (.20) | 0 | lowers |
| **`failure_ratio` (.15, as `1 − failure_ratio`)** | 0 → recovery input **1.0** | **raises — a missing failure ratio scores as a perfect record** |
| `current_streak` (.10) | 0 | lowers |
| `activity_frequency_score` (.10) | 0 | lowers |
| `capacity_score` (.40 of capacity) | 0 | lowers |
| `cashflow_stability_score` (.30) | 0 | lowers |
| `income_rhythm_score` (.20) | 0 | lowers (also cross-context bonus test `> 0.5`) |
| `max_lump_sum_capacity` (.10) | 0 | lowers |
| `success_ratio` / `failure_ratio` from fewer than 5 signals (row exists) | the computed ratio (1.0 / 0.0 from all-positive tiny samples) | **raises** — a measured-looking perfect record from insufficient evidence (only the confidence dampener limits it) |
| Group Behaviour row missing | `circle_multiplier` 1.0, circles 0 | neutral multiplier, circles 0 |
| Trust row missing downstream (`rules.ts`, `payoutRanking` input, `rules.ts:149`) | score 0 → band `emerging` | unknown member ranks/gates as the lowest band |
| stored `behaviour` row absent (`!bm`) | all behaviour inputs 0, `recovery` = 1.0 | as above |

Behaviour = 65%, capacity = 35%, plus cross-context bonus (0 / .05 / .10); then × confidence (0.15 cold-start or <3 signals, 0.45 <10 signals, 0.55 <30 days, 0.75, 0.90 for ≥20 signals and ≥30 days); then velocity/drop caps and age-maturity cap. Bands at 0.20 / 0.40 / 0.60 / 0.80.

### 2.2 Quantified effect (formula replicated exactly, `circle_multiplier = 1`, no cross-context bonus, no caps; illustrative profiles — **real user counts are unknown without a database query**)

| Profile | behaviour | capacity | raw | confidence | final | band |
|---|---|---|---|---|---|---|
| Cold start, every input NULL | 0.1500 | 0.0000 | 0.0975 | 0.15 | 0.0146 | emerging |
| Cold start, failure_ratio measured 0.0 (perfect), rest NULL | 0.1500 | 0.0000 | 0.0975 | 0.15 | 0.0146 | emerging |
| Cold start, failure_ratio measured 0.5, rest NULL | 0.0750 | 0.0000 | 0.0488 | 0.15 | 0.0073 | emerging |
| Thin (5 signals), good behaviour, capacity NULL | 0.7975 | 0.0000 | 0.5184 | 0.45 | 0.2333 | known |
| Thin (5 signals), good behaviour, capacity measured mid | 0.7975 | 0.5000 | 0.6934 | 0.45 | 0.3120 | known |
| Established (25 signals, 40 d), good behaviour, capacity NULL | 0.7975 | 0.0000 | 0.5184 | 0.90 | 0.4665 | **trusted** |
| Established, good behaviour, capacity measured mid (0.5) | 0.7975 | 0.5000 | 0.6934 | 0.90 | 0.6240 | **respected** |
| Established, good behaviour, capacity measured **zero** | 0.7975 | 0.0000 | 0.5184 | 0.90 | 0.4665 | trusted |
| Established, failure_ratio NULL, others good | 0.8050 | 0.5000 | 0.6983 | 0.90 | 0.6284 | respected |
| Established, failure_ratio measured 0.30, others good | 0.7600 | 0.5000 | 0.6690 | 0.90 | 0.6021 | respected |

Findings:
1. **Unknown capacity and measured-zero capacity are indistinguishable in the score** (0.4665 both). That is the core problem.
2. **Unknown capacity can move an established user across a band**: trusted (0.47) instead of respected (0.62) when capacity is simply unmeasured — a 0.1575 difference, larger than a band width. Downstream: the early-payout gate and group create/join minimum (0.40) are *not* crossed in this example, but the payout-ranking Trust-band tie-break and any display of the band are.
3. **Favourable results from missing or insufficient evidence — two distinct paths.** (a) *Row absent*: no behavioural row at all reads `failure_ratio` as 0, i.e. recovery 1.0, worth +0.0975 raw (+0.0146 final after confidence). (b) *Tiny sample read as a measured ratio* (found by reading `metrics.ts`): `failure_ratio` and `success_ratio` are always computed from whatever signals exist, even below the 5-signal cold-start line (`MIN_SIGNALS = 5`; only consistency/variance/volatility are NULLed there). Two positive signals therefore give `success_ratio = 1.0` and `failure_ratio = 0.0` - a *perfect record from almost no evidence*, worth up to 0.25 + 0.15 of the behaviour component. The only protection is the confidence dampener: every cold-start user (fewer than 5 signals) has confidence 0.15, so their final score can never exceed 0.15 and their band is always `emerging` (< 0.20) whatever the ratios say. It is a dampener, not a statement that the ratio is unknown. Hence neither path (a) nor path (b) can change a band today; both inflate the stored number only (computed example: 3 clean signals, ratios 1.0/0.0, streak 3: behaviour 0.43, raw 0.28, final ≈ 0.042; with those ratios unknown it would be ≈ 0.003).
4. **Confidence** already dampens thin evidence (×0.15–0.55), so unknown inputs are penalised twice for new users: once by the zero, once by confidence.
5. **Who is affected** (categories; counts need a read-only query, see 2.4): cold-start users (all inputs unknown), users with fewer than 3 capacity data points (since the Phase 4/5 change these are NULL, previously a small computed number), users whose wallet activity is mostly group contributions or non-genuine inflows (capacity classified thin), users with no Group Behaviour or Trust row (score 0 → emerging).
6. **Bands/decisions affected:** possible for established users with unmeasured capacity (example above) — Trust band display, payout-ranking tie-break, and any band-conditioned rule. Not demonstrated for the failure-ratio case.

### 2.3 Options (for founder decision; **none implemented**)

| Option | What it does | Effect | Verdict |
|---|---|---|---|
| A. Status quo + the new record (done) | Unknown still reads as 0; recorded per computation | No score change | Honest but leaves the indistinguishability in the number itself |
| B. Unknown ⇒ excluded and remaining weights re-normalised | Unknown inputs drop out; weights rescaled | Established user with unmeasured capacity: 0.4665 → ≈0.718 (respected). **Rewards missing data** | **Not recommended** — contradicts "unknown is not good" |
| C. Unknown ⇒ neutral 0.5 | Invents a value | Moves many users up and others down | Not recommended — fabricates evidence |
| D. **Keep zero for unknowns, but (i) make an absent-row `failure_ratio` read as 0 recovery (not 1.0), (ii) treat `success_ratio`/`failure_ratio` computed from fewer than the 5-signal line as unknown (NULL, reading 0 like the other unknowns), and (iii) add a *displayed* "capacity not yet measured / evidence thin" state next to the band** | Removes both favourable-from-nothing paths; makes the limitation visible without inflating anyone | (i) ≤ 0.0146 final, band unchanged. (ii) lowers users with fewer than 5 signals from ≈ 0.04 to ≈ 0.00 (3-clean-signal example); **band unchanged for all of them (confidence caps final at 0.15 < 0.20)**. Users with ≥ 5 signals unaffected | **Recommended minimal step** — needs your approval because (ii) changes stored scores (no band change expected for the reason above, but this is analysis, not a database check) |
| E. Require measured capacity for bands above "known" | Eligibility effect | Changes who qualifies | Founder policy decision; not proposed |

Recommendation: **D**, and separately decide whether Trust should ever distinguish *"unmeasured"* from *"measured zero"* in the number itself (this would be a schema/formula change). **Stopped for approval.**

### 2.4 Read-only query to size the population (NOT RUN — no database access in this task)
```sql
-- Chiuba-dev only, read-only. Counts users by which Trust inputs are NULL.
select
  count(*) filter (where cm.user_id is null)                           as no_capacity_row,
  count(*) filter (where cm.capacity_score is null)                    as capacity_score_null,
  count(*) filter (where cm.cashflow_stability_score is null)          as stability_null,
  count(*) filter (where cm.income_rhythm_score is null)               as rhythm_null,
  count(*) filter (where bm.user_id is null)                           as no_behaviour_row,
  count(*) filter (where bm.failure_ratio is null)                     as failure_ratio_null,
  count(*) filter (where bm.consistency_score is null)                 as consistency_null,
  count(*)                                                             as users_with_trust_row
from trust_engine te
left join behavioral_metrics bm on bm.user_id = te.user_id and bm.window_type = te.window_type
left join capacity_metrics   cm on cm.user_id = te.user_id and cm.window_type = te.window_type;
```
(Column/table names as used by `trust.ts`; confirm against the live schema before running.)

---

## 3. Failure-attribution safeguards

### 3.1 Verified (source + 20 isolated tests)
| Requirement | Result |
|---|---|
| Unresolved failures do not become confirmed personal defaults | `classifyFailureCause` returns unresolved unless evidence proves otherwise; `chargesMember` false; the four live signal sites gate through it. ✔ (tests, mutation M13/M20) |
| Confirmed provider/platform failures not attributed to members | `provider`, `platform`, `maintenance`, `account_restriction`, `admin_action` never charge. ✔ |
| Member responsibility requires supporting evidence | **Gap found and closed:** recording `member` now requires non-empty evidence (code) and the migration has `CHECK (cause <> 'member' OR evidence <> '{}')`; a stored member row lacking evidence or an actor does not charge. ✔ |
| Later attribution additive and auditable | New row; earlier rows untouched; update/delete/truncate blocked; actor + timestamp + basis recorded. ✔ (migration text + tests; **trigger behaviour not exercised on a real engine**) |
| Original events preserved | Module writes only `failure_attributions`; source-level test forbids touching transactions/events/ledger/outcomes. ✔ |
| Duplicate attribution | Unique `idempotency_key`; duplicate → one row. ✔ (fake) |
| Conflicting causes | **Gap found and closed:** `currentAttribution` reports `conflicting` and, while a conflict stands, charges nothing to the member. ✔ |
| Not verified | The migration has never run; constraint/trigger behaviour is unproven until applied to a local engine and Chiuba-dev. |

### 3.2 Operational rules — choices requiring founder approval (no policy invented)
1. **Who may record an attribution?** (a) Support agents, (b) only admins with `manage_system`, (c) the system for machine-verifiable causes only (maintenance gate, ledger error, restricted account) plus admins for the rest. *Suggested:* (c) — keeps human judgement for provider/member causes and leaves an actor on every row.
2. **Who may confirm `member`?** *Suggested:* two-person rule (recorder ≠ approver) because it is the only cause that charges a person; today the schema stores one actor.
3. **What evidence is sufficient for each cause?** *Suggested minimum:* `provider` — provider incident reference or provider status/response code with timestamp; `platform` — internal error id/log reference; `maintenance` — the maintenance window record; `account_restriction` — the restriction record and its effective time; `admin_action` — the admin decision id; `member` — a fact established independently of the failure (e.g. verified insufficient balance before the attempt, recipient details wrong per provider verification).
4. **Time limit to resolve "unresolved"?** E.g. escalate after N days; what happens if never resolved (suggested: stays unresolved and never charges).
5. **Conflicts:** who resolves, and whether a later `member` may overturn an earlier confirmed system cause (suggested: only with a second approver, and the conflict stays visible in history).
6. **Reach into obligations:** whether a confirmed non-member cause on a failed contribution should also create an obligation exemption (the existing `group_obligation_exemptions` table) automatically.

---

## 4. Phase 6 reconciliation

| Item | Where it stands | Status |
|---|---|---|
| Group Behaviour consistency (`consistency_across_groups`, timing score) | Existing legacy score preserved; dated 30-day window and obligation dimension (shadow) added earlier; consistency measure itself unchanged | **Partially complete** — legacy figure left (class D); evidence beside it |
| Peer standing & payout position | `describePayoutPositions` (early/middle/late/unknown); existing `early_position_rate` and `avg_peer_trust` unchanged | **Descriptive complete**; not stored; not a rule |
| Creator & leadership terms | `describeLeadership` (creator vs current leader; leader's own record apart) | **Descriptive complete**; leadership eligibility unchanged |
| Individual vs collective default attribution | `attributeDefaults`, collective read model | **Descriptive complete**; use as a rule unapproved |
| Group Health composition & unknown members | `unknownCount` in Health; `describeComposition`; neutral default for unknown unchanged | **Partially complete** — treatment is class D |
| Early & reassigned payouts | `describeEarlyPayouts` (reads payout-event reassignment reason) | **Descriptive complete**; loader from the events table not wired (would be a new read surface) |
| Post-payout obligation measure | Section 1 | **Complete as an observer, stored as evidence** |
| Frozen policy | Trust formula/weights/bands, Health composition, early-payout gates, ranking, eligibility, promotion, leadership eligibility | **Unchanged** (decision-consumer guards green) |

Not wired into stored rows or API (deliberately): the descriptive functions in `groupDescriptiveEvidence.ts`; doing so adds new surface and belongs to the later snapshot step or an approval.

---

## 5. Safety confirmation
No database connected or written; no migration applied (two files exist, unapplied: `20261102100000_group_obligation_exemptions.sql`, `20261103100000_failure_attributions.sql`); `VFD_MOCK_MODE` untouched; no secrets read; no provider call; no deploy/commit/push; no feature switch changed; test-safety guards not bypassed; frozen policies unchanged.


---

# PART II — Founder Decision Document: legacy integration conflicts (2026-11-03)

*Evidence level: source inspection (1) and isolated tests (2). New characterisation tests that pin the behaviour described here: `backend/tests/intelligence/legacy-conflicts.isolated.test.ts` (19). Nothing was changed in any scoring, ranking, promotion, removal, payout, leadership or eligibility rule; no migration applied; no database touched. **No population counts are given anywhere in this part because no database was available. Where a count is needed, the question is stated instead.***

Decisions are numbered FD-01 to FD-07 and refer to integration findings I-04 … I-11 (`STAGE3_INTEGRATION_DATAFLOW_2026-11-03.md`). Each: existing behaviour → evidence → who/what is affected → options → trade-offs → recommendation → whether implementation needs your approval.

## Summary of what you are asked to decide

| # | Decision | Finding | Recommended | Needs your approval to implement |
|---|---|---|---|---|
| FD-01 | How legacy miss counters give way to evidence (promotion, early payout, removal, Group Behaviour) | I-04 | Dry-run report first, then evidence-based "current personal default" for removal / promotion / early-payout, counters kept as fallback | Yes (policy outcomes change); the dry-run report needs only the migration-protocol process |
| FD-02 | Separate "security event recorded" from "negative personal behaviour" for admin freeze / risk flag | I-06 | Keep the event, make the behavioural signal depend on a confirmed finding | Yes |
| FD-03 | One consistent treatment of Unknown in payout ranking and Group Behaviour | I-07, I-10 | Treat unknown as "unranked-neutral" in a defined slot, never above measured performance and never below it by accident | Yes |
| FD-04 | Future of the legacy Financial Identity composite | I-08 | Preserve, label legacy, stop adding consumers; replace by the four-part record via a controlled migration | Yes for any change to stored values; no for labelling |
| FD-05 | Trust unknown-input treatment | (Trust analysis) | Option D, extended (below) | Yes |
| FD-06 | Failure-attribution operating policy | (six rules) | Proposed policy in 6 below | Yes |
| FD-07 | Whether unread nightly outputs get readers | I-11 | Read-only exposure (done for capital retention); no decision consumers | No for read-only; yes for any decision use |

---

## FD-01 — I-04: legacy miss counters

**Existing behaviour.** `group_members.total_contributions_missed` is incremented once when the missed-contribution job claims a missed row (`lib/groupCycles.ts`), **never decremented**, undated, per member per group. A late payment adds to `total_contributions_made` and resets `consecutive_missed_cycles` to 0 (`routes/groups.ts`) but leaves `total_contributions_missed` unchanged. The counter therefore means "a miss was ever recorded", which equals the evidence's `originalDefault`. It does not know about recovery, exemptions, attribution, dates or payments in flight.

**Consumers (code references).**
| Consumer | Reads | Effect |
|---|---|---|
| Removal (`groupCycles.ts`, after the claim) | `consecutive_missed_cycles` (incremented by the same job) ≥ `CONSECUTIVE_MISSES_BEFORE_REMOVAL` (2) | removes the member; `groupMembership.ts` then emits `MEMBER_REMOVED_FOR_DEFAULT` (−0.35, "bad_intent") |
| Promotion-on-default (`payoutEngine.ts` ~l.1298) | `total_contributions_missed > 0` (lifetime in this group) | promotes a later-ranked member over the scheduled recipient |
| Early-payout rule (`rules.ts` l.617) | `made < 2 \|\| missed > 0` | blocks early payout |
| Activation ranking (`rules.ts` l.856) | made / (made + missed) | ranking slot "contribution consistency" |
| Group Behaviour lifetime score (`groupBehavior.ts` l.151, l.239) | lifetime totals, per-group rates | linear score → Trust, ranking, identity |
| Group Health (`groupHealth.ts` l.108) and analytics | group-level totals | completion rate / Health score |
| Perfect-record milestone (`payoutEngine.ts` l.1189) | `missed === 0` | milestone award |

**Where the counters disagree with authoritative evidence (pinned by tests).**
1. *Recovered miss:* counter says defaulter forever; evidence: nothing unpaid. The promotion code comment says "unless they **currently** have a missed contribution", but the code tests the lifetime counter: a member who missed one cycle, paid it late, and is fully up to date still triggers promotion-over and fails the early-payout rule.
2. *Exempted / system-caused miss:* the counter has no way to represent a confirmed provider, platform or administrative cause. Even once the (unapplied) exemption table exists, the counter, the removal streak, the −0.35 removal signal, promotion and the early-payout rule would still treat the member as a personal defaulter. **This is the one place a confirmed system-caused failure can still end in a member being removed and scored as bad-intent.**
3. *Miss with a payment claim in flight:* evidence says unresolved; counter already counts it.
4. *Drift:* counters are read-then-write caches; `reconcileCountersWithEvidence` already reports drift but nothing acts on it.

**Potentially affected:** any member with a recovered, in-flight or (once the table exists) exempted miss, in any group; groups with a payout in the cycle after such a miss (promotion); Health/analytics totals. *Unknown without a database:* how many members currently have a counter that disagrees with their evidence — this is exactly what the dry-run report below produces.

**Smallest safe migration path (no policy change in steps 1–2).**
1. *(Built, unused)* `lib/legacyCounterComparison.ts → compareLegacyCounters` classifies each member's disagreement (`exempted_miss_still_counted`, `recovered_miss_still_blocks`, `miss_in_flight_counted`, `counter_ahead/behind_evidence`, `made_differs`) and states what the legacy rule says versus what the evidence says. Read-only; imported by nothing.
2. Run it as a **report** on Chiuba-dev after the evidence log is verified there (separate migration-protocol step) to size the problem.
3. Add a derived, read-only "current personal default" (`unrecoveredNow > 0`, from `classifyAll`) per member/group, with fallback to the counter when evidence is unavailable or unassessable (so unknown never becomes "clean").
4. Only then, with approval, switch consumers one at a time, in this order of risk: (a) removal guard, (b) promotion trigger, (c) early-payout rule, (d) activation-ranking consistency, (e) Group Behaviour lifetime counts. Each switch is its own change with its own test and its own rollback.

**Options.**
| | Option | Consequence |
|---|---|---|
| A | Leave as is | recovered and (future) exempted misses keep blocking members forever; a system-caused double miss can remove a member |
| B | Dry-run report only | no outcome changes; produces the evidence for the rest; needs the migration-protocol process to run on Chiuba-dev |
| C | B, then switch removal + promotion + early-payout to "current personal default" with counter fallback | members with recovered or exempted misses stop being blocked/removed; some members who are blocked today become eligible — a policy outcome change |
| D | Edit/decrement counters to match evidence | rejected: breaks "financial/behavioural history is never edited"; counters would no longer mean what the history says |
| E | C plus Group Behaviour, ranking, Health on evidence | the full migration; larger score movement; do last |

**Recommendation: B now; C next; E later.** Add the removal guard first because it is the only path where a confirmed system fault can still cost a member their place. **Requires approval:** yes for C and E (it changes who is promoted, blocked or removed). B and step 1 do not.

---

## FD-02 — I-06: admin freeze and risk-flag signals

**Existing behaviour.** `routes/admin.ts`: freezing an account emits `ADMIN_ACCOUNT_FROZEN` (stability, −0.3, negative, `intentClass: "neutral"`); creating a user risk flag emits `ADMIN_RISK_FLAG_CREATED` (−0.15). Unfreezing and resolving a flag emit +0.15 positives. `metrics.ts` counts signals by direction alone (`failureRatio = negativeCount / total`), so each freeze/flag adds a "failure" to the member's failure ratio and success ratio, which feed Trust (`inputRecovery = 1 − failure_ratio`) and the identity composite. The original event (`account_frozen`, `risk_flag_created`), the audit-log row and the risk-flag row are written independently; the signal is a `.catch()`-ed side effect. The code comment records the intent: a freeze "was invisible to Trust/Behavioral Intelligence"; `intentClass` is neutral because it is "an admin decision, not a reflection of the user's own behavior".

**What the events represent.** A freeze is an *administrative protective action*; the reason is free text (`Freeze reason is required`), so it may follow the member's fraud, an AML hold, a KYC problem, a support request or an unresolved investigation. A risk flag has `riskType` and `riskScore` and is explicitly an *open* flag (`status: "open"`), i.e. an unresolved suspicion at the moment the signal is emitted. Neither carries a "member caused" field. So at emission time the cause is unestablished by construction.

**Consumers.** `behavioral_signals` → `behavioral_metrics` (success/failure ratio, streaks, stability) → Trust behaviour component (0.25 + 0.15 weights on ratios/recovery) and Financial Identity composite; the free-rider loop reads signals. **Historical records:** every past freeze/flag already produced a stored signal and is baked into past `behavioral_metrics` and `trust_engine` rows and their history tables; a forward change would not rewrite them and a correction would have to be additive.

**Distinction to adopt.** *Recording a security event* (always, unconditionally, immutable: the event, audit row and flag stay exactly as they are) versus *attributing negative personal behaviour* (only on a confirmed finding about the member's conduct — e.g. a flag resolved as "confirmed", an AML case upheld, a fraud flag resolved with a finding against the member). Controls and fraud protection are untouched: freezing, flagging and the audit trail do not depend on the signal.

**Options.**
| | Option | Consequence |
|---|---|---|
| A | Keep (status quo) | an unresolved or later-dismissed flag permanently depresses the member's ratios (the +0.15 on resolution does not remove the earlier −0.15) |
| B | Keep the event, emit the negative signal only when the flag/freeze is resolved with a *confirmed* member-caused finding (reusing the failure-attribution record: cause `member` with evidence); a dismissed flag emits nothing | scores for flagged-then-cleared members rise relative to today; confirmed bad actors still score negatively, later |
| C | Keep the signal but mark it informational so `metrics.ts` excludes it from ratios | needs a signal-type exclusion in a frozen metric; larger change |
| D | Remove the signals | removes visibility; not recommended |

**Recommendation: B.** Cost: a delay between flag and score effect; benefit: no member is scored as a failure for an unproven suspicion. **Requires approval:** yes (frozen scoring behaviour). *Open question for you:* should an unresolved freeze/flag ever count, e.g. after N days with no resolution? (Suggested: no — unresolved stays unresolved.)

---

## FD-03 — I-07 and I-10: Unknown in payout ranking and Group Behaviour

**Existing behaviour (pinned by tests).**
1. *Missing Group Behaviour row* → `?? 0` in `rules.ts` (activation order) and twice in `payoutEngine.ts` (promotion candidates, Paid Early Access). Uncommented — **accidental-looking default.**
2. *Missing Trust row* → `?? 0` → `scoreToBand` → `emerging` (tie-break slot 4 only). Uncommented.
3. *No contribution history* → consistency `0.5` (`rules.ts` l.857) with a comment — **deliberate**, "same convention groupHealth.ts uses". But `payoutEngine.ts` feeds the **streak** (`consecutive_on_time`) into the same slot (audit N7, still true), so the same field means a ratio at activation and a count at promotion.
4. **New finding I-10 (Group Behaviour itself).** A user with *no group history* gets a stored Group Behaviour score of **0.2**, because `consistencyAcrossGroups = max(0, 1 − SD(per-group rates))` and the SD of an empty set is 0 (weight 0.20). The same happens with **one** group (a single rate cannot vary), even with 4 misses in 5 contributions. Unknown/insufficient cross-group consistency is read as *perfect*.

The ranking's first criterion is the Group Behaviour score (`group_behavior_score desc`, then consistency, completed history, Trust band, seeded draw), so these defaults decide order before anything else.

**Consequences (real ranking engine, pinned by test):** established-good (0.8) › new member with a cold-start row (0.2, consistency 0.5) › **measured-poor (0.1)** › established member whose Group Behaviour row is merely missing (0).
- *New members:* ranked above members with measured poor performance (0.2 vs 0.1) purely from the I-10 default.
- *Established members with missing evidence (row absent):* ranked **below** measured-poor members; one missing row outweighs 10 contributions and a Trust band.
- *Measured poor performance:* sits between the two kinds of unknown.
- *Insufficient evidence:* indistinguishable from a good cross-group record (I-10) or from a measured zero (missing row).
- *Different observation periods:* the score mixes lifetime counters; a one-month-old group and a five-year record are not distinguished beyond `circle_multiplier`; the 0.5 and 0.2 defaults apply identically regardless of how long the member has been observed.
Whether this is *intended* is decided by the code comments: only (3a) is commented as deliberate. (1), (2) and (4) are undocumented defaults.

**Options.**
| | Option | Consequence |
|---|---|---|
| A | Leave | the ordering above stays; unknown can outrank measured poor |
| B | Define Unknown explicitly: missing/insufficient evidence goes to a **defined neutral slot** — e.g. a cold-start/missing row ranks with a documented neutral value that is *below the median measured value and above measured-poor? ← founder choice*, or simply **ties and is decided by the seeded draw** within an "unknown" band after all measured members | removes the accidental ordering; new members neither leapfrog nor are buried; needs the group-size rule (how many unknowns in a group) |
| C | B for ranking only, and separately correct I-10 so insufficient cross-group consistency is null (not 1.0) and the 0.20 weight is excluded or re-normalised for those users | changes stored Group Behaviour scores (cold-start 0.2 → lower), Trust inputs and identity composites |
| D | Make a missing row impossible (always compute a row before ranking) and carry an explicit `is_cold_start`/`unknown` flag into the ranking | smallest data change; still needs the ordering rule from B |

**Recommendation: D + B, and C as a separate step.** The key principle (your Decision 1 already says unknown ≠ good): unknown must be *explicit* and must neither beat measured performance nor lose to it by arithmetic accident. **Requires approval:** yes — ranking and payout order. Nothing about ranking or payout order was changed.

---

## FD-04 — I-08: the legacy Financial Identity composite

**Existing behaviour.** `financialIdentity.ts` computes `reputation_strength` = 0.30·Trust + 0.25·behavioural + 0.25·capacity + 0.20·group (each 0–100), then `identity_class` at ≥25 developing / ≥45 established / ≥65 trusted / ≥82 institutional. Missing inputs converted to 0: Trust row (`?? 0`), capacity (`capacity?.capacity_score ?? 0`), Group Behaviour score / timing / renewal / circles / groups joined (`?? 0`), the whole behavioural component when no behavioural row (`: 0`). Illustration (replicated arithmetic): Trust 40, behavioural 60 → capacity and group both unknown = 27 (**developing**); the same member with measured capacity 50 and group 50 = 49.5 → 50 (**established**). The class moves on missing data alone.

**Consumers (verified).** Stored in `financial_identities` (+history, snapshots); read by admin views (`admin.ts` l.189, `adminOps.ts` people view), `businessMetrics` (coverage count), analytics (snapshot `trust_score`, which is a rescaled copy of the Trust Engine score, not the composite), and the four-part record, which **labels it "legacy"**. **No decision module reads it; no member-facing frontend or route reads `reputation_strength` or `identity_class`** (`routes/auth.ts` reads only the rescaled Trust copy for the profile screen). So it is not an eligibility input today.

**Compared with the four-part architecture.** The record (verified facts / user-provided / observed behaviour / calculated assessments + explicit unknown) already keeps unknown separate and carries confidence and version; the composite does not. The composite also double-counts: Trust already contains behaviour (65%) and capacity (35%), then the composite adds behaviour, capacity and group again.

**Options.**
| | Option | Consequence |
|---|---|---|
| A | Preserve unchanged | operators keep seeing a class that moves on missing data |
| B | Preserve, label "legacy – unknown read as 0" in every operator surface; add no new consumers | no value change; reduces misreading |
| C | Correct (unknown excluded/flagged) | stored values and classes change for users with missing inputs; history tables show the change |
| D | Retire through a controlled migration: dual-run (composite + record) for a defined period, move the operator views and the coverage metric to the record, then stop writing the composite, keeping history | no loss of history; needs an owner for the cut-over |

**Recommendation: B now, D as the target.** Not C: fixing a number that is itself redundant adds work to something to be retired. **Requires approval:** B no (labelling only); C and D yes (stored values / representations change).

---

## FD-05 — Trust unknown-input decision

Builds on Part I section 2 (formula table and computed profiles). Additional findings from this pass:
- *Cold-start consistency:* since the Phase 4 change `consistency_score` is NULL below the 5-signal cold-start line, and Trust reads NULL as 0 — a **penalising** unknown. In the Group Behaviour score the analogous unknown (cross-group consistency) is read as 1.0 — a **rewarding** unknown (I-10). Two modules, opposite conventions for the same concept.
- *Small-sample ratios:* `success_ratio` / `failure_ratio` are always computed, even from 1–4 signals; two clean signals give 1.0 / 0.0 — a measured-looking perfect record from almost no evidence. Confidence (×0.15 for cold-start users) limits the number but does not mark it unknown.
- *Missing capacity vs measured zero:* indistinguishable in the number (0.4665 both); unmeasured capacity can move an established user across a band (trusted 0.47 vs respected 0.62).
- *Confidence dampening:* already penalises thin evidence (×0.15 / 0.45 / 0.55 / 0.75 / 0.90). Unknowns read as 0 **and** dampened = penalised twice; unknowns read as favourable **and** dampened = the dampener is the only guard.
- *Downstream:* bands affect the payout-ranking Trust-band tie-break (slot 4), the early-payout rule (Trust band ≥ trusted), the group-create gate (`MIN_SCORE_GROUP_CREATE = 0.4`), the identity composite and Decision Snapshots. A cold-start user can never exceed final 0.15 (confidence), so no cold-start user crosses 0.2 either way; the band-crossing risk is for **established users with unmeasured capacity** — how many such users exist is **unknown** (query in Part I 2.4, not run).

**Coherent treatment of Unknown (recommended).**
1. Three states, stored and shown: *measured* (any value, including a real 0), *insufficient* (below the evidence floor: value withheld), *favourable-measured* (a real good result with enough evidence).
2. An **insufficient** input neither adds to nor subtracts from the score: it is **excluded** and the remaining weights within its component are re-normalised **only up to the confidence the evidence supports** — i.e. the confidence dampener, already in the formula, is the single place where thin evidence reduces the result. (This avoids Option B's flaw from Part I: re-normalising alone would reward missing data; combined with the existing dampener it does not, because confidence stays low until enough evidence exists.)
3. Never invent a neutral value (rejects option C of Part I).
4. Ratios from fewer than the floor become *insufficient*, not 1.0/0.0.
**This replaces Part I's option D with a more complete version:** D fixed only the two favourable paths and added a display state; the treatment above also removes the double penalty. Option D remains the minimal fallback if you prefer a smaller step.

*Needs approval:* yes — changes the formula's handling of inputs, hence stored scores and possibly bands. Nothing changed. *Population impacts unknown:* count of users per NULL pattern; count of established users near a band edge; effect on early-payout and group-create eligibility lists.

---

## FD-06 — Failure-attribution operating policy (proposal)

*Technical ability to record is separate from authority to confirm.* The module and the (unapplied) table let any caller with write access append a row; **authority is a policy and a role check, not a database feature.**

1. **Who may record.** (i) The system, automatically, only for machine-verifiable causes — maintenance gate, the platform's own ledger error, a restricted account — and for `unresolved` placeholders. (ii) Support and operations staff may record `unresolved` notes and propose a cause. (iii) Only an admin holding a dedicated permission (suggested `confirm_failure_attribution`, held by no role by default, like `view_decisions`) may record a *confirmed* cause. Every row stores the actor.
2. **Who may confirm member responsibility.** The most sensitive outcome, because it is the only one that charges a person: require a **second person** (recorder ≠ confirmer), both with the permission, and the evidence object non-empty (already enforced in code and migration). A single admin may record `provider`, `platform`, `maintenance`, `account_restriction`, `admin_action`, but a **`member` row does not take effect until the second confirmation row exists.**
3. **Evidence required (minimum, non-empty object; no identity numbers or secrets).**
   | Cause | Evidence |
   |---|---|
   | provider | provider incident reference *or* provider response/status code with timestamp for the transaction |
   | platform | internal error id / log reference for the failing operation |
   | maintenance | the maintenance-window record covering the attempt |
   | account_restriction | the restriction record and its effective interval |
   | admin_action | the admin decision/action id |
   | member | a fact established independently of the failure (e.g. verified balance below the amount before the attempt; recipient details wrong per verification) |
4. **Pending time.** Unresolved stays unresolved and **never charges**. Suggested escalation: surface in the ops queue after 3 days, a named owner after 7, and a monthly report of items older than 14 days. After the window nothing changes automatically (no auto-conviction, no auto-exoneration).
5. **Conflicts.** A conflict (distinct confirmed causes) is reported and charges nothing while it stands. Resolution needs a senior admin (`manage_admins`-level) recording a final row with a reason referencing both prior rows; the earlier rows are never altered. A later `member` finding may overturn an earlier system cause only with the two-person rule.
6. **Exemptions.** Recommended: a confirmed non-member cause on a failed *contribution* should create the obligation exemption **automatically** by a separate, auditable step run by the same authorised admin action (one confirmation, two append-only rows), so the evidence is consistent; `unresolved` and `member` never create one. The existing `group_obligation_exemptions` stays the single place obligations are overlaid.
**Append-only and audit:** all rows insert-only (update/delete/truncate blocked, ALWAYS mode in the migration), idempotent by key, with actor and timestamp; a later attribution supersedes only in *reading*.
*Requires approval:* yes for roles/permissions, the two-person rule, the time limits and the automatic exemption link. Migration not applied.

---

## FD-07 — I-11: calculated but unread outputs

`capital_retention_metrics` (nightly job per user and window) had **no reader anywhere**. It is now returned, read-only, in the admin user view (`capitalRetention` block; tested). It remains observer-only (settled decision 4). Recommendation: keep it exposure-only. *Approval:* none for the read-only reader; yes for any decision use.

---

## Intelligence consumption architecture (the 28 evidence flows)

Class codes: **D** descriptive evidence only · **C** input to a calculation · **S** input to confidence / evidence sufficiency · **X** input to a downstream decision · **R** reserved for future use · **F** deferred.

| ID | Evidence | Class | Intended destination (verified to be reached, level 2) | Reader consumes the intended evidence? |
|---|---|---|---|---|
| E-01 | Contribution settled | C | obligation classes → dimension → Group Behaviour 30-day window, Reputation; D in Trust shadow | yes (tests); legacy counters are a separate path (FD-01) |
| E-02 | Due date / grace | C | classification timing, post-payout split | yes |
| E-03 | Late / missed / recovered | C and D | same as E-01 | yes for derived classes; no for legacy consumers (FD-01) |
| E-04 | Legacy miss counters | X | promotion, early-payout, removal, GB lifetime, Health | counters, not evidence — FD-01 |
| E-05 | Non-member failure | C (signal gate) and R (exemption overlay) | `emitSignalIfMemberCaused`; overlay dormant until migration | gate yes; overlay no (unapplied) |
| E-06 | Payout transaction + ledger | C | completion verdict, post-payout split | yes |
| E-07 | Payout timing | C | post-payout split | yes |
| E-08 | Payout position | D | admin group view; legacy `early_position_rate` is C | yes |
| E-09 | Early / reassigned payouts | D | admin group view | yes |
| E-10 | Post-payout performance | D | stored in Group Behaviour evidence; admin user view | yes (reference flow) |
| E-11 | Completion evidence / completed cycles | C (circles via rotation credit) and D | Group Behaviour circles; admin views | yes |
| E-12 | Behavioural signals | C | metrics → Trust, identity | yes; I-06 (FD-02) |
| E-13 | Time-based metrics | C and S | Trust, identity | yes; unknown handling FD-05 |
| E-14 | Financial Capacity | C | Trust, identity composite | yes; unknown handling FD-05 |
| E-15 | Held / owed / committed | D | admin user view | yes |
| E-16 | Capital lots / deployments | D (and R) | retention job, dwell observer | **retention metrics were unread → now read (FD-07)** |
| E-17 | Capital dwell states | D | admin user view | yes |
| E-18 | Group Behaviour row | C and X | Trust inputs, ranking, identity | yes; unknown handling FD-03 |
| E-19 | Reputation | D | reputation endpoints | yes |
| E-20 | Group Health | X | early-payout gate | yes; unknown members class D |
| E-21 | Collective obligation health | D | admin group view | yes |
| E-22 | Default attribution / leadership | D | admin group view | yes |
| E-23 | Trust inputs and unknowns | C, S and X | rules, ranking tie-break, snapshots | yes; FD-05 |
| E-24 | Verified KYC facts | D | four-part record | yes (no hashes) |
| E-25 | Identity composite (legacy) | D (operators/analytics) | admin views, coverage metric | yes; FD-04 |
| E-26 | Four-part record | D and R | admin user view; reserved for snapshots | yes |
| E-27 | Decision snapshots | X | succession / ranking decisions (switch off) | n/a (dormant); Stage 3 evidence not yet included |
| E-28 | Referral / merchant / lending | F | — | — |

**Calculated but unread (remaining):** none after FD-07 other than what is intentionally computed-on-read. **Readers that do not consume the intended evidence:** (a) the legacy operator "people" view (`/admin/ops/people/:userId`) does not include `group_behavior_metrics`, so the new `/intelligence` view is the only place the post-payout evidence is shown; (b) the legacy promotion / early-payout / removal consumers read counters rather than the obligation evidence (FD-01); (c) Reputation does not carry the post-payout measure (not required); (d) decision snapshots do not yet carry completed cycles, post-payout or the four-part record (recorded dependency).
**Post-payout reference flow (E-10) remains connected and auditable:** ledger-backed payout transaction → earliest ledger time → obligation due dates → pre/post/overall computation (version `post-payout-v1`, as-of time) → `inputs_snapshot.post_payout_performance` (history trigger) → admin view (stored + live); 23 + 7 isolated tests; no score reads it.

---

## Exact remaining engineering work (nothing below is started unless stated)

| # | Work | Depends on | Approval |
|---|---|---|---|
| 1 | Run `compareLegacyCounters` as a report on Chiuba-dev; run the Trust-unknown sizing SQL | evidence-log triggers + data verified on Chiuba-dev (migration-protocol task) | process only |
| 2 | Apply `…group_obligation_exemptions.sql` and `…failure_attributions.sql` to a local engine, then Chiuba-dev; run constraint/trigger tests | engine availability (memory) | migration protocol |
| 3 | Removal guard reading exemptions/attribution before counting a miss toward removal | 2, FD-01, FD-06 | **yes** |
| 4 | Derived "current personal default" with counter fallback; switch promotion → early-payout → ranking → GB lifetime | 1, FD-01 | **yes** |
| 5 | Member-cause signal gating for admin freeze / risk flag via confirmed attribution | FD-02, FD-06 | **yes** |
| 6 | Explicit Unknown states in ranking and Group Behaviour (I-10) | FD-03 | **yes** |
| 7 | Trust unknown-input treatment | FD-05 | **yes** |
| 8 | Dual-run and cut-over for the identity composite | FD-04 | **yes** |
| 9 | Attribution roles/permission, two-person rule, ops queue and aging report, automatic exemption link | FD-06 | **yes** |
| 10 | Include Stage 3 evidence in Decision Snapshots | all of the above settled | **yes** (separate task) |

## Recommended sequence
1) Decide FD-06 (it unblocks everything that needs a trustworthy "confirmed" signal). 2) Local-engine then Chiuba-dev verification of the two migrations and the evidence log (item 2). 3) Dry-run reports (item 1). 4) Decide FD-01 and approve the removal guard (item 3). 5) Decide FD-03/FD-05 together (Unknown must be one policy across ranking, Group Behaviour and Trust). 6) Decide FD-02 and FD-04. 7) Only then Decision Snapshot integration.

## Safety
No database access, no migrations applied, no secrets read, no provider calls, no commit/push, no feature switch changed, test-safety guards untouched, `VFD_MOCK_MODE` untouched. Frozen scoring, ranking, promotion, removal, payout, leadership and eligibility behaviour unchanged (characterisation tests pin it).


---

# PART III — Implementation of the approved directions FD-01 … FD-07 (2026-11-03)

*Evidence level: source inspection (1) and isolated tests (2) only. **Nothing was applied to or verified on any database engine**; the two migrations remain UNAPPLIED, and the maker-checker database guard has been checked only by reading it and by isolated tests of the equivalent TypeScript rules. No production or shared Chiuba-dev access, no provider calls, no feature switch changed, no commit or push.*

## 0. Implemented versus documented only

| FD | Direction | Status | What exists |
|---|---|---|---|
| FD-01 | Legacy counters kept; compare; do not switch yet | **Implemented (report only)** | `compareLegacyCounters`, `compareDecisions`, `equivalenceSummary`, a registry of every counter consumer guarded by a test, and a `legacyCounterDecisions` block in the admin user view. **No decision consumer switched.** |
| FD-02 | Freeze / flag are not negative behaviour | **Implemented** | the four administrative signals removed from `routes/admin.ts`; events and audit rows untouched; negative behaviour only via a confirmed attribution |
| FD-03 | Unknown explicit in ranking | **Implemented as description; ranking unchanged** | `rankingEvidence.ts` (measured / insufficient / missing, the live order, an unknown-aware shadow order, who would move) in the admin group view; Group Behaviour row records which inputs were measured |
| FD-04 | Label legacy; four-part record authoritative; dual-run plan | **Implemented (labelling) + plan documented** | notice in the operator view, header in `financialIdentity.ts`; stored values unchanged; retirement plan below |
| FD-05 | measured / insufficient / unknown | **Implemented as description; formula unchanged** | `trustInputStates` stored in `inputs_snapshot.evidence.input_states`; implications documented below |
| FD-06 | Maker-checker | **Implemented in code, tests and an UNAPPLIED migration; policy items need compliance review** | `attributionAuthority.ts`, three admin routes, a member view route, migration guard |
| FD-07 | Capital retention observational | **Preserved and guarded by a test** | read-only admin block only; no decision module references it |

## 1. FD-06 — the maker-checker design as built

**Permission model (least privilege).** Three separate keys in the existing role-permission system; none is held by any role by default (they must be granted explicitly; the super-admin wildcard satisfies the permission check but **not** the person rules):
| Key | Allows |
|---|---|
| `record_failure_cause` | record a suspected or established cause (any of the six causes); a **member** cause recorded this way does nothing by itself |
| `confirm_failure_attribution` | confirm a member-responsibility record made by **someone else** |
| `resolve_attribution_conflict` | senior review: decide between conflicting causes |

**Rules that no permission can override** (enforced in TypeScript on every step and again in the migration's guard trigger): nobody confirms their own record (even a super-admin); a record can be confirmed once; a confirmation must concern the same subject and cause; a resolution needs a written reason and the evidence for the chosen cause; a reviewer who took part in a member finding cannot resolve a conflict *to member*.

**Evidence requirements (non-empty, facts and references only, no identity numbers or secrets).**
| Cause | Required |
|---|---|
| provider | `provider_incident_ref` **or** `provider_response_code` |
| platform | `internal_error_ref` |
| maintenance | `maintenance_window_id` |
| account_restriction | `restriction_record_id` |
| admin_action | `admin_action_id` |
| member | **both** `independent_fact` and `fact_source` (a fact established independently of the failure, and where it came from) |
These keys are my proposal made concrete; the founder's approval covered the principle ("approved cause-specific evidence requirement"), so the exact keys should be confirmed.

**Review process.** (1) A recorder with `record_failure_cause` posts `POST /admin/failure-attributions`. A non-member cause takes effect at once; a member cause is `awaiting_confirmation`. (2) A different holder of `confirm_failure_attribution` posts `…/:recordId/confirm` with the member evidence. Only then does the finding take effect. (3) If two different causes are recorded the subject is a `conflict`; nothing is charged; a holder of `resolve_attribution_conflict` posts `…/resolve` with a reason and evidence. Unresolved, awaiting and conflicting subjects **never** create a member default, an exemption or a signal.

**What a settled attribution causes** (each only after the step succeeded, each append-only): a confirmed **non-member** cause on a failed group contribution appends a separate `group_obligation_exemptions` row (idempotent; the obligation, its events and the transaction are untouched); a confirmed **member** finding is the only thing that can emit negative behaviour, attached to the **original** event of the subject (found, never invented; none → nothing emitted).

**Audit trail.** Every step writes the append-only attribution row (actor, timestamp, cause, basis, evidence references, `confirms_id`, reason, idempotency key) **and** an admin-audit row (`failure_attribution_recorded / _confirmed / _conflict_resolved`) with actor, reason and evidence keys. The table blocks update, delete and truncate for every role (ALWAYS mode) and grants the service role insert and select only.

**Members can inspect and challenge.** `GET /support/attributions` returns, for the signed-in member's own failed or reversed transactions, the outcome and a plain explanation only (no reviewer identity, no evidence values, no other member's data). A finding that counts against the member shows the challenge route: a support ticket (topic "Transactions & Payments", issue "Dispute a failure review") linked to the transaction via the existing ticket pipeline. *Gaps to decide:* the ticket pipeline does not yet route such a ticket to a reviewer who took no part in the finding (stated in the message, not enforced); no member notification is sent when a finding is confirmed (would need a new canonical event in the frozen registry).

**Flagged for compliance review (not invented, not decided here):** whether members must be told of an adverse finding and within what time; whether the explanation text meets any obligation to give reasons; how long attribution evidence may/must be retained and who may access it; whether a two-person internal control satisfies any regulatory expectation for adverse determinations; and what the dispute process must promise (timeframes, independence of the reviewer).

## 2. FD-01 — legacy counters

Counters (`total_contributions_made/missed`, `consecutive_on_time`, `consecutive_missed_cycles`) are preserved exactly as compatibility data. **Every consumer** is listed in `LEGACY_COUNTER_CONSUMERS` and a test fails if a new file starts reading a counter without being registered: **decision** — `payoutEngine.ts` (promotion trigger, candidate ranking, perfect-record milestone), `rules.ts` (early-payout clean-history rule, activation-ranking consistency); **score** — `groupBehavior.ts`, `groupHealth.ts`; **writers** — `groupCycles.ts` (also decides removal from `consecutive_missed_cycles`), `routes/groups.ts`; **display/analytics** — `analytics.ts`, `businessMetrics.ts`, the admin routes; **simulation**.
`compareDecisions` puts each counter-based decision (removal after two consecutive misses, promotion on any miss, early-payout clean history) beside the evidence answer (trailing run of unrecovered *personal* defaults; any unrecovered personal default now; any personal default or fewer than the minimum payments) and lists the divergences (`recovered_miss_still_blocks`, `exempted_miss_still_counted`, `miss_in_flight_counted`, drift). `equivalenceSummary` reports how many members each decision would change and **never reports "safe" on unknown evidence**. It reaches the admin user view per group (`legacyCounterDecisions`). **Switching a consumer is gated on that report showing safe equivalence on Chiuba-dev data**; until then nothing moves. Specific protection: a confirmed system-caused miss is, once the exemption exists, recognised by the evidence side (tested) — but the legacy removal/promotion/early-payout consumers still read the counter; that residual exposure is real and is the first thing the report quantifies.

## 3. FD-02 — administrative freeze and risk flags

Preserved: the `account_frozen`, `account_unfrozen`, `risk_flag_created`, `risk_flag_resolved` events, the admin-audit rows, the freeze itself, the flag record, and all fraud/AML/KYC controls. Removed: the behavioural signals those four admin actions emitted. The paired positives on unfreeze and resolution were removed with them so clearing a freeze or flag cannot raise a score that was never lowered. Negative behaviour for a freeze or flag is possible only through a **confirmed member finding** on subject type `account_freeze` or `risk_flag` (migration column `subject_type`). **Effect on members:** from now on a freeze or open flag no longer lowers `success_ratio`/raises `failure_ratio`; members who were frozen or flagged before keep the stored effect in past rows (history is not rewritten) and it ages out as new signals arrive.

## 4. FD-03 — Unknown in payout ranking

The live ranking is unchanged. New descriptive layer states, per member and input, **measured / insufficient / missing**, reproduces the live defaults exactly, computes the live order, and an **unknown-aware shadow order**: measured members by the unchanged criteria, then one explicit unknown band ordered only by the group's seeded draw. Documented effect on the standard example (pinned by a test): live order established-good (0.8) › new cold-start member (0.2) › measured-poor (0.1) › established-with-missing-row (0); shadow order established-good › measured-poor › then the unknown band (by draw). So the unknown member leaps over measured-poor today and the missing-row member falls below it; the shadow order removes both artefacts. The Group Behaviour row now records `evidence.cross_group_consistency = measured | insufficient` so the 0.2 cold-start score is visibly an insufficient-evidence artefact (its value is unchanged). **Decision still needed:** adopting the unknown band for real ranking (changes payout order).

## 5. FD-04 — Financial Identity legacy label and retirement plan

Done: the operator view carries a notice that `reputation_strength` / `identity_class` are the legacy composite (unknown read as 0, redundant with Trust) and points to the four-part record; a header comment in `financialIdentity.ts`; the record already labels it legacy; the stored values, history tables and every compatibility consumer (operator views, coverage metric) are untouched; nothing member-facing reads it.
**Safe dual-run and retirement plan (not executed):** (1) *Inventory* — the only consumers are operator views, the identity-coverage metric and analytics (verified); (2) *Dual-run* — keep writing the composite and the record side by side for a defined period (suggest one full rotation cycle of the oldest active group) and compare per user: class distribution, users whose class moves on missing data alone, record `unknown` list sizes; (3) *Move readers* — switch the operator people view and the coverage metric to read the record (unknown shown as unknown); (4) *Freeze* — stop writing new composites but keep every history row and the snapshot tables for audit; (5) *Retire* — drop the composite from the operator view last, after sign-off; (6) *Rollback* — each step is reversible until step 4. Approval needed at steps 3–5.

## 6. FD-05 — Trust: three states, implications (formula untouched)

Stored per computation: each of the ten inputs is **measured**, **insufficient** (a number exists but from fewer signals than the cold-start line: success/failure ratio, streak, frequency) or **unknown** (NULL), with `reads_as_favourable` where the unchanged formula turns not-measured evidence into a good result (missing or insufficient failure ratio; an insufficient success ratio of 1.0). A *measured favourable* value is simply measured. Capacity is measured or unknown and an unknown capacity is never the same as a measured 0 in the stored evidence (it still contributes 0 to the number — that is the formula, unchanged).
**Score and band implications (computed from the formula, not from data):** cold-start users (fewer than 5 signals) have confidence 0.15, so their final score cannot exceed 0.15 and their band is always *emerging* whatever the inputs say — insufficient-but-favourable ratios therefore inflate the stored number only (e.g. 3 clean signals: ≈0.042) and never change a band. Established users with unmeasured capacity: trusted (0.47) instead of respected (0.62) in the worked example — the one band-crossing case. Downstream: the Trust band feeds the payout-ranking tie-break, the early-payout rule (band ≥ trusted), the group-create gate (0.4) and Decision Snapshots. **Population impact remains unknown** (no database access); the sizing SQL in Part I 2.4 is unrun. The coherent treatment proposed in FD-05 (exclude insufficient inputs, let the existing confidence dampener carry the thin-evidence penalty, never invent a neutral value) still needs the founder's formula decision — **no weight, formula or band was changed.**

## 7. FD-07 — Capital retention
Read-only admin block `capitalRetention` preserved. A test pins that `capital_retention_metrics` is referenced only by the ingestion job and the admin view, and that Trust, rules, ranking, payout, Health, identity and snapshots do not touch capital retention or dwell.

## 8. Financial-integrity trace: one ledger-backed payout through every consumer

| Step | Component | Verified (isolated) |
|---|---|---|
| 1 Source | payout `transactions` row + balanced `ledger_entries` (pool debited) | `ledgerBackingProblem`; unbalanced or no-time payouts excluded |
| 2 Obligations | `group_obligation_events` (one stable `obligation_id`; duplicates collapse) read **only** by `obligationClassification.ts` | single-reader test; duplicate-event test |
| 3 Classification | `classifyAll` → one class per obligation; classes add up to the total | partition test (6 obligations → 6) |
| 4 Pre/post split | `postPayoutPerformance` by ledger time vs stored due date; each obligation in exactly one bucket | bucket-sum test |
| 5 Group Behaviour | `runGroupBehaviorPipeline` → `inputs_snapshot.post_payout_performance` (+ `evidence`) | pipeline test; score unchanged |
| 6 Admin view | `/admin/ops/people/:id/intelligence` stored + live + legacy comparison | view test |
| 7 Other readers of the same obligations | obligation dimension, Reputation, collective health, descriptive evidence, legacy comparison | all read through the same loader; consistent totals |
Results: **(a)** each obligation has one identity and is counted once in every evidence consumer; **(b)** a recovered miss stays an original default and is also fulfilled, still counted once in the total (6 obligations: 3 original defaults, 4 fulfilled, 1 recovered, 2 missed-unrecovered; the original `missed` event remains in the log); **(c) duplicate counting found — in the LEGACY counters, not the evidence:** a recovered miss adds 1 to `total_contributions_made` **and** keeps 1 in `total_contributions_missed`, so the same obligation is two "attempts" (4 made + 3 missed = 7 attempts for 6 obligations; legacy success rate 4/7 ≈ 0.57 versus 4/6 ≈ 0.67 from evidence). That inflated denominator feeds the activation-ranking consistency, the Group Behaviour timing score and Group Health completion. Characterised and pinned; **not changed** (frozen; it belongs to the FD-01 migration); **(d)** the payout credit and EF disbursement are *excluded* from genuine inflow, contribution and EF-repayment debits are *excluded* from genuine outflow, a real deposit still counts; **(e)** the legacy `post_payout_continuation` is a membership measure — a member whose membership is "completed" is `true` while the evidence shows an unpaid obligation after the payout; the new evidence measures fulfilment; **(f)** unknown payout time stays unknown and an unverified payout never becomes evidence; **(g)** an approved exemption changes interpretation (`personalDefault`) in every evidence consumer without altering any stored event; **(h)** no scoring, ranking, promotion, removal, payout or eligibility behaviour changed (policy guards green).

## 9. Remaining gaps and database-verification prerequisites
* Apply and test the two migrations on a local engine, then Chiuba-dev: the maker-checker guard trigger, the `? 'independent_fact'` CHECK, the partial unique index, append-only blocking, grants.
* Run the FD-01 report and the Trust sizing SQL on Chiuba-dev (needs the evidence log verified there first).
* Decide: the exact evidence keys; the unknown band for real ranking; Trust formula treatment; when to move each legacy consumer; the identity cut-over; routing disputes to an independent reviewer; member notification.
* Compliance review items in section 1.

---

# PART IV — Stage 3B Operational Closure: execution plan (2026-11-04) — PLAN ONLY

*This pass changed no code, no policy, no database and no switch. It inspected the repository and read the Chiuba-dev catalog **read-only** (SELECT statements only; no migration, no data write). Stage 4 — Decision Snapshot — must not begin until Stage 3B is verified and formally accepted by the founder.*

## 0. Verified current state

| Item | Verified fact (source) |
|---|---|
| Repository | HEAD unchanged (`2fa05a4`; nothing committed); 265 changed/untracked paths in the working tree, all preserved; the last tracked migration is `20261103110000` |
| F-DB-1 | Chiuba-dev migration history: 176 rows, latest `20261103110000`, recorded **once**; 14 always-enabled mutation-blocking triggers on the seven history tables. **Not modified in this pass.** |
| Attribution / exemptions on Chiuba-dev | `failure_attributions` and `group_obligation_exemptions` **absent**; `evidence_block_mutation()` present; `events.transaction_id` and `group_cycle_contributions.transaction_id` present; `admin_actions` has the columns the audit writer uses. Both migrations are therefore **applicable without any name or dependency conflict** (not applied) |
| Evidence log on Chiuba-dev | 10,881 events = **10,879 `baseline`** (a snapshot taken 2026-10-30 22:21 UTC; it has statuses, no dated misses) + 2 live `claim_released`. **Zero `missed` and zero `recovered` events exist.** Contribution rows: 3,111 `missed`, 4 `recovered`, 3,542 `paid_on_time`, 103 `paid_early`, 1,543 `pending` |
| Legacy counters on Chiuba-dev | 272 members with `total_contributions_missed > 0`; 228 with `consecutive_missed_cycles > 0`; 354 members `removed` (many are test fixtures, 9,682 profiles) |
| Admin permissions on Chiuba-dev | none of `record_failure_cause`, `confirm_failure_attribution`, `resolve_attribution_conflict` is held by any role (correct, least privilege). **But 16 admin users hold a wildcard role (14 `Superadmin`, 1 `dev_edition_super_admin`, 1 test role)**, and the permission check treats the wildcard as holding every key |
| Since the last report | Nothing else changed. F-DB-1 (reported 2026-11-03) is the only completed item. |

## 1. New findings made by this inspection (IDs continue the I-series; matrix IDs untouched)

| ID | Finding | Evidence | Needs |
|---|---|---|---|
| **I-13** | **The wildcard bypasses the maker-checker separation.** `hasPermission` returns true for every key when the role has `*`/`all`. On Chiuba-dev 16 administrators would be able to record, confirm and resolve attributions the moment the tables exist. The two-person rule still stops *self*-confirmation, but any two wildcard holders could confirm a member's responsibility. This defeats "least privilege; do not give every administrator confirmation authority" (FD-06) | role query above; `lib/security.ts:70` | Routine engineering: require an **explicit** `true` for the confirm and resolve keys (wildcard does not satisfy them); then the founder names the role(s) to be granted |
| **I-14** | FD-02 was applied to freeze/unfreeze and risk-flag create/resolve. The same asymmetry remains elsewhere: **AML-case-cleared (+0.20), fraud-flag-resolved (+0.15) and dispute-resolved (+0.10) still emit POSITIVE behaviour signals for an administrative clearing**, although creating the AML case / fraud flag emits no negative; and **chargeback-denied emits −0.30** on an administrative decision (the member's own claim was not upheld — not a finding of member fault) | `routes/admin.ts` ~l.2650, 3076, 3265; `routes/support.ts` ~l.1347 | Founder confirmation (changes stored behavioural evidence); the principle was approved in FD-02 |
| **I-15** | **A `baseline` obligation whose status is `recovered` loses its original miss in the classification**: the classifier counts a miss only when a status *became* `missed` or a `missed` event exists, so a baseline `recovered` row is read as paid-with-unknown-timing and `originalDefault` is false (4 such rows on Chiuba-dev). This violates "recovered obligations retain their original miss" | `obligationClassification.ts` (miss anchor / `paidEvent`); dev: 4 `recovered` rows | Routine engineering (a `recovered` status can only follow a miss): classify as `recovered`, `originalDefault = true`, flag `baseline_recovered_miss` |
| **I-16** | **The FD-01 "safe equivalence" gate cannot be demonstrated on Chiuba-dev as it stands**: the evidence log holds a status snapshot, not dated misses, so counter-versus-evidence comparison there reports "counter ahead of evidence" for essentially every member with a miss, and the evidence side cannot say *when* or whether it was recovered | counts above | Plan decision: define the comparison on **obligations that have live events**, treat baseline-only obligations as "status known, history unknown" (counter fallback, never mixed), and demonstrate equivalence on a **controlled cohort** (local engine, or Chiuba-dev fixtures if separately approved) |

Existing open IDs carried unchanged: FD-01, FD-02, FD-03, FD-04, FD-05, FD-06, FD-07, F-DB-3, I-04, I-06, I-07, I-08, I-10, I-12, D-S2-08a/b/c, D-S2-10, D-S2-11, and the class D / class E / provider rows of matrix Section 19.4.

## 2. Workstreams (dependency order A → F; routine engineering is marked ROUTINE, founder items DECISION)

### A. Failure attribution completion (FD-06, F-DB-3, I-13)

**Application prerequisites and safe sequence (nothing is applied in this pass):**
1. *(ROUTINE, no database)* I-13: explicit-key check for confirm/resolve; tests (wildcard denied, explicit key allowed, self-confirmation still refused); make the migration idempotent-safe already verified (re-applied twice locally).
2. *(DECISION — authorisation)* Founder authorises applying **exactly** `20261102100000_group_obligation_exemptions.sql` then `20261103100000_failure_attributions.sql` to Chiuba-dev (dependency order: exemptions has no dependency but `evidence_block_mutation`; attributions likewise; both were verified 72/72 on a local engine and 19/19 with the real modules).
3. Re-inspect the live catalog immediately before applying (names free, function present — all confirmed today), then **rehearse in a rolled-back transaction** against the real schema (the F-DB-1 method), then apply each file with `supabase db query --linked -f`, then `supabase migration repair --status applied <version>` per version (`supabase db push` stays unsafe until R-042 is reconciled). Both versions sort *before* the already-recorded `20261103110000`; repair is by exact version, so ordering in the history table is not an obstacle.
4. Verify: recorded once each; constraints, guard trigger, partial unique index, ALWAYS triggers, grants (service_role SELECT+INSERT only; anon/authenticated none); a rolled-back behaviour battery mirroring the 72 local checks; regression suites.
5. *(DECISION — data operation)* Grant the three keys to named roles only (none today). Until granted, no one can use the capability — which is the safe default.
6. Open items that do **not** block applying the tables but block calling FD-06 closed: the exact evidence keys (proposal in code), independent dispute-reviewer routing, member notification (needs a canonical event in the frozen registry), compliance review, and the F-DB-3 choice below.

**F-DB-3 — existing behaviour (verified by test and on the local engine).** A confirmed member finding emits one negative signal, attached to the original event. If a later conflict resolves the subject *away* from member, no signal is emitted, withdrawn or compensated; the negative signal stays in `behavioral_signals` (append-only) and keeps counting in the failure ratio. Consequence: a member who is later cleared is still penalised in their ratios and Trust until the signal ages out of the window.
**Options (smallest first; the founder decides):**
| | Option | Change | Trade-off |
|---|---|---|---|
| 1 | Leave as is, document it | none | simplest; a cleared member keeps a wrong penalty; contradicts "fair opportunity" |
| 2 | **Compensating signal** on overturn: emit one equal-and-opposite *positive* signal against the same original event, linked to the resolution | application only; no schema; history preserved; net effect zero in ratios | ratios show one failure and one success rather than none (counts differ); needs a rule that the positive is not "earned" evidence |
| 3 | **Withdrawal marker**: an append-only record naming the signal as withdrawn, which the metrics job excludes | new table + change in the frozen metrics read | cleanest numbers; touches frozen metric semantics and needs a migration |
| 4 | **Delay the negative signal** until a challenge window has closed with no overturn | timing rule in confirmStep | prevents most cases prospectively; members carry no penalty while a dispute is open; needs a window length (policy) |
Smallest safe: **2** (additive) or **4** (prospective). Either can be combined with 1 for already-emitted signals. Not decided here.

### B. Legacy obligation counters and scoring (FD-01, FD-02, I-12, I-04, I-14, I-15, I-16)

**The defect (I-12), restated:** a recovered obligation adds 1 to `total_contributions_made` and keeps its 1 in `total_contributions_missed`, so 6 obligations read as 7 attempts. Counters are never decremented (history is preserved by design); the defect is in the *readers'* denominators.

**Consumers (complete, guarded by `LEGACY_COUNTER_CONSUMERS`), current behaviour, proposed behaviour, tests:**
| Consumer | Reads | Current | Proposed (smallest) | Tests | Gate |
|---|---|---|---|---|---|
| Removal (`groupCycles.ts`) | `consecutive_missed_cycles` ≥ 2 | a late payment resets the streak (recovery already stops removal); a provider-caused miss still counts toward removal | evidence guard: do not count an obligation that has an approved non-member exemption/attribution; counter remains the fallback when no evidence | `compareDecisions` removal cases; real-engine fixtures; removal still occurs on two genuine misses | **A applied** + exemption present; ROUTINE after A (reduces removals only for confirmed non-member causes) — founder confirmation of the sequence |
| Promotion-on-default (`payoutEngine.ts` ~1298) | `missed > 0` lifetime | recovered or exempted members are still passed over | "currently has an unrecovered personal default" | `compareDecisions` promotion | **DECISION D-S2-08b** (permanent vs recency vs outstanding-only vs severity) |
| Early-payout clean history (`rules.ts` 617) | `made < 2 \|\| missed > 0` | one old miss blocks forever | same as above | `compareDecisions` early-payout | **DECISION D-S2-08b** |
| Activation ranking consistency (`rules.ts` 856) | made/(made+missed) | recovered miss counts as two attempts | denominator = obligations counted once, i.e. `made + missed − recovered`, with `recovered` known from the evidence | financial-integrity + ranking tests; shadow before/after order report | **DECISION** (changes ranking inputs, even though it is a defect fix) |
| Group Behaviour timing (`groupBehavior.ts` 234-239) | per-group made/missed | same inflated denominator | same correction | group-intelligence + real-engine regression | **DECISION** (changes a stored score) |
| Group Health completion (`groupHealth.ts` 108) | group totals | same | same | group-health tests | **DECISION** (feeds the early-payout gate) |
| Perfect-record milestone (`payoutEngine.ts` 1189) | `missed === 0` | one recovered miss forfeits it | unchanged (a recovered miss is not a perfect record) | none | none |
| Analytics / admin / businessMetrics | counters | display | unchanged; show evidence beside | existing | none |
| Trust | does **not** read counters (verified); reaches them only through the Group Behaviour score | — | no direct change | — | follows the Group Behaviour decision |

**Smallest migration path (no history lost, nothing deleted):** (B0, ROUTINE) fix I-15; add a pure resolver `resolveMissStatus(counters, evidence)` returning the evidence answer **only for obligations that have live events** and the counter answer for baseline-only history — never both, so nothing is counted twice, with a `source` label; extend the comparison to report by source. (B1) shadow report on a controlled cohort proving equivalence (I-16). (B2) each consumer in the order **removal guard (after A) → ranking/Group Behaviour/Health denominator → promotion/early-payout (after D-S2-08b)**, each behind its own new switch defaulting OFF (adding a new OFF switch needs the founder's go-ahead; existing switches are not changed), each with its own test and rollback. (B3) enable one at a time after acceptance. Counters themselves are never edited.

**FD-02 check (verified today):** freeze, unfreeze, risk-flag create/resolve emit **no** behavioural signal (source and tests); negative behaviour for them exists only through a confirmed attribution of subject type `account_freeze`/`risk_flag`. **Open: I-14** (AML-cleared, fraud-flag-resolved, dispute-resolved positives; chargeback-denied negative) — options: apply the same rule (remove; emit only through a confirmed attribution) or keep each as a deliberate rule; DECISION.

### C. Unknown evidence and ranking (FD-03, I-07, I-10)

States to keep apart (already recorded): measured / insufficient / unknown(missing) / measured poor / measured favourable. **Actual consequences today (pinned by tests):** established-good (0.8) › new member with a cold-start row (0.2) › measured-poor (0.1) › established member whose row is merely missing (0). Cause 1: `consistencyAcrossGroups = 1 − SD(per-group rates)` is 1 for zero or one group, giving every user with no group evidence 0.20 of the 1.0 score (and a one-group user a perfect consistency term whatever their record). Cause 2 (Trust): a missing `failure_ratio` is read as a perfect recovery input.
**Smallest explainable correction (no invented number):** (C1, ROUTINE, already built) the explicit states and shadow order. (C2, DECISION) mark cross-group consistency **insufficient (NULL)** when fewer than two groups have data, and let the Group Behaviour score be computed from its measured components only, flagged `insufficient`; for ranking, place `insufficient`/`missing` members in **one explicit unknown band**, ordered only by the group's seeded draw, after measured members (FD-03 option B/D). Effect on the standard example: the cold-start member drops from 0.20 to its measured components (0 here) and leaves the position above measured-poor; a missing-row member stops ranking below measured-poor merely for lack of a row. **No default value is chosen** — the unknown is excluded and labelled. Needs: scenario tests per payout-order cohort, a before/after order report on a controlled cohort, a model version bump, and the founder's approval because payout order can change.

### D. Trust treatment of missing or thin evidence (FD-05)

Current representation (verified): a **measured 0** is stored as 0; **NULL/missing** and **cold-start (<5 signals)** are *both* read as 0 by `x ?? 0`, except `1 − failure_ratio` where missing reads as 1.0 (favourable); success/failure ratios from fewer than five signals are *computed* (a perfect-looking 1.0/0.0 from tiny samples) and used. The three states are stored beside the score (`input_states`) but do not alter it. Confidence (×0.15 cold start, 0.45, 0.55, 0.75, 0.90) is the only dampener. **No weight, band or formula change is authorised.** Options on file (FD-05): A status quo + record (done); D remove the two favourable-from-nothing paths and show "not yet measured"; extended: exclude insufficient inputs and let the confidence dampener carry the thin-evidence penalty (no neutral number invented). Effects already computed: cold-start users can never leave `emerging` (final ≤ 0.15) so no band changes; the single band-crossing case is an established user with unmeasured capacity (trusted 0.47 vs respected 0.62). Population sizes remain unknown (sizing query exists and was verified on the local engine; **running it on Chiuba-dev is a separate read-only operation requiring the founder's go-ahead**). DECISION.

### E. Financial Identity (FD-04, I-08)

Legacy composite `reputation_strength = 0.30 Trust + 0.25 behaviour + 0.25 capacity + 0.20 group`: a missing Trust row, capacity row, Group Behaviour row, or behavioural row each enter as **0**, so the class can move on missing data alone (worked example: 27 "developing" vs 50 "established"). It is read only by operator views, the coverage metric and analytics; no decision module or member-facing route reads it (verified). The four-part record (`fi-record-v1`) keeps unknown separate. **Plan:** (E1, ROUTINE) already: label and notice. (E2, ROUTINE) make the operator people view show the record first and the composite as "legacy"; point the coverage metric at the record. (E3, DECISION) dual-run period, then stop writing the composite while keeping all history and snapshot tables. At no step does the record become a score, an eligibility or a lending input.

### F. Decisions: founder-required versus routine engineering

**Genuinely require the founder (none has been decided):** (1) authorise applying the two attribution migrations to Chiuba-dev, and which role(s) receive the three keys; (2) F-DB-3 option (1-4); (3) D-S2-08b (A permanent / B recency / C outstanding-only / D severity-weighted) — unlocks promotion and early-payout consumers; (4) approve the denominator correction (I-12) as a defect fix that moves ranking, Group Behaviour and Health numbers, and its shadow-report-first rollout; (5) unknown band in real ranking and the cross-group consistency treatment (FD-03/I-10); (6) Trust thin/unknown treatment (FD-05); (7) I-14 (administrative positives; chargeback-denied negative); (8) identity composite dual-run and stop-writing (FD-04); (9) evidence keys, dispute reviewer routing, member notification (new canonical event), compliance review items (notice, reasons, retention, dispute promises); (10) permission to run the read-only Trust sizing and counter-comparison reports on Chiuba-dev; (11) a go-ahead to add new OFF-by-default switches for staged consumer switching; (12) class D items M-F10, M-F11/B12, M-F13, M-G04/G08, M-G09, M-H02, M-H04, M-H08, M-L01/L04/L05/L06; (13) class E identity items M-I02 liveness, M-I03, M-I04, M-I05 key management, M-I06; (14) VFD answers M-A16, M-I11 and Stage 1 blockers D-S1-01 (hosted backup/PITR + restore), D-S1-02 (first-debit protection), D-S1-08 (VFD) — all OPEN and untouched; (15) which memory-permitting window to start a local PostgreSQL session for further engine tests (needs ≥ 1 GB free and approval).
**Routine engineering that can proceed under existing rules (no policy change, no database, no switch):** R1 I-15 baseline-recovered classification fix; R2 I-13 explicit-key permission check for confirm/resolve; R3 the evidence-first/counter-fallback resolver (pure, unused) and baseline-aware comparison (I-16); R4 operator people view shows the identity record first (E2); R5 guard tests for the I-14 inventory (characterisation only); R6 documentation. Each ships with focused tests and the final regression below.

## 3. Execution order and dependencies

```
R1, R2, R3, R4, R5, R6          (routine; no approvals; isolated tests only)
   └─> (1) founder decisions pack: A-authorisation, F-DB-3, D-S2-08b, I-12 approval, unknown band, Trust, I-14, FD-04 cut-over
        ├─> A  apply the two attribution migrations to Chiuba-dev (rehearse → apply → repair → verify) → grant keys → F-DB-3 option built
        ├─> B2 removal guard (needs A) ───────────────────────────────┐
        ├─> B2 denominator correction (shadow report first) ──────────┤  each: new OFF switch → shadow → accept → enable
        ├─> B2 promotion / early payout (needs D-S2-08b) ─────────────┘
        ├─> C  unknown band + cross-group consistency (needs decision) → scenario + order report
        ├─> D  Trust thin/unknown treatment (needs decision) → model version + shadow comparison
        └─> E3 identity dual-run
   └─> final integrated regression + Chiuba-dev verification of everything applied → founder acceptance → Stage 4
```

## 4. Tests

| Workstream | Focused tests (minimum) |
|---|---|
| R1/I-15 | baseline `recovered` → `recovered`, `originalDefault` true, flag; no change to other classes; counters comparison no longer flags it |
| R2/I-13 | wildcard role denied confirm/resolve; explicit key allowed; record permission unchanged; self-confirmation refused; route-level source guards |
| R3/I-16 | resolver never returns both sources; baseline-only → counter fallback labelled; live-event obligations → evidence; unknown never "safe"; equivalence summary by source |
| A (after approval) | rolled-back rehearsal on the real schema; the 72 engine checks and 19 module tests re-run on Chiuba-dev inside rolled-back transactions; grants; history recorded once; no permission held by default |
| B2 | per consumer: legacy-equals-new on a clean cohort, difference only on recovered/exempted cohorts, order report, rollback switch off = byte-identical behaviour |
| C/D | scenario tests per cohort (new, established-missing, measured poor, thin, different periods); model version recorded; shadow comparison; Trust bands unchanged for cold-start |
| E | operator view shows the record; composite unchanged; no decision/member-facing reader |

**Final integrated regression (criteria for acceptance):** TypeScript clean; `tests/intelligence + tests/guard` all pass; groupSavings, transactions, utilities, recovery, reconciliation, dashboard, reliability, migration, ai, devEdition, middleware, security, support, treasury, all `tests/evidence` and `tests/decisionSnapshots` files pass; the local-engine suite and 72 SQL checks (memory permitting) and the Chiuba-dev rolled-back batteries pass for everything applied; mutation checks for each new safeguard detected; `decision-consumers` guards show no new decision consumer; no history table mutation (`history-immutability-callers`); matrix 142 rows unchanged; the closure table updated with each change's evidence.

## 5. Approvals and environments needed
| Item | Approval |
|---|---|
| Apply the exemptions + failure-attributions migrations to Chiuba-dev | founder, explicit, by filename |
| Grant the three attribution keys to a role | founder, by role name |
| Read-only sizing/comparison reports on Chiuba-dev | founder |
| Any controlled fixture cohort written to Chiuba-dev | founder (not planned; local engine preferred) |
| Local PostgreSQL session | founder + free memory ≥ 1 GB |
| New OFF-by-default switches | founder |
| Production | never in Stage 3B |

## 6. Exact next execution action
Run the routine engineering block **R1-R6** (no database, no policy, no switch, no migration; isolated tests only), update the closure table, and present the founder decisions pack (section 2.F) for decisions 1-8, which unlock the rest. This pass stops here and waits for the founder's direction.

---

# PART V — Stage 3B Part 1: routine engineering R1–R6 (2026-11-04) and the founder decisions pack

*Authorised scope: R1–R6 only. Verification level 1–2 (source inspection and isolated tests). **No database connection or query, no migration, no fixture write, no permission grant, no switch change, no consumer switched, no policy changed, I-14 and F-DB-3 unresolved.** Nothing committed or pushed.*

## 1. Results

| # | Item | Files changed | Before → after | Tests | Mutation checks | Remaining limitations |
|---|---|---|---|---|---|---|
| **R1** | **I-15** baseline-recovered classification | `lib/obligationClassification.ts` | A baseline snapshot row with status `recovered` was read as *paid with unknown timing*: `originalDefault` false, class `unknown_timing`, not assessable, so its miss survived only in the counter. **Now:** class `recovered`, `originalDefault` true, `personalDefault` true (false only under an approved exemption), assessable, flags `baseline_recovered_miss`, `miss_time_unknown`, `recovery_time_unknown`. Other baseline rows (paid, missed, pending) and live recoveries are unchanged | `stage3b-r1-baseline-recovered` (8) | 2/2 detected (branch removed; original-default dropped) | The miss and recovery *times* stay unknown (the snapshot has none). On Chiuba-dev 4 rows are affected; nothing was queried or changed there. Stored data is untouched: this is a read-side classification |
| **R2** | **I-13** explicit permission for confirm / resolve | `lib/security.ts` (new `hasExplicitPermission`), `lib/attributionAuthority.ts` | Wildcard (`*` / `all`) roles satisfied `confirm_failure_attribution` and `resolve_attribution_conflict`. **Now** both need the key present and exactly `true`; the error says a wildcard does not satisfy it. `record_failure_cause` and every other admin route are unchanged (the ordinary `hasPermission` still honours wildcards). The person rules (no self-confirmation, no participant resolving to member) are unchanged | `stage3b-r2-explicit-permission` (8) + the existing attribution suites | 4/4 detected (confirm, resolve, helper, and "record changed" mutations) | Takes effect only when the attribution tables exist (not on Chiuba-dev yet). Which roles get the keys is decision D1. The 16 wildcard holders on Chiuba-dev lose *nothing today* (they have never had the capability) |
| **R3** | Evidence-first / counter-fallback resolver | **new** `lib/obligationResolver.ts` (unwired) | Did not exist. **Now** `resolveObligations({ counters, evidence })` returns exactly one source: *evidence* when it can answer (each obligation once, recovery keeps its miss, exemptions respected, labelled corroborated / evidence_ahead / evidence_only); *counters* when the evidence is null, empty, or has nothing decided, **and when the counters record more misses than the evidence knows** (the evidence is then incomplete and using it would lose a recorded miss); *unavailable* with every answer null when neither exists. Exposes `source`, `reason`, `sufficiency` (decided / undecided / baseline-only / live-backed / floor 3), the legacy attempts figure only under the counters source (never as an obligation count), and the other source's numbers only under `informational` | `stage3b-r3-obligation-resolver` (15) | 6/6 detected (incomplete-evidence guard, two sources combined, duplicates, empty evidence, unavailable-as-clean, undecided) | Not imported by any module (tested); switching any consumer to it is decision D4/D3. On Chiuba-dev most history is baseline-only, so most members would still resolve through the evidence with unknown dates — hence the controlled-cohort report (I-16) |
| **R4** | Financial Identity operator view | `lib/intelligenceEvidenceView.ts` (`identityRecordBlock`), `routes/adminOps.ts` | The people view showed only the legacy composite (with its notice). **Now** it returns `financialIdentityRecord` (the four-part record, or `{available:false, reason}`) **first**, then a `financialIdentityPresentation` note naming it primary, then the unchanged notice and the unchanged legacy `financialIdentity` block (current, history, evidence, traits, snapshots) | `stage3b-r4-r5-operator-and-admin-signals` (R4: 5) | 1/1 detected (record removed) | Presentation only; the composite is still written nightly; cut-over is decision D8. Nothing member-facing changed |
| **R5** | **I-14** characterisation | tests only | No signal changed. Pinned: AML-cleared +0.20 (only when resolved "cleared"); fraud-flag-resolved +0.15 (the route takes only a reason, so a flag resolved as confirmed fraud emits the same positive); dispute-resolved +0.10 (any resolution text, including against the member); chargeback-denied −0.30 (only when resolved "denied" and the case has a linked ticket; "refunded"/"closed" emit nothing). None has an antecedent negative at creation. The metrics job counts them by direction alone | same file (R5: 8) | 3/3 detected (value change, condition change, rule change) | Policy untouched; see D7 for the evidence a decision needs |
| **R6** | Documentation | `STAGE3_FOLLOWUP` (this Part), matrix §20 note, roadmap, dataflow, `FOUNDER_DECISION_REGISTER.md` | I-13, I-15 recorded as corrected; I-14 characterised; R3/R4 recorded; IDs and all earlier decisions preserved; the 142-row matrix untouched | — | — | — |

**Test totals for this task:** 44 new tests in 4 files; mutation checks 16 of 16 detected (one equivalent-mutant gap in R3 closed by asserting the *reason* for empty evidence). The full regression result is in the completion report.

## 2. I-14 — what a founder decision needs (evidence, not a recommendation to change)

| Signal | Actual behaviour | What a decision should establish |
|---|---|---|
| AML case cleared +0.20 | emitted only on "cleared"; the code comment calls it "a real, unambiguous positive fact" | Is clearing a compliance case *member behaviour*? If yes, why is opening one (no signal) not symmetrical? |
| Fraud flag resolved +0.15 | emitted for every resolution; the route records only a free-text reason, so a flag closed as *confirmed* fraud also raises the score | Whether a resolution *outcome* (dismissed / confirmed / inconclusive) must exist before any signal; confirmed fraud emitting a positive is the sharpest anomaly |
| Dispute resolved +0.10 | emitted for any resolution, including one decided against the member | Same: outcome-dependent or none |
| Chargeback denied −0.30 | emitted on "denied" with a linked ticket; the code says denial is "a real signal about the user's own behavior" | Does a denied claim establish member fault (e.g. a false claim) or only that the claim was not upheld? Under FD-06 it should arrive through a confirmed attribution |
Options: (a) remove all four and let negative behaviour arrive only via a confirmed attribution (consistent with FD-02); (b) keep, but make each depend on a recorded outcome; (c) keep as deliberate rules. Effects: any removal lowers the "recovery" evidence of members who were cleared and raises the ratios of members who were denied; past signals stay in history.

## 3. Founder decisions pack (15 decisions — none made)

*Format: evidence → options → consequence → dependencies → engineering recommendation (a recommendation, not a decision). Details live in Part IV and the cited documents.*

| # | Decision | Evidence | Options and consequences | Depends on | Recommendation |
|---|---|---|---|---|---|
| **D1** | Authorise applying `20261102100000_group_obligation_exemptions.sql` then `20261103100000_failure_attributions.sql` to Chiuba-dev; name the roles that receive the three attribution keys | Tables absent on Chiuba-dev; no name/dependency conflict (read-only check 2026-11-04); 72/72 engine checks and 19 real-module tests on a local engine; R2 now requires explicit keys; 16 wildcard holders exist | Apply = capability exists but nobody can use it until keys are granted (safe default). Not apply = FD-06, the exemption overlay and any removal guard stay dormant | R2 (done); rehearsal method as F-DB-1 | Authorise by filename; grant `record_failure_cause` to the support/ops role, and the confirm and resolve keys to **two distinct small groups** so recorder ≠ confirmer ≠ resolver |
| **D2** | F-DB-3: what happens to an emitted negative signal when a member finding is overturned | Test + engine: the signal stays and keeps counting; resolution emits nothing | (1) leave; (2) compensating positive signal; (3) withdrawal marker (table + frozen metrics change); (4) delay the negative until a challenge window closes (needs a window length) | D1 | (2) or (4); not (3) unless you want exact counts |
| **D3** | D-S2-08b: does one missed contribution permanently block early payout / trigger promotion-over? | `missed > 0` is lifetime and never decremented; recovered/exempted members blocked forever; ranking and Health unaffected | A permanent; B recency window; C only while an obligation or EF debt is outstanding; D severity-weighted. B/C/D change who is paid earlier (exposure, farming risk) | resolver (R3) + D4 evidence | C (aligns with "recovery adds evidence, not erases"), after a scenario report |
| **D4** | Approve the I-12 denominator correction (count each obligation once) and its shadow-report-first rollout | 6 obligations → 7 attempts; affects activation-ranking consistency, Group Behaviour timing, Group Health completion | Approve as a defect fix (moves numbers) vs keep the legacy denominator and document | R3; controlled cohort (I-16) | Approve with shadow report and per-consumer OFF switch |
| **D5** | Unknown band in real ranking; cross-group consistency treatment (FD-03, I-10) | Standard example: cold-start 0.2 outranks measured-poor 0.1; missing row (0) ranks below it | A leave; B one explicit unknown band after measured members, ordered by seeded draw; C also make cross-group consistency NULL below two groups and score measured components only | D4 for rollout order | B + C, with scenario tests and a model version; changes payout order, so your decision |
| **D6** | Trust treatment of thin/unknown inputs (FD-05) | Missing and cold-start inputs read 0; missing failure ratio reads perfect; cold-start users cannot leave `emerging`; the one band-crossing case is established + unmeasured capacity | A status quo + recorded states (done); D remove the two favourable-from-nothing paths + display; extended: exclude insufficient inputs and let confidence carry the thin-evidence penalty (no neutral number) | read-only sizing report (D10) | Extended option; no weight or band change |
| **D7** | I-14 (section 2) | R5 pins today's behaviour | (a) remove all four; (b) outcome-dependent; (c) keep | D1 for (a) | (a), consistent with FD-02 |
| **D8** | Identity composite: dual-run then stop writing (FD-04, I-08) | Read only by operator views, coverage metric, analytics; missing inputs read 0; R4 now shows the record first | keep forever (legacy label) / dual-run then stop writing, history kept | R4 (done) | dual-run one full rotation cycle, then stop writing |
| **D9** | FD-06 policy items: exact evidence keys; independent dispute-reviewer routing; member notification (a new canonical event in the frozen registry); compliance review (notice, reasons, retention, dispute promises) | Keys proposed in code; challenge route is the support ticket pipeline with no independence guarantee; no notification exists | each is a policy + (for notification) a registry change | D1; compliance counsel for the legal items | confirm the keys; route disputes to a reviewer outside the finding; add the notification; commission the compliance review before real users |
| **D10** | Permission to run read-only reports on Chiuba-dev: Trust sizing (corrected query) and the counter-versus-evidence comparison | verified on the local engine; Chiuba-dev log is a baseline snapshot (I-16) so the comparison there will be informative but not proof | grant / grant for sizing only / not | none | grant, both reports |
| **D11** | New OFF-by-default switches for staged consumer switching (removal guard, denominators, promotion/early payout, unknown band) | none exist today; existing switches must not change | grant adding them / switch-free rollout | D3–D5 | grant |
| **D12** | Class D rows: M-F10 participation, M-F11/M-B12 leadership effectiveness, M-F13 individual vs collective, M-G04/G08 unknown members in Health, M-G09 Health as a gate (min 60), M-H02 behaviour/capacity overlap, M-H04 recovery treatment (inert cap), M-H08 rate limits, M-L01/L04/L05/L06 early payout, succession, ranking, promotion | all verified unchanged and pinned by `decision-consumers` | per row: keep / change; each changes outcomes | D3, D5, D6 | decide after D3-D6; none urgent |
| **D13** | Class E identity rows: M-I02 liveness (a regulator requirement; VFD pricing known), M-I03 verified fields, M-I04 correction history, M-I05 hashing key management, M-I06 uniqueness | each needs a schema or customer-facing change | per row | VFD (D14) for I02/I11 | schedule with the VFD integration |
| **D14** | VFD answers (M-A16, M-I11) and Stage 1 blockers D-S1-01 hosted backup/PITR + restore, D-S1-02 first-debit protection, D-S1-08 VFD integration | OPEN; untouched | provider-dependent | external | unchanged; launch blockers |
| **D15** | A local PostgreSQL session (for controlled-cohort and further engine tests) | needs ≥ 1 GB free memory and your approval; last readings 646–1,121 MB | approve a session / use Chiuba-dev fixtures (needs D10-style approval) / defer | memory | approve when memory allows |

**Dependency order:** D1 → (D2, D7) ; D10 → D6, D4 ; D4 + D3 → D11 → consumer switches ; D5 ; D8 ; D9 ; D12–D15 independent.

## 4. Next execution action
Nothing further is authorised. The next step needs your direction on D1 (and, to proceed to consumer switching, D3/D4/D11). Stage 4 — Decision Snapshot — remains blocked until Stage 3B is verified and accepted.

---

# Part VI — Stage 3B final operational closure: what was done (2026-11-04)

*Scope: the founder's "Stage 3B Final Operational Closure" instruction. Honest summary first: **Parts A, B, D and the switches of J were done; E, F, G and H were done only in part; C, I, K and the reports of J (D10) were NOT completed**, and each says exactly why below. Nothing was committed or pushed. VFD_MOCK_MODE stays true. Production untouched.*

## 1. Decisions implemented
| Part | Result |
|---|---|
| **A — R3 resolver integration** | **Done, default OFF.** One gateway `backend/src/lib/obligationAssessment.ts`: `assessMemberObligations()` loads evidence on request (no timer, no cache), runs `resolveObligations()` (exactly one source: evidence / counters / unavailable, with reason, sufficiency and observation details), and `decideFromResolved()` / `rateInputsFromResolved()` / `observe()` are pure. **Wired into two consumers**: early-payout eligibility (`rules.ts`) and promotion-on-default (`payoutEngine.ts`). Each has its own switch (section 5). Removal, ranking, Group Behaviour and Group Health: the switch names exist but their **call sites are not wired** (they compute for many members at once and need a batch loader; not built). |
| **B — D1 migrations and permissions** | **Done on Chiuba-dev only** (sections 3, 4). |
| **C — D2 F-DB-3 correction record** | **NOT DONE.** It needs a new append-only table (a new migration). Only the two named migrations were authorised, so no further migration was written or applied. Needs: authorisation of one additional migration and the F-DB-3 option choice. |
| **D — D7 administrative signals** | **Done.** The four signals are withheld at the single choke point `emitSignal()` (`administrativeOutcomes.ts`); events and case/dispute/ticket records untouched; historical signal rows kept and excluded from behavioural metric reads by rule id. |
| **E — D3 early payout** | **Done behind its switch** (`OBLIGATION_RESOLVER_EARLY_PAYOUT`). A recovered or exempt miss no longer blocks; a current unrecovered personal default, too few fulfilled (existing minimum 2), or Unknown still blocks. No new threshold. **Exact choice still needed:** the instruction mentions "repeated unresolved defaults"; the existing architecture has one rule (any current unrecovered default blocks), which is stricter than "repeated"; a looser rule needs a number, so none was invented. |
| **F — D4 denominator** | **Partly.** `rateInputsFromResolved()` returns unique-obligation denominators under evidence and flags attempts under counters. **Not done:** the read-only old-vs-new comparison over Chiuba-dev data (I-16: the dev log has no dated misses), and no score consumer uses it. |
| **G — D5/D6 unknown evidence** | **Not changed.** Trust, Group Behaviour and ranking formulas untouched (no new weights allowed). The resolver already keeps Unknown separate and the Part A decision functions never read Unknown as favourable. The Trust/Behaviour comparison regression tests were not added. |
| **H — D8 identity dual-run** | **Not done** beyond R4 (four-part record first, legacy composite and labels kept). No discrepancy recorder built. |
| **I — D9 attribution governance** | **Not done** beyond what exists (record/confirm/resolve, evidence keys, self-confirmation block, immutable log). Dispute routing, member notification (needs a canonical event) and compliance-review items remain unbuilt. |
| **J — D10/D11** | **D11 done** (six default-off switches, section 5). **D10 not done**: no read-only impact reports produced. |
| **K — D12/D13** | **Nothing closed** (section 8). |
| **L — D14** | Unchanged and visible: VFD answers, D-S1-01, D-S1-02, D-S1-08 OPEN. |
| **M — D15** | **Not started.** Free memory read 848 MB at the start (below the 1 GB bar); PostgreSQL was not started. |

## 2. Files changed (this closure)
New: `backend/src/lib/obligationAssessment.ts`, `backend/src/lib/administrativeOutcomes.ts`, `backend/tests/intelligence/stage3b-assessment.isolated.test.ts` (20 tests), `backend/tests/intelligence/stage3b-d7.isolated.test.ts` (7 tests), `backend/scripts/stage3b_attribution_permission_grants.sql` (data change record, not a migration).
Edited: `backend/src/lib/rules.ts` (early-payout gateway call, legacy line kept), `backend/src/lib/payoutEngine.ts` (`promotionApplies()`, legacy kept; one extra column selected), `backend/src/lib/signals.ts` (gate in `emitSignal`), `backend/src/lib/metrics.ts` (reads exclude the four rule ids), `backend/tests/isolation-manifest.json`, and three characterisation tests updated to the new truth (`decision-consumers`, `legacy-conflicts`, `stage3b-r3-obligation-resolver`). Earlier working-tree changes were preserved.

## 3. Migrations applied and target
Target: **Chiuba-dev, project `pjvspgmciblnmmulkena`**, confirmed from the CLI link record and by query before applying. Exactly two files, by name, via `supabase db query --linked -f`: `20261102100000_group_obligation_exemptions.sql` and `20261103100000_failure_attributions.sql`. History recorded for those two versions only (`supabase migration repair --status applied`). Nothing applied to production; no other migration touched.
Before applying: both files read in full; dependency `evidence_block_mutation()` confirmed present; neither table existed; a **rollback rehearsal** ran both files plus 9 behaviour checks inside a transaction that was force-rolled back (afterwards the tables were confirmed absent).

## 4. Roles and permission keys granted
Role model inspected (`admin_roles`, Chiuba-dev): `compliance_officer`, `risk_officer`, `support_admin`, two wildcard roles (`Superadmin`, `dev_edition_super_admin`) plus test roles. **Granted: `confirm_failure_attribution` to `risk_officer` only** (independent of the compliance and support roles that handle the underlying cases). **Granted to nobody: `record_failure_cause`, `resolve_attribution_conflict`**, because no role is designated for them. Wildcard roles receive nothing and cannot satisfy these keys (`hasExplicitPermission`; the wildcard-bypass mutation is caught). Consequence: until you designate a recorder role and a senior resolver role, nobody can record or resolve an attribution. Script: `backend/scripts/stage3b_attribution_permission_grants.sql` (rollback: remove the key).

## 5. Consumers and switches (all OFF; none enabled by code or env templates)
| Consumer | Switch (exact string `true` only) | Old behaviour | New behaviour when ON | Evidence source | Rollback | Required tests | Further founder approval to activate? |
|---|---|---|---|---|---|---|---|
| Early payout | `OBLIGATION_RESOLVER_EARLY_PAYOUT` | block if lifetime `made < 2` or `missed > 0` | block if fewer than 2 fulfilled unique obligations or a current unrecovered personal default; a recovered/exempt miss does not block; Unknown blocks | resolver (one source; counters win when they hold more misses) | unset the variable | `stage3b-assessment`, `decision-consumers`, `legacy-conflicts` | **Yes**, plus comparison data on Chiuba-dev (I-16) |
| Promotion on default | `OBLIGATION_RESOLVER_PROMOTION` | promote past the recipient if lifetime `missed > 0` | promote only for a current unrecovered personal default; Unknown promotes nobody | resolver | unset | same | **Yes** |
| Removal | `OBLIGATION_RESOLVER_REMOVAL` | counter-based (`groupCycles.ts`) | **not wired**: no effect | resolver | n/a | to be written | Yes |
| Ranking | `OBLIGATION_RESOLVER_RANKING` | counters | **not wired**: no effect | resolver | n/a | to be written | Yes (FD-03) |
| Group Behaviour | `OBLIGATION_RESOLVER_GROUP_BEHAVIOR` | counters | **not wired**: no effect | resolver | n/a | to be written | Yes |
| Group Health | `OBLIGATION_RESOLVER_GROUP_HEALTH` | counters | **not wired**: no effect | resolver | n/a | to be written | Yes |

`OBLIGATION_RESOLVER_OBSERVE=true` logs one line per early-payout or promotion check where the resolver would differ, and changes no decision. No global switch exists; tests prove the switches are independent, strict, and absent from the `.env` templates.

## 6. Tests and mutation results
* New: 27 tests (assessment 20, D7 7), all passing. The intelligence directory passed 26 files / 329 tests before the D7 file was added.
* **Mutation checks (each made the suite fail; the file was then restored from a copy):** unknown treated as favourable; always-on switch; wildcard satisfying the explicit permission; resolver without de-duplication (double counting); recovery erasing the original miss; counters-fallback disabled; a decision module importing the classifier directly (resolver bypass); legacy early-payout line removed; D7 gate removed. 9/9 caught.
* Typecheck (`tsc --noEmit`) clean.
* Full isolated regression (after all changes, one run, 2 workers): **124 files passed; 2,078 tests passed, 6 expected-fail (pre-existing markers), 0 failed**; duration 1,296 s. No flaky or unexplained failure seen.
* Not run: the notification suite and live-database suites (outside the isolated set).

## 7. Database verification (Chiuba-dev, real)
After applying: history shows both versions; both tables exist with row security enabled; 10 CHECK constraints; indexes `uq_failure_attributions_one_confirm`, `uq_goex_obligation_cause`, the idempotency-key unique index and the subject index; guard trigger enabled; immutability and no-truncate triggers in ALWAYS mode; `anon`, `authenticated` and `PUBLIC` hold no privileges; counts of ledger entries (19,044), transactions (16,217) and obligation events (10,881) identical before and after; new tables hold 0 rows. A live behaviour test that always aborts showed self-confirmation blocked, independent confirmation accepted, update blocked, and nothing persisted. **Finding:** `service_role` holds UPDATE/DELETE/TRUNCATE privileges through Supabase defaults; the ALWAYS-mode triggers block them (demonstrated). **Not verified:** concurrent attribution, the routes over HTTP with real roles, executing the DROP rollback after applying, and any local-engine test (D15).

## 8. Remaining Class D / Class E items and blockers
No Class D or Class E row was closed: each needs a founder, identity or regulatory decision that the instruction does not make. **Class D** — M-F10 participation, M-F11/B12 leadership effectiveness, M-F13 attribution use, M-G04/G08 unknown members in Health, M-G09 Health as a gate, M-H02 overlap, M-H04 recovery treatment, M-H08 rate limits, M-L01/L04/L05/L06 (owner: founder; evidence needed: the D10 comparison reports, not yet produced). **Class E** — M-I02 liveness, M-I03 verified fields, M-I04 correction history, M-I05 hashing/key management, M-I06 uniqueness (each needs a schema or customer-facing decision; owner: founder with compliance). **External:** VFD answers (M-A16, M-I11), D-S1-01, D-S1-02, D-S1-08 stay OPEN.
**Not built:** part C (correction table), call-site wiring of removal/ranking/Behaviour/Health, D10 reports, the D4 comparison, D5/D6 regression tests, the D8 dual-run recorder, the rest of D9.

## 9. Founder decisions still required
1. Designate the roles for `record_failure_cause` and `resolve_attribution_conflict` (none granted).
2. Authorise one additional migration for the F-DB-3 correction record, and choose the F-DB-3 option.
3. The early-payout "repeated unresolved defaults" rule needs a number if it is to be looser than "any current unrecovered default".
4. Approve the D10 reports so FD-01 equivalence can be shown (I-16).
5. The Class D/E items above.
6. Approve a local-PostgreSQL session when at least 1 GB is free.
7. Authorise batch loaders so the four unwired consumers can be connected.

## 10. Does Stage 3B meet its acceptance criteria?
**No, not yet.** Delivered and verified: the gateway and two consumer integrations (default OFF), explicit permissions, both migrations on Chiuba-dev with catalog-verified behaviour, D7 neutrality, tests and mutation checks. Not delivered: parts C, I, K, the reports and comparisons of D4/D10, the D8 recorder, and four unwired consumers. **Matrix: all 142 IDs preserved; no row's disposition changed** (totals unchanged: CLOSED evidence-backed 80; CLOSED for Stage 3 scope 10; DEFERRED existing decision 16; DEFERRED definition recorded 5; DEFERRED exact evidence needed 9; OPEN DECISION frozen policy 15; ESCALATED class E 5; BLOCKED provider 2). Stage 4 stays blocked.

---

# Part VII — Stage 3B execution programme, Workstreams 1–10 (2026-11-04, second pass)

*Honest summary first: **Stage 3B does not yet meet its acceptance criteria.** Workstreams 1, 2 (reports), 3 (code, offline tests, local-engine proof), 4, 5, 6 (function and report), 7 (tests and cases), 8 (recorder, computed on read) and the local-database part of 9 are done and verified at the level stated. Not done: a persisted dual-run, real-role HTTP route tests, the correction/withdrawal route, wiring of the correction into metric reads, the Trust old-vs-proposed comparison beyond descriptive states, any Class D/E closure. Nothing was committed, pushed, deployed or applied to production. VFD_MOCK_MODE stays true. No switch is on.*

## 1. Workstream status
| # | Workstream | Status | Evidence / blocker |
|---|---|---|---|
| 1 | R3 completion: batch loader + 4 consumers | **Complete (switches OFF)** | `assessObligationsBatch`, `effectiveCountersFor`; removal (`groupCycles.ts`), ranking (`rules.ts` + 2 sites in `payoutEngine.ts`), Group Behaviour (`groupBehavior.ts`), Group Health (`groupHealth.ts`) connected; tests `stage3b-batch` (19) |
| 2 | D10 read-only reports | **Complete, with the I-16 limitation** | `STAGE3B_D10_IMPACT_REPORT_2026-11-04.md`; SELECT-only exports of Chiuba-dev; offline analysis |
| 3 | D2 F-DB-3 correction | **Prepared; NOT applied to Chiuba-dev** | migration `20261104100000_failure_attribution_corrections.sql`, module `attributionCorrections.ts`, 18 offline tests, 16 engine checks + concurrency on the local engine; awaits your approval (section 3) |
| 4 | D7 + D9 | **D7 verified; D9 partly** | D7 as before + mutation checks. D9: record/confirm/resolve now ALL need explicit keys; notification of the member and compliance review are unbuilt (no canonical event; regulatory content not invented) |
| 5 | D3 early payout | **Done behind its switch** | repeated-default flag added; section 6 |
| 6 | D4 denominator | **Function + report; no consumer activated** | D10 report section "D4 denominator"; I-16 prevents a reliable comparison on real-looking data |
| 7 | D5/D6 | **Cases and tests done; no formula change** | `stage3b-unknown-and-dualrun` (case 1–5); the open FD-05 hazard is stated |
| 8 | D8 dual-run | **Recorder built (pure, computed on read); not persisted** | `identityDualRun.ts`, shown in the operator view; persistence needs a migration not approved; never run over Chiuba-dev users |
| 9 | Class D/E, VFD, local PG | **Local PG done; Class D/E and VFD unchanged** | section 11 |
| 10 | Regression, mutation, docs | **Done** | section 9 |

## 2. Files changed (this pass)
New source: `backend/src/lib/attributionCorrections.ts`, `backend/src/lib/identityDualRun.ts`. New migration (unapplied on Chiuba-dev): `supabase/migrations/20261104100000_failure_attribution_corrections.sql`. New script: `backend/scripts/stage3b_d10_impact_report.ts`. New tests: `stage3b-batch` (19), `stage3b-corrections` (18), `stage3b-unknown-and-dualrun` (17) under `backend/tests/intelligence/`. New report: `docs/stage3-review/STAGE3B_D10_IMPACT_REPORT_2026-11-04.md`.
Edited source: `obligationAssessment.ts` (batch + effective counters + `strongerReview`), `groupCycles.ts`, `rules.ts`, `payoutEngine.ts`, `groupBehavior.ts`, `groupHealth.ts` (each: one call + the legacy expression kept as default), `attributionAuthority.ts` (record now needs the explicit key), `intelligenceEvidenceView.ts` (dual-run block), `backend/tests/isolation-manifest.json`; tests updated to the new truth: `decision-consumers`, `legacy-conflicts`, `stage3b-r2-explicit-permission`, `stage3b-assessment`. Docs: this file, matrix, dataflow, register, handover.
Earlier uncommitted work and the `.bak` copies were preserved.

## 3. Migrations — applied, and the third one for your approval
**Applied to Chiuba-dev (`pjvspgmciblnmmulkena`), both in the previous pass, nothing this pass:** `20261102100000_group_obligation_exemptions.sql`, `20261103100000_failure_attributions.sql`. **Production: none.** This pass changed nothing on Chiuba-dev except SELECT queries (verified: no write statement was issued; counts unchanged in the D10 exports).

**Third migration, for approval: `supabase/migrations/20261104100000_failure_attribution_corrections.sql`** (naming check passes; applied only to the disposable local engine `127.0.0.1:54350 / s3_verify`).
* Creates `public.failure_attribution_corrections` (id, `attribution_id`, `kind` withdrawn|corrected, `new_cause` (never `member`), `reason` (non-blank), `evidence`, `signal_ref`, `supersedes_id`, `recorded_by`, `recorded_at`, `idempotency_key` UNIQUE), the guard function `failure_attribution_correction_guard()`, and nothing else. No existing table, trigger or function is altered; no data is written to any existing table.
* Dependencies: `failure_attributions` (20261103100000), `evidence_block_mutation()` (20261030160000).
* Constraints/indexes: `fac_kind_cause` (corrected <=> new_cause present); unique `uq_fac_one_withdrawal` (a finding is withdrawn once); unique `uq_fac_one_successor` (two corrections cannot supersede the same row); `idx_fac_attribution`. Guard: the finding must exist, be a member record/confirmation, and have been **confirmed** (an unconfirmed finding never counted); a repeated correction must name the one it supersedes.
* Immutability: row-level update/delete trigger and statement-level truncate trigger, both ALWAYS mode; RLS on; `anon`/`authenticated`/`PUBLIC` revoked; `service_role` granted SELECT, INSERT.
* **Rollback:** `BEGIN; DROP TABLE public.failure_attribution_corrections; DROP FUNCTION public.failure_attribution_correction_guard(); COMMIT;` (nothing depends on it). Rehearsed on the local engine inside a rolled-back transaction together with the rollbacks of the two earlier migrations.
* **Local-engine evidence (real PostgreSQL):** 16 behaviours in one rolled-back transaction: withdrawal of a confirmed finding works; second withdrawal, reused idempotency key, unconfirmed finding, non-member finding, nonexistent finding, correction-to-member, corrected-without-cause, blank reason, implicit re-correction and a second successor are all refused; a supersede chain works; update, delete and truncate are refused (as superuser too); the original findings are byte-identical (md5 before/after). **Concurrency:** 5 parallel confirmations of one record -> exactly 1 accepted; 6 parallel withdrawals of one finding -> exactly 1 accepted. Re-applying the file is idempotent. Local `service_role` holds SELECT, INSERT only; the hosted default grants (UPDATE/DELETE/TRUNCATE) are neutralised by the ALWAYS triggers (shown for the two earlier tables on Chiuba-dev).
* **To approve:** say "apply `20261104100000_failure_attribution_corrections.sql` to Chiuba-dev". It would then be applied under the migration protocol (rehearse in a rolled-back transaction, apply the one file, record history for that one version, verify the hosted catalog). Until then `loadCorrections()` reads as "no corrections" there.
* **Not done:** a route to call `correctStep`; reading corrections in the Trust/Behaviour metric pipelines (the original signal stays and is "recognised" only through `effectiveAttribution`); notification of the member. Each needs your direction.

## 4. Permissions and the actual role model (Chiuba-dev, read this pass)
| Role | Active holders | Wildcard | Attribution keys held |
|---|---|---|---|
| `risk_officer` | **9** | no | **`confirm_failure_attribution`** (granted last pass) |
| `compliance_officer` | 0 | no | none |
| `support_admin` | 24 | no | none |
| `Superadmin` | 9 | **yes** | none (wildcard never satisfies the keys) |
| `dev_edition_super_admin` | 1 | **yes** | none |
Outstanding gaps: **no role holds `record_failure_cause`, `resolve_attribution_conflict` or `correct_failure_attribution`**. I did not invent a role. No existing role is verified as an "independent senior compliance/risk reviewer": `compliance_officer` has no holders, and `risk_officer` already confirms, so giving it resolve would let one role confirm and resolve (the database only blocks the same *person*). A dedicated reviewer role is a founder decision. **Changed this pass:** `record_failure_cause` is now an explicit key too (previously a wildcard role could record); 10 wildcard holders on Chiuba-dev can therefore no longer record. Also note `risk_officer` has 9 active holders (possibly test users): the confirm power is live for all nine; review that list.

## 5. Consumer integration and switch states
| Consumer | Connected at | Switch | State |
|---|---|---|---|
| Early payout | `rules.ts` enforceRules("early_payout") | `OBLIGATION_RESOLVER_EARLY_PAYOUT` | wired, **OFF** |
| Promotion on default | `payoutEngine.ts` `promotionApplies` | `OBLIGATION_RESOLVER_PROMOTION` | wired, **OFF** |
| Removal | `groupCycles.ts` missed detection | `OBLIGATION_RESOLVER_REMOVAL` | **wired this pass, OFF** |
| Ranking | `rules.ts` rankPayoutOrder; `payoutEngine.ts` ×2 | `OBLIGATION_RESOLVER_RANKING` | **wired this pass, OFF** (only the made/missed-fed criteria; `consecutive_on_time` has no evidence analogue and stays legacy) |
| Group Behaviour | `groupBehavior.ts` per-user computation | `OBLIGATION_RESOLVER_GROUP_BEHAVIOR` | **wired this pass, OFF** |
| Group Health | `groupHealth.ts` computeGroupHealth | `OBLIGATION_RESOLVER_GROUP_HEALTH` | **wired this pass, OFF** |
Observation: `OBLIGATION_RESOLVER_OBSERVE=true` (OFF) logs one summary line per batch. For every switch: old behaviour = the counters, kept as the default expression; new = unique-obligation evidence (recovered counts as made once; only a current personal default counts as missed; exempt/in-flight excluded); evidence source = resolver (one source per member); rollback = unset the variable; required tests = `stage3b-batch`, `stage3b-assessment`, `decision-consumers`, `legacy-conflicts`; **activation needs your individual approval** and, given the D10 findings, the decision in section 6 first. Batch behaviour: one evidence read + one exemption read per scope regardless of member count (50 members tested); a failed read makes every member fall back together (no partial evidence); duplicates counted once; scope is mandatory. Not benchmarked at scale (no timing test).

## 6. D10 findings, early-payout and Trust results (full report: `STAGE3B_D10_IMPACT_REPORT_2026-11-04.md`)
* **I-16:** 10,879 of 10,881 events are baseline snapshots; 0 dated missed, 0 dated recovered; 1,365 of 1,390 groups are fixtures. Equivalence cannot be shown and was not claimed.
* **Non-test (77 members, 25 groups):** no differences for any consumer — but that agreement is circular (the snapshot was taken from the same state as the counters).
* **Fixture groups (2,845 members):** the resolver would change removal for 50 members, promotion for 511 (all newly adverse), Group Behaviour input for 535, Health rate for 659 groups, ranking order (two criteria only) in 255 of 640 groups, early payout for 0. Cause: 739 members whose undated snapshot knows more misses than their counters. **Decision needed:** may an adverse change rest on baseline-only evidence, or must it require a live-backed (dated) event?
* **Early payout (D3):** a recovered or exempt miss no longer blocks; a current unrecovered personal default blocks; fewer than 2 fulfilled blocks (existing rule kept — it is a separate frozen rule, `MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT`); Unknown blocks; two or more distinct unresolved member-caused defaults set `strongerReview` (a flag; no new threshold or weight — "two" is your wording). Tested: historical recovery, current default, repeated defaults, exemptions, insufficient evidence, mutations.
* **Trust (D5/D6):** no formula, weight, band or cap changed (weights asserted unchanged). Five representative cases are pinned: new user (all unknown; missing failure ratio reads as favourable under the unchanged formula — the open FD-05 hazard), cold start (insufficient, a perfect 1.0 flagged not credited), capacity missing (unknown, not zero, not good), measured zero (distinct from missing), fully measured. **The exact decision needed** to change how the formula treats unknown inputs is FD-05; no proposed-score comparison was computed because that would require choosing new weights.

## 7. Financial Identity dual-run
Built as a pure comparator (`identityDualRun.ts`): four-part record always authoritative; legacy composite never a substitute; information classified (verified / user-provided / observed / calculated / unknown); versions, windows, confidence and evidence references carried through; differences with causes (composite without assessed evidence, composite masks unknown, Trust/behaviour overlap, legacy group score standing in for missing obligation evidence, no composite, low confidence). 9 tests plus mutation (legacy-as-authority caught). **Not run over real Chiuba-dev users** (the record builder reads many tables; no run was made), **not persisted** (needs a migration), no member-facing exposure.

## 8. Database verification (what was and was not done)
* Local PostgreSQL started only after measuring free memory (1,450 MB, then 1,503 MB immediately before start; threshold 1,024 MB). Disposable cluster only (`s3_verify`); no connection to any other database.
* **Done on the real engine:** all three migrations present; the 16-behaviour correction test; concurrent confirmation (5 sessions) and concurrent withdrawal (6 sessions); rollback of all three migrations rehearsed in a rolled-back transaction (tables confirmed back afterwards; `evidence_block_mutation` intact); re-apply idempotent; the existing local-engine suite (application modules through `pgShim`): **19/19 passing**; privileges and immutable triggers (update/delete/truncate refused).
* **Chiuba-dev:** only SELECT. The shared migrations were not reversed.
* **Not done:** real-role HTTP route tests (no isolated HTTP harness with seeded roles was built); concurrent *conflict resolution* (`resolveStep`) on the engine; resolver batch performance at scale; hosted verification of the third migration (not applied).

## 9. Tests and mutation
Typecheck clean. **Full isolated regression after all changes: 127 files passed, 2,132 tests passed, 6 expected-fail (pre-existing markers), 0 failed**, 1,293 s (previous pass: 124 files / 2,078). Focused: intelligence + stage3b suites 186/186; local-engine suite 19/19 on real PostgreSQL. No flaky or unexplained failure was seen; every failure during development was traced (stale characterisation assertions I then updated, or my own test data) and fixed. Not run: the notification suite and live-database suites (outside the isolated set).
Mutation checks (each injected, suite run, file restored from a copy; baseline 186/186 before and after): resolver bypass (a decision module importing the classifier), double counting (recovered counted as a current miss), permission bypass (record via wildcard; correction permission removed), history mutation (a delete of `behavioral_signals` added; a correction ignored), administrative-signal leakage (reads counting old rows; emit gate removed), unintended consumer activation (reads with the switch off; effective counters returned when off; any non-"false" activates), unknown treated as favourable, legacy composite made authoritative, repeated-default threshold changed, duplicate correction not a replay. **15/15 caught.**

## 10. Matrix reconciliation (142 rows; IDs untouched)
Closure-table totals are unchanged: CLOSED evidence-backed 80; CLOSED for Stage 3 scope 10; DEFERRED existing decision 16; DEFERRED definition recorded 5; DEFERRED exact evidence needed 9; OPEN DECISION frozen policy 15; ESCALATED class E 5; BLOCKED provider 2 = **142**. No disposition changed because nothing is activated or live-verified on real data.

## 11. Class D / Class E, VFD and Stage 1 — exact blockers (nothing closed)
| Item | Why it is not closed | Evidence needed | Decision owner |
|---|---|---|---|
| M-L01 early payout, M-L06 promotion, M-L05 ranking (class D) | **Built behind OFF switches**; closure is activation, not code | D10 comparison on data with dated events; the baseline-only decision (section 6) | founder |
| M-L04 succession (class D) | no reliability/tenure criterion defined | founder definition | founder |
| M-F10, M-B12, M-F11 (class D) | definition of participation / leadership effectiveness | product definition (D-S3-14) | founder |
| M-F13 attribution use (class D) | how attribution feeds Group Behaviour is a policy choice | decision + corrections table approval | founder |
| M-G04, M-G08, M-G09 (class D) | unknown members in Health; Health as a gate | decision (D-S3-10) | founder |
| M-H02, M-H04, M-H08 (class D) | Trust formula/overlap/rate-limit changes alter scores | FD-05 decision | founder |
| M-I02, M-I03, M-I04, M-I05, M-I06 (class E) | schema or customer-facing identity changes | design + compliance review | founder with compliance |
| M-A16, M-I11 | VFD payload / NIN-only answer | VFD reply (D-S1-08) | provider |
| Stage 1: D-S1-01 (hosted backup + restoration), D-S1-02 (provider-backed transaction protection), D-S1-08 (VFD answers) | external, not touched | hosted evidence / provider answers | founder + provider |
Technical items closed this pass: none that were class D/E (every one needs a decision above).

## 12. Decisions still required from you
1. **Approve (or refuse) applying `20261104100000_failure_attribution_corrections.sql` to Chiuba-dev**, and confirm F-DB-3 = withdrawal/correction as built.
2. **Designate** roles for `record_failure_cause`, `resolve_attribution_conflict` (independent of `risk_officer`) and `correct_failure_attribution`; review the 9 `risk_officer` holders.
3. May an adverse consumer change rest on baseline-only evidence, or must it require a live-backed event? (blocks any switch).
4. FD-05 (Trust unknown-input treatment) if you want a proposed-score comparison.
5. Approve a persisting migration for the Financial Identity dual-run, and/or a route + metric-read wiring for corrections.
6. Whether to build an isolated HTTP harness for real-role route tests.

## 13. Does Stage 3B meet its acceptance criteria?
**No.** Verified and delivered: six consumers connected (all OFF), read-only impact reports with the I-16 limitation stated, correction mechanism proven on a real engine (not on Chiuba-dev), D7 and permissions hardened, early-payout policy behind its switch, dual-run recorder, 15/15 mutation checks, full isolated regression. Not delivered: items in section 12, section 8 "Not done", and every class D/E closure. Stage 4 stays blocked.

---

# Part VIII — Stage 3B Part VII follow-through (2026-11-04, third pass)

*Honest summary first: **Stage 3B remains OPEN.** A (migration applied), C (baseline-only restriction), D (Trust comparison), E (dual-run persistence prepared), F (correction route and metrics), G (HTTP and concurrency on a real engine) and H (batch benchmark) are done and verified at the levels stated. B is a report with proposals only (no suitable roles exist). I is unchanged. One new defect was found (concurrent conflict resolution has no database guard). Nothing was committed, pushed or deployed; no production access; `VFD_MOCK_MODE` stays true; all six consumer switches are OFF.*

## 1. Files changed
New source: `backend/src/lib/trustThreeState.ts`, `backend/src/lib/identityDualRunStore.ts`. New migration (unapplied): `supabase/migrations/20261104110000_financial_identity_dual_runs.sql`. New tests: `stage3b-baseline-restriction` (20), `stage3b-batch-performance` (13), `stage3b-trust-three-state` (15), `stage3b-dualrun-store` (15), `stage3b-correction-metrics` (10), `stage3b-metrics-behaviour` (5) under `backend/tests/intelligence/` (plus 1 new test in `stage3b-corrections`, now 19); `backend/localdb/stage3b-http.localdb.test.ts` (15, real engine).
Edited source: `obligationClassification.ts` (`missBasis`), `obligationResolver.ts` (`adverseQualified/BaselineOnly/Uncertain`, `consecutiveQualifiedDefaults`, `isAdverseQualified`), `obligationAssessment.ts` (qualified-only adverse rule, effective counters), `rules.ts` and `payoutEngine.ts` (Unknown keeps the legacy outcome), `attributionCorrections.ts` (independent-review rule, `loadOverturnedTransactionIds`), `administrativeOutcomes.ts` (signal-to-finding link), `metrics.ts` (overturned findings excluded from current conduct), `routes/admin.ts` (`POST /admin/failure-attributions/:attributionId/correct`; the read route now also returns `corrections` and `afterCorrections`). Edited tests to the new truth: `stage3b-assessment`, `failure-attribution`, `decision-consumers`; `localdb/stage3.localdb.test.ts` (a flaky assertion, section 9). Report script and D10 report re-run. Earlier uncommitted work and `.bak` files were preserved.

## 2. Migration applied and target
**`20261104100000_failure_attribution_corrections.sql` applied to Chiuba-dev (`pjvspgmciblnmmulkena`) only.** Before: SQL, dependencies (`failure_attributions`, `evidence_block_mutation()`), constraints (`fac_kind_cause`, member never a correction cause), indexes (`uq_fac_one_withdrawal`, `uq_fac_one_successor`, `idx_fac_attribution`, idempotency key) re-read; rollback rehearsed on the local engine (drop, re-apply, rolled back); target re-read from the CLI link twice (before the rehearsal and immediately before the apply); a hosted rehearsal inside a force-rolled-back transaction passed (withdraw ok, duplicate, update, delete, truncate refused; table absent afterwards). After: `supabase_migrations` shows `20261102100000`, `20261103100000`, `20261104100000`; table exists with row security on, 4 CHECKs, the 3 indexes + pkey + idempotency key, guard trigger enabled, immutability and no-truncate triggers in ALWAYS mode, `anon`/`authenticated`/`PUBLIC` hold nothing, 0 rows; ledger entries 19,044, transactions 16,217, obligation events 10,881, attributions 0 and exemptions 0 — all unchanged. **Rollback procedure:** `BEGIN; DROP TABLE public.failure_attribution_corrections; DROP FUNCTION public.failure_attribution_correction_guard(); COMMIT;` (not executed on the shared database). Only this migration was applied.

## 3. Actual roles and permissions (B) — report and proposals; NO grant or removal was made
Founder designations versus the real Chiuba-dev role model:
| Designation | Key | Existing role that fits | Result |
|---|---|---|---|
| Operations Officer | `record_failure_cause` | **none** (`support_admin`, 24 holders, is a support role; not designated) | **unassigned — gap** |
| Risk Officer | `confirm_failure_attribution` | `risk_officer` (already holds it) | assigned |
| Independent Senior Compliance/Risk Reviewer | `resolve_attribution_conflict` | **none** (`compliance_officer` has 0 holders and is not designated "senior"; `risk_officer` is not independent of the confirmer role) | **unassigned — gap** |
| Independent Senior Compliance Reviewer | `correct_failure_attribution` | **none** | **unassigned — gap** |
Wildcard roles (`Superadmin` 9 holders, `dev_edition_super_admin` 1) hold none of the keys and cannot satisfy any of them (HTTP-verified).
**The nine `risk_officer` holders** (read-only inspection): all nine are `ZZ_TEST_OP_VERIFY` / `ZZ_TEST_SUSP_VERIFY` verification accounts created 2026-08-05 (domains `chiuba-op-verify.test`, `chiuba-susp-verify.test`; names such as "op-reversal-admin", "susp-resolve-admin", "reversal-admin2"). **None is a real person.** They are active, so today nine test accounts hold the confirm power. They have no real operational responsibility as Risk Officers; they were created to exercise reversal and suspense flows. **Proposals (not applied; your decision):** (a) deactivate the nine test admin accounts (`admin_users.is_active = false`, reversible), after checking no live test script still needs them; or (b) remove `confirm_failure_attribution` from the `risk_officer` role until real Risk Officers are assigned; (c) create the missing roles with exactly one key each, named by you, assigned to named people. Conflict separation in force: the recorder cannot confirm (application and database), the recorder/confirmer cannot resolve to member (application and database), the recorder/confirmer cannot withdraw or correct (application; **new this pass**). Not enforced: nothing stops one *person* holding both `resolve` and `correct`; and nothing stops one person holding record and correct *roles* beyond the per-finding rule above.

## 4. Baseline-only enforcement (C)
Rule implemented: an **unrecovered personal default may justify a NEW adverse decision only if its miss is DATED** (a live missed event; a baseline snapshot, including a snapshot "recovered", is `missBasis: "baseline"`) **and nothing about it is uncertain** (any validation flag). Baseline-only or uncertain results stay visible (reported as `adverseBaselineOnly` / `adverseUncertain`, still part of `originalDefaults`) but become **Unknown**, and the consumer keeps the legacy outcome. "New" means the legacy counters did not already decide it adversely; where they did, the decision stands. Applied to: removal (a run of **qualified** defaults is required), ranking/Behaviour/Health penalties (unqualified defaults count only up to what the legacy counter already counted, never more), promotion past the recipient, early-payout restriction (a "too few fulfilled" restriction additionally needs the evidence floor and at least one dated obligation). Recovered and exempt (including provider-caused) obligations never create an adverse decision. Evidence is never erased: all baseline records remain and still feed history, fulfilment and recovery. A dated event alone is not enough: a dated miss carrying a validation flag is "uncertain". **Not implemented (not available in the architecture):** a cause-uncertainty check from the attribution state of the obligation's transaction (the obligation-to-attribution link is not defined; a confirmed non-member cause already becomes an exemption). Tested: baseline-only, live-backed, mixed, recovered, exempt/provider-caused, flagged-uncertain, conflicting (counters ahead), insufficient (20 tests + mutations N1–N5). **Effect on Chiuba-dev** (D10 re-run): the 50 removals and 511 promotions that would have turned adverse now stay Unknown (legacy stands); no adverse evidence-based decision can currently qualify there because there is no dated miss.

## 5. Trust comparison (FD-05, D) — NOT activated; no weight, cap or formula changed
Method: `trustThreeState.ts` mirrors the unchanged Trust arithmetic (a test pins every weight, the 0.65/0.35 split, the confidence factors and the band lines to the source text of `trust.ts`, and the band function to the real `scoreToBand`). Proposed states: measured-favourable, measured-unfavourable, insufficient (no band shown). Representative synthetic users:
| User | Sample | Confidence | Existing | Proposed | Why it matters |
|---|---|---|---|---|---|
| A new user, no records | 0 | low | 0.0146 **emerging**; 10 inputs read as 0; failure ratio missing reads as perfect recovery | **insufficient**, no band | no evidence shown as the lowest band, i.e. as measured poor |
| B cold start, perfect 1.0 success ratio | 4 | low | 0.0687 emerging | **insufficient** | a 4-signal perfect ratio is not credit |
| C established behaviour, capacity record **missing** | 45 | very high | 0.5382 **trusted** | **insufficient** | band asserted with 4 inputs unmeasured |
| D established, all measured, good | 60 | very high | 0.7792 respected | measured_favourable, **respected** | unchanged |
| E established, all measured, poor | 40 | very high | 0.2269 known | measured_unfavourable, **known** | unchanged |
| F behaviour good, failure_ratio NULL | 30 | very high | 0.7836 **respected** | **insufficient** | a missing failure ratio silently counts as perfect recovery |
| G1 capacity MEASURED ZERO | 45 | very high | 0.5382 trusted | measured_favourable, trusted | **identical score to C**: today missing capacity = measured zero |
| H behaviour record missing, capacity good | 12 | high | 0.2739 known | **insufficient** | |
Band differences: five of eight users have their band withheld (A, B, C, F, H); none has a band *value* changed; where everything is measured the output is identical. Misleading cases today: A and B (unknown reads as the lowest band), C and F (a favourable band from unmeasured inputs), F and H (missing failure ratio reads as perfect), C = G1 (missing = measured zero). The unchanged score is always reported beside the state for audit. **Exact numerical decisions required (none made):** T1 whether 0.40 (the existing known/trusted line) separates measured-unfavourable from measured-favourable; T2 whether a partial band is allowed and from how many measured inputs (new number); T3 what band-consuming gates do with "insufficient" (payout tie-break, gates); T4 whether the confidence factors 0.15/0.45/0.55/0.75/0.90 keep dampening a displayed score; T5 whether a missing failure ratio keeps reading as perfect recovery in the (withheld) score — changing it changes scores.

## 6. Financial Identity dual-run (E)
Comparator (previous pass) + **persistence prepared, not applied**: `supabase/migrations/20261104110000_financial_identity_dual_runs.sql` creates `financial_identity_dual_runs` (append-only, ALWAYS triggers incl. truncate; `authoritative` CHECK = 'four_part'; `legacy_is_substitute` CHECK = false; `inputs_hash` sha256 CHECK; shape CHECKs on `four_part/legacy/observation/information/differences`; unique `run_key` so an identical run is the same row; `previous_run_id` chain; no foreign key; RLS on; no `anon`/`authenticated`; `service_role` SELECT, INSERT). Stores: the four-part assessments with unknown preserved, the legacy composite as it was, per-part window/as-of/model version/confidence/evidence reference, differences with causes, the evidence as-of time. `identityDualRunStore.ts` builds rows, hashes canonically (order-independent, independent of run time), inserts idempotently and **nothing calls it** (no job, route or trigger), so no row can appear as a side effect. **Local-engine rehearsal passed** (apply, 11 behaviours incl. duplicate run, legacy-as-authority, legacy-as-substitute, bad shape, bad hash, update/delete/truncate refused; rollback and re-apply). **Awaiting separate approval** of the exact file and rollback: `BEGIN; DROP TABLE public.financial_identity_dual_runs; COMMIT;`. Not run over real Chiuba-dev users; no member-facing exposure.

## 7. Correction route and metrics (F)
Route `POST /admin/failure-attributions/:attributionId/correct` (behind the real admin guard) needs the explicit key `correct_failure_attribution`, a reason, a confirmed member finding, and a corrector who did not record or confirm it; withdrawal or correction to a non-member cause (evidence required for that cause); the key is deterministic so duplicates are replays. `GET /admin/failure-attributions/:subjectId` now returns `effective` (what was decided), `corrections` and `afterCorrections` (what counts now). **Metrics:** a negative signal produced by a confirmed member finding (linked through its idempotency key `<subject>:<rule>:<user>`) is excluded from the behavioural metrics once the finding is overturned; the signal row, the finding and the correction all stay; nothing is deleted or rewritten; no positive signal is created. Verified: real-function metrics tests (3 signals -> 2 after withdrawal, failure ratio 0, signals table never written), real engine (`loadOverturnedTransactionIds` before/after over HTTP). **Limits:** only transaction-subject findings carry the key, so risk-flag and account-freeze findings cannot be linked to their signal; the member is not notified (no canonical event exists); the Trust pipeline reads `behavioral_metrics` and therefore sees the effect only at its next computation.

## 8. HTTP and concurrency (G) — real engine
Harness: real `authMiddleware`, `requireAdmin` (admin_users + admin_roles read from PostgreSQL), `installAdminGuards`, the real `/admin` router, over HTTP, against the disposable local PostgreSQL via `pgShim`; the only substitution is JWT verification (no local Supabase Auth) — token `tok-<uuid>` maps to that user, everything after that is real. The admin rate limiter (60/min) was relaxed through the repository's own non-production switch `RATE_LIMIT_DEV_BYPASS`; authentication, membership, roles and permissions were not bypassed. Roles in this test are seeded permission sets in the local database, not Chiuba-dev roles. **15 tests, all pass:** no token / unknown token 401; authenticated non-admin 403; wildcard and unassigned roles refused for record, confirm, resolve and correct; confirm key cannot record; correct key cannot record; Operations records (201); recorder cannot confirm even holding both keys (403) and the database refuses it independently; Risk confirms (200) and exactly one negative signal is emitted; second confirmation 409; conflict (provider vs confirmed member) -> resolver resolves with reason (wildcard, confirmer, blank reason refused); correction by an independent holder (the resolve key does not correct); recorder and confirmer cannot correct their own finding; originals byte-identical; effective vs original distinguishable; duplicate and 5 concurrent identical corrections -> one row, the rest replays; duplicate record requests -> one row; update/delete/truncate refused. **Concurrency on the real engine:** 4 Risk Officers confirming one record at once -> exactly one 200, one confirmation row, one signal. 5 parallel database sessions confirming -> exactly 1; 6 parallel withdrawals -> exactly 1. **DEFECT FOUND (concurrent conflict resolution):** three truly parallel database sessions inserting resolutions for one conflicted subject were **all accepted** (causes provider, provider, platform): there is no database guard on resolutions, only an application "is it still a conflict?" check. Through HTTP the three requests happened to serialise (one 200, two 409) because the local shim executes statements synchronously, so that run does not prove safety. The derived result is deterministic (the last resolution wins) and every row is kept, but two reviewers can silently override one another. **Proposed fix (needs your approval, a fourth migration, not written into the repository):** a guard so only one resolution can follow a given conflict state (e.g. a `resolves_through_id` pointing at the latest row seen, unique), rejecting a resolver who did not see the latest state. Until then, concurrent resolutions are an accepted-but-visible risk.

## 9. Batch performance (H) — in-memory evidence log with a query counter; real loaders, classifier, resolver
| Scenario | Events | Evidence queries | Exemption queries | ms | Heap delta |
|---|---|---|---|---|---|
| small 5 x 10 | 100 | 1 | 1 | 72 | ~1 MB |
| medium 30 x 12 | 720 | 1 | 4 | 146 | ~2 MB |
| large 200 x 24 | 9,600 | 10 | 48 | 1,956 | ~7 MB |
| 10 x 20 vs 40 x 5 (same volume) | 400 | 1 vs 1 | 2 vs 2 | 81 / 80 | ~1 MB |
| 20 groups x 30 x 12 in parallel | 14,400 | 20 (1 each) | 80 | 3,147 | n/a |
**"One evidence read and one exemption read per group" is true logically, not literally:** it is one paged read (pages of 1,000 events: 1, 1, 10 queries above) and one chunked read (100 obligation ids per chunk: 1, 4, 48), never a query per member (tests assert queries < members and equal queries for equal volume). Pagination verified on 5,000+ events (no row dropped or duplicated). No cache: a change between two requests is seen by the second. **Failure:** full read failure, failure of page 2 of a paged read, and exemption read failure each make **every** member of the group fall back to the legacy counters together; pages already read are discarded; no member gets partial evidence; a healthy read afterwards is unaffected. **Measured limits:** this benchmark uses an in-memory store (its filtering inflates the large-group time); it measures the application's reads, work and memory, **not PostgreSQL latency under load**, and process memory only (heap delta). Observation: the exemption lookup issues one query per 100 obligations (48 for the large group); a larger chunk or a join would cut that, subject to URL-length limits — recorded as a recommendation, not changed.
**Flaky test found and fixed (honest note):** `localdb/stage3.localdb.test.ts` "evidence counts each of the six obligations once" failed once, later passed three times unchanged: its fixture builds the payment time and the due time from separate clock reads, so a payment a millisecond early is classed `early` rather than `on_time`. The assertion now accepts the sum (both mean paid on time). Test-only; no production code involved.

## 10. Class D / Class E and external blockers (I) — nothing closed
Reviewed again against the matrix. M-L01, M-L05, M-L06 (early payout, ranking, promotion) are **built behind OFF switches** and now also carry the baseline-only rule; they stay OPEN because closing them means activating the switches, which needs individual approval and data with dated events. M-G04/M-G08/M-H02/M-H04/M-H08 depend on the Trust decisions T1–T5. M-F10/M-B12/M-F11/M-F13/M-G09/M-L04 need definitions. M-I02–M-I06 (class E) need schema/customer-facing/compliance decisions. M-A16, M-I11 need VFD answers. **D-S1-01, D-S1-02, D-S1-08 and every VFD question remain OPEN and untouched.** No answer was invented.

## 11. Full test and mutation results
Typecheck clean. **Full isolated regression after all changes: 133 files passed, 2,211 tests passed, 6 expected-fail (pre-existing markers), 0 failed**, 1,300 s (previous pass 127 files / 2,132). **Local-engine suite on real PostgreSQL: 2 files, 34/34 passing** (19 earlier + 15 HTTP/concurrency). Focused suites: baseline-restriction 20, batch 19, batch-performance 13, trust-three-state 15, dualrun-store 15, correction-metrics 10, metrics-behaviour 5, corrections 19, assessment 20, all passing. No flaky failure was left unexplained (section 9 records the one found and fixed). Not run: the notification suite and live-database suites (outside the isolated set).
**Mutation checks:** 16 injected faults against a clean 260/260 baseline, each caught, file restored from a copy and 260/260 after: N1 baseline-only result not downgraded; N2 every miss treated as dated; N3 unqualified defaults counted beyond the legacy count; N4 Unknown promotes; N5 Unknown blocks early payout; N6 correction ignored by metrics; N7 dual-run store accepts legacy as authority; N8 wildcard satisfies the correct key; N9 Trust weight drift; N10 read failure treated as empty evidence (mixing); N11 correction may create a member cause; N12 unconfirmed finding correctable; N13 dual-run hash includes run time; N14 metrics delete signals; N15 switches default ON; N16 corrector may be the finding's recorder/confirmer. **Honest note:** the first run showed one mutation (N6, metrics ignoring corrections) SURVIVED, because my metrics test only inspected source text; I replaced it with real behavioural tests (`stage3b-metrics-behaviour`) and re-ran N6 plus three variants: all four caught. The earlier 15 pass-two mutations also remain covered. The first mutation run also exposed a stale pre-existing assertion (`failure-attribution`) that had been failing; it was traced (the new corrections module legitimately reads the table) and updated.

## 12. Final matrix reconciliation (142 rows)
All 142 IDs preserved; no disposition changed. Closure totals: CLOSED evidence-backed 80; CLOSED for Stage 3 scope 10; DEFERRED existing decision 16; DEFERRED definition recorded 5; DEFERRED exact evidence needed 9; OPEN DECISION frozen policy 15; ESCALATED class E 5; BLOCKED provider 2 = **142**. Nothing moved, because every new capability is either switched OFF, unapplied, or unverified on real data. Added notes: M-B02 (attribution + corrections now on Chiuba-dev, route and metrics wired), M-L01/L05/L06 (baseline-only rule), M-J09 (dual-run persistence prepared), M-G04/G08/H02/H04/H08 (Trust comparison and T1–T5).

## 13. Every remaining acceptance blocker
1. **No role is designated** for record, resolve or correct; nine test accounts hold the confirm power (section 3).
2. **Concurrent conflict resolution has no database guard** (section 8): needs a fourth migration decision.
3. **Dual-run migration `20261104110000_financial_identity_dual_runs.sql` awaits approval**; no writer is wired.
4. **Chiuba-dev has no dated obligation evidence (I-16)**: no evidence-based adverse switch can be shown safe or even exercised there; none of the six switches may be activated until a controlled cohort with dated events exists and each switch is individually approved.
5. **Trust T1–T5** undecided; the three-state treatment is not activated.
6. **Not verified:** PostgreSQL latency under load for the batch loader; risk-flag and account-freeze findings cannot be linked to metrics; member notification of an overturned finding (needs a canonical event); regulatory/compliance content (not invented); hosted verification of the dual-run table (not applied).
7. **Class D/E and external:** unchanged (section 10).
**Stage 3B remains OPEN. Stage 4 remains BLOCKED.**

---

# Part IX — Stage 3B final closure execution (2026-11-04, fourth pass)

*Master instruction: close every safely closable Stage 3B item, document genuine blockers, produce a formal acceptance recommendation. Preserved: the six consumer switches are OFF; `20261104100000` stays applied (not re-applied); `20261104110000` (dual-run) and any fourth migration are NOT applied to Chiuba-dev; the two earlier-prepared attribution migrations were applied in the first pass and are not touched. Status is updated in place below as each task finishes.*

## Task checklist (sequential; status is updated in place)
| # | Task | Status |
|---|---|---|
| 1 | Concurrency-safe conflict resolution (4th migration, compare-and-set) | **built and verified on a real engine; migration awaiting approval** |
| 2 | Attribution roles and permissions (remove confirm from the 9 test holders; wildcard cannot act) | **done on Chiuba-dev (confirm key removed from the 9 test holders; none deactivated); 3 responsibilities unassigned** |
| 3 | Trust T1–T5 (three states; no band without evidence; audit score cannot drive decisions) | **implemented and tested in every consumer; behind a default-OFF switch** |
| 4 | Review the dual-run migration `20261104110000` (report only; not applied) | **reviewed; do not apply yet (retention decision first)** |
| 5 | Correction and attribution integrity; member notification event | **verified; member notification blocked** |
| 6 | Risk flags and account freezes vs metrics | **done** |
| 7 | Automatic, evidence-gated activation mechanism (all six switches stay OFF) | **built and verified; migration awaiting approval; mechanism OFF** |
| 8 | Batch loader benchmark on real PostgreSQL (needs >= 1 GB free memory) | **done on real PostgreSQL; 2 optimisations applied** |
| 9 | Remaining acceptance blockers (Section 13 and Class D/E) | **reviewed; Class D/E, VFD, Stage 1 unchanged** |
| 10 | Integrated regression, mutation, acceptance assessment | **done; full suite 138 files / 2,281 passed; 51/51 local engine; 23/23 mutations** |

## Outcome (fourth pass) — **Stage 3B remains OPEN; Stage 4 remains BLOCKED**
Honest summary: the engineering work that could be done safely is done and verified; what is left is approvals to apply three prepared migrations, real people in real roles, real dated evidence, three founder/compliance decisions and the external blockers. Nothing was committed, pushed or deployed; no production access; `VFD_MOCK_MODE` stays true. **All six consumer switches are OFF; the new activation mechanism switch is OFF; the Trust three-state enforcement switch is OFF.** The only change to Chiuba-dev this pass was the data change in Task 2 (a permission key removed from a role). No migration was applied to Chiuba-dev.

## Task status
| # | Task | Status |
|---|---|---|
| 1 | Concurrency-safe conflict resolution | **Built and verified on real PostgreSQL; migration `20261104120000` AWAITING APPROVAL to apply to Chiuba-dev** |
| 2 | Attribution roles and permissions | **Done on Chiuba-dev** (confirm key removed from the nine test holders; none deactivated); three responsibilities remain unassigned (no suitable role) |
| 3 | Trust T1–T5 | **Implemented and tested in every consumer; behind its own default-OFF switch `TRUST_THREE_STATE_ENFORCEMENT` — not enabled** |
| 4 | Dual-run migration review | **Reviewed; recommendation: do NOT apply yet** (retention decision first); code corrected (values stored once) |
| 5 | Correction and attribution integrity; notification | **Verified; member notification BLOCKED** (frozen registry + unresolved compliance content); design only |
| 6 | Risk flags and account freezes | **Done**: administrative events still emit nothing; confirmed findings now linked so an overturned one stops counting |
| 7 | Automatic activation mechanism | **Built and verified (isolated + real engine); migration `20261104130000` AWAITING APPROVAL; mechanism switch OFF** |
| 8 | PostgreSQL batch benchmark | **Done on real PostgreSQL; two optimisations found and applied** |
| 9 | Remaining blockers | **Reviewed; nothing in Class D/E / VFD / Stage 1 closed** |
| 10 | Regression, mutation, assessment | **Done** (results below) |

## Task 1 — conflict resolution: one winner per conflict state
**Defect (from Part VIII):** three parallel resolutions were all accepted. **Fix, enforced by the database:** `supabase/migrations/20261104120000_attribution_resolution_compare_and_set.sql` (NOT applied to Chiuba-dev). A new nullable column `conflict_basis_id` on `failure_attributions` (existing rows untouched; the CHECK is `NOT VALID` so it covers new rows only); every new `resolve` row must name the latest row id of its subject that the reviewer had seen; the guard trigger (`CREATE OR REPLACE`, same name) rejects it unless that is still the latest (SQLSTATE 40001); a partial UNIQUE index `uq_fa_one_resolve_per_state (subject_type, transaction_id, conflict_basis_id)` lets exactly one of two simultaneous resolutions against the same state commit (23505 for the loser). Nothing is edited or deleted: the existing ALWAYS-mode immutability triggers are untouched, permissions unchanged (the column inherits the table grants). **Application:** `resolveStep` sends the basis (the state it loaded, or the `basisId` the reviewer's screen supplied); a database refusal (40001/23505) becomes an explicit `409` ("Another reviewer changed or resolved this attribution while you were deciding. Nothing was saved.") and the losing attempt is kept in the admin audit log (`failure_attribution_resolution_lost_race`). Where the migration is not applied (Chiuba-dev today) the insert falls back to the earlier behaviour — i.e. the defect remains there until the migration is approved.
**Evidence (real PostgreSQL, disposable):** 3 parallel sessions, same basis -> 1 accepted, 2 refused, the originals intact; a stale basis (a new record arrived) refused with the latest/seen ids named; a resolution without a basis refused; a retried key refused; update, delete and truncate still refused; **6 truly parallel sessions racing to follow the same state -> exactly 1** (twice: first row and successor); 5 parallel resolutions -> exactly 1, every loser SQLSTATE 40001 or 23505. HTTP (real middleware): three reviewers resolving at once -> one 200, two explicit 409; the originals untouched; a reviewer sending an old `basisId` is refused, a current one accepted. **Rollback** (written in the migration header; restores the exact earlier guard): drop the index and constraint, drop the column, restore the previous function body — rehearsed in a rolled-back transaction (column and index gone, the earlier guard accepts a resolve without a basis, 26 resolve rows intact), re-apply idempotent. **Consequence of rolling back:** the `conflict_basis_id` values of resolutions written meanwhile are lost with the column; the resolution rows themselves stay.

## Task 2 — roles and permissions (Chiuba-dev, data change `backend/scripts/stage3b_remove_test_confirm_permission.sql`)
Verified immediately before: `risk_officer` had 9 holders, all active, all `ZZ_TEST_*` with `.test` e-mail domains. **Action:** `confirm_failure_attribution` removed from the `risk_officer` role (the key lives on the role, whose only holders are those nine). **Not done, by instruction:** no account was deactivated (all nine are still active). After: no non-test role holds any of the four attribution keys; the two wildcard roles (`Superadmin` 9 holders, `dev_edition_super_admin` 1) hold none and cannot satisfy any (HTTP-verified for record, confirm, resolve and correct; unassigned roles are refused too). Consequence: **nobody can currently record, confirm, resolve or correct an attribution on Chiuba-dev**, which is the intended fail-closed state until real people hold real roles. Rollback: re-grant the key (command in the script). **Responsibility map:** record = Operations Officer (no suitable role: unassigned); confirm = Risk Officer (`risk_officer` exists, key now withheld until real Risk Officers are assigned); resolve = independent Senior Compliance/Risk Reviewer (no suitable role); correct = independent Senior Compliance Reviewer (no suitable role). Needed: the founder names the roles and the people; independence between resolve/correct holders and the confirmers is then enforced per finding by the application and, for confirm/record/resolve, by the database.

## Task 3 — Trust T1–T5 (implemented exactly as decided, behind `TRUST_THREE_STATE_ENFORCEMENT`, default OFF)
T1 the 0.40 boundary is kept (0.40 = favourable, below = unfavourable); T2 no partial bands (any input not measured -> insufficient; no minimum number was invented); T3 insufficient = **no band**, never the lowest band; T4 the confidence factors 0.15/0.45/0.55/0.75/0.90 and all weights are unchanged (the stored score already includes them); T5 the numeric formula is untouched and the score stays available for audit **only** under the field name `auditScoreNotForDecisions`, while the band is withheld when failure-ratio evidence is missing. Three states: `measured_favourable`, `measured_unfavourable`, `insufficient`. Fail closed: no row, no recorded input states, an empty list or a malformed score is insufficient.
**Consumers wired (each respects the result; with the switch OFF every one runs exactly its previous logic):** group creation (`rules.ts`: insufficient is refused as "not yet assessable", never as the lowest band); early-payout eligibility (`rules.ts` and the Paid Early Access route: the Trusted+ flag counts only with measured evidence); payout ranking at the three sites (`rules.ts`, `payoutEngine.ts` x2: the Trust-band criterion is skipped for the whole set if anyone lacks a band — a pairwise skip is not transitive and a per-person substitute rank would be an invented number); Group Behaviour's peer-trust average (a peer with insufficient evidence contributes nothing). **Why a switch:** turning it on changes who holds a band today (e.g. established behaviour with a missing capacity record loses its band), and legacy rows without recorded input states become insufficient; that is a deliberate switch-on, not a deployment side effect. **Not wired / open:** Group Health member composition and the fraud reputation input (class D M-G04; the fraud field is carried but not used in any decision); decision snapshots re-derive the ranking from raw scores and do not yet apply the skip, so with both the Trust switch and `ENABLE_DECISION_SNAPSHOTS` on, the recorded ranking could differ from the live one — a Stage 4 dependency recorded in the handover.
**Tests:** 21 consumer/API tests (real `enforceRules` and `rankPayoutOrder` over an in-memory database; boundary, one-of-ten unmeasured, T5, fail-closed, audit-score exposure, all-or-none ranking where the insufficient member's score changing from 0.95 to 0.01 changes nothing) + 15 comparison tests; mutations T1, T2, T3, T5, all-or-none, fail-closed, consumer bypass x2 and default-ON, below.

## Task 4 — review of `20261104110000_financial_identity_dual_runs.sql` (NOT applied)
* **SQL correctness:** no defect found. Local engine: applies, idempotent re-apply, rollback and re-apply, 11 behaviours (duplicate run, legacy-as-authority, legacy-as-substitute, bad shape, bad hash, differences not an array, update/delete/truncate refused).
* **Dependencies:** only `evidence_block_mutation()` (present on Chiuba-dev). No foreign keys (the trail outlives accounts). **Permissions/RLS:** RLS on, no policy, `anon`/`authenticated`/`PUBLIC` revoked, `service_role` SELECT + INSERT; on the hosted engine Supabase defaults add UPDATE/DELETE/TRUNCATE, neutralised by the ALWAYS triggers (shown for the other tables).
* **Indexes/queries (real engine, 20,000 synthetic rows):** latest runs per user -> index scan on `(user_id, id DESC)`; same-evidence lookup -> index-only scan on `(user_id, inputs_hash)`; idempotent key -> index-only scan on `run_key`. Average 735 bytes per row with minimal JSON; realistic rows with eight assessments are larger.
* **Code corrections made (no SQL change needed):** the store was keeping each part's detail twice (`four_part.assessments` and `observation.assessments`) and omitted what each part SAID. Now the value and band of an assessed part are stored once, in `observation`; an unknown part carries no value; `four_part` holds only the assessed/unknown lists; the evidence hash includes the values (a different value is a different run).
* **Retention and versioning — the decision that must come first:** the table is append-only for every role, so a row cannot be deleted or redacted. It holds per-person derived financial assessments. **Retention/privacy is an undecided founder item (register D-S2-06)**, and an account-erasure request cannot be honoured on this table as designed. Growth: the evidence hash includes each part's computed-at time, so every Trust/capacity recomputation produces a new row; at 2–4 KB per row, 10,000 people recomputed daily would add roughly 7–15 GB a year. No writer exists yet (nothing calls `recordDualRun`), so nothing grows today.
* **Rollback:** `DROP TABLE public.financial_identity_dual_runs` — nothing depends on it; consequence: all stored comparisons are lost (they are derived data and can be recomputed going forward, but not historically).
* **Recommendation: do not apply yet.** Approve it after (1) the retention/erasure decision (and, if erasure must be possible, a pseudonymous-key design), (2) a decision on when a run is recorded (event-driven on a recomputation, not a timer) and on a growth limit, (3) the hosted catalog check plan. The SQL itself needs no correction.

## Task 5 — correction and attribution integrity; member notification
Verified (HTTP on a real engine and offline): correction rows are append-only for every role (update/delete/truncate refused, as superuser too); a correction changes the current assessment (`afterCorrections`) while `effective` (what was decided) and every original row stay byte-identical; the original negative signal row stays with its evidence; the person who recorded or confirmed a finding cannot withdraw or correct it, even holding the key (HTTP, both people); correction authority is its own explicit key (`correct_failure_attribution`; the resolve key does not correct); an overturned finding no longer counts in the behavioural metrics (real metrics function: 3 signals -> 2, failure ratio 0, signals table never written), for transaction, risk-flag and account-freeze findings; a correction creates no positive signal (the module has no signal code at all).
**Member notification — not implemented, and why:** the Canonical Event Registry (131 events) and the 117 templates are frozen baselines, so a new event (e.g. an "attribution finding overturned" event under a new id) needs a registry entry, a template and updated count tests, which is a change to frozen work needing your approval; and what to tell a person about a negative finding and its overturn (reasons, retention, their right to dispute) is exactly the FD-06 compliance content that is unresolved. **Prepared design only:** event "finding overturned" with variables `{ subjectType, correctedAt, kind }` (no cause text, no evidence, no staff names); recipient = the member of the original finding; trigger = after a successful `correctStep` insert (not on a replay); delivery in-app inbox only until compliance approves wording; no template text drafted. Decision owner: founder with compliance.

## Task 6 — risk flags and account freezes
| Class | Behaviour (verified) |
|---|---|
| Administrative security event (freeze, unfreeze, open risk flag, flag resolved) | **emits no behavioural signal** (FD-02; source guard on the real routes). The audit row and the event remain. |
| Unresolved allegation (recorded only, awaiting confirmation, conflict, unresolved, placeholder, no evidence) | charges nothing; emits nothing (tests for transaction, risk-flag and account-freeze subjects) |
| Confirmed member finding (record + different confirmer, or a senior resolution to member) | ONE negative signal against the original event |
| Overturned finding (withdrawn / corrected) | the signal row stays; current conduct excludes it |
**Gap closed:** a confirmed risk-flag or freeze finding's signal had no key linking it to the finding (only transaction findings did). `emitSignal` now accepts an `idempotencyScope` (`"<subjectType>|<subjectId>"`), `emitMemberSignal` passes it for non-transaction subjects (it also makes that signal de-duplicating), and the metrics read overturned subject tokens. A risk-flag withdrawal does not touch a transaction finding that happens to share the same id string (tested). Policy question escalated, not decided: whether a freeze/flag cause should ever count as member conduct (today only after the two-person finding).

## Task 7 — automatic, evidence-gated activation (all switches OFF)
**Mechanism (`lib/intelligenceActivation.ts`):** customer growth is only a REASON TO LOOK; the evidence decides. No timer, no schedule, no customer-count threshold exists anywhere in the module (a test scans the source). Evaluation runs when new dated evidence may have arrived (an event hook at the end of missed-contribution detection) or when an operator asks; it is idempotent and single-flight per process. Each of the six consumers has its **own** readiness evaluation, its own recorded state and its own activation; one becoming ready never activates another. Unreadable or oversize data makes every consumer not ready, and an already-active consumer is deactivated on the next evaluation (fail closed). Every transition is appended to `intelligence_activation_log` (`supabase/migrations/20261104130000_intelligence_activation_log.sql`, **NOT applied to Chiuba-dev**) with the reason, every condition and its detail, the qualifying evidence, the evidence period, the implementation version and a timestamp; the table lets only one evaluator follow a given state (compare-and-set, SQLSTATE 40001/23505 for the loser). Master switch `INTELLIGENCE_AUTO_ACTIVATION` (default OFF): while off, evaluation is report-only, nothing is recorded, consumers make no extra database read. Manual control stays: the six env switches, `"true"` forces on and `"false"` is a kill switch that beats the recorded state.
**Exact conditions before each consumer can activate (all must hold; the only number is the existing evidence floor, 3 decided obligations):**
| Consumer | What it would act on / evidence unit | Conditions |
|---|---|---|
| Removal | active members of active groups (member) | (1) integrity: log, exemptions, memberships and roles read in full; (2) at least one in-scope member has >= 3 decided **dated** obligations (baseline snapshots never count); (3) no in-scope member with dated evidence has unexplained counter drift; (4) attribution assigned: >= 1 active holder of the explicit record key and >= 1 of the explicit confirm key, as at least two different people (wildcards hold neither) |
| Promotion | active members of active groups (member) | same four, judged on its scope |
| Early payout | active members of active groups (member) | same four, judged on its scope |
| Ranking | active members of active groups (member) | same four, judged on its scope |
| Group Behaviour | any membership (member) | same four, judged on any membership |
| Group Health | a group's aggregate (group) | (2) becomes: at least one group has >= 3 decided dated obligations across its members; (3) drift judged on members of groups with dated evidence; (1) and (4) as above |
Drift = a disagreement between the legacy counters and the evidence that recovery, exemption or an in-flight payment does not explain (counter ahead of evidence, behind evidence, or `made` differing). **On Chiuba-dev today every consumer would be NOT ready:** 0 dated obligations (I-16) and no holder of any attribution key. A restricted note: the mechanism checks the *structure* of the two-person rule (distinct recorder and confirmer holders), not that those people are real; a ZZ_TEST account holding a key would satisfy it, which is why Task 2 matters.
**Tests:** 24 isolated (baseline-only never ready, registration/1,000 empty members never ready, below/at the floor, mixed, scope independence, drift, attribution variants, fail closed for each unreadable source, reproducible hash, switch strictness, idempotent/concurrent/deactivation/independence, no timer or count threshold, no env mutation, scheduler untouched) + 5 on the real engine incl. truly parallel sessions.

## Task 8 — batch loader on real PostgreSQL (free memory 1,633 MB before start; 1,405–1,482 MB during; server stopped afterwards)
The shim spawns one `psql` process per query (about 128 ms each here), so wall time includes it; it is measured and shown separately. Data: 25,162 synthetic events in the disposable database (small 5x10, medium 30x12, large 200x24, twenty 30x12 groups). Server memory: PostgreSQL working set 82 MB before and after.
| Scenario | Events | Queries before -> after | Wall (after, this harness) | Server-side |
|---|---|---|---|---|
| small | 100 | 2 -> 2 | 0.44 s | n/a |
| medium | 720 | 5 -> 2 | 0.25 s | n/a |
| large 200 members | 9,600 | **58 -> 17** (10 evidence pages + 7 exemption chunks) | **10.3 s -> 3.3 s** (2.2 s is process spawning; classification 1.9 s -> 0.11 s) | evidence page at offset 8,000: **14.9 ms**; exemption chunk: **0.17 ms** |
| 20 parallel groups | 14,400 | 100 -> 40 | 6.7 s through the single-process shim; **20 concurrent sessions: 0.94 s, slowest 0.79 s** | |
Node memory for the 200-member group: RSS +20 MB, heap +7 MB (an earlier +216 MB came from the formatter garbage).
**Two optimisations, both with proofs of identical results:** (1) exemptions are looked up only for obligations that were missed (an exemption can only change a missed obligation's class): 48 -> 7 chunks; (2) `lagosDay` built a new `Intl` formatter per call (0.4 ms per obligation): one shared formatter, 200,000 instants across 25 years identical to the old output, 1.9 s -> 0.11 s to classify 4,800 obligations. **Is 10 evidence queries + 7 exemption queries acceptable?** Yes for these consumers (ranking at activation, group health, behaviour per person, readiness): the database work is about 0.1 s in total; the cost is round trips, roughly 17 x network latency (about 0.4–0.9 s at 25–50 ms) plus 0.11 s compute. Per-member consumers (early payout, promotion, removal) use the per-member path (about three queries). **Watch item:** the page query uses OFFSET pagination, which costs more the deeper the page (15 ms at offset 8,000); for groups with tens of thousands of events a keyset page (`seq > last`) would be better — recorded as a recommendation, not needed at current scale. **Failure behaviour on real data (200 members):** full read failure -> all 200 on counters; failure of page 3 of 10 -> pages 1–2 discarded, all 200 on counters, exemptions never read; exemption read failure -> evidence unused for all; through the consumer entry point with the switch on, every member gets exactly its legacy numbers. No caching exists.
*Limits:* the shim is not PostgREST over a network, so absolute latencies in production will differ; the measured facts are query counts, server time, memory and behaviour. Benchmark rows remain in the disposable database (the log is append-only).

## Task 9 — Section 13 and Class D/E
| Item | Status now | What is needed / who decides |
|---|---|---|
| 1 Roles | confirm key withheld; record, resolve, correct unassigned | name the roles and the people (founder) |
| 2 Concurrent resolution | **fixed locally, awaiting approval to apply `20261104120000` to Chiuba-dev** | founder: approve the exact SQL and rollback |
| 3 Dual-run | reviewed; do not apply yet | founder: retention/erasure (D-S2-06), writer trigger, growth limit |
| 4 No dated evidence (I-16) | unchanged; the activation mechanism now makes evidence the gate | real customers producing dated events; controlled cohort |
| 5 Trust T1–T5 | implemented behind a switch (OFF) | founder: switch it on deliberately; Stage 4: snapshot alignment |
| 6 Not verified | latency measured on a real engine (done); risk-flag/freeze linkage (done); **member notification BLOCKED**; regulatory content not invented | founder + compliance |
| 7 Class D/E, VFD, Stage 1 | **unchanged: nothing closed** | unchanged owners; **D-S1-01, D-S1-02, D-S1-08 and every VFD question remain OPEN and untouched** |
M-L01/L05/L06 stay open: they are built behind OFF switches and the activation mechanism cannot qualify them on current data. M-G04/G08/H02/H04/H08: Trust T1–T5 are now decided and implemented for the Trust-band decision consumers; the underlying scoring changes they describe (overlap, rate limits, group composition, recovery) are not part of T1–T5 and remain class D.

## Remaining actions preventing Stage 4 (exact)
1. Approve (or refuse) applying `20261104120000_attribution_resolution_compare_and_set.sql` to Chiuba-dev, then verify under the migration protocol.
2. Approve (or refuse) `20261104130000_intelligence_activation_log.sql`; the mechanism stays OFF until separately switched on.
3. Decide the dual-run retention/erasure question (D-S2-06), then approve or amend `20261104110000`.
4. Name and staff the record, resolve and correct roles; assign real Risk Officers; decide on the nine test accounts.
5. Decide when to switch on `TRUST_THREE_STATE_ENFORCEMENT`; align decision snapshots (Stage 4 dependency).
6. Compliance decision on member notification of an overturned finding, then a frozen-registry change.
7. Real dated evidence: customers using the platform; a controlled cohort; individual approval of each consumer switch.
8. Class D/E decisions; VFD answers; Stage 1 blockers D-S1-01, D-S1-02, D-S1-08.

## Task 10 — tests, mutation, comparison with the baseline
| Suite | Result |
|---|---|
| TypeScript (`tsc --noEmit`) | clean |
| **Full isolated regression, run twice** | **Run 1: 138 files, 2,279 passed, 1 FAILED** — `tests/reliability/floating-check.test.ts`: my event hook in `groupCycles.ts` was an untracked floating promise. A real regression, caught by the repository's own guard; fixed (the hook now runs through `runInBackground`) and pinned by a test. **Run 2 (after the fix): 138 files, 2,281 tests passed, 0 failed**, plus the 6 pre-existing expected-fail markers; 1,328 s |
| Local PostgreSQL engine suite | **4 files, 51/51 passed** (previous baseline 34/34): attribution engine, history, HTTP + concurrency (incl. 5 truly parallel resolutions and the real-parallel race), activation on the real table, PostgreSQL batch benchmark |
| Focused intelligence suites | 41 files, 538 tests passed before the last additions (the full run subsumes them) |
| **Mutation checks** | **23 of 23 caught** (baseline 355/355 before and after): resolution basis dropped; lost race reported as a 500; lost attempt not audited; Trust boundary moved (T1); partial bands (T2); insufficient read as the lowest band (T3); missing failure ratio no longer withholds the band (T5); one insufficient candidate skipped alone; unrecorded input states counted as measured; group-creation and early-payout consumers ignoring the result; Trust switch default ON; risk-flag/freeze signal unlinked; overturned risk-flag/freeze finding not recognised; baseline counted as dated; attribution roles not required; counter drift ignored; integrity ignored; activation mechanism default ON; predecessor check dropped; read failure fails open; consumer-scope restriction dropped (first attempt did not apply because of my sed pattern; re-run and caught); exemption lookup skipping missed obligations; Lagos day wrong. The earlier 16 (Part VIII) and 15 (Part VII) mutation sets remain covered by the same suites |
Comparison with the previous baseline (133 files / 2,211 / 34 / 16): +5 files and +70 isolated tests (resolution compare-and-set 7, Trust consumers 21, risk/freeze 12 and 2 metrics, activation 25, Lagos-day equivalence 2, plus edits), +17 local-engine tests (HTTP 3 and activation 5 and PostgreSQL benchmark 10, minus replaced tests), and 7 more mutation checks. No test was removed; several source-text assertions were updated to the new truth and are listed in Part VII/VIII style: `decision-consumers`, `legacy-conflicts`, `stage3b-assessment`, `stage3b-batch-performance`, `stage3b-trust-three-state`, `stage3b-dualrun-store`, `stage3b-r2`, `failure-attribution`. A pre-existing flaky assertion in `localdb/stage3.localdb.test.ts` (a millisecond race in its fixture) was fixed in the previous pass; a test-isolation weakness in my own activation localdb test (it assumed an empty append-only table on a second run) was found and fixed this pass.

## Files changed this pass
New source: `backend/src/lib/intelligenceActivation.ts`. New migrations (all unapplied on Chiuba-dev): `20261104120000_attribution_resolution_compare_and_set.sql`, `20261104130000_intelligence_activation_log.sql`. Data-change script: `backend/scripts/stage3b_remove_test_confirm_permission.sql` (applied to Chiuba-dev). New tests: `stage3b-resolve-cas` (7), `stage3b-trust-consumers` (21), `stage3b-risk-freeze` (12), `stage3b-activation` (25), `stage3b-lagos-day-equivalence` (2) under `backend/tests/intelligence/`; `backend/localdb/stage3b-activation.localdb.test.ts` (5), `backend/localdb/stage3b-batch-performance.localdb.test.ts` (10); extended `stage3b-http.localdb.test.ts` (now 17) and `stage3b-metrics-behaviour` (now 7).
Edited source: `trustThreeState.ts` (T1-T5 decision API + switch), `payoutRanking.ts` (null Trust band), `rules.ts`, `payoutEngine.ts`, `routes/groups.ts`, `groupBehavior.ts` (Trust consumers; activation consultation), `attributionAuthority.ts` (compare-and-set, risk-flag/freeze signal link), `attributionCorrections.ts` (overturned subject tokens), `signals.ts` (`idempotencyScope`), `metrics.ts`, `routes/admin.ts` (`basisId`), `obligationAssessment.ts` (`consumerActive`, exemption lookup only for missed obligations), `obligationClassification.ts` (shared Lagos-day formatter), `identityDualRun.ts` and `identityDualRunStore.ts` (values stored once), `groupCycles.ts` (tracked evidence-event hook), `legacyCounterComparison.ts` (registry entry). Edited tests to the new truth: listed above. Docs: this part, matrix, dataflow, register, handover, and the D10 report is unchanged. Earlier uncommitted work and `.bak` files preserved.

## Does Stage 3B meet its acceptance criteria?
**No.** Every item that could be completed without an approval, a decision or real-world evidence is complete and verified. The criteria that are NOT met: (a) the concurrency fix and the activation log are not on Chiuba-dev (approval pending); (b) three of four attribution responsibilities have no assigned role, so the attribution workflow cannot run on Chiuba-dev at all; (c) no consumer can be shown safe on real dated evidence, because none exists (I-16); (d) member notification, Class D/E, the dual-run retention decision, VFD and Stage 1 blockers are open. **Stage 3B is OPEN. Stage 4 is BLOCKED.**

---

# Part X — Stage 3B final closure: the eight remaining actions (2026-11-04, fifth pass)

*Outcome first: **Stage 3B remains OPEN and Stage 4 remains BLOCKED.** Both migrations that had approval in principle passed review and are now on Chiuba-dev; every other engineering item is built and verified; what is left is decisions, appointments, an external answer set and real customer evidence. Safety state: all six consumer switches OFF; `INTELLIGENCE_AUTO_ACTIVATION` OFF; `TRUST_THREE_STATE_ENFORCEMENT` OFF; `VFD_MOCK_MODE=true`; no production access; nothing committed, pushed or deployed; the dual-run migration NOT applied; local PostgreSQL started only after measuring 1,548 MB free and stopped afterwards.*

## The eight actions
| # | Action | Status |
|---|---|---|
| 1 | Compare-and-set migration `20261104120000` | **APPLIED to Chiuba-dev (`pjvspgmciblnmmulkena`) and verified** |
| 2 | Activation-log migration `20261104130000` | **APPLIED to Chiuba-dev and verified**; no consumer activated |
| 3 | Trust three-state alignment (T1–T5) incl. decision snapshots | **Implemented and aligned; switch OFF** |
| 4 | Dual-run retention | **Options and the exact decision prepared; migration NOT applied** |
| 5 | Correction notifications | **Patch, emitter and draft wording prepared and validated; NOT adopted** (needs founder registry approval + compliance review) |
| 6 | Roles and evidence controls | **Verified live: fail-closed; 3 of 4 responsibilities unassigned** |
| 7 | Evidence-gated activation | **Built, tested; per-consumer conditions below; all switches OFF** |
| 8 | Blockers and final assessment | **Done; nothing external closed; Stage 3B NOT accepted** |

## Step 1 — compare-and-set migration (applied)
*Review.* The file is unchanged since it was written and reviewed (sha256 prefix `9c279e74…`), so the SQL and rollback do **not** differ from the reviewed implementation. It touches only `failure_attributions` (one nullable column, one `NOT VALID` CHECK, one partial UNIQUE index, one `CREATE OR REPLACE` of the existing guard function); no grants change; the ALWAYS-mode immutability and no-truncate triggers are untouched. *Rollback compatibility:* the hosted guard function's definition hash equals the definition the rollback restores (`c5cfe72a…` on both the hosted and the local old-guard), so rolling back returns exactly the previous behaviour. *Rehearsals:* local rollback → old guard accepts a basis-less resolve → re-apply (rolled back); hosted: file + behaviour checks inside a force-rolled-back transaction (tables unchanged afterwards).
*Applied:* target re-read from the CLI link immediately before (`pjvspgmciblnmmulkena`); one file via `supabase db query --linked -f`; history recorded for that one version. *Verified on Chiuba-dev afterwards:* history `…20261104100000, 20261104120000`; `conflict_basis_id` bigint; `fa_resolve_basis` present and `NOT VALID` as designed (zero rows exist); indexes include `uq_fa_one_resolve_per_state`; triggers `trg_fa_guard`, `trg_fa_immutable_row` (ALWAYS), `trg_fa_no_truncate` (ALWAYS); the guard now contains the compare-and-set; `anon`/`authenticated`/`PUBLIC` hold nothing; failure_attributions 0 rows; corrections 0; ledger entries 19,044, transactions 16,217, obligation events 10,881 (all unchanged). *Hosted behaviour test (always aborts):* missing basis refused; stale basis refused (40001); first resolution accepted; a second resolution on the same state refused (40001); update and delete refused; the earlier self-confirm/double-confirm guards intact; nothing left behind.
*Concurrency and explicit 409s (real PostgreSQL, local):* 6 truly parallel sessions racing on one state → exactly one commit; 5 parallel resolutions → one, every loser SQLSTATE 40001/23505; over HTTP through the real middleware, three reviewers → one 200, two explicit 409 ("Another reviewer changed or resolved this attribution…"); a stale `basisId` → 409; the losing attempts are kept in the admin audit log when the database refuses them, and the originals are byte-identical. A single hosted session cannot demonstrate concurrency, so concurrency evidence is from the local engine running the same file.
*Recovery point:* no managed backup/PITR exists (D-S1-01 OPEN). The change is additive over an empty table, row counts were captured before and after, and the rollback is written in the file header and rehearsed. *Rollback (not executed on the shared database):* drop the index and constraint, drop the column, restore the previous guard.

## Step 2 — activation-log migration (applied)
*Review.* Every statement touches only the new table (`CREATE TABLE`, three indexes, one guard function and trigger, RLS, grants, two ALWAYS-mode triggers); dependency `evidence_block_mutation()` present on Chiuba-dev; no foreign keys; checks: consumer one of the six, decision activated/deactivated, non-blank reason, non-empty conditions array, object evidence, an `activated` row must carry an evidence period; permissions: RLS on, `anon`/`authenticated`/`PUBLIC` revoked, `service_role` SELECT + INSERT. *Idempotency and concurrency:* `evaluation_key` UNIQUE (the same evaluation is the same row); `uq_ial_first` (one first row per consumer) and `uq_ial_successor` (one successor per state) plus the guard (predecessor must be the consumer's latest row, 40001) — proved with 6 parallel sessions twice on the local engine, with 5 parallel application evaluators (exactly one transition) and with a scripted emulation. *Rollback:* `DROP TABLE public.intelligence_activation_log; DROP FUNCTION public.intelligence_activation_guard();` (rehearsed; nothing depends on it). *Optional hardening noted, not added (it would change the reviewed SQL):* the database does not forbid two consecutive `activated` rows; the application never writes one.
*Applied* to `pjvspgmciblnmmulkena` only after a hosted rehearsal (apply + 11 behaviours + forced rollback). *Verified:* history `…20261104130000`; RLS on; 8 CHECKs; indexes `idx_ial_consumer`, `intelligence_activation_log_evaluation_key_key`, `…_pkey`, `uq_ial_first`, `uq_ial_successor`; triggers `trg_ial_guard`, `trg_ial_immutable_row` (ALWAYS), `trg_ial_no_truncate` (ALWAYS); no public access; 0 rows; core counts unchanged. A hosted write that always aborts showed a decision stored with consumer, decision, version `activation-v1`, evidence period start and end, `decided_at`, the conditions array and the qualifying evidence. **Nothing was activated; the table is empty and the mechanism switch is OFF.**

## Step 3 — Trust three-state alignment (switch OFF)
*Decisions implemented as given:* T1 0.40 boundary; T2 no partial bands (one unmeasured input of ten → insufficient; no minimum count invented); T3 insufficient = no band, never the lowest band, with the criterion skipped (ranking: for the whole set) or the decision declared "not yet assessable"; T4 confidence factors 0.15/0.45/0.55/0.75/0.90 and all weights untouched (a test pins them to `trust.ts`); T5 formula untouched, audit score available only as `auditScoreNotForDecisions` / `trust_score_audit_only`, band withheld when failure-ratio evidence is missing.
*Alignment of decision snapshots (new this pass):* when the switch is ON, `decidePayoutOrderRecorded` reads the same stored Trust rows the live ranking reads (failing closed with an error if they cannot be read), records each member's three-state result, applies the same all-or-none skip, records `trust_criterion_skipped`, `trust_band_rank: null` and the score only as `trust_score_audit_only`, and stamps `trust_three_state: true` and the treatment version into the recorded inputs and `policy_versions`; the group-create eligibility capture records `trust_state`, `trust_score_used: null` and `trust_band: "none"` for insufficient evidence and reproduces the live refusal with its own reason code `TRUST_EVIDENCE_INSUFFICIENT`. **Historical integrity:** with the switch OFF nothing in a snapshot's inputs, key or policy versions changes; a snapshot input without the flag (every earlier snapshot) rebuilds with the legacy arithmetic even if the switch is ON today (tested byte-for-byte).
*Verification:* 200 random cohorts mixing measured, insufficient, missing and legacy rows — recorded order equals the live `rankPayoutOrder` order with the switch ON, and again with it OFF (0 mismatches; more than 20 cohorts exercised the skipped-criterion path); 300 random Trust rows — the reproduced eligibility decision equals the live `enforceRules` result in both modes; changing an insufficient member's stored score from 0.99 to 0.01 changes neither order nor criteria. Consumers that read a Trust band: group creation, early payout, Paid Early Access, three ranking sites, peer-trust input, and now the two snapshot paths. Not wired by design: Group Health member composition and the fraud reputation field (class D; the fraud field drives no decision).
*Before / after (same data, printed by the test):* ranking of four tied members — before `u2 (0.95 with the failure ratio unmeasured), u3 (0.50), u1 (0.30), u4 (no Trust row)`, after `u1, u4, u3, u2` (the Trust criterion is skipped for the whole set; the order falls to the reproducible seeded draw). Group creation — measured 0.55: allowed → allowed; measured 0.30: refused → refused; 0.90 with failure ratio unmeasured: **allowed → refused (not yet assessable)**; 0.90 legacy row without recorded input states: **allowed → refused**; no Trust row: refused → refused.

## Step 4 — Financial Identity dual-run: retention decision required (migration NOT applied)
*What the facts are.* A stored run is a person's derived financial assessment: values, bands, model versions, evidence references and the legacy composite — measured at **3.1 KB of JSON per run** with four assessments (about 3.5 KB with its indexes). The table as written is append-only for every role: no deletion, no redaction. The founder register already records **D-S2-06: indefinite retention is NOT approved** for decision snapshots, with the questions "how long may pseudonymous records be kept" and "whether an erased account's id may remain" open for legal/privacy review; the dual-run table raises exactly the same questions. Today's account deletion bans sign-in and scrubs profile personal data; the ledger and the other append-only histories keep user ids (CLAUDE.md §14: financial history is not deleted). I make **no legal or regulatory determination**: whether data-protection erasure rights reach this derived data, or whether financial-record retention duties outweigh them, is for counsel and the founder.
*Storage growth at 10,000 people* (3.5 KB per stored run, as measured):
| Recording pattern | Runs per person per year | Added per year |
|---|---|---|
| every recomputation (the computed-at time is part of the evidence hash, so daily recomputation = a new row) | 365 | **about 12.8 GB** |
| weekly | 52 | about 1.8 GB |
| only when the comparison changes (assume 12 a year) | 12 | about 0.42 GB |
| only when it changes (assume 4 a year) | 4 | about 0.14 GB |
(The 12 and 4 are illustrative assumptions, not measurements.) Storing the difference *codes* instead of their explanatory sentences would cut a run from about 3.1 KB to about 2 KB.
*Technically viable options and what each costs:*
| Option | What it is | Erasure | Audit integrity | Cost / dependency |
|---|---|---|---|---|
| A. Do not persist | keep computing on read (today) | not applicable | no comparison history | none |
| B. Persist forever, append-only (as written) | the prepared migration | **impossible** for these rows | full | contradicts D-S2-06 unless legal review approves; growth as above |
| C. Fixed retention window, drop old partitions | monthly partitions; whole partitions dropped after N months | deletion by age only, not per person | history older than N is gone | a partitioning migration; N is a decision; the drop is a privileged procedure that bypasses the row triggers by design |
| D. Pseudonymous subject key | rows keyed by an HMAC of the person, key held in a separate mutable table; erasure = destroy that person's key | rows stay but become unlinkable to the person | structure, counts, hashes and versions survive; per-person history stops being reproducible | key custody design and a new mutable table; whether unlinked-but-retained data counts as erased is a legal question |
| E. Minimal content | store only codes, hashes, versions and counts — no values or bands | far lower sensitivity | cannot show what each part said, only that and why they differed | smaller rows; weaker audit |
| F. Change-only persistence | write a run only when the set of differences or the assessed/unknown set changes (timestamps excluded from the dedupe key) | orthogonal | full for what changed | reduces growth 10–30×; compatible with A–E |
*Recommendation (engineering, not legal):* settle D-S2-06 once for the whole class of derived per-person append-only data (decision snapshots, dual-run runs, and any future one); until then keep the dual-run migration unapplied. If a retention rule is approved, the lowest-risk combination to prepare is F with either C or D.
***The exact decision required from the founder (with counsel):*** (1) May derived per-person assessment history be retained **indefinitely, for a stated period (state it), or not at all**? (2) On an account-erasure request must these rows be **deleted, unlinked from the person, or may they remain as pseudonymous audit records** (as the ledger does)? (3) Who may read them (extends D-S2-07's `view_decisions` direction)? (4) Does the same answer apply to decision snapshots (D-S2-06)? *Not applied. A separate explicit approval is required, with the exact SQL and rollback.*

## Step 5 — correction notifications (prepared, not adopted)
*Prepared and validated, nothing activated:* `backend/proposals/attribution-correction-notification/registry-template-mapping.patch` (10 added lines; applies cleanly with `git apply`; adds canonical event **GS-51** "Finding about your payment withdrawn or corrected" to the registry — count 149 → 150 with its guard updated — one template, one event type `attribution_finding_overturned`, one mapping case) and `attributionCorrectionNotice.proposed.ts.txt` (the emitter, a `.txt` so it is not compiled). The four frozen source files are untouched (a test asserts none mentions the event today and the registry still reads 149). *Design:* recipient = the member the finding was about (never anyone else); trigger = after a successful, non-replayed correction; identifies the affected obligation as **group name + cycle number**; explains the outcome with one of **five fixed sentences** (withdrawn; replaced because of the payment provider; because of CHiUBA's side; because of planned maintenance; or one neutral sentence for every internal cause such as an account restriction or administrative action, so nothing about security is revealed); says the original record is kept and dated; carries only the correction id, group name, cycle number and the sentence — no reason text, evidence, cause name, staff identity or other person; emits **no** behavioural signal; idempotent per correction id; sends nothing if the obligation cannot be identified; off unless `ENABLE_CORRECTION_NOTIFICATIONS` is exactly `true`; deliberately passes no `transactionId` because `emitEvent` de-duplicates per transaction and would swallow the notice behind the original failure event.
*Draft wording (NOT compliance-reviewed, not approved):* "We took another look at the missed payment recorded for {group_name} (cycle {cycle_number}). {outcome_line} Your original record is kept, with today's date beside this update." with the five sentences in the proposal file. *Required frozen-registry change:* the patch above, approved by the founder. *Compliance dependency (not invented):* whether and how a member must be told of a negative finding and its overturn, the content of the reasons, any dispute wording and retention of the notice are the FD-06 items that need compliance review; this proposal asserts none. *Test:* 10 tests (frozen files untouched; patch only adds; template variables equal mapping variables; no internal-security, scoring, staff or legal term in any sentence; payload keys exactly four; no signal; replay/idempotency/obligation-unidentified guards).

## Step 6 — roles and evidence controls (verified live on Chiuba-dev, read-only)
No non-test role holds `record_failure_cause`, `confirm_failure_attribution`, `resolve_attribution_conflict` or `correct_failure_attribution`; no test role holds one either; the wildcard roles (`Superadmin` 9 active holders, `dev_edition_super_admin` 1, and a test wildcard role with none) hold none and cannot satisfy any of the four (HTTP-verified through the real middleware: wildcard and unassigned roles are refused for record, confirm, resolve and correct; each key admits only its own action; the recorder or confirmer of a finding cannot withdraw or correct it; the recorder cannot confirm even holding both keys). `risk_officer`: 9 holders, all active, all `ZZ_TEST` names, **no confirm key**. *Responsibility map:* record → Operations Officer (no suitable role: **unassigned**); confirm → Risk Officer (role exists; key withheld until real Risk Officers are appointed); resolve → independent Senior Compliance/Risk Reviewer (**unassigned**); correct → independent Senior Compliance Reviewer (**unassigned**). **Result: nobody can currently record, confirm, resolve or correct an attribution on Chiuba-dev — the intended fail-closed state.**
*The nine test accounts — dependencies checked, nothing deactivated:* none has authored an attribution row; three have audit history from 2026-08-05 (3, 2 and 2 admin actions); the other six have none. **A hygiene finding to decide on:** the `risk_officer` role still carries `reverse_transactions`, `manage_system`, `resolve_fraud`, `manage_risk_policies`, `manage_aml_cases`, `manage_risk_flags` and `freeze_user`, so nine active test accounts hold those powers on a shared development database. Proposed (not done): deactivate them (`admin_users.is_active = false`, reversible) after confirming that no verification script still logs in as them; the repository's `verify_*` scripts reference the role by name, so that check is needed first.

## Step 7 — evidence-gated activation (mechanism built in the previous pass; this pass: table applied, journey proof, conditions and evidence needs)
**Conditions per consumer (all must hold; the only number is the existing evidence floor of 3 decided obligations):**
| Consumer | Unit of evidence | Needs |
|---|---|---|
| Removal | active members of active groups | integrity; ≥ 1 such member with ≥ 3 decided **dated** obligations; no unexplained counter drift for members with dated evidence; a recorder and a **different** confirmer holding the explicit keys |
| Promotion | active members of active groups | the same four |
| Early payout | active members of active groups | the same four |
| Ranking | active members of active groups | the same four |
| Group Behaviour | any membership | the same four, judged on any membership |
| Group Health | a group's aggregate | ≥ 1 group with ≥ 3 decided dated obligations across its members (drift judged on those groups' members); the other three as above |
*Journey proof (5 tests):* a customer registering, and 500 more registering, makes nothing ready; 1 and 2 completed cycles make nothing ready; 3 dated cycles without appointed roles (or with one person holding both keys) makes nothing ready; 3 dated cycles with a recorder and a different confirmer make exactly the consumers whose unit holds the evidence ready, each on its own evidence; a group that becomes inactive drops the active-member consumers while behaviour and health stay ready.
**What real customer evidence is still needed.** On Chiuba-dev today: 0 dated obligation events, 10,879 baseline snapshots. For any consumer to become ready, real use must produce: (a) a real group with at least one member who has **three decided obligations that arose from live activity** — three completed cycles, each past its three-day grace period (for a weekly group, roughly three weeks plus grace; monthly, about three months) — for Group Health, three decided dated obligations summed across a group's members is enough (so three members completing one cycle also qualifies); (b) the legacy counters and the dated log agreeing for those members (normally true for real members, because the same trigger writes both; it is checked, not assumed); (c) two **real, different** people appointed as recorder and confirmer. A dated *miss* is not required for readiness (the absence of misses is not a reason to withhold intelligence), but an adverse decision fires only when a dated, certain, unrecovered personal default exists. Registration counts are never evidence, the proposed 3–5 and 3–10 customer milestones are planning hypotheses and appear nowhere in the code, and activating each consumer still requires its readiness to hold at evaluation time and the mechanism switch to be enabled deliberately.
**Switch states: all six consumer switches OFF; `INTELLIGENCE_AUTO_ACTIVATION` OFF; `TRUST_THREE_STATE_ENFORCEMENT` OFF; `ENABLE_CORRECTION_NOTIFICATIONS` does not exist yet.**

## Step 8 — Part IX and Section 13 blockers, and the final assessment
| Blocker | Now |
|---|---|
| Compare-and-set (Section 13 item 2) | **closed** — applied to Chiuba-dev |
| Roles (item 1) | fail-closed; **3 responsibilities unassigned; needs appointments** |
| Dual-run (item 3) | decision options prepared; **needs the D-S2-06-class decision** |
| Dated evidence (item 4) | **needs real customers**; the activation mechanism is the way it will be recognised |
| Trust T1–T5 (item 5) | implemented and snapshot-aligned; **switch is OFF; the founder switches it on** |
| Not verified (item 6) | PostgreSQL integration/performance **done**; risk-flag/freeze linkage **done**; member notification **prepared, needs founder + compliance**; regulatory content not invented |
| Class D/E, VFD (item 7) | unchanged — see below |
**Class D/E:** nothing closed. Class D (M-F10, M-F11/B12, M-F13, M-G04, M-G08, M-G09, M-H02, M-H04, M-H08, M-L01, M-L04, M-L05, M-L06) needs definitions and policy decisions (owner: founder); M-L01/M-L05/M-L06 are built behind OFF switches and activate only through readiness plus individual approval. Class E (M-I02–M-I06) needs identity schema and customer-facing decisions with compliance. **VFD:** M-A16 and M-I11 need VFD's answers (what the inbound webhook carries; whether a NIN-only verification is accepted); none was invented. **Stage 1 blockers D-S1-01 (hosted backup/PITR and a successful restoration), D-S1-02 (provider-backed transaction protection incl. the first-debit request) and D-S1-08 (outstanding VFD requirements and sandbox verification) are OPEN and were not touched.**

## Final regression and comparison with the previous baseline
| Suite | Previous baseline | This pass | Why it changed |
|---|---|---|---|
| TypeScript | clean | **clean** | — |
| Isolated tests | 138 files, 2,281 passed | **140 files, 2,307 passed, 0 failed** (+ the 6 pre-existing expected-fail markers) | +2 files and +26 tests: snapshot/Trust alignment (11), correction-notification proposal (10), first-customer journey in the activation file (5) |
| PostgreSQL engine suites | 51 passed | **51 passed** (4 files) | no new engine-level tests were needed: the compare-and-set and activation-log tables were already covered by the local-engine suites, which were re-run against the files now on Chiuba-dev |
| Mutation checks | 23 caught | **33 caught** | +10 new (snapshot ranking and eligibility alignment, Trust-read failure, legacy-flag stamping, three for the notification proposal); the 23 earlier ones re-run and all caught |
Failures and fixes this pass, stated plainly: (1) the first mutation run reported a baseline of "2 failed" — two guard tests (decision-consumers' importer list and the audit-score importer list) needed the snapshot module added to their allowed lists, which is the intended consequence of Step 3; fixed, baseline 381/381. (2) I stopped that run mid-way and found a mutation (S6) left in the source because `pkill` was unavailable; I restored it, verified the source by fingerprint, tsc and the full focused suite, and added an exit trap to the mutation scripts so an interruption cannot leave one again. (3) Mutation S6 (a failed Trust read inside the snapshot capture being swallowed) **survived** — a real test gap; I added a test that proves a failed read aborts the decision and records nothing (and that with the switch off the read is never made), and re-ran S6: caught. (4) Mutation A8 did not apply twice because of my sed patterns; applied directly with a verified edit and caught. No suite failure remains and no failure was left unexplained.

## Final answers
**Overall: Stage 3B is OPEN. Stage 4 is BLOCKED.** The acceptance criteria are *not* met, for these reasons and no others: (a) three of the four attribution responsibilities have no assigned role, so the attribution workflow cannot run on Chiuba-dev; (b) there is no dated customer evidence, so no consumer can be shown safe or activated, and evidence collection from the first real customer has not yet started; (c) the dual-run retention question (D-S2-06 class), member-notification approval and compliance wording, and the Trust switch-on are founder or compliance decisions; (d) Class D/E rows, VFD answers and Stage 1 blockers D-S1-01, D-S1-02, D-S1-08 are open; (e) the Trust three-state enforcement is implemented and snapshot-aligned but deliberately OFF, so its effect has not been observed in use.
**Reconciliation of the 142 matrix rows:** all 142 IDs present and unrenumbered; dispositions unchanged; totals — CLOSED evidence-backed 80; CLOSED for Stage 3 scope 10; DEFERRED existing decision 16; DEFERRED definition recorded 5; DEFERRED exact evidence needed 9; OPEN DECISION frozen policy 15; ESCALATED class E 5; BLOCKED provider 2 = **142**. No row moved because every new capability is either switched OFF, applied but inert, or awaiting a decision.
**Exact remaining conditions preventing Stage 4:**
1. Appoint real people to the Operations Officer, Risk Officer, independent Senior Compliance/Risk Reviewer and independent Senior Compliance Reviewer roles (and decide on the nine `ZZ_TEST` accounts, which still hold other powerful permissions).
2. Decide the derived-data retention and erasure rule (D-S2-06 class) so `20261104110000` can be approved or amended; apply it only with separate explicit approval.
3. Approve (or refuse) the frozen-registry change for GS-51, and obtain compliance review of the notification wording.
4. Decide when to switch on `TRUST_THREE_STATE_ENFORCEMENT` (snapshots are now aligned).
5. Real customers producing dated evidence — a group with a member who has three decided obligations that arose from live activity past their grace periods — then deliberately enabling `INTELLIGENCE_AUTO_ACTIVATION` and individually approving each consumer.
6. Class D/E decisions; VFD's answers (M-A16, M-I11); Stage 1 blockers D-S1-01 (hosted backup/PITR and restoration), D-S1-02 (provider-backed transaction protection) and D-S1-08 (outstanding VFD requirements and sandbox verification).

---

# Part XI — Stage 3B operational closure: the six remaining areas and three sensitive areas (2026-11-05, sixth pass)

*Outcome first: **Stage 3B remains OPEN and Stage 4 remains BLOCKED.** This pass added no shared-environment write: Chiuba-dev saw only read-only queries (permission census, Trust readiness counts, snapshot-table counts). No migration was applied; the dual-run migration was not applied; no permission was granted or removed; no switch was changed (all six consumer switches, `INTELLIGENCE_AUTO_ACTIVATION`, `TRUST_THREE_STATE_ENFORCEMENT` and the unadopted `ENABLE_CORRECTION_NOTIFICATIONS` are OFF/absent); `VFD_MOCK_MODE=true`; nothing committed, pushed or deployed; no notification sent. Baseline figures from earlier passes (2,307 isolated tests, 51 PostgreSQL tests, 33 mutation checks) were treated as history and every suite below was re-run. Local PostgreSQL started only after measuring 1,310 MB free.*

## What was verified in the repository first
Branch `expo-sdk-57-upgrade` at `2fa05a4` with the existing uncommitted work preserved. The 142-row matrix, the earlier parts and the registers are intact. The three migrations on Chiuba-dev (`…100000` corrections, `…120000` compare-and-set, `…130000` activation log) are present in the tracked folder; the dual-run migration `…110000` is present and unapplied.

## Area 1 — attribution operations and the nine `ZZ_TEST` accounts
**Staff-to-responsibility mapping (live, read-only).** No role on Chiuba-dev holds `record_failure_cause`, `confirm_failure_attribution`, `resolve_attribution_conflict` or `correct_failure_attribution`; wildcard roles hold none and cannot satisfy any (HTTP-verified earlier through the real middleware). Of 59 active admin accounts, **57 are recognisably test accounts** (`.test` e-mail domain and/or `ZZ_TEST` name) and **2 are not**: the developer-edition super-admin and one `Superadmin`. **No person is appointed to any of the four responsibilities; therefore none of them can be exercised on Chiuba-dev.** Missing appointments (needed from the founder, with named people, not invented here): Operations Officer (record); Risk Officer (confirm — role `risk_officer` exists, key withheld); independent Senior Compliance/Risk Reviewer (resolve); independent Senior Compliance Reviewer (correct). Independence the code and database already enforce per finding: recorder ≠ confirmer (application and database); recorder/confirmer cannot resolve to member (application and database); recorder/confirmer cannot withdraw or correct (application). **Not enforced anywhere: one person holding both the resolve and correct keys** — appointment rule to adopt when the roles are created.
**Dependency analysis of the nine `risk_officer` accounts.** They were created by `verify_suspense_deletion_recovery_reversal.ts` and `verify_chiuba_operating_mfb_mirror.ts`, which insert a NEW admin per run under the shared `risk_officer` role and never remove it (names `ZZ_TEST_OP_VERIFY` / `ZZ_TEST_SUSP_VERIFY`). No script, test, workflow or document refers to any specific account (a test scans for hard-coded admin ids). Three accounts have audit history from 2026-08-05 (3, 2 and 2 actions); none authored an attribution row. **What the scripts DO depend on is the role:** both scripts throw if `risk_officer` lacks `reverse_transactions`; `verify_layer20`, `verify_maintenance_mode` and `verify_operational_intelligence` read its `manage_system`. So **stripping powers from the role `risk_officer` would break verification and was not done**; the powers are the seeded definition of that function and a real Risk Officer will legitimately hold them.
**Least-privilege plan (prepared, NOT executed):** (1) deactivate the leftover test accounts (`admin_users.is_active=false`, reversible; audit rows remain) — `backend/scripts/stage3b_leftover_test_admin_deactivation_PLAN.sql` (read-only preview + a commented, reversible action, excluding the developer-edition role); scope on Chiuba-dev: the nine, 24 `support_admin` test accounts, 8 test `Superadmin` accounts (**wildcard — the most powerful**), and the throw-away `l17_*`/`p0_*` role accounts; (2) stop the accumulation: **fixed in this pass** — the two scripts that created the nine now delete the admin rows they insert (`createdAdminUserIds` / `removeCreatedAdmins`, on success and on crash), matching the five scripts that already did; six support-role scripts still leave theirs (listed in a test so the fix can be completed the same way). **Why not executed:** no written test-account management rule exists in the repository, and deactivating shared-environment admin accounts is an operational/security decision; the plan states the exact dependency (none on any specific account). Nothing about these accounts substitutes for real personnel.

## Area 2 / sensitive area 1 — Financial Identity dual-run: retention and privacy design (migration NOT applied)
**Personal and sensitive fields in a stored run** (`financial_identity_dual_runs`): `user_id` (pseudonymous in isolation, personal data in Chiuba's hands); `observation.assessments[]` — for each assessed part its **value and band** (Trust, capacity, group behaviour, group-obligation conduct), model version, confidence, window, computed-at, evidence reference (an id of a source row); `legacy` — the legacy composite **value and class**; `information` — counts of verified, user-provided and observed facts (counts only); `differences` — fixed explanatory sentences; `inputs_hash`/`run_key` — derived, linkable hashes; timestamps and `previous_run_id`. **Not stored** (and tested not to be): names, phone numbers, BVN/NIN or their hashes, documents, provider references. The sensitive core is a person's **financial-standing profile over time**.
**Equivalent fields in decision snapshots** (tables exist on Chiuba-dev, 0 rows): `subject_user_id`, `group_id`, `outcome_detail` (the payout order of a whole group by user id), `inputs` (every member's Trust score, counters and behaviour score), `evidence_refs` (user ids), generated `explanation` text, and the candidates table (per-person inputs, criteria, rank). **One snapshot of a decision about one person contains other people's scores** — relevant to access and to erasure requests.
**Readers and exposure paths.** Dual-run: none persisted today (nothing calls the writer); the live comparison appears in the admin intelligence view, which, like the other admin GET routes, is readable by any active admin. Snapshots: the only reader is `GET /admin/decisions/:id`, switched OFF (404) and gated by `view_decisions`, held by no role. Beyond application readers: the backend's database role; anyone with database console access; **backups and point-in-time copies (none are established yet — D-S1-01)**, which will hold erased data until they expire; logs (a redaction layer exists); any future export.
**Append-only history and erasure — the technical facts.** Both tables are protected by ALWAYS-mode triggers that refuse UPDATE, DELETE and TRUNCATE for every role, including the owner; there is therefore **no way to delete, redact or unlink a row without deliberately defeating that protection**. Account deletion today bans sign-in and scrubs profile personal data; the ledger and other append-only histories keep the user id (CLAUDE.md §14).
**What would happen on a request** (as the table is written): *erasure* — cannot be honoured on these rows; *correction* — a corrected assessment is a NEW run and the old run, with the old values, remains; *access* — the person's rows can be listed, but a decision snapshot also contains other members' scores.
**Alternatives and consequences** (no option is chosen; none is legally mandated by this document):
| Option | How it works | Erasure | Correction | Audit value | Technical cost |
|---|---|---|---|---|---|
| A. Do not persist | compute on read (today) | n/a | live value always current | none historical | none |
| B. Persist indefinitely (as written) | the prepared migration | **impossible** | old values remain | full | conflicts with the founder direction "no indefinite retention by default" |
| C. Defined retention, partitions dropped | monthly partitions; drop after the period | by age only | superseded after the period | bounded to the period | partitioning migration; the period is a decision; drop is a privileged, logged procedure |
| D. Pseudonymous subject key | rows keyed by an HMAC of the person; the per-person key lives in a separate mutable table; erasure = destroy the key | rows survive but cannot be linked to the person | the person's rows stay linkable until erasure | structure/counts/hashes survive | key custody design; whether unlinked data is "erased" is a legal question |
| E. Minimal content | store codes, hashes, versions and counts only — no values or bands | far lower sensitivity | no old values to correct | weak: cannot show what each part said | smaller rows |
| F. Change-only recording | write a run only when the set of differences or of assessed/unknown parts changes | orthogonal | orthogonal | full for what changed | cuts growth 10–30× (measured row 3.1 KB; 12.8 GB/yr at 10,000 people if every daily recomputation is stored; about 0.4 GB/yr at 12 changes a year) |
| G. Narrow erasure procedure | a security-definer function that, under a session flag, may unlink one person's rows and writes an append-only erasure tombstone (who, when, which request, how many rows); the triggers otherwise stay absolute | unlinks (or nulls) on request, auditable | as D | retains structure, loses identity | a trigger amendment and a new tombstone table — a controlled, reviewed exception to immutability |
**A technically coherent package to put before counsel:** F + D (or F + G), a stated retention period applied to the whole class of derived per-person history (dual-run and snapshots, **one rule**), reader restricted to a named permission (as `view_decisions`), no reader other than that permission, the explanation of any third-party scores redacted in the person's copy, and a backup-retention statement. **Do not apply `20261104110000` until this is decided.**
**Exact decisions required (for the founder with Nigerian data-protection counsel):** (1) the retention period for derived per-person assessment history and for decision snapshots (a number, or "none"); (2) on an erasure request: deleted, unlinked/pseudonymised, or retained as pseudonymous audit records — and if retained, on what stated purpose; (3) the rectification route; (4) who may read these records and under which permission; (5) how a person's access request treats other members' scores inside a snapshot; (6) whether the lawful basis and notice for this kind of derived profiling exist; (7) backup and point-in-time-copy retention. **Matters for counsel** (I make no legal determination and invent no retention period): applicability and requirements of the Nigeria Data Protection Act 2023 and its regulations to profiling and automated decisions; interaction between erasure rights and financial-record retention duties (including any CBN requirement on record keeping); whether pseudonymised data remains personal data; cross-border storage (where the database is hosted); need for a data-protection impact assessment; registration and breach-notification duties.

## Area 3 / sensitive area 3 — correction integrity and the GS-51 notification
**Technical review (verified, not assumed).** Corrections are append-only and idempotent: a repeated or concurrent identical request is one row and the rest are replays (HTTP-verified, 5 concurrent requests → 1 row); the original finding and its signal stay byte-identical; an overturned finding stops contributing to the behavioural metrics (real metrics function: three signals → two, failure ratio 0, signals table never written) for transaction, risk-flag and account-freeze findings; no correction creates a positive signal; administrative outcomes (AML cleared, fraud flag resolved, dispute resolved, chargeback denied) create no behaviour either way. **New this pass — notification behaviour tested by compiling the proposal:** off by default; a replayed request sends nothing; an existing notice for the same correction id is not repeated (no duplicate for one correction); nothing is sent when the member or obligation cannot be identified; **a notification failure never throws out of `safeNotifyCorrection` and the module has no write path to findings or corrections, so it cannot reverse or corrupt them**; the payload has exactly four fields and the event id carries no staff identity or internal cause to the member's template.
**Review of the five proposed sentences (for compliance, not decided here).** (1) *Withdrawn* — "no longer counts against you": clear; compliance to confirm "counts against you" is acceptable. (2) *Provider* and (3) *CHiUBA's side* and (4) *maintenance*: each names a cause and the second is an **admission of fault by the company**, the first a statement about a third party; whether Chiuba may state a cause to a member at all is a compliance/legal choice. (5) *Neutral* — fine in tone but vague ("a processing matter on our side"). **A second wording set is therefore prepared as an alternative** (not selected): two sentences that make **no statement about who or what caused the problem** — "withdrawn" and "replaced. It was not caused by how you pay, and it no longer counts against you." — which also removes every route by which an internal cause (account restriction, administrative action, AML/fraud-related) could be inferred. Both sets are tested free of internal, scoring, staff and legal terms. **Final wording for review:** the template "We took another look at the missed payment recorded for {group_name} (cycle {cycle_number}). {outcome_line} Your original record is kept, with today's date beside this update." with either outcome set. **The registry change** (event GS-51, 149 → 150) is a ready, tested patch (`backend/proposals/attribution-correction-notification/registry-template-mapping.patch`); the registry is **not** updated, because the wording and the registry change are unapproved. No customer notification was sent.

## Area 4 / Trust enforcement — verification and readiness report (switch OFF)
**Verified:** T1 (0.40), T2 (no partial band; a test shows one unmeasured input of ten withholds it), T3 (insufficient = no band, never the lowest; ranking skips the criterion for the whole set), T4 (confidence factors and weights pinned to `trust.ts`), T5 (missing failure ratio withholds the band; the numeric score is available only under an audit-named field). **No audit-only score reaches a decision consumer** — a source test lists the only modules that read it (`rules.ts` after a measured state, `decisionSnapshots.ts` as a recorded audit field) and the ranking tests show that changing an insufficient member's stored score from 0.99 to 0.01 changes neither the order nor the criteria. Snapshot alignment is exercised over 200 random groups and 300 random Trust rows in both switch states (0 mismatches).
**Readiness finding (new, from a read-only query):** **all 3,033 Trust rows on Chiuba-dev (41 of them non-test) have no recorded input states; none has an evidence block; the newest computation is dated 2026-10-09**, before the Stage 3 evidence work. This is not a reading error (the stored path matches what `trust.ts` writes); the rows predate the feature. **Consequence if the switch were turned on today: every person would be "insufficient" — no band for anyone; group creation would be refused for everyone, early payout for everyone, and payout ranking would skip its Trust criterion.** **Readiness gate (documented, scripted):** `backend/scripts/stage3b_trust_three_state_readiness.sql` (read-only counts) must show the "no input states recorded" share near zero **after Trust has been recomputed with current code in that environment** (`runTrustPipeline`, a shared-environment write needing its own authorisation); then review the measured/insufficient split, then the founder switches it on. Also required before enabling: the regression suites below, and the decision-snapshot alignment (done). **The switch stays OFF.**

## Area 5 — customer evidence and automatic activation: verified against the founder's conditions
| Condition | Evidence it holds |
|---|---|
| No registration-count shortcut | a test scans the module for any member/customer/holder threshold above the single two-person rule; journey tests: 1 and 500 registrations make nothing ready |
| No timer | a test scans for `setInterval`/`setTimeout`/cron/schedule; the scheduler does not reference the module; the only trigger is an event hook after missed-contribution detection (tracked background helper) and the operator route |
| Separate readiness per consumer | six evaluations with their own unit and scope; tests show a removed member or inactive group drops the active-member consumers while behaviour and health stay ready |
| Dated, attributable, reliable evidence | **tightened this pass:** an obligation counts only if it is decided, not from a baseline snapshot, **and carries no uncertainty flag** (validation problem, unknown time, in-flight payment); every log row is attributable (member, user, group and obligation ids are NOT NULL) |
| Three-decided-obligation floor | `MIN_ASSESSABLE_OBLIGATIONS` (3), applied to reliable dated obligations only |
| Attribution roles available and independent | a recorder AND a different confirmer holding the explicit keys, wildcards excluded — **currently none exist on Chiuba-dev, so nothing can qualify** |
| Failed reads / incomplete evidence fail closed | every unreadable source makes every consumer not ready; an oversize log is refused; an active consumer is deactivated on the next evaluation; any read error while consulting the state means "off" |
| Every decision logged | each transition is appended to `intelligence_activation_log` (on Chiuba-dev, empty) with reason, every condition, qualifying evidence, evidence period, version and time; compare-and-set in the database |
| Readiness observable to an operator | **new this pass:** `GET /admin/intelligence/readiness` (any active admin; read-only; counts only — no person, group or admin id appears; shows each consumer's four conditions with explanations, the last recorded decision and the manual switch state) and `POST /admin/intelligence/readiness/evaluate` (`manage_system`; report-only while the mechanism is off; audited). HTTP-verified through the real middleware on the local engine |
**A gap to state plainly:** the founder asked that readiness *evaluations* be recorded in the activation log. The log (applied) records every **transition** — activation and deactivation — but its `decision` column allows only those two values, so a "not ready, unchanged" evaluation is returned to the operator and audited by the route but **not stored in the log**. Recording every evaluation would need the `decision` CHECK widened (e.g. add `'evaluated'`) — a schema change on a table that is now live, therefore a **separate migration needing your approval**; not prepared as a file in the migrations folder. **What real customer evidence is still needed:** unchanged from Part X (a group with a member holding three reliable, decided, dated obligations past their grace period; two different appointed people holding the record and confirm keys; counters agreeing with the log). Chiuba-dev holds 0 dated obligations and 10,879 baseline snapshots.

## Area 6 — external and policy dependencies (no item closed)
Class D (M-F10, M-F11/B12, M-F13, M-G04, M-G08, M-G09, M-H02, M-H04, M-H08, M-L01, M-L04, M-L05, M-L06) and Class E (M-I02–M-I06): founder / compliance decisions, unchanged. **VFD:** M-A16 (what the inbound webhook carries) and M-I11 (whether a NIN-only verification is accepted) need VFD's answers; none was supplied or invented. **Stage 1:** D-S1-01 (hosted managed backup/PITR and a successful restoration), D-S1-02 (provider-backed transaction protection incl. the delayed first-debit request) and D-S1-08 (outstanding VFD requirements and sandbox verification) are OPEN and untouched. **Hosted backup/PITR evidence:** none exists (register D-S1-01); this is the recovery point caveat for every shared-environment change — the migrations applied so far were additive over empty tables with rehearsed rollbacks, not backed by a restorable backup. Identity (class E) and the regulatory items above remain dependencies.

## Tests, mutation checks and environment (this pass)
| Suite | Earlier reported (history, not proof) | This pass (re-run) | Environment |
|---|---|---|---|
| TypeScript | clean | **clean** | local |
| Isolated tests | 2,307 passed | **142 files, 2,323 passed, 0 failed** (+ the 6 pre-existing expected-fail markers); 1,385 s | in-memory fakes; no network |
| PostgreSQL engine suites | 51 passed | **4 files, 55 passed** (+4 HTTP tests for the readiness routes) | real local PostgreSQL 54350 (disposable `s3_verify`); real auth/admin/role middleware and router, only JWT verification substituted; started at 1,310 MB free, stopped afterwards |
| Mutation checks (this pass) | 33 caught | **14 caught**: 6 new (unreliable evidence counted; drift report names people; readiness POST open to any admin; notification failure propagates; duplicate-notice guard removed; alternative wording blames a party) + the 8 activation mutations re-run against the changed module (clean baseline 398/398 before and after each set) | focused suites: all `stage3b-*`, decision-consumers, legacy-conflicts, failure-attribution |
Count changes explained: files 140 -> 142 and tests +16 = notification behaviour 7 + test-account dependency analysis 5 + activation 4 (reliable-evidence floor 3, counts-only report 1); PostgreSQL +4 = the readiness-route tests. **Failures met and fixed along the way (all test-side or my own new code, none left):** (1) a regex in my new dependency test matched unrelated fee-rule updates and wrongly implied that the support-role scripts had cleanup; narrowed, and the test now states exactly which scripts do and do not clean up; (2) the notification leak assertion looked at the event envelope (internal actor metadata) rather than the member-visible payload; (3) **a real defect in my new readiness route: its audit row used a text label as `target_entity_id`, a uuid column, so the audit insert failed silently** — found by the real-engine test, fixed (no entity id), and the audit row is now asserted; (4) the readiness report named members and groups inside the drift explanation — fixed to counts only, with a test; the route also no longer returns the internal idempotency key; (5) the guard test listing importers of the gateway needed the new route added. Two runs of the mutation script on the first attempt showed an offset baseline because of (5); fixed and re-run.

## Status summary
**Six closure areas:** 1 roles/test accounts — verified, plan prepared, appointments and authorisation needed; 2 data retention — design prepared, counsel decisions listed, migration NOT applied; 3 correction notifications — technically reviewed and tested, wording ready for compliance, registry NOT updated; 4 Trust enforcement — verified, readiness gate exposes that recomputation is needed first, switch OFF; 5 activation — verified against every condition, hardened and made observable, OFF; 6 external dependencies — reviewed, nothing closed.
**Three sensitive areas:** dual-run retention/privacy — not applied, awaiting the retention decision; nine `ZZ_TEST` accounts — nothing deactivated, powers on the role retained because scripts depend on them, accumulation fixed at source; correction integrity and notification — verified, nothing sent.

## Does Stage 3B meet its acceptance criteria? **No.**
Not met: (a) none of the four attribution responsibilities can be exercised on Chiuba-dev (no appointments); (b) there is no dated, reliable customer evidence, so no consumer can be shown safe or activated; (c) the Trust three-state treatment cannot be enabled until Trust is recomputed (all 3,033 rows predate the evidence block); (d) the retention/erasure decision, the compliance review of the notification wording and the registry change, and the schema decision for recording evaluations are founder/compliance/counsel decisions; (e) Class D/E, VFD answers (M-A16, M-I11), Stage 1 blockers D-S1-01, D-S1-02, D-S1-08 and hosted backup/PITR evidence are open. **Stage 4 cannot proceed.**
**Exact remaining decisions and actions:** appoint named people to the four responsibilities (and adopt "no one holds both resolve and correct"); authorise (or refuse) the test-account deactivation plan; decide the derived-data retention rule with counsel (seven questions in Part XI); compliance to choose between the two notification wordings, then approve the registry patch; authorise a Trust recompute on Chiuba-dev, re-run the readiness script, then decide the switch; decide whether to widen the activation log to store non-transition evaluations (separate migration); real customer activity producing reliable dated obligations; Class D/E, VFD and Stage 1.

---

## Part XII — Final Closure Task Board (opened 2026-11-05; the single board, updated in place)

Statuses: NOT STARTED / IN PROGRESS / BLOCKED / READY FOR REVIEW / COMPLETED / DEFERRED BY FOUNDER. A task is COMPLETED only with evidence. No task is COMPLETED yet.

| ID | Task | Status | Responsible | Depends on | Evidence required to complete | Decision needed |
|---|---|---|---|---|---|---|
| T1 | Trust recomputation of the 3,033 Chiuba-dev rows (existing `triggerTrust`, T1-T5 unchanged), old/new comparison, readiness re-run, enforcement stays OFF | **COMPLETED on Chiuba-dev (2026-11-05)**: fix + tests + corrected dry run + one-time apply + independent verification; enforcement stays OFF | Engineering | done | Evidence in "T1 final record" below | none for the recomputation; separate decision to enable enforcement (not before real measured evidence exists) |
| T2 | Attribution governance: four responsibilities mapped to explicit keys; independence tests | **BLOCKED** (appointments only; controls verified; 0 keys granted to anyone) | Founder appoints; Engineering verifies | Named people or a delegated governance process | Appointments recorded; keys granted to verified accounts only; end-to-end independence run on Chiuba-dev | Appointments (Part XIII T2) |
| T3 | ZZ_TEST / admin access review, account-by-account action list | **COMPLETED except 3 accounts left untouched on purpose**: 54 deactivated; the 3 role-less test accounts were investigated (Part XVI section 4) and the permission layer twice declined deactivation, so they remain active, harmless and documented | Engineering; founder | Permission process | Part XVI section 4 | Optional: you may run the one guarded statement yourself |
| T4 | Dual-run retention: field inventory, reader map, counsel decision paper | **BLOCKED** on counsel (paper written; migration `20261104110000` NOT applied) | Engineering drafts; counsel advises; founder owns | none to start | Counsel paper (Part XIII T4); retention decision recorded; only then apply | Retention policy (recommendation F + D) |
| T5 | GS-51 correction notification review | **BLOCKED** on compliance wording (technically verified; registry NOT changed, still 149) | Engineering; compliance picks wording | none to start | Compliance-selected wording; then the registry patch is presented | Wording, registry |
| T6 | Activation log completeness (record non-transition evaluations) | **COMPLETED on Chiuba-dev (2026-11-06)**: independent review, exact least privilege, 14 isolated + 8 local-engine tests (8 truly parallel sessions), applied, history recorded, verified live; writer stays OFF (`INTELLIGENCE_EVALUATION_LOG`) | Engineering | done | Part XVI section 2 | Switching the writer on is a separate, deliberate step |
| T7 | Class D/E items | **READY FOR REVIEW** (item-by-item table; nothing changed) | Engineering recommends; founder/compliance/legal decide | none | Table in Part XIII T7 | Per item |
| T8 | VFD dependencies M-A16, M-I11 | **BLOCKED** on the provider (exact missing answers listed; mock mode kept) | Engineering documents; VFD answers | VFD | Written VFD answers + sandbox evidence | VFD reply; D-S1-06 scope for the first-debit guard |
| T9 | Stage 1 blockers D-S1-01, D-S1-02, D-S1-08, backup/PITR/restoration/provider protection plan | **BLOCKED** on hosted evidence (verification plan written; fresh read-only check: no backups, PITR off) | Engineering plans; founder arranges hosted evidence | Hosted environment access | Restoration proof with an empty fingerprint diff | Subscription, custodians, D-S1-06 |
| T10 | Genuine customer evidence requirements and final readiness | **NOT STARTED** (requirements written; depends on real activity) | Engineering | Real customer activity | Per-consumer readiness record on real dated evidence | Activation approval (later) |

### T1 findings so far (read-only; nothing written)
* `triggerTrust` is the only writer of `trust_engine`; it reads Behaviour, Capacity and Group Behaviour but writes none of them, and does not call Group Behaviour/Health/Capital/Financial Identity.
* **All 3,033 rows lack recorded input states (newest 2026-10-09); 2,576 Emergency Fund debt rows exist.**
* **92 rows have Emergency Fund debts not yet counted in their Trust penalty counters.** A recompute would apply those permanent, never-reversed penalties as a side effect (an approved rule, but a real adverse change that must be seen before it is applied).
* A real `triggerTrust` run also emits `trust_band_changed`, `trust_score_declining` and `emergency_fund_eligible` events, which could create notifications; the harness captures these and never emits them.
* Recompute is not a pure evidence refresh: scores move under the existing velocity and drop caps from their previous value, so material changes are expected and will be reported by state, not as one number.

### T1 blocker
The prepared harness (`backend/scripts/stage3b_trust_recompute_chiuba_dev.ts`, dry-run by default, refuses anything but the developer project with `VFD_MOCK_MODE=true`, never writes except `trust_engine` on `--apply`, captures events) imports the repository's test-target guard, which refuses Chiuba-dev for fixture-creating scripts. This script creates no fixtures, but removing the guard import was blocked by the safety classifier and no bypass was attempted.

### T1 Phase 1 result — dry run, 2026-11-05 (nothing written; verified: newest Trust row still 2026-10-09, 0 Trust events, 0 notifications created)
* Guard: `assertScriptTarget.ts` and `testTargetGuard.ts` untouched; Chiuba-dev still denied for everything else. New `tests/guard/approved-script-exceptions.json` + `scriptException.ts` allow ONE script on ONE project (dry run approved, **apply refused until `applyApproved` is flipped**, proven by actually running `--apply`). 33 guard tests pass; typecheck clean.
* 3,033 rows computed, 0 errors. **By state after recompute: measured_favourable 0, measured_unfavourable 4, insufficient 3,029 (all because failure ratio is not measured).** Before: no recorded states for all 3,033.
* **Consequence:** after recompute and with enforcement ON, 3,029 of 3,033 dev users would correctly get no band. Dev data is mostly cold-start test activity (2,577 cold-start); this is evidence-honest, not a defect, but it means Chiuba-dev cannot demonstrate a favourable Trust decision.
* Emergency Fund (92 rows, separately): all 92 get a one-time permanent penalty of 0.05 (87 rows) or 0.10 (5 rows), avg 0.053; 33 drop by more than 0.02; no band changes; none lose early payout; all 92 are in the insufficient state.
* Other 2,941 rows: 71 rise and 253 fall by more than 0.02; max rise 0.10, max fall 0.78. **The large falls are explained, not unexpected:** the maturity ceiling (0.12 / 0.24 / 0.40 by account age) is applied after the per-run drop limit, so stale high scores (simulation-era) fall to the ceiling in one step (247 of the 253 are cold-start; 53 had old scores of 0.60 or more). 122 band changes: emerging->known 12, trusted->known 91, emerging->trusted 9, trusted->emerging 10.
* **Unexpected finding (needs your decision): 9 rows are cold-start/insufficient yet the unchanged legacy formula would give them band `trusted` and `early_payout = true` (score 0.40, the account-age ceiling). Their old stored rows were internally inconsistent (score 0.767 but band emerging).** This is the legacy formula reading missing failure evidence as favourable. With enforcement OFF, applying would stored-grant early payout eligibility to 9 users on thin evidence; with enforcement ON they would get no band. No other early-payout change.
* Events that a real run would have emitted (captured, not sent): 114 band-changed, 151 declining; none emitted.
* Audit-only values: the harness changes no reader; leakage guards are the earlier Stage 3B tests (unchanged, still passing).
* **Recommendation:** do not apply while enforcement is OFF. Either apply together with enabling enforcement in Chiuba-dev for a supervised check, or (safer) first have the apply path withhold `early_payout` for insufficient rows, which is a change to frozen Trust code and needs your explicit authorisation. Delay costs nothing but the readiness gate staying red.


---

## Part XIII — Tasks 3-9: execution record (2026-11-05, delegated-authority window)

### T2 — Attribution governance (status BLOCKED on appointments only)
* Re-checked read-only today: **0 roles on Chiuba-dev hold any of the four attribution keys** (`record_failure_cause`, `confirm_failure_attribution`, `resolve_attribution_conflict`, `correct_failure_attribution`); 0 attributions and 0 activation-log rows exist. The structure is the founder's (record = Operations Officer; confirm = Risk Officer; resolve and correct = independent senior compliance/risk reviewers). No real person is appointed, so **no key was granted to anyone** (granting to unverified staff is outside the delegated authority).
* Technical controls were verified in earlier passes and remain covered by the suites re-run in the final regression (explicit keys only, wildcards never satisfy, no self-confirm / self-resolve / self-correct, compare-and-set resolution, append-only corrections, unresolved findings never charged to members).
* **Exact blocker:** named appointees (or a delegated governance process). **Not a launch blocker for the money rails; it blocks activating any adverse obligation-based consumer.**

### T3 — Administrator access and `ZZ_TEST` accounts (status READY FOR REVIEW; one residual item)
* **Census (read-only, live):** 59 active admin accounts = 2 real-looking (one `Superadmin` created 2026-07-12 with 7 recorded actions; one `dev_edition_super_admin` created 2026-10-09) + **57 test accounts** (24 `support_admin`, 9 `Superadmin` wildcard (8 test), 9 `risk_officer` (all `ZZ_TEST`), 15 single-account `p0_bare_*` / `l17_bare_*` roles, and **3 role-less accounts** the earlier census could not see because it inner-joined roles). None of the 54 role-holding test accounts had acted in the last 7 days; 27 had never acted.
* **Dependencies checked:** no script, test or workflow hard-codes an admin id or reuses an existing admin (every verification script creates its own); the scripts depend on the *roles* (`risk_officer`: `reverse_transactions`, `manage_system`), which were **not** touched. One side effect was found: `opsAlerts.ts` and `verify_admin_alert_delivery.ts` address *every active admin*, so operational alerts were being addressed to 54 fake accounts.
* **Action taken (Chiuba-dev only, reversible, revocation not grant):** the **54 role-holding test accounts were set `is_active=false`**. Nothing was deleted; `admin_actions` history is intact; roles, permissions and the two real-looking accounts are unchanged. Backup of the exact rows: `~/chiuba-tools/backups/admin_users_test_accounts_before_deactivation_*.json` (54 rows). Restore = `update admin_users set is_active=true where id in (<ids in that file>)`. Verified afterwards: 0 active test-like accounts with a role, 2 active real-looking accounts, 0 wildcard test accounts.
* **Residual (not done):** the 3 role-less `.test` accounts (created 2026-07-19) are still active. The write was refused by the environment's permission layer and was **not retried or worked around**; they hold no role and therefore no permission, but they still pass the "any active admin" gate and receive alerts. Needs your go (or run the same guarded update).
* **Source of the accumulation (checked, not assumed):** six more verification scripts create an admin per run without cleaning up (`verify_idempotency_hardening`, `verify_layer17_support`, `verify_notification_inbox`, `verify_support_p0`, `verify_support_p1`, `verify_support_p2`); the two that produced the nine were fixed earlier. **All eight import the test-target guard, which refuses Chiuba-dev, so none of them can run against Chiuba-dev again and the accumulation cannot recur there.** The remaining six would still leave test admins in a *local* database; fixing them is hygiene, not a Chiuba-dev risk, and was left as a low-priority item.

### T4 — Dual-run retention and privacy: counsel decision paper (status BLOCKED on counsel; migration `20261104110000` NOT applied)
**The decision:** how long, and in what form, may Chiuba keep per-person *derived* assessment history (Financial Identity dual-run results, and the person-identifying parts of decision snapshots), given that the tables are append-only by design (that is what makes decisions auditable) and a person may ask for correction or erasure?
**Facts (verified):** the dual-run table is not applied and nothing writes to it today; decision snapshots exist (8 triggers verified live) but `ENABLE_DECISION_SNAPSHOTS` is OFF; both are protected by always-on triggers that refuse UPDATE, DELETE and TRUNCATE for every role, so an individual row cannot be erased without changing that protection. Personal data held: the subject's user id, the group id, other members' scores inside a group ranking, and the outcome of the decision. No statutory retention period is stated or invented here.
**Recommendation to put to counsel (combination F + D from Part XI):** (1) record a dual-run result only when it *changes* (not every run) so volume and exposure stay small; (2) hold the person identifier as a keyed pseudonym with the key kept apart, so that destroying the key for a person makes their history unlinkable while the audit shape survives (crypto-shredding), instead of deleting rows; (3) keep decision snapshots only for the period counsel confirms as the audit and dispute window, and define in advance what is retained after it (the decision fact without personal content). *Why:* it keeps the append-only integrity the product's trust story depends on, while giving a real answer to an erasure request. *Alternatives:* keep forever (simplest, hardest to defend); partition and drop by age (clean, but drops audit evidence for everyone at the same time); no persistence at all (safest for privacy, loses reproducibility of historical decisions, which Decision Snapshot exists to provide).
**Questions for Nigerian data-protection counsel:** (1) the retention period for derived per-person assessment history and decision records; (2) what "erasure" must mean for an append-only audit record (unlinking vs deletion); (3) rectification of an assessment that was correct when made; (4) who may read these records (staff roles, the person, regulators); (5) whether other members' scores inside a person's ranking snapshot are personal data of those members; (6) lawful basis and the notice customers must be given; (7) backup retention after an erasure.
**Consequence of delay:** none for launch while the dual run and snapshots stay OFF; the cost is that historical decisions cannot yet be reproduced from stored records, and that the person-level erasure design cannot be built until the policy exists.

### T5 — GS-51 correction notification (status BLOCKED on compliance wording; registry NOT changed, still 149 events)
Re-verified by the suites in the final regression: corrections are append-only and idempotent; an overturned finding stops contributing to the relevant negative measure while the original row stays; the proposal is off by default, one notice per correction, a failed notice cannot reverse a correction, and the payload carries four fields only (no AML or investigation content). Two wordings are ready (a fault-naming set and a no-cause alternative). **Compliance must choose; only then is the registry patch (`backend/proposals/attribution-correction-notification/registry-template-mapping.patch`, applies cleanly) presented for adoption.** No notification was sent; no frozen file was edited.

### T6 — Activation-log completeness (status READY FOR REVIEW; migration PROPOSED, NOT applied)
Delivered: `supabase/proposed/20261105100000_intelligence_activation_evaluations.sql` (+ `.down.sql`), a gated fail-soft writer (`recordEvaluation`, switch `INTELLIGENCE_EVALUATION_LOG`, default OFF) wired into `evaluateAll`, and 14 tests (`stage3b-activation-evaluations.isolated.test.ts`) on a real PostgreSQL engine and a scripted database. Design: **additive** (the audited transition log is not widened or touched); one row per consumer, result and UTC day (idempotent; about 2,200 rows and under 2 MB a year); counts and explanations only (the table **refuses any UUID**, so no person or group can be named); append-only for every role; service-role only; foreign key to the transition log; rollback is one `DROP TABLE`. Mutation checks: UUID guard, uniqueness, immutability trigger, switch gate and fail-soft handling each removed in turn, each caught (one equivalent mutant identified and replaced by a real one). **Decision needed from the founder: approve applying the file to Chiuba-dev (recommended yes, then switch the writer on there only).** Until then the system stays unobservable between transitions, which is safe (nothing can activate: all switches OFF).

### T7 — Class D / Class E (status READY FOR REVIEW; nothing invented)
| Item | Exact issue | Consequence | Recommended direction | Decider | Smallest evidence needed |
|---|---|---|---|---|---|
| M-F10 participation | counted nowhere; designed but dormant | participation beyond payment cannot affect Group Behaviour | keep out of scoring until a definition is approved; record as evidence only | founder | an approved definition and one month of real group data |
| M-F11 / M-B12 leadership effectiveness | roles held x0.10, groups created x0.15 (activity, not outcome) | a busy leader scores like an effective one | replace with outcome-based measure (cycles completed on time under the leader) when evidence exists | founder | completed cycles per leader from dated evidence |
| M-F13 individual vs group attribution | peers' Trust 5%, assigned position 10%, creator/leader 15% mix a person's score with their group's | a member can be rated for others' conduct | separate individual and collective measures (already available as separate read models) | founder | a comparison on real groups |
| M-G04 / M-G08 unknown members in Health | missing Trust reads as 0 = high risk; new groups default to neutral 0.5 | unknown is scored as known | explicit unknown state, counted not scored (same principle as the Trust decision) | founder | readiness check on real groups |
| M-G09 Health as a gate | early payout needs Health >= 60; activation is not gated | an unhealthy group can still activate | founder decides whether Health should gate activation | founder | none (policy) |
| M-H02 overlap | success ratio and 1-failure ratio are near complements; recency and decay duplicate | double counting inflates some behaviour | de-duplicate when the formula is next opened | founder (formula) | numerical comparison on real data |
| M-H04 recovery | recovery mode / cap / clean cycles are never set | a person can never be in "recovery" | decide whether to implement recovery at all | founder | none (policy) |
| M-H08 rate limits | +0.10 rise / -0.08 fall per computation | analysed in T1: for engine-produced scores the fall cap is never bypassed; only seeded fixture rows exceeded it | document as intended; time-bound later | founder | already gathered (T1) |
| M-L01 / L04 / L05 / L06 early payout, succession, ranking, promotion | still read permanent counters, not obligation evidence | an old miss can outweigh a recovered one | switch each to the evidence resolver one at a time (the six switches), only after readiness | founder per consumer | per-consumer readiness (T10) |
| M-I02 liveness | the selfie-to-ID match result is discarded | cannot show how strong the check was | retain the match result as evidence | compliance + engineering | a schema addition for the match result |
| M-I03 / M-I04 verified fields, correction history | name and date of birth stay editable; no correction history | a verified fact can change silently | lock originals; append-only correction history | founder + compliance (customer-facing) | design approval |
| M-I05 / M-I06 hashing and uniqueness | BVN/NIN hashed with unsalted SHA-256; no uniqueness enforced | hashes are guessable offline; duplicate identities possible | keyed hash for new records (existing cannot be re-keyed) and a uniqueness rule | founder + security | a key-management plan and migration plan |
None of these was changed; each needs a policy, compliance or schema decision this window's authority does not include.

### T8 — VFD dependencies (status BLOCKED on the provider; VFD_MOCK_MODE=true, no live call made)
**M-A16 (payer/counterparty on inbound deposits):** our webhook type has no sender field and deposits keep only account id, source and provider reference. *Missing:* VFD's real webhook payload (field names, whether payer name/account is included). *Then:* capture it.
**M-I11 (NIN-only verification, provider payload):** *Missing:* VFD's written answer on whether NIN alone is accepted for account provisioning, and its response shape.
**Also still open with VFD** (from `docs/VFD_PROVIDER_TRANSACTION_PROTECTION.md`): Q5 how to force a `09` pending status in the sandbox; Q7 who reverses a `99` and whether a VFD-reversed `09` shows in TSQ (risk of returning money twice); Q8 whether a repeated bill reference returns the original result; Q9 meaning of `108` after a timeout; Q11 where the electricity token appears. The real `VFDPaymentProvider` methods remain `TODO` by founder decision. **One item can be closed without VFD (G1, the guard on the late first debit), but it changes the frozen ledger/transaction engine and needs the scope approval recorded as D-S1-06, so it was not built.**

### T9 — Stage 1 blockers and money-safety (status BLOCKED on hosted evidence; no claim of backup safety)
* **Verified today, read-only:** hosted Chiuba-dev reports `backups: []`, `pitr_enabled: false`, `walg_enabled: true`. **D-S1-01 therefore stays OPEN**: a provider's backup feature is not a proven backup; a restoration with a clean integrity check is.
* **Verification plan (to run only once the founder supplies the subscription, the database password in a pgpass file outside the repository, and named custodians):** (1) confirm the plan has daily backups and the PITR add-on, and record frequency and retention; (2) take a hosted logical backup (`scripts/backup/hosted_logical_backup.sh`) and a physical/managed backup; (3) restore the managed backup into a new isolated project (never over Chiuba-dev); (4) run `scripts/backup/backup_fingerprint.sql` on source and restored copy and require an empty diff; (5) run the Stage 1 protection script and the reconciliation pipeline on the restored copy (ledger balance, hash chain, transaction state, group pool); (6) run the duplicate-contribution and idempotency checks against the restored copy; (7) rehearse PITR to a timestamp between two known ledger entries and confirm exactly the earlier ones exist; (8) record dates, operator, deputy and results in the runbook section 8.5. Provider failure and retry protection (D-S1-02) is proven separately with concurrency tests once the first-debit guard is approved, and with sandbox evidence once VFD answers (D-S1-08).
* **Genuine launch blockers (unchanged):** D-S1-01 (hosted backup + successful restoration), D-S1-02 (first-debit guard and provider-backed protection), D-S1-08 (VFD answers and sandbox proof). Everything in Stage 3B is *not* a money-rail launch blocker; it gates only the evidence-based intelligence consumers.

### T10 — Genuine customer evidence (status NOT STARTED: depends on real activity)
Requirements for a real group to count: at least 3 decided obligations per member with *dated* ledger-backed events (not baseline snapshots); one appointed recorder and a different appointed confirmer holding explicit keys; no unexplained counter drift; the readiness report (`GET /admin/intelligence/readiness`) evaluated per consumer; a successful readiness evaluation is **not** permission to switch a consumer on.

### T1 final record (2026-11-05, delegated window)
**Fix (frozen Trust code, authorised in this window):** in `triggerTrust`, when any Trust input is not measured, the band-derived capabilities (`early_payout`, `emergency_access`, `emergency_loan_limit`) are stored as not granted, and the snapshot records `capabilities_withheld_for_insufficient_evidence`. Score, weights, confidence factors (0.15/0.45/0.55/0.75/0.90), band lines and the 0.40 boundary are unchanged. 7 new tests on the engine (measured, measured-unfavourable, missing failure ratio, cold start, no behaviour record, no capacity record, the eligibility event) plus mutation checks (removing the fix is caught by 3 tests). One existing source-text pin was updated for the single computation of the states.
**The 253 drops (explained, no code change needed):** the order is velocity cap, then single-drop limit (0.08), then the account-age ceiling (0.12 / 0.24 / 0.40 / 0.55 ...), then recovery cap, by design ("time cannot be shortcut"). The ceiling only rises as an account ages, so for scores the engine itself produced a fall larger than 0.08 cannot occur. The largest fall (0.78) and all 103 falls over 0.08 are rows whose stored score is above any ceiling the engine could produce at the account's real age (110 such rows; the oldest account is 128 days; verification scripts insert Trust rows directly with arbitrary scores). The other 150 are within the 0.08 limit or are Emergency Fund penalties. Count reconciliation (3,033): score up >0.02 = 96, down >0.02 = 286, within +/-0.02 = 2,651; bands up 21 (12 emerging->known, 9 emerging->trusted), down 101 (91 trusted->known, 10 trusted->emerging), unchanged 2,911. The 9 emerging->trusted rows had inconsistent old rows (score 0.767, band emerging) and now sit at the 0.40 ceiling for a 91-180 day account.
**The 92 Emergency Fund cases (reviewed row by row):** each debt belongs to the right member and group (0 mismatches), links to its contribution (0 missing, 0 mismatched), has no duplicate group/cycle/member and no duplicate contribution link, rests on a successful disbursement transaction with ledger entries (0 without), amounts valid (0 bad, 0 over-repaid), and each user's penalty total equalled events applied x 0.05 before the run, so no second penalty was created for an existing one. All 92 are `ZZ_TEST` fixture users (115 debts); no real customer is affected. The one-time penalty was 0.05 (87 rows) or 0.10 (5 rows). After the run: 0 debts remain uncounted and 0 rows count more penalty events than debts. (9 fixture users with 148-200 debts show a total of 0.20 because of the approved cumulative cap; their values are identical before and after.)
**Corrected dry run then apply:** identical results. Evidence states: measured_favourable 0, measured_unfavourable 4, insufficient 3,029 (failure ratio not measured). Capabilities granted while insufficient: **0** (was 9 before the fix). Early payout true: 0 before and after. Loan limit above 0: 4 (the four *measured* rows, unchanged behaviour). Events that a real run would emit were captured, never sent (114 band-changed, 151 declining).
**Safety record of the apply:** target = Chiuba-dev only; `VFD_MOCK_MODE=true`; backup of all 3,033 prior rows written and re-read (`~/chiuba-tools/backups/trust_engine_before_recompute_2026-11-05T14-11-28-206Z.json`; restore = the script's `--restore=<file> --apply`, which needs a new approval); the only table written was `trust_engine` (per-row upserts, so recovery rather than atomicity is the safety net); the `applyApproved` flag was set for the run and **returned to false immediately after**.
**Independent verification after the run (queries against the database):** 3,033 rows; 0 without recorded states; states 3,029 / 4; capability granted while insufficient 0; every insufficient row carries the withheld marker; band consistent with score on every row; no score above its own ceiling; 0 Trust events and 0 notifications created in the window; all six consumer switches and `TRUST_THREE_STATE_ENFORCEMENT` unset (OFF).
**Readiness (reported separately):** the alignment gate is satisfied (no row lacks recorded input states). Enforcement is **not** ready to enable on Chiuba-dev: with it ON, 3,029 of 3,033 rows (39 of the 41 non-test rows) would correctly receive no band, because almost no row has a measured failure ratio. That is honest, not a defect; it needs real customer evidence (T10). **Known limitation:** the stored `trust_band` remains the audit-calculated band (9 insufficient rows show `trusted` at score 0.40); decisions withhold it only once enforcement is switched on, by the founder's earlier design that deployment must not change who holds a band.

---

## Part XIV — Exhaustive migration and database reconciliation (2026-11-05, Chiuba-dev only)

**Method (evidence, not assumption):** (1) local files vs the hosted migration history (`supabase migration list --linked`); (2) every table, column, function, index, trigger and type each migration creates (minus anything a later statement drops) checked against the live catalog: **500 expected objects, 493 present**; (3) live permissions (no money function executable by `anon`; RLS on every public table); (4) generated types regenerated from the live schema and compared byte for byte (**identical**, 165 tables); (5) the functional behaviour of the snapshot function called on real data. Production was never touched.

**Result in one line:** all 93 numeric legacy and 40 timestamped migrations are in the hosted history; the 49 letter-suffixed legacy files are applied but untrackable; exactly **one** migration is intentionally unapplied (`20261104110000`, dual-run); exactly **one** new migration was applied in this pass (`20261105110000`); a second new file (`supabase/proposed/20261105100000_intelligence_activation_evaluations.sql`) is a proposal, not yet a migration, and is not applied.

| Change | Migration / file | Exists locally | Applied to Chiuba-dev (history) | Verified in the live catalog | Status |
|---|---|---|---|---|---|
| 93 earlier schema changes with numeric versions (core ledger, wallet, groups, trust, notifications, support, security ...) | 93 files, e.g. `20260701_consent_records.sql` ... `20261001_liveness_verification_backfill.sql` | yes | 93/93 | 232 objects expected; 1 absent by design (savings-goals index; the table was deliberately reverted by `20260831_revert_savings_goals`) | **Verified** |
| 49 earlier schema changes with LETTER-SUFFIXED versions (e.g. `20260704b_behavioral_signals_complete.sql`, `20260722b_notification_inbox_read_state.sql`) | 49 files (the Supabase CLI cannot track a non-numeric version) | yes | **0/49: not representable in the hosted history table** | 87 objects expected; all present live (applied out-of-band before CLI tracking) | **Verified in the database; history gap** (see below) |
| trust engine unique user window | `20261002091118_trust_engine_unique_user_window.sql` | yes | yes | no tracked object (a constraint, data, grant or function-body change; not individually enumerated) | Verified |
| trust engine drop redundant idempotency key constraint | `20261002123944_trust_engine_drop_redundant_idempotency_key_constraint.sql` | yes | yes | no tracked object (a constraint, data, grant or function-body change; not individually enumerated) | Verified |
| group behavior metrics unique user window | `20261002124107_group_behavior_metrics_unique_user_window.sql` | yes | yes | no tracked object (a constraint, data, grant or function-body change; not individually enumerated) | Verified |
| group cycle contributions ef coverage claim | `20261003135320_group_cycle_contributions_ef_coverage_claim.sql` | yes | yes | 1/1 objects | Verified |
| device binding | `20261004120000_device_binding.sql` | yes | yes | 7/7 objects | Verified |
| new device cap atomic | `20261004140000_new_device_cap_atomic.sql` | yes | yes | 2/2 objects | Verified |
| device request nonces | `20261004150000_device_request_nonces.sql` | yes | yes | 2/2 objects | Verified |
| support ticket idempotency | `20261006120000_support_ticket_idempotency.sql` | yes | yes | 2/2 objects | Verified |
| push receipts and token release | `20261007120000_push_receipts_and_token_release.sql` | yes | yes | 4/4 objects | Verified |
| ops job failure alert event | `20261009120000_ops_job_failure_alert_event.sql` | yes | yes | no tracked object (a constraint, data, grant or function-body change; not individually enumerated) | Verified |
| dashboard query indexes | `20261009130000_dashboard_query_indexes.sql` | yes | yes | 12/12 objects | Verified |
| business metric functions | `20261009140000_business_metric_functions.sql` | yes | yes | 11/11 objects | Verified |
| business inputs | `20261009150000_business_inputs.sql` | yes | yes | 4/4 objects | Verified |
| business balances function | `20261009160000_business_balances_function.sql` | yes | yes | 1/1 objects | Verified |
| admit member atomic | `20261028120000_admit_member_atomic.sql` | yes | yes | no tracked object (a constraint, data, grant or function-body change; not individually enumerated) | Verified |
| group invitation links | `20261028130000_group_invitation_links.sql` | yes | yes | 2/2 objects | Verified |
| group rotations | `20261028140000_group_rotations.sql` | yes | yes | 4/4 objects | Verified |
| leadership cap guard | `20261028150000_leadership_cap_guard.sql` | yes | yes | 4/4 objects | Verified |
| group invitation one open link | `20261030120000_group_invitation_one_open_link.sql` | yes | yes | 1/1 objects | Verified |
| membership limit guard | `20261030140000_membership_limit_guard.sql` | yes | yes | 1/1 objects | Verified |
| live group membership and rejoin | `20261030150000_live_group_membership_and_rejoin.sql` | yes | yes | 12/12 objects | Verified |
| group obligation evidence | `20261030160000_group_obligation_evidence.sql` | yes | yes | 26/26 objects | Verified |
| group emergency fund evidence | `20261030161000_group_emergency_fund_evidence.sql` | yes | yes | 5/5 objects | Verified |
| group schedule events | `20261030162000_group_schedule_events.sql` | yes | yes | 10/10 objects | Verified |
| group member payout evidence | `20261030163000_group_member_payout_evidence.sql` | yes | yes | 2/2 objects | Verified |
| group member payout baseline | `20261030164000_group_member_payout_baseline.sql` | yes | yes | no tracked object (a constraint, data, grant or function-body change; not individually enumerated) | Verified |
| evidence derivation protection | `20261030170000_evidence_derivation_protection.sql` | yes | yes | 5/5 objects | Verified |
| evidence ef abort conditions | `20261031100000_evidence_ef_abort_conditions.sql` | yes | yes | 2/2 objects | Verified |
| evidence member default state | `20261031110000_evidence_member_default_state.sql` | yes | yes | 1/1 objects | Verified |
| restrict function execute | `20261031120000_restrict_function_execute.sql` | yes | yes | 1/1 objects | Verified |
| transaction status guard | `20261031130000_transaction_status_guard.sql` | yes | yes | 6/6 objects | Verified |
| ledger movement key | `20261031140000_ledger_movement_key.sql` | yes | yes | 2/2 objects | Verified |
| decision snapshots | `20261101100000_decision_snapshots.sql` | yes | yes | 14/15 objects; "trg_" is a regex artefact of dynamic trigger names; all 8 real triggers verified live | Verified (see note) |
| group obligation exemptions | `20261102100000_group_obligation_exemptions.sql` | yes | yes | 5/5 objects | Verified |
| failure attributions | `20261103100000_failure_attributions.sql` | yes | yes | 6/6 objects | Verified |
| intelligence history append only | `20261103110000_intelligence_history_append_only.sql` | yes | yes | no tracked object (a constraint, data, grant or function-body change; not individually enumerated) | Verified |
| failure attribution corrections | `20261104100000_failure_attribution_corrections.sql` | yes | yes | 8/8 objects | Verified |
| financial identity dual runs | `20261104110000_financial_identity_dual_runs.sql` | yes | **no** | 0/5 objects; HELD on purpose: not applied (retention / counsel decision, register D-S2-06 / FD-04) | **Intentionally held (not applied)** |
| attribution resolution compare and set | `20261104120000_attribution_resolution_compare_and_set.sql` | yes | yes | 3/3 objects | Verified |
| intelligence activation log | `20261104130000_intelligence_activation_log.sql` | yes | yes | 8/8 objects | Verified |
| decision snapshot trust confidence and window | `20261105110000_decision_snapshot_trust_confidence_and_window.sql` | yes | yes | 1/1 objects | **Applied this pass; verified (and a live defect found and fixed during verification)** |
| Activation evaluation record | `supabase/proposed/20261105100000_intelligence_activation_evaluations.sql` (+ `.down.sql`) | yes (proposed folder, not in `migrations/`) | no | not applicable | **Proposed, NOT applied** (new table; recommended; the writer is OFF by default, so nothing breaks without it) |
| Rollbacks | `supabase/proposed/*.down.sql` | yes | n/a | the rollback of `20261105110000` was tested on a real engine | Available |

**Duplicates / conflicts / ordering:** `scripts/check-migration-names.js` passes (183 files; 142 legacy grandfathered; 41 follow the timestamp rule); no duplicate versions; no remote-only versions (133 remote entries, all with a local file); applied order matches file order. **History gap (pre-existing, now quantified):** the 49 letter-suffixed legacy files exist in the database but cannot appear in the CLI history, so a fresh environment built only with the CLI would miss them; the existing carry-forward (a real schema rebaseline, not a tracking-table repair) is unchanged and is a reproducibility item, not a Chiuba-dev defect. **Partially applied:** none found (every non-held migration has all of its objects, apart from the explained items above).

**Defect found and fixed during this reconciliation:** the first version of `20261105110000` referenced a column that does not exist live (`group_behavior_metrics.computation_version`). The hand-built test fixture had been given that column, so the real-engine tests passed while the live function errored when called. It was found by calling the function on Chiuba-dev, corrected within minutes, re-applied and re-verified (10 members returned, all earlier keys present). A permanent guard test now checks every column the snapshot functions use against the generated live-schema types (and was shown to fail on the original mistake). Between the first application and the fix, the ranking-inputs function on Chiuba-dev errored if called; snapshots are OFF (`ENABLE_DECISION_SNAPSHOTS` unset) and no group activation ran in that window.

**Not individually enumerated per migration (stated so nothing is implied):** RLS policies, CHECK / UNIQUE constraints and column defaults. They are exercised by the real-engine test suites (PGlite and local PostgreSQL), and row-level security is checked globally (0 public tables without RLS). A constraint-by-constraint catalog comparison would be the next step of a schema rebaseline.

**Permissions verified live:** `decision_payout_ranking_inputs`: owner postgres, SECURITY DEFINER, fixed search_path, ACL `postgres, service_role` only, not executable by `anon` or `authenticated`. Across the public schema: 46 SECURITY DEFINER functions; no money-moving function callable by `anon`; the only anon-executable function is the platform helper `rls_auto_enable`; 0 public tables without RLS.

**Generated types:** `supabase/schema.ts` regenerated from the live schema and committed earlier in this window; re-generated after the new migration and compared: identical.


---

## Part XV — Stage 3B closure classification, Decision Snapshot acceptance and test record (2026-11-05/06, eighth pass)

### A. Every Stage 3B item, classified against evidence
| Item | Class | Evidence / exact limitation |
|---|---|---|
| T1 Trust fix + recomputation (3,033 rows, Chiuba-dev) | **Completed and verified** | direct queries: one row and exactly one new history version per user (3,033 / max 1 each), all inside the apply window, weights 0.65/0.35, 0 capabilities with any unmeasured input, 0 events / notifications, enforcement and six consumer switches OFF; backup of prior rows verified; the one-time apply flag is back to false |
| Decision Snapshot alignment (components, confidence, observation period, sufficiency) | **Completed and verified** | migration 20261105110000 applied to Chiuba-dev, history recorded, function behaviour checked on real data, rollback tested; 13 new real-engine tests; 8 fault-injection checks caught; column-existence guard (shown to fail on the original mistake) |
| Types / schema / migration history agreement | **Completed and verified** | generated types byte-identical to the live schema (165 tables); history differs from files by exactly the held migration; see Part XIV |
| T3 Admin access | **Completed; 3 accounts deliberately left** | 54 of 57 test accounts deactivated and verified; the 3 role-less test accounts were investigated and the permission process declined, so they remain active (no role, no permission, 0 admin actions), see Part XVI section 4 |
| T2 Attribution responsibilities (record / confirm / resolve / correct) | **Blocked by a genuine external decision** | 0 roles hold any of the four keys; no key was granted to anyone; the safeguards (explicit keys only, wildcards never satisfy, no self-confirm / self-resolve / self-correct, compare-and-set, append-only corrections) are covered by the passing suites. Dependency: the founder's named appointments |
| T4 Dual-run retention | **Blocked by a genuine external decision** (counsel); migration **held, not applied** | counsel paper in Part XIII T4; feature OFF |
| T5 GS-51 notification wording | **Blocked by a genuine external decision** (compliance); registry unchanged (149) | proposal tested; nothing sent |
| T6 Activation evaluation record | **Completed and verified (applied to Chiuba-dev 2026-11-06)** | see Part XVI section 2 |
| T7 Class D / E | **Blocked by genuine external decisions** (founder policy / compliance / security) | table in Part XIII T7; nothing invented |
| T8 VFD (M-A16, M-I11 and Q5, Q7, Q8, Q9, Q11) | **Blocked by an external provider**; live code **deferred by an existing founder decision** (2026-10-02 / 10-04) | \`VFD_MOCK_MODE=true\` |
| T9 Stage 1 blockers D-S1-01 / D-S1-02 / D-S1-08 | **Blocked** (hosted backups \`[]\`, PITR off, re-checked); first-debit guard needs scope approval D-S1-06 | verification plan in Part XIII T9 |
| T10 Genuine customer evidence | **Still outstanding** (depends on real activity) | requirements in Part XIII T10; Trust enforcement is not ready: 3,029 of 3,033 rows are insufficient |
| Decision snapshots switched on; early-payout / promotion snapshots | **Deferred by existing founder decisions** | D-S2-09, D-S2-02, D-S2-08 |
| 49 letter-suffixed legacy migrations absent from the CLI history | **Resolved by a generated, proven baseline** (Part XVI section 5): a fresh database equals Chiuba-dev (4,761 objects, 0 missing / extra / different) on two engines; the 49 files stay as history | `supabase/baseline/README.md` |
| 6 local-only verification scripts that leave test admins in a local database | **Still outstanding (low priority)** | all are guard-protected and cannot run on Chiuba-dev |
| Trust confidence / observation start for snapshots of rows the engine did not record | **Unrecoverable by design, shown as unknown** | never defaulted, never replaced by today's date |

### B. Decision Snapshot acceptance (all from stored data; nothing recomputed from live data)
A ranking or group-creation snapshot now answers: what was decided and about whom; which components contributed and which did not; what evidence was available (references, as-of times); what was unknown or insufficient and what the decision treated it as; the observation period (earliest start / latest end of the records that had one, and how many were unknown); the confidence (bands, score range, cold-start count, and how many were not recorded); the sufficiency of the evidence as far as captured (three-state counts when that treatment applied, otherwise an explicit "not assessed"); engine, policy, threshold and block versions; the resulting assessment and reason codes; the consuming decision; contradictory captured values (listed, not repaired). Older snapshots are unchanged and report "not captured in this block version". Reproducibility: ranking is a pure function of the stored members and passes the existing reproduction tests; later changes to Trust rows, counters or groups do not alter a stored snapshot (tested, including attempted updates, which the immutable tables refuse). Failure behaviour is unchanged and fail-closed for approvals.

### C. Tests run (single worker, in chunks, because the 3.9 GB machine's memory guard stopped two background runs)
| Chunk | Files | Result |
|---|---|---|
| \`tests/intelligence\` | 47 | **602 passed** |
| \`tests/decisionSnapshots\` (real engine, PGlite) | 7 | **119 passed** |
| \`tests/groupSavings\` | 27 | **505 passed** |
| \`tests/evidence\`, \`ai\`, \`dashboard\`, \`devEdition\`, \`guard\`, \`middleware\` | 25 | **337 passed** |
| \`tests/migration\`, \`reconciliation\`, \`recovery\`, \`reliability\`, \`security\`, \`support\`, \`transactions\`, \`treasury\`, \`utilities\` | 40 | **812 passed, 6 expected-fail, 3 failed (see D)** |
| local PostgreSQL suites (\`vitest.localdb.config.ts\`, disposable engine, stopped afterwards) | 4 | **55 passed** |
| backend typecheck | | clean |
| root typecheck | | 147 errors before and after this pass, **0 new** (pre-existing strictness errors in old test files and the website / dashboard packages) |
| mutation / fault-injection checks this pass | | 4 (components) + 4 (confidence and window) + 5 + 1 (evaluation record, writer) + the guard check: every fault caught (one equivalent mutant identified and replaced) |
All 146 isolated test files were run (the 145 in the manifest plus the new column guard). **Not run:** the live-database test suites (\`*.live.test.ts\`), which the test-target guard forbids against Chiuba-dev; the frontend has no unit suite in this repository.

### D. The three failures in \`tests/utilities/statements.test.ts\`
Pre-existing and time-of-day dependent, not a regression: the tests build the statement period from the **UTC** date while the server correctly uses **Africa/Lagos**, so between 00:00 and 01:00 WAT today's transactions fall outside the requested range (the run happened at 00:19 WAT). The file is untouched in this work and passed at 15:00. **Proven, not assumed:** the same file run with only the clock pinned (temporary config, deleted afterwards) passes **49 of 49 at 15:00 WAT** and fails the **same 3 at 00:19 WAT**. It is a pre-existing test fragility (UTC date vs Lagos date), at the time left unchanged. **FIXED on 2026-11-06 (final pass): it was both a test defect and a real server defect, see Part XVI section 6.**


---

## Part XVI — Final Stage 3 closure pass (2026-11-06)

### 1. Closure decision
**Stage 3 engineering is closed.** Every approved technical item is implemented, applied where it was approved, verified and committed; every item that needs a person, counsel, compliance or a provider is recorded as an explicit gate on the capability it affects and cannot silently activate unsafe behaviour (all six consumer switches, `INTELLIGENCE_AUTO_ACTIVATION`, `TRUST_THREE_STATE_ENFORCEMENT`, `ENABLE_DECISION_SNAPSHOTS` and `INTELLIGENCE_EVALUATION_LOG` are unset = OFF; `VFD_MOCK_MODE=true`). This is **not** a statement that Chiuba is ready to launch: one new security finding (B-SEC-01, section 7) and the three Stage 1 blockers (D-S1-01, D-S1-02, D-S1-08) gate launch. The closure was reached with one honest caveat: **a fix I prepared for B-SEC-01 was declined by the environment's permission layer and is therefore not applied** (section 7).

### 2. Activation-evaluation migration `20261105100000` — decision delegated, applied
* **Independent review of the exact SQL against the live catalog first:** target absent; `intelligence_activation_log` exists (`bigint` id, 0 rows, RLS on); `evidence_block_mutation()` exists; nothing reads the new table for any decision, so it cannot activate a consumer or change a customer-facing decision.
* **One material improvement found and made before applying:** the platform's default privileges give `service_role` ALL on new tables and a later `GRANT SELECT, INSERT` does not remove them (the existing activation log has `DELETE, TRUNCATE, UPDATE, REFERENCES, TRIGGER` too; the immutability triggers still block changes, but the privilege should not exist). The new table now revokes everything first, so `service_role` holds exactly `INSERT, SELECT`. The same correction was made to the still-unapplied dual-run file.
* **Tested:** 14 isolated tests (real engine, PGlite) and 8 local-PostgreSQL tests with **8 truly parallel sessions inserting the same evaluation (exactly one row, the rest `23505`)**, failing writes (a refused row never breaks an evaluation), repeated evaluations (same day = no new row; new day = one per consumer), append-only for update/delete/truncate, UUID rejection, exact privileges, and "recording an evaluation changes no consumer's state". Fault injection: UUID guard, uniqueness, immutability trigger, switch gate and fail-soft handling each removed in turn; each caught.
* **Applied to Chiuba-dev only** (via `db query -f` + `migration repair`, never `db push`). Live verification: 11 constraints (primary key, unique evaluation key, foreign key, no-identifier checks), both triggers in always-on mode, RLS on, `service_role` = `INSERT, SELECT`, API roles = none, sequence `USAGE` only, 0 rows, and the activation log still at 0 rows. Its version sorts before `20261105110000`, which was applied earlier the same day: harmless (independent objects), noted in the migration header. The writer stays OFF; no live write was made.

### 3. Governance items that need actual people or counsel
**A. Attribution responsibilities (no one appointed; nothing granted).** Verified live: 0 roles hold any of the four keys; 0 attributions exist. What the system enforces (and the suites prove): only an *explicit* key satisfies a responsibility (a wildcard role never does); no self-confirmation, self-resolution or self-correction; compare-and-set resolution; append-only corrections; an unresolved finding is never charged to a member; administrative resolution alone creates no behaviour signal; and **no attribution-dependent consumer can become ready without a recorder and a different confirmer who both hold explicit keys** (readiness fails closed). *Appointment requirements, exactly:* (1) **Record** = `record_failure_cause`: a named Operations Officer; (2) **Confirm** = `confirm_failure_attribution`: a named Risk Officer, a different person from the recorder of that finding; (3) **Resolve** = `resolve_attribution_conflict`: a named independent Senior Compliance/Risk Reviewer, not involved in recording or confirming; (4) **Correct** = `correct_failure_attribution`: a named independent Senior Compliance Reviewer, a different person from the resolver. Each person gets one admin account with a role holding exactly that one key; no code change is needed. The founder (or the company's governance process) names the people; the engineer never determines that a customer is at fault.
**B. Activation-evaluation migration:** section 2 (applied).
**C. Dual-run retention (migration `20261104110000` stays UNAPPLIED).** *What it would retain per run:* the user id (deliberately no foreign key, so it outlives the account), engine versions, the four-part Financial Identity assessments including "unknown" (never stored as 0), a snapshot of the legacy composite, each part's window / as-of time / model version / confidence / evidence reference, the detected differences and an `inputs_hash`; no identity numbers, hashes of them, documents or provider references. *Why it exists:* to make the comparison between the four-part record and the legacy composite reproducible and auditable over time, which is the evidence the cut-over decision (FD-04) needs. *Historical purpose:* to show what each said about a person on a past date and why they differed. *Technical recommendation (data minimisation first):* (1) do not persist until counsel decides; until then the live comparison on read (already built) provides the explainability without storage; (2) if persisted, record only when the result changes (the `run_key` already makes identical runs one row), for a **fixed evaluation period only** whose length counsel/founder set (no figure is invented here), then keep a minimal tombstone (decision fact and hash, no person-level content); (3) hold the person identifier as a **keyed pseudonym** with the key kept outside the database, so destroying the key for a person unlinks their history without editing an append-only row; (4) partition by month so expired data leaves by controlled partition drop (an audited DDL action, not row deletion, which the triggers correctly forbid); (5) align backup retention. *Required mechanisms:* key management and a documented key-destruction procedure; the partition-drop job with an audit record; the tombstone shape; a rectification rule (a corrected assessment is a new row). *Questions counsel must answer:* retention period for derived per-person assessment history; what "erasure" means for an append-only audit record (unlinking vs deletion); rectification of an assessment that was correct when made; who may read these records; whether other members' scores inside a person's ranking snapshot are personal data of those members; lawful basis and the notice customers are given; backup retention after an erasure. *Consequence of waiting:* none for launch; the store and snapshot retention stay OFF.

### 4. The three role-less test accounts
**Evidence (read-only, from the database):** all three are on the reserved `@chiuba.test` domain, created and last signed in on 2026-07-19, role-less, with **0 admin actions**. Each is also a test *customer* (a profile and a wallet account; one initiated one transaction). No table references `admin_users` by foreign key, and deactivation deletes nothing. **Why they remain:** a guarded, backed-up, reversible `is_active=false` update was attempted twice (2026-11-05 and again now) and declined both times by the environment's permission layer (the second time flagged as a retry); per the instruction to use only the legitimate permission process, it was not retried or worked around. **Risk while they remain:** none to money or data: no role means no permission; they pass only the "any active admin" gate (read-only readiness counts) and receive operational alerts. **Exact action if you want them off:** run `update admin_users set is_active=false where is_active=true and role_id is null and id in ('a19710f5-2fab-49f6-9a5b-1ed99600f037','31eb9efe-c0be-4148-87a7-852aa1d7455e','33bb414c-0978-4fcf-a1f8-cac843d49560')` (reversible; the ids are test accounts).

### 5. The 49 letter-suffixed legacy migrations and fresh-environment reproducibility
* **Why they cannot be tracked:** the Supabase CLI only accepts numeric versions; `20260704b_...` is not a version it can store, so the 49 files can never appear in the hosted history table. Their objects are present live (verified), they were applied out of band.
* **The deeper problem found:** the older migration files are not just untracked, some are **wrong about the live database**: columns were renamed or replaced directly in the live database (`cycles_*`→`circles_*`, `consent_records.granted`→`accepted`, `identity_documents.storage_path`→`document_url`, `notifications.attempt_count/channel` and `scheduled_payments.recipient_account_number` gone, `identity_documents.uploaded_at` nullable). A database built from the files would not match Chiuba-dev or the application code.
* **Strategy implemented (no historical file renamed, rewritten or marked applied; no existing environment re-runs anything):** a **schema-only baseline generated from the live catalog**, in `supabase/baseline/` (not `migrations/`, so the CLI never applies it to an existing environment), with platform prerequisites, a catalog fingerprint, a guarded local build script, a reference-data exporter and a README (`supabase/baseline/README.md`).
* **Proof of reproduction:** a fresh database built from prerequisites + baseline has a catalog fingerprint **identical to Chiuba-dev: 4,761 objects (2,329 columns, 570 constraints, 547 indexes, 93 functions, 72 triggers, 363 policies, 166 RLS flags, 61 enums, grants), 0 missing, 0 extra, 0 different — on two engines**: PGlite (automated test `tests/migration/fresh-baseline.isolated.test.ts`, with fault injection that removes one policy and is caught) and a native PostgreSQL 17.6 built with `scripts/build-fresh-database.sh` (which refuses non-local hosts and non-empty databases; the refusal was exercised). The comparison initially failed three times for reasons that were representation, not schema (PostgreSQL 18 lists NOT NULL as constraints; `extensions.` prefix depends on search path; sequence default privileges); each was understood and normalised, not hidden.
* **Reference data (configuration) is deliberately not in the baseline:** it must be curated (for example `referral_reward_policies` holds 63 rows from 14 days of test runs, 1 active; `admin_roles` 64, 5 real). `scripts/export-reference-data.js` exports it for review with `--where` filters; a reviewed export (rule_definitions 42, data_retention_policies 9, fee_rules 6, compliance_tracking 6, risk_policies 2, system_state 1, referral_reward_policies 1 active, admin_roles 5 real) loaded into a fresh database with matching counts. **Decision needed from you:** which rows are production-intended (fee and rule values are policy).
* **Limits (stated):** equivalence is for the `public` schema; the three avatar policies in the `storage` schema and Supabase-managed schemas are platform-provided. Sequence values and data are not part of a schema baseline.

### 6. Statement-period timezone defect: a real server defect and a test defect
* **Server (customer-visible):** `POST /wallet/statement/download-request` compared `new Date("YYYY-MM-DD")` (UTC midnight) with the current instant, while every other statement rule treats a plain date as a **Lagos calendar day**. From 00:00 to 01:00 WAT a customer asking for a statement ending *today* got `400 End date cannot be in the future`. Fixed with `lagosDate.ts` (`endDateIsInFuture`: a plain date is compared with today's Lagos date; a full timestamp keeps the exact instant comparison). 9 unit tests, including exact boundaries (22:59:59.999Z vs 23:00:00Z), month, year and leap-day ends, and a contrast with the old rule; re-introducing the old rule fails 3 of them.
* **Test:** `statements.test.ts` built `M`, `Y` and "today" from UTC. They are now read in Lagos time. No assertion was weakened.
* **Evidence across clock positions (only `Date` pinned):** 49 of 49 pass at 15:00 WAT, 23:59:59 WAT, 00:00:00 WAT, 00:19 WAT, 23:30 WAT on 30 Nov, 00:30 WAT on 1 Dec, 00:30 WAT on 1 Jan 2027 and 01:30 WAT on 1 Mar 2027. Before the server fix the same file failed 12 tests in the midnight hour (my test-only change had exposed the server defect).

### 7. Individual database-object audit and a security finding (B-SEC-01)
* **Scope and result (live Chiuba-dev, 1,251 migration-derived expectations):** 51 named constraints, 152 policies, 78 RLS tables, 599 NOT NULL columns, 371 DEFAULT columns; 1,207 match. The 44 that do not are all explained: 21 belong to the held dual-run migration; 3 are the avatar policies in the `storage` schema (verified present); 20 are stale legacy column definitions (section 5). All 51 constraints and 149 in-scope policies match exactly. Plus the earlier 500 tables/columns/functions/indexes/triggers/types (now 4,761-object fingerprint, section 5).
* **Exposure audit:** 166 public tables, **0 without RLS**; 46 SECURITY DEFINER functions, **0 without a fixed search_path**; 1 function executable by `anon`/`authenticated` (the platform's `rls_auto_enable`); 0 policies with `USING (true)` for non-service roles; the money RPCs executable only by `service_role`.
* **B-SEC-01 (new, serious):** the API roles `anon` and `authenticated` hold **ALL privileges (including UPDATE/DELETE/TRUNCATE) on 151 of 166 public tables**, and 14 policies let a logged-in customer change their *own* row with no column restriction. Reproduced on a database built from the baseline (catalog-identical to Chiuba-dev; no hosted system touched): as an ordinary customer, in three statements, `profiles.kyc_tier` 0→3, `kyc_status`→verified, `account_status` frozen→active, `users.status` suspended→active, `identity_state`→verified, `authentication.otp_enabled`→false and `recovery_email`→an attacker's address. `rules.ts` reads `profiles.kyc_tier` to gate money limits, so this is a **KYC / account-restriction bypass for anyone holding the app's public key and a normal login**. It is not used by the app (every backend client uses the service-role key; the app has no database client), so no working behaviour depends on it. Customers could also *read* their own sanctions-screening and KYC check rows. Six `*_org_access ALL` policies compare `org_id` with a top-level JWT claim that nothing sets (inert today: they compare with NULL; fragile if a token hook is ever added).
* **Fix prepared and tested, NOT applied:** `supabase/proposed/20261106100000_revoke_api_role_table_writes.sql` (+ rollback) revokes every privilege from `anon` and `authenticated` on all public tables and sequences and stops new tables inheriting them (privileges only: no data, policy or function changes). Proven on a real engine (10 tests): the three attacks succeed before and are refused after (`permission denied`); `service_role` is unaffected; reads through the Data API are closed; the money RPCs remain executable by `service_role` only; new tables no longer grant anything; a "fix" that forgets `authenticated` is caught (4 tests fail). **Applying it to Chiuba-dev was declined by the permission layer and was not retried or worked around.** Chiuba-dev is therefore still in the vulnerable state (verified after the refusal), **and production has not been checked**. Required before real customers: apply to Chiuba-dev, then audit production's grants (`select grantee, count(distinct table_name) from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated') group by 1`) and apply the same change there. Recorded as launch blocker **B-SEC-01**.

### 8. Final regression audit of Trust and Decision Snapshot (live, read-only)
* **Trust:** 3,033 rows, 3,033 users, all computed inside the one apply window, 0 not recomputed; **3,033 new history versions, at most 1 per user**; weights 0.65/0.35 on every row; **0 rows grant early payout, emergency access or a loan limit while any input is unmeasured**; 0 Trust events and 0 notifications; enforcement and all consumer switches OFF; stored band consistent with stored score on every row; no score above its own account-age ceiling.
* **Correction to the earlier "nothing was generated" statements:** the recomputation did create **234 append-only Decision Snapshots** (122 `trust_band_change` and 112 `trust_maturity_change`, 224 for `ZZ_TEST` fixture users), 0 capture failures. They are written by the designed database trigger `capture_trust_change_snapshot`, which fires on any Trust band or maturity change *regardless of* `ENABLE_DECISION_SNAPSHOTS` (that switch gates only the application-level recorders). They are audit records, not notifications or decisions; they cannot be deleted (append-only) and are legitimate evidence of the recomputation. The earlier statement "0 rows" for snapshots on Chiuba-dev is superseded.
* **Decision Snapshot:** the ranking-inputs function returns confidence, observation window, model version and cold-start flag only for a Trust row carrying the engine's evidence block (otherwise null = unknown), ACL `postgres` + `service_role`, not executable by `anon`/`authenticated`; contributing and non-contributing components, unknown/insufficient subjects, inconsistent captured values and what was not captured are recorded; `explainDecision` reads only the stored snapshot; older snapshots say "not captured in this block version"; a stored snapshot cannot be altered (tested including attempted updates). No downstream consumer was activated.

### 9. Tests (final code state; single worker, in chunks because the machine's memory guard stopped two background runs earlier)
| Chunk | Files | Result |
|---|---|---|
| `tests/intelligence` | 47 | 602 passed |
| `tests/decisionSnapshots`, `tests/migration`, `tests/security` (incl. fresh-baseline and API-privilege proofs) | 12 | 222 passed |
| `tests/groupSavings` | 27 | 505 passed |
| `tests/evidence`, `ai`, `dashboard`, `devEdition`, `guard`, `middleware` | 25 | 337 passed |
| `tests/reconciliation`, `recovery`, `reliability`, `support`, `transactions`, `treasury`, `utilities` (incl. statements) | 38 | 735 passed, 6 expected-fail |
| local PostgreSQL (`vitest.localdb.config.ts`), disposable engine, stopped afterwards | 5 | 62 passed (run twice) |
Totals: **149 isolated files, 2,401 passed, 0 failed, 6 expected-fail markers; 62 local-engine tests passed.** Backend typecheck clean. Root typecheck: 147 errors before and after, **0 new** (pre-existing strictness errors in old test files and the website / dashboard packages, untouched). **Not run:** the live-database suites (`*.live.test.ts`), which the test-target guard forbids against Chiuba-dev; the app has no unit suite. The statements file is also covered by the 8-position clock matrix (section 6).

### 10. The three states reconciled (local project, GitHub, Chiuba-dev)
GitHub holds code, tests, migration files, the baseline and documentation, **not** the database. Chiuba-dev holds the applied schema. **Applied to Chiuba-dev** (through `20261105110000` and `20261105100000` in this window; the migration files that represent them are in `supabase/migrations/`): all numeric-version migrations 20260701…20261104130000 except the held one, plus `20261105100000` and `20261105110000`. **In `supabase/migrations/` but intentionally NOT applied:** `20261104110000_financial_identity_dual_runs.sql` (counsel). **NOT in `migrations/` and NOT applied:** `supabase/proposed/20261106100000_revoke_api_role_table_writes.sql` (B-SEC-01, permission layer declined; apply on your go). **Applied but untrackable by the CLI:** the 49 letter-suffixed legacy files (their objects verified; reproducible through the baseline). Hosted history differs from the files by exactly the held migration (the proposed file is not a migration yet). Generated types are byte-identical to the live schema (166 tables); the baseline and its fingerprint equal the live catalog (4,761 objects).

### 11. Stage 3 status, separated
1. **Completed Stage 3 engineering:** Trust fix and recomputation; Decision Snapshot alignment (migration `20261105110000`); activation-evaluation record (`20261105100000`); statement-period server and test fix; the baseline and fresh-environment proof; the full object audit; the regression programme; documentation; GitHub.
2. **Governance decisions still requiring actual people or counsel:** the four attribution appointments; dual-run retention policy; GS-51 customer wording (compliance); which reference-data rows are production-intended.
3. **Deferred capabilities (existing decisions or gates):** Trust three-state enforcement (needs real customer evidence: 3,029 of 3,033 rows are insufficient); the six consumer switches; decision-snapshot switch and retention (D-S2-06); early-payout and promotion snapshots (D-S2-02/08); live VFD (founder hold); Class D/E product-policy rows; the evaluation writer switch.
4. **Genuine Chiuba launch blockers:** **B-SEC-01** (API-role table privileges; fix tested, awaiting your go; production unchecked), D-S1-01 (hosted backup + successful restoration; hosted backups still `[]`, PITR off), D-S1-02 (first-debit protection, scope D-S1-06), D-S1-08 (VFD answers and sandbox proof).


---

## Part XVII — Complete Git worktree audit (2026-11-06): file-by-file

**Method:** branch, remote divergence, local branches, stashes, submodules, staged / unstaged / untracked / ignored files and unpushed commits were inspected; every untracked or excluded item was opened and classified; staging used explicit paths only (no blanket `git add`), after a secrets / personal-data scan of all 33 candidate files (clean; the single "phone" match is the obviously fake placeholder `08012345678` already in history). **Result:** branch `expo-sdk-57-upgrade`, 0 stashes, 0 submodules, nothing staged outside the commits below, remote 0 ahead / 0 behind before the final push.

| Finding | Classification | What it is / evidence | Action taken | Commit status |
|---|---|---|---|---|
| `backend/duplicate` | **Verified stray** | 10-byte text file ("M1 error-") from 2026-10-30; not referenced anywhere; no project content | left in place untouched (not deleted); not ignored, so it stays visible | **not committed (stray)** |
| `ops-dashboard/e2e/shots/dev-1…5-*.png` (5 files) | **Legitimate local-only; generated artefact** | output of the dev-edition e2e script (2026-10-09); not referenced by any document or test | added `ops-dashboard/e2e/shots/` to `.gitignore`; files kept | not committed (ignored) |
| `docs/stage1-review/pending_55_before_state.json` | **Sensitive: must never be committed** | raw state export with 44 distinct test e-mail addresses and 1 phone number; cited as evidence by `FINAL_REMEDIATION_REPORT.md` | kept local; added to `.gitignore`; report note points to the sanitised copy | not committed (ignored) |
| `docs/stage1-review/pending_55_before_state.sanitised.json` | **Project work** | same structure and record ids; every e-mail and phone replaced by a numbered placeholder; parses as JSON; 0 patterns left | created and committed | committed (`0325dc6`) |
| Local branch `backup/pre-history-clean-2026-10-27` | **Legitimate local-only; preserved** | 34 commits on no remote branch; 32 have patch-equivalents in the current history; the other 2 (`99ce1bd`, `7f98a42`) have counterparts (`ef9eeef`, `5cdfbec`) whose files all exist on the current branch with later legitimate edits; it holds pre-rewrite history | no action; **never push** (pre-rewrite history) | local only |
| Local branches `master`, `recovery/migration-cleanup`, `ui-redesign/figma` | **Unrelated work, preserved** | each 0 ahead / 0 behind its upstream | no action | in sync |
| Ignored: `backend/.env`, `.mcp.json`, `.claude/settings.local.json`, `.claude/scheduled_tasks.lock` | **Sensitive / local configuration** | credentials and personal tool settings | no action; confirmed ignored and untracked | never commit |
| Ignored: 20 `.tmp_*.log` files, `backend/server.log` | **Disposable** | old local test / server logs | no action (not deleted) | ignored |
| Ignored: `node_modules/`, `dist/`, `website/dist/`, `.expo/`, `supabase/.temp/`, `Contacts/` (a Windows `desktop.ini` only) | **Disposable / platform artefacts** | build output and folder metadata | no action | ignored |
| Outside the repository: `~/chiuba-tools/backups/*` | **Sensitive / disposable; never commit** | pre-change copies: 3,033 Trust rows, 54 admin rows (the 3-row backup was never written: that command was refused), the prior function definition | kept as the recovery points | local only |
| Activation-evaluation migration, tests, privileges fix to the held file | **Project work** | `supabase/migrations/20261105100000…sql` (moved from `proposed/`), `20261104110000…sql` (privileges only), isolated + local-engine tests | committed | `4fb756a` |
| Statement-period fix | **Project work** | `lib/lagosDate.ts`, `routes/wallet.ts`, `lagos-date.test.ts`, `statements.test.ts`, manifest | committed | `c12f4d5` |
| Baseline and tooling | **Project work** | `supabase/baseline/*`, `scripts/generate-schema-baseline.js`, `build-fresh-database.sh`, `export-reference-data.js`, `fresh-baseline.isolated.test.ts`, manifest | committed | `92a1c82` |
| B-SEC-01 proposal and its proof | **Project work** | `supabase/proposed/20261106100000…sql` (+ `.down.sql`), `api-role-write-privileges.isolated.test.ts`, manifest | committed (**proposal, not applied**) | `89bdd51` |
| Documentation and hygiene | **Project work** | all Stage 3 documents, register, readiness list, `.gitignore`, sanitised evidence | committed | `0325dc6` |
| Earlier work this window | **Project work** | Trust fix and recomputation tool, snapshot components and confidence, baseline of earlier docs | committed and pushed | `ca6f569`, `bf7477c`, `06d368d`, `a560ab2`, `f2f0342`, `9ad800d`, `6e4a74c`, `de95dfe`, `e345c31` |

**Nothing required is left uncommitted or unpushed without the explanation above.** The deliberately held items are not files in the worktree but decisions: migration `20261104110000` (counsel) and the proposed `20261106100000` (your go).

## Final launch pass (2026-11-06)

- B-SEC-01 fixed on Chiuba-dev (privileges revoked, live-verified, baseline regenerated). Production does not exist; build from the fixed baseline and verify.
- D-S1-02 first-debit guard implemented and applied to Chiuba-dev (migration 20261106110000), including native-PostgreSQL concurrency proof.
- Launch Trigger Register written (`docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md`), with a production boot approval gate (`LAUNCH_ACTIVATIONS_APPROVED`) and a source-level guard test (`backend/tests/launch`). Every activation switch remains OFF.
- D-S1-01 hosted backups: read-only check 2026-11-06 shows WAL-G enabled, PITR off, zero backups on Chiuba-dev. Not enabled (needs the founder's plan/billing decision and credential custodians); no restoration test performed; still a launch BLOCKER.
- D-S1-08 VFD: remains BLOCKED on VFD's answers and sandbox access; `VFD_MOCK_MODE=true` kept; mocked flows are not live proof.
