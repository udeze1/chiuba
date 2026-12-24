# Stage 3 - Intelligence Integration and Data-Flow Verification (2026-11-03)

*Verification level for every statement: **1 source inspection and 2 isolated tests with a fake database**. No local database engine, Chiuba-dev or production check was done; "verified" below means exactly that. No migration was applied, no frozen policy changed, the five settled decisions and all 141 matrix rows (+ M-F15) are untouched.*

## 1. Intelligence dependency map (verified from code: who actually reads whom)

```
source events (transactions, ledger_entries, group_obligation_events, events)
   |-> behavioural signals (emitSignal -> behavioral_signals) --> metrics.ts --> behavioral_metrics ----------+
   |-> capacity.ts (genuine inflow only) --> capacity_metrics ---------------------------------------------+--> trust.ts --> trust_engine --> rules.ts (bands/gates), payoutRanking, decision snapshots
   |-> capitalIntelligence --> capital_lots/deployments/retention --> capitalDwell (observer) --> admin view   |         |
   |-> obligation evidence --> classifyObligation --> obligation dimension --> Trust (shadow block), Reputation, GB 30-day, post-payout, collective health, descriptive evidence
   |-> payouts + rotation evidence --> completion verdict --> group_rotations --> GB circles (rotationCredit), completedCycles
   |-> groupBehavior.ts --> group_behavior_metrics (inputs_snapshot.post_payout_performance) --> Trust (circle inputs), rules payout ranking, Financial Identity
   |-> groupHealth.ts --> groups.group_health_score --> early-payout gate
   +-> KYC facts + all of the above --> financialIdentity.ts (legacy composite) and financialIdentityRecord.ts (four-part, on read) --> admin views
admin read surface: /admin/ops/people/:userId (existing), /people/:userId/intelligence (new), /groups/:groupId/intelligence (new)
```

Triggers verified in code: `triggerGroupBehavior` runs after a payout (payoutEngine), after a contribution (routes/groups.ts), after missed-contribution detection (groupCycles), after a removal (groupMembership) and from capacity; it cascades into Trust. Nothing in the Trust, rules, ranking, payout or Health modules imports any of the Stage 3 observer modules (tested).

## 2. Evidence-to-consumer traceability

Outcome vocabulary: Connected and verified / Corrected and verified / Preserved and verified / Partially connected / Disconnected / Dormant by design / Deferred by decision / Blocked pending approval / Not verified. "Verified" = level 2. Totals: Connected and verified 16; Preserved and verified 2; Blocked pending approval 3; Partially connected 4; Dormant by design 2; Deferred by decision 1.

| ID | Evidence | Producer | Storage | Transformation | Consumers / calculation | Unknown / confidence handling | Exposure | Outcome | Tests | Limitation | Matrix rows |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E-01 | Contribution payment settled | routes/groups.ts contribute + atomic RPC | group_cycle_contributions; transactions; ledger_entries; group_obligation_events (database trigger) | paid event with ledger payment time | classifyObligation; obligation dimension; post-payout split; Reputation; Group Behaviour 30-day window; Trust (shadow block) | Classes derived from events, never from the mutable status label | admin intelligence views; Reputation API; Trust inputs_snapshot.evidence | Connected and verified | obligation-classification, group-obligation-evidence, integration-dataflow | Evidence-log trigger exists on Chiuba-dev only (R-045); not run on a real engine in this programme | M-A08, M-A12, M-B*, M-F01-F03 |
| E-02 | Due date and grace period | cycle schedule (group_cycles) copied onto each event | group_obligation_events.due_at / grace_ends_at | none (stored as written) | classification timing; pre/post-payout split | Each cycle keeps the grace it was created with (three days today) | same | Preserved and verified | obligation-classification (grace stored per event) | - | M-A*, M-C* |
| E-03 | Late / missed / recovered obligation | scheduler missed detection (groupCycles); recovery by later payment | group_obligation_events (missed; recovered with recovers_seq) | originalDefault stays true after recovery; personalDefault after exemption | all obligation consumers above; legacy counters total_contributions_missed | Dimension rates carry denominators; unknown below 3 | views; Reputation | Connected and verified | obligation-classification, post-payout, integration-dataflow | Legacy counters, Group Behaviour lifetime score, promotion-on-default and removal read the counters, not the derived classes | M-B02, M-B03-B07, M-F05, M-F07 |
| E-04 | Legacy miss counter -> Group Behaviour score, promotion, removal | groupCycles / payoutEngine | group_members.total_contributions_missed | counter | group_behavior_score; early-payout promotion; two-miss removal | frozen policy | admin 360 | Blocked pending approval | decision-consumers (policy guards) | Genuine gap: counters are not exemption-aware and not time-aware. Changing them alters frozen policy (needs approval). | M-F01, M-F07, M-L* |
| E-05 | Failure not caused by the member (provider / platform / admin / maintenance / restriction) | wallet.ts deposit & transfer, webhooks.ts, withdrawalRelease.ts | event payload.attribution; group_obligation_exemptions and failure_attributions (both UNAPPLIED) | classifyFailureCause -> chargesMember | emitSignalIfMemberCaused (live gate); exemption overlay in classifyAll (dormant until applied) | unresolved never charges; member needs evidence; conflict never charges | event payload only | Partially connected | failure-attribution (20), mutation M13/M20/M28/M29 | Overlay inert until the migration is applied; no automatic attribution -> exemption link (decision 6); who may record is undecided | M-B02, F-03, F-05, F-06 |
| E-06 | Payout transaction and ledger entries | payoutEngine atomic RPC | transactions (type payout); ledger_entries | ledgerBackingProblem (balanced debit/credit, pool debited) | rotation completion verdict; post-payout split; completed cycles | Unbacked payouts excluded and listed | admin user view (post-payout.live) | Connected and verified | rotation-completion, post-payout, integration-dataflow | - | M-A*, M-F* |
| E-07 | Payout timing | ledger entry time of the payout transaction | ledger_entries.created_at | earliest entry time | post-payout split | source recorded (ledger_entry_time) | admin user view | Connected and verified | post-payout (22+), integration-dataflow | Split payouts over several entries use the earliest | M-F15 |
| E-08 | Payout position / peer standing | group_members.payout_position | group_members | bands (early/middle/late/unknown) | legacy early_position_rate (Group Behaviour); describePayoutPositions | unknown is not late | admin group view | Connected and verified | group-descriptive, integration-dataflow | Descriptive only; no rule uses the bands | M-F10 |
| E-09 | Early and reassigned payouts | payoutEngine payout_requested event payload | events | describeEarlyPayouts | descriptive only; early-payout gate reads trust_engine, not events | promotion vs paid access kept apart | admin group view | Connected and verified | group-descriptive, integration-dataflow | Intentionally not a decision input | M-F10, M-L* |
| E-10 | Post-payout obligation performance | postPayoutPerformance.ts (via runGroupBehaviorPipeline / triggerGroupBehavior after payout, contribution, miss, removal) | group_behavior_metrics.inputs_snapshot.post_payout_performance (history trigger copies inputs_snapshot) | pre / post / overall; version post-payout-v1; as-of computed_at | none (observer): no score, Trust, ranking or eligibility rule | unknown below floor; nothing-due is neither good nor bad | GET /admin/ops/people/:userId/intelligence (stored + live) | Connected and verified | post-payout (23), integration-dataflow (7 path tests), mutation M22-M27,M30 | History-trigger preservation verified by migration text only | M-F15 |
| E-11 | Cycle completion evidence and lifetime completed cycles | finalizeRotationIfComplete -> recordCompletedRotation | group_rotations.evidence; group_rotation_members | assessRotationRecord; verified vs attested vs rejected | Group Behaviour circles (rotationCredit); completedCycles | never summed across verified/attested | GET /admin/ops/people/:userId/intelligence; /groups/:groupId/intelligence | Connected and verified | completed-cycles (14), integration-dataflow, mutation M14-M17 | Not persisted (computed on read) - Decision Snapshot dependency | M-F09 |
| E-12 | Behavioural signals | emitSignal at product sites | behavioral_signals | metrics.ts windows | behavioral_metrics -> Trust, Financial Identity, rules free-rider loop | - | admin 360 | Connected and verified | metrics-unknown, trust-evidence | Admin freeze (-0.3) and risk-flag-created (-0.15) emit negative signals regardless of the user's own conduct (earlier deliberate design); flagged for founder awareness | M-B*, M-C* |
| E-13 | Time-based metrics | metrics.ts | behavioral_metrics (+history, inputs_snapshot) | consistency/variance/volatility NULL when cold start | Trust (reads NULL as 0); Financial Identity | NULL preserved in storage | admin 360 | Partially connected | metrics-unknown, unknown-not-zero | Unknown becomes 0 inside Trust and the identity composite; success/failure ratios from <5 signals read as measured | M-C*, M-H* |
| E-14 | Financial Capacity | capacity.ts classifyFlow (genuine inflow only; paged) | capacity_metrics (+history, inputs_snapshot exclusions) | thin evidence -> NULL | Trust capacity component; identity composite; exposure | - | admin 360 | Connected and verified | capacity-classification (9) | Unknown capacity = measured zero in the Trust number (option D awaiting approval) | M-D* |
| E-15 | Held / owed / committed / available | financialExposure.ts | computed on read from accounts, EF debts, obligations | unknown list returned | view only | - | admin user view | Connected and verified | group-intelligence, integration-dataflow | Scheduled payments not included (stated) | M-D*, M-F08 |
| E-16 | Capital lots and deployments | capitalIntelligence ingestion (triggered from capacity.ts, reconciled by scheduler) | capital_lots; capital_deployments; capital_retention_metrics | FIFO allocation | capital_retention_metrics job; capitalDwell observer | provenance = transaction type only | admin user view (capitalDwell) | Connected and verified | capital-dwell (7), integration-dataflow | No decision consumer by design (settled decision 4) | M-E* |
| E-17 | Capital Dwell Time states | capitalDwell.ts | computed on read | idle/committed/circulating/deployed/withdrawn/unclassified; reversals excluded now | none | insufficient below 3 lots | admin user view | Dormant by design | capital-dwell, decision-consumers guard | Observer-only: idle capital earns no yield; no score/rule reads it | M-E* |
| E-18 | Group Behaviour row | groupBehavior.ts | group_behavior_metrics (+history) | linear score unchanged; 30-day window from dated events | Trust (circle_multiplier, circles); rules payout ranking (group_behavior_score ?? 0); Financial Identity (?? 0) | - | admin (group view reads it); Decision Snapshot inputs | Partially connected | group-intelligence, integration-dataflow | Missing row reads 0 in ranking and identity composite (frozen): see I-07/I-08 | M-F* |
| E-19 | Group Reputation | groupReputation.ts | computed per request | additive originalDefaults, paymentCompletionRate, obligationEvidence | - | - | routes/groups.ts reputation endpoints | Preserved and verified | group-intelligence | - | M-F01-F03, F-48 |
| E-20 | Group Health and composition | groupHealth.ts | groups.group_health_score; group_health_snapshots | formula unchanged; unknownCount additive | early-payout gate (>= 60) | unknown members still counted high-risk (frozen) | admin group view (composition) | Blocked pending approval | group-intelligence, decision-consumers | Unknown-member treatment is class D | M-G04, M-G08, M-G09 |
| E-21 | Collective obligation health | groupHealthEvidence.ts | computed on read | collective / active / removed / retention | none (not a Health input) | removed members reported apart, history kept | admin group view | Connected and verified | group-intelligence, integration-dataflow | Not an input to the Health score (class D) | M-G01-G07 |
| E-22 | Individual vs collective default attribution; leadership terms | groupDescriptiveEvidence.ts | computed on read | shares with denominators; leader's own record | none | no threshold | admin group view | Connected and verified | group-descriptive, integration-dataflow | Use as a rule is unapproved | M-F11, M-F13 |
| E-23 | Trust inputs and unknown inputs | trust.ts + trustUnknownInputs.ts | trust_engine.inputs_snapshot.evidence (+trust_engine_history) | formula unchanged; unknown_inputs_read_as_zero recorded | rules (bands), payout ranking tie-break, Decision Snapshots | - | admin 360 | Blocked pending approval | unknown-not-zero, trust-evidence | Unknown reads 0 (and one favourable path); option D awaiting approval | M-H*, M-F14 |
| E-24 | Verified KYC facts | KYC approval -> kyc_profiles / profiles | kyc_profiles; profiles (BVN/NIN one-way hashed) | - | financialIdentityRecord facts (no hashes) | - | admin user view | Connected and verified | financial-identity-record, integration-dataflow (no-hash test) | - | M-I* |
| E-25 | Financial Identity (legacy composite) | financialIdentity.ts | financial_identities (+history, snapshots, evidence, traits) | composite weights; confidence via evidenceConfidence | admin 360; auth display trust | - | admin 360 | Partially connected | financial-identity-record | Composite reads missing capacity/group as 0 (labelled legacy) | M-J* |
| E-26 | Four-part Financial Identity record | financialIdentityRecord.ts | computed on read | verified / observed / assessed / unknown; fi-record-v1 | none | - | admin user view | Connected and verified | financial-identity-record, integration-dataflow | Not persisted - Decision Snapshot dependency | M-J* |
| E-27 | Decision snapshots | decisionSnapshots.ts (ENABLE_DECISION_SNAPSHOTS off) | decision_snapshots | ranking inputs; missing marked | payout ranking / succession decisions | - | view_decisions permission only | Dormant by design | decision-snapshots suites | Stage 3 evidence (completed cycles, post-payout, identity record) is not yet in snapshots - recorded dependency, not started here | M-L* |
| E-28 | Referral, invitation, merchant, lending intelligence | - | - | - | - | - | - | Deferred by decision | - | Out of scope by existing decisions; referral reward mechanism untouched | M-K* |

## 3. Integration findings

| ID | Classification | Finding | Resolution |
|---|---|---|---|
| I-01 | Genuine integration defect - CORRECTED | Calculated Stage 3 outputs (lifetime completed cycles, capital dwell, exposure, four-part identity record, collective obligation health, descriptive group evidence) had no reader anywhere. | Read-only views `lib/intelligenceEvidenceView.ts`; admin routes `GET /admin/ops/people/:userId/intelligence` and `/groups/:groupId/intelligence`. |
| I-02 | Genuine integration defect - CORRECTED | The stored post-payout evidence in Group Behaviour had no consumer. | Returned as stored (with computed_at and version) next to a live recomputation by the user view. |
| I-03 | Genuine defect - corrected earlier (follow-up pass) | Four failure sites charged members for failures of unconfirmed cause. | Member-cause gate `emitSignalIfMemberCaused`. |
| I-04 | Genuine gap - BLOCKED pending approval (frozen) | Legacy contribution counters (Group Behaviour lifetime score, promotion-on-default, removal) ignore exemptions, attribution and dated obligation evidence. | None; needs a founder decision. |
| I-05 | Dormant pending migration (not a code defect) | `group_obligation_exemptions` and `failure_attributions` are unapplied, so the exemption overlay returns nothing in every environment: a confirmed non-member cause cannot yet reduce a personal default anywhere. | Apply to Chiuba-dev under the migration protocol after review. |
| I-06 | Intentional earlier design - flagged | Admin freeze (-0.3) and risk-flag-created (-0.15) emit negative behavioural signals regardless of the user's own conduct. | None; for founder awareness (unconfirmed administrative judgement affecting behavioural metrics). |
| I-07 | Genuine inconsistency - BLOCKED pending approval (frozen ranking) | Payout ranking reads a missing Group Behaviour score as 0 and a missing Trust score as the lowest band, while a member with no contribution history gets a neutral 0.5 consistency: unknown is handled three different ways. Decision snapshots do record missing inputs. | None; documented. |
| I-08 | Genuine gap - BLOCKED pending approval | The legacy Financial Identity composite reads missing capacity and Group Behaviour as 0. | None; the new four-part record keeps unknown separate. |
| I-09 | Not verified | History tables preserve `inputs_snapshot` (so stored post-payout and Trust evidence survive updates) - established by reading the trigger migrations only. | Needs a local-engine / Chiuba-dev check. |

Every disconnected or dormant item: **E-17 and E-27 are intentionally unused** (observer-only by settled decision 4; snapshots switched off). **I-01 and I-02 were genuine defects and are corrected. I-04, I-07, I-08 are genuine gaps in frozen policy areas (blocked). I-05 is dormant only because the migrations are unapplied.**

## 4. Lifecycle traces (what was actually exercised)

| Trace | Exercised end to end in isolated tests |
|---|---|
| Contribution -> obligation events -> classification -> Group Behaviour evidence | integration-dataflow (obligations seeded, pipeline run, stored evidence asserted) |
| Payout transaction + ledger -> payout time -> pre/post split -> stored evidence -> admin view | integration-dataflow (backed and unbacked payout, no payout, rerun idempotency, unreadable ledger) |
| Rotation completion evidence -> lifetime completed cycles (user and group, verified vs attested) | completed-cycles, integration-dataflow |
| Failed payment -> attribution -> signal gate | failure-attribution (gate and record), source-level check of the four sites |
| Early / reassigned payout event -> descriptive evidence -> group view | integration-dataflow |
| Capital lots/deployments -> FIFO states -> view | capital-dwell, integration-dataflow (block shape) |
| KYC facts -> four-part record -> view without hashes | financial-identity-record, integration-dataflow |
| Trust inputs -> unknown list -> stored evidence block | unknown-not-zero, trust-evidence |
| Not exercised end to end: capacity classification -> Trust number on a real engine; the history triggers; the evidence-log triggers | needs levels 3-4 |

## 5. Exposure

Calculated and now readable by an authenticated admin (existing admin guard; read-only; no write verbs; no identity numbers/hashes/provider refs - tested): completed cycles, post-payout (stored + live), capital dwell, exposure, identity record, collective obligation health, payout positions, reassigned payouts, leadership, default shares, composition.
Calculated but **not exposed to members** (admin only; member-facing exposure would be a product decision): all of the above.
Calculated but **not persisted** (computed on read; Decision Snapshot dependency): completed-cycle counts, capital dwell, exposure, four-part identity record, descriptive group evidence, collective health.

## 6. Decisions still required
Trust unknown-input option (D recommended); cold-start NULL consequence; the six attribution operating rules (who records; who confirms a member cause; evidence sufficient per cause; time limit for unresolved; conflict resolution; automatic exemption link); whether completed-cycle counts or post-payout may ever influence decisions; handling of I-04/I-07/I-08 (frozen areas); awareness of I-06; member-facing exposure; applying the two migrations to Chiuba-dev. Stage 1 blockers D-S1-01/02/08 remain OPEN.

## 7. Database-verification requirements (not done)
Local engine then Chiuba-dev: evidence-log triggers and exemption/attribution constraints; history-trigger preservation of `inputs_snapshot`; paged capacity classification on realistic volumes; post-payout loader on real payouts; the two read routes under real permissions; the read-only SQL in STAGE3_FOLLOWUP section 2.4 to size Trust unknowns.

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

**Stage 3 closure update (2026-11-03).** F-DB-1 is **applied and verified on Chiuba-dev** (migration `20261103110000`; `STAGE3_LOCAL_DB_VERIFICATION_2026-11-03.md` section 8): I-09 (history preserves `inputs_snapshot`) is now confirmed on the real hosted schema, and the append-only gap is closed for the seven history tables. Every Stage 3 output now has a named calculation version (`lib/intelligenceVersions.ts`, returned by both admin views). Unchanged and still open: E-04/I-04 and I-12 (legacy counters; staged FD-01), I-07/I-10 (unknown handling in ranking and Group Behaviour), I-08 (legacy composite), F-DB-3, and E-05's Chiuba-dev application (attribution/exemptions, outside today's authorisation). **Stage 3 status: complete** (matrix Section 19). Next: `STAGE4_DECISION_SNAPSHOT_HANDOVER_2026-11-03.md`.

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


---

## Stage 3B Part 2 update (2026-11-04) — the new flows

**Obligation assessment (request-driven, no timer):** `decision (early-payout check in rules.ts / promotion check in payoutEngine.ts)` -> only if its own switch or the observe switch is on -> `obligationAssessment.assessMemberObligations(user, group, legacy counters)` -> loads dated obligation events and exemptions -> `classifyAll` -> `resolveObligations` -> **exactly one source** (evidence / counters / unavailable) with reason and sufficiency -> `decideFromResolved` (pure) -> the consumer uses it only if its own switch is on; otherwise the legacy counter result stands and, in observe mode, a difference line is logged. A read failure becomes "evidence unavailable", never a favourable answer. The gateway holds no state (no cache), so there is no stale result; it imports only classification, exemptions and the resolver, none of which import a consumer, so there is no cycle.

**Administrative outcomes (D7):** AML-case clear / fraud-flag resolve / dispute resolve / chargeback deny -> operational event and case record as before -> `emitSignal` returns at once for those four rule ids (no behavioural signal written) -> metric reads also skip old rows with those rule ids. Nothing is deleted.

**Attribution (Chiuba-dev):** tables now exist; recording is open to roles holding `record_failure_cause` (none yet), confirmation needs `confirm_failure_attribution` by a different person (held by `risk_officer`), the database refuses self-confirmation and any edit/delete/truncate. Still no consumer reads attribution to exempt a member (M-F13 is a Class D decision).

---

## Stage 3B execution programme (2026-11-04) — batch flows

**Counter-reading consumers (removal, ranking, Group Behaviour, Group Health):** consumer requests an assessment -> `effectiveCountersFor(consumer, scope, legacy counters)` -> if neither the consumer's switch nor observe is on, **returns null at once and reads nothing** (consumer keeps its legacy expression) -> otherwise `assessObligationsBatch(scope)`: ONE paged read of the evidence log for the group (or one user's groups) and ONE chunked read of exemptions -> classify -> each member resolved from its own slice to exactly one source -> observe mode: one summary log line, returns null; switch on: per-member effective counters (unique obligations; recovered = made once; only a current personal default = missed; consecutive = trailing unrecovered personal defaults). **Failure is all-or-nothing:** if the log or exemptions cannot be read every member gets evidence=null (counters, or unavailable); partial evidence is never used. No timer, no cache, no module state; no cycle (the gateway imports only classification, exemptions, the resolver and one config constant).
**Corrections (prepared, not applied on Chiuba-dev):** an overturned, confirmed member finding -> `correctStep` (explicit key `correct_failure_attribution`) -> one append-only row linked to the finding -> `effectiveAttribution(rows, corrections)` returns `original` (unchanged) and `effective` (the member finding no longer counts; a replacement non-member cause counts only with its required evidence). No positive signal is created; the original signal stays.
**Financial Identity:** `buildFinancialIdentityRecord` -> `compareIdentityDualRun` (pure) -> operator view only. Not stored, not a decision input.

---

## Stage 3B Part VII follow-through (2026-11-04) — what changed in the flows

**Adverse decisions and undated evidence:** a consumer asks the gateway -> the resolver reports, per member, how many unrecovered personal defaults are **qualified** (dated, certain) versus **baseline-only** or **uncertain** -> `decideFromResolved` returns yes only for qualified defaults; otherwise **Unknown** -> the consumer keeps the **legacy** outcome (it neither relieves nor adds a restriction); effective counters count unqualified defaults only up to the legacy count. Recovered and exempt obligations never create an adverse decision. Baseline rows stay in the log and in every report.
**Corrections:** admin guard (real auth + membership + role) -> `POST /admin/failure-attributions/:id/correct` (explicit key; not the finding's recorder or confirmer) -> `correctStep` -> one append-only `failure_attribution_corrections` row (unique per withdrawal; deterministic key, so duplicates are replays) -> `effectiveAttribution(original rows, corrections)`. **Metrics:** `behavioral_signals` rows are read; those produced by a confirmed member finding (key `<subject>:<rule>:<user>`) whose finding is overturned are skipped for current conduct; nothing is written back to the signals.
**Dual-run:** comparator (read) -> optional `recordDualRun` (nothing calls it) -> `financial_identity_dual_runs` (migration not applied).
**Trust comparison:** `trustThreeState.ts` mirrors the Trust arithmetic for comparison only; imported by no running module.

---

## Stage 3B final closure execution (2026-11-04) — the new flows

**Resolving a conflict (compare-and-set):** reviewer (explicit resolve key) loads the subject -> `resolveStep` sends its resolution with `conflict_basis_id` = the latest row id it saw -> the database guard accepts only if that is still the latest row (else 40001) and a unique index lets one resolution per state commit (else 23505) -> the loser receives an explicit 409 and the attempt is written to the admin audit log; nothing is overwritten. Without the migration the insert falls back to the earlier behaviour.
**Trust band for a decision (switch `TRUST_THREE_STATE_ENFORCEMENT`, default OFF):** consumer reads the stored Trust row (score + recorded input states) -> `trustStateFromStored` -> `measured_favourable` / `measured_unfavourable` / `insufficient` -> only a measured state yields a band; insufficient yields no band: group creation and early payout refuse as "not yet assessable"; ranking skips the Trust criterion for the WHOLE set if anyone lacks a band; the peer-trust average ignores that peer. The numeric score is carried only as `auditScoreNotForDecisions`.
**Activation (switch `INTELLIGENCE_AUTO_ACTIVATION`, default OFF):** new dated evidence (end of missed-contribution detection, run through the tracked background helper) or an operator -> `loadReadinessFacts` (whole log, memberships, groups, active holders of the explicit attribution keys; any failure = unreadable = not ready) -> `evaluateReadiness` PER CONSUMER (integrity; dated-evidence floor on the consumer's own unit; no unexplained counter drift; recorder and a different confirmer assigned) -> `applyReadiness` appends one row to `intelligence_activation_log` only when the state changes (idempotent key; predecessor must be the consumer's latest row) -> consumers ask `consumerActive`: env `false` = off, env `true` = on, otherwise the mechanism switch and the latest recorded decision (no database read at all while the mechanism is off; any failure = off).
**Metrics and overturned findings:** `behavioral_signals` rows from a confirmed member finding (key `<transactionId|subjectType|subjectId>:<rule>:<user>`) whose finding is withdrawn or corrected are skipped for current conduct; administrative-outcome rows are skipped; nothing is written back.
**Batch loader:** one paged evidence read per scope; exemptions looked up only for obligations that were missed; classification with one shared Lagos-day formatter; any failed read makes every member in the batch use the legacy counters.

---

## The eight remaining actions (2026-11-04) — flow changes

**Decision snapshots and Trust (switch `TRUST_THREE_STATE_ENFORCEMENT`, OFF):** payout-order capture -> the single-statement ranking read -> (switch ON only) read the stored Trust rows the live ranking reads, fail closed on error -> each member's three-state result -> the same all-or-none skip as the live ranking -> candidates record `trust_state`, `trust_criterion_skipped`, `trust_band_rank` (null when skipped) and the score only as `trust_score_audit_only`; the recorded inputs and policy versions carry `trust_three_state` and the treatment version. With the switch OFF the recorded inputs, key and policy versions are exactly what they were, and a recorded input without the flag always rebuilds with the legacy arithmetic. Group-create eligibility capture follows the same rule and reproduces the live refusal with `TRUST_EVIDENCE_INSUFFICIENT`.
**Activation log:** `applyReadiness` appends to `intelligence_activation_log` (on Chiuba-dev, empty, mechanism OFF); the first row per consumer and each successor are single-writer by unique index plus the guard; `consumerActive` reads the latest row only when the mechanism is on.
**Resolution:** the compare-and-set column and guard are live on Chiuba-dev; a resolution names the latest state it saw.
**Correction notice (proposal only):** after a non-replayed correction -> find the member and the obligation (group name + cycle number) -> one event `attribution_finding_overturned` (canonical GS-51) with four display-safe fields -> template. Not wired; frozen registry unchanged (149 events).
**Dual-run:** unchanged (comparator on read; persistence awaiting the retention decision).

---

## Closure areas (2026-11-05) — flow changes

**Readiness for an operator:** `GET /admin/intelligence/readiness` (any active admin) -> `loadReadinessFacts` (read-only, fails closed) -> `evaluateReadiness` per consumer -> response with the four conditions and their explanations, the last recorded activation decision (id, decision, reason, time) and the state of each manual switch; **counts only, no person, group or admin id**; writes nothing. `POST /admin/intelligence/readiness/evaluate` (`manage_system`) -> `evaluateAll` -> a transition is recorded only if `INTELLIGENCE_AUTO_ACTIVATION` is on, otherwise `report_only`; the evaluation is written to the admin audit log (no entity id: that column is a uuid).
**Readiness evidence:** an obligation counts toward the evidence floor only if it is decided, not from a baseline snapshot, and carries no uncertainty flag.
**Verification-script admins:** the scripts that insert an admin per run now delete the rows they inserted (suspense/reversal and operating-account scripts fixed; six support-role scripts still to do).
**Correction notice (proposal):** notification is called through `safeNotifyCorrection` AFTER the correction has committed; a failure is logged and swallowed; the module has no write path to findings, corrections or signals.

---

## Delegated-window changes (2026-11-05) — flow

**Trust write (changed):** `triggerTrust` still computes the unchanged score and band from the same inputs. New: it classifies the inputs (`trustInputStates`); if any is not measured, the band-derived capabilities written to `trust_engine` (`early_payout`, `emergency_access`, `emergency_loan_limit`) are stored as not granted, and the snapshot records `capabilities_withheld_for_insufficient_evidence`. The `emergency_fund_eligible` event therefore cannot fire from insufficient evidence. Readers are unchanged: with `TRUST_THREE_STATE_ENFORCEMENT` ON they withhold the band from the stored states; with it OFF they read the stored flags as before.
**Decision snapshot (changed):** when a ranking or eligibility decision is recorded, `decisionComponents` adds `inputs.intelligence_components` (contributing components with kind, state, window and as-of; non-contributing components named; unknown/insufficient subjects with what the decision treated them as; what was not captured). The block is built from inputs the decision already captured (pure, no database access), is excluded from the idempotency key, and is immutable with the rest of the snapshot. `explainDecision` reads a stored snapshot and answers the thirteen explanation questions, reporting `not_recorded` for snapshots written before this change.
**Readiness evaluation record (proposed, not applied):** `evaluateAll` -> per consumer `evaluateReadiness` -> `applyReadiness` (transition log, unchanged) -> `recordEvaluation` (only when `INTELLIGENCE_EVALUATION_LOG` is ON; fail-soft; counts only) -> `intelligence_activation_evaluations`. A failed record changes nothing.
**Recomputation tool:** `scripts/stage3b_trust_recompute_chiuba_dev.ts` runs only through the exact-script exception in `tests/guard/approved-script-exceptions.json`; dry run by default; apply needs `applyApproved`; notification events are captured, never emitted; the only table written is `trust_engine`; a verified backup of the prior rows is written before any apply.


---

## Snapshot capture flow after the eighth pass (2026-11-05)
**Ranking:** `decidePayoutOrderRecorded` -> `decision_payout_ranking_inputs` (one statement = one database snapshot; now also returns, per member, the Trust confidence band and score, observation window, model version and cold-start flag **only when the Trust row carries the engine's evidence block**, plus Group Behaviour's stored window) -> optional three-state treatment -> `buildPayoutRanking` (pure) -> `rankingComponents` (pure: contributed / did-not-contribute, states, confidence and observation summaries, unknown and inconsistent lists) -> `record_decision_snapshot` (atomic, idempotent by decision key; the component block is not part of the key). **Eligibility:** inputs captured before the rule runs; for group creation the stored Trust record's confidence and window are captured through the application read under the same evidence-block rule. **Explain:** `explainDecision` -> stored snapshot only; older snapshots report "not captured in this block version".


---

## Final closure pass (2026-11-06): flow changes
**Statement request:** `POST /wallet/statement/download-request` validates the date range, then `endDateIsInFuture(endDate)`: a plain `YYYY-MM-DD` is compared with today's **Lagos** date (a full timestamp keeps the exact comparison). **Evaluation record:** `evaluateAll` -> per consumer `evaluateReadiness` -> `applyReadiness` (transition log) -> `recordEvaluation` (only with `INTELLIGENCE_EVALUATION_LOG`; fail-soft; counts only; one row per consumer, result and UTC day) -> `intelligence_activation_evaluations` (applied to Chiuba-dev). **Trust change capture:** a database trigger writes a Decision Snapshot on any band or maturity change, independent of the application switch. **Fresh environment:** prerequisites -> baseline -> later tracked migrations (never the held one) -> optional curated reference data.
