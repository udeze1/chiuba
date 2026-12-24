# CHIUBA — Four Foundational Operating Principles: framework, implementation map, gaps, launch and monitoring (2026-11-30)

**Status of this document:** inspection and documentation only. No code, migration, database write, fee, reserve, threshold, payout rule or eligibility rule was changed. Nothing here is approved except what the central register (`docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md`, Part 10, **D-FP-01**) records as approved: the strategic direction. Every status below is a statement about the repository, not about production. Statuses use the project vocabulary: CLOSED · IMPLEMENTED NOT VERIFIED · PARTIAL · OPEN · BLOCKED · DEFERRED · BLOCKED — PRODUCTION API REQUIRED.

**Evidence base:** code read in `backend/src` (routes/groups.ts, lib/rules.ts, payoutEngine.ts, payoutRanking.ts, payoutDraw.ts, groupCycles.ts, groupCalendar.ts, groupMembership.ts, groupAdmission.ts, groupLimits.ts, groupHealth.ts, financialExposure.ts, obligation*.ts, groupObligationEvidence.ts, postPayoutPerformance.ts, rankingEvidence.ts, groupDescriptiveEvidence.ts, groupReputation.ts, groupMoneyReconciliation.ts, rotationCompletion.ts, payoutHold.ts, reconciliation.ts, scheduler.ts, config/groupSavingsConfig.ts), the baseline schema `supabase/baseline/chiuba_schema_baseline_2026-11-20.sql`, the app screens in `src/screens/groupsavings/`, the ops dashboard pages, and the launch documents named in Section 7. **Nothing was run, deployed or queried on any database.** Where a file was not read in this pass it is called "not inspected".

**Standing facts that shape every section** (from `docs/launch/` and the six-pillar report of 2026-11-29): nothing is deployed; no scheduler, notification worker or approved runtime exists, so missed-contribution detection, automatic payouts, reminders and reconciliation do not run continuously anywhere; no real VFD flow has ever run; five local worktrees are unpushed. A capability marked IMPLEMENTED NOT VERIFIED below is code and disposable-database evidence only.

**Founder statements of 2026-11-30 (legal-documents session), recorded here for traceability, NOT yet approved as register decisions:** (a) the Emergency Fund will be switched OFF in the app before launch; (b) if a member misses, the recipient receives the amount actually collected that cycle; (c) only Chiuba can remove a member, only after 2 misses in a row; (d) a removed or departed member who has not been paid gets their own contributions back minus fees at the end of the rotation, after the others are paid; (e) what a member owes stays owed after leaving or removal; (f) at launch groups are set up by Chiuba for existing savings groups, no public joining. The code does NOT yet match (a)–(e); see gaps FP-B03, FP-B04, FP-R03.

---

## 1. The operating framework in one page

Chiuba runs a group's money for a community that already trusts itself. The four principles are one loop, not four features:

| Principle | The question it answers | What it must make true |
|---|---|---|
| **1 Matching** | Are the right people, amounts, cadence and payout positions in this group? | A group is formed from people whose evidence and circumstances fit it, by explicit rules that a member can be told. |
| **2 Balancing** | Can this group meet what it has promised, in money that has actually settled? | Expected, committed, available and settled money are never confused; a shortfall is visible the day it exists. |
| **3 Risk management** | What could stop the group paying, and how early do we know? | Late and missed payments, post-payout exposure and concentration are measured; each has a defined human response. |
| **4 Trust & transparency** | Can every member see and verify what happened, and can nobody falsify it? | Records come from the ledger, not from people; rules and delays are explained; there is a route to dispute. |

How they reinforce each other:
- **Matching sets the risk the group starts with.** A mis-sized contribution or a badly composed group raises the chance of shortfall before any cycle runs.
- **Risk management feeds Balancing.** An early warning is only useful if it can be turned into "this cycle will be ₦X short on date Y".
- **Balancing is the test of whether Matching and Risk worked.** If settled funds cover the payout, the group was suitably formed and monitored; if not, that is the lesson for the next group.
- **Transparency makes all three accountable.** It is the only thing that lets a member see why they were placed where they were, why a payout is held, and what was done about a miss.
- **Learning closes the loop.** Completed-group outcomes are evidence for the next Matching decision, but only as observed evidence, never as a guarantee or a score treated as proof of capacity.

**Boundary stated once:** a TrustScore is an information provider. It is not a risk-management system, not proof of repayment capacity and not a prediction of future behaviour. No automated matching, restriction or risk-based decision is introduced by this framework.

---

## 2. The group lifecycle through the four principles

| # | Lifecycle step | Matching | Balancing | Risk management | Trust & transparency | Status today |
|---|---|---|---|---|---|---|
| 1 | Group creation and assessment | Creator must hold a Trusted+ band, contribution capped by band ceiling (`GROUP_CONTRIBUTION_LIMITS`), min ₦500, 5–20 members, max 2 groups led (`rules.ts` `group_create`) | none yet (no group-level obligation view) | EF-debt gate on creating (to be removed with the EF) | Group rules and limits shown at create | IMPLEMENTED NOT VERIFIED. At launch Chiuba sets groups up (public joining and invitations flags are off), so creation is operationally manual |
| 2 | Member onboarding | Admission only by migration/Chiuba path while `ENABLE_PUBLIC_GROUP_JOINING` and `ENABLE_GROUP_INVITATIONS` are false; `admit_member_atomic` re-checks status, capacity and membership limit (max 2 active groups) | — | Join gate has EF-debt and membership-limit checks only; no capacity or fit check | Consent, KYC tier required before wallet use | PARTIAL |
| 3 | Group composition and contribution setup | Composition gate (min low-risk / max high-risk members, health floor 60) exists but `ENFORCE_ON_ACTIVATION=false`: "Beta groups are manually vetted operationally" | Group pool and EF accounts created per group | Composition health computed and stored, informational | Contribution amount, fee (₦100) and total shown before paying | PARTIAL. The manual vetting procedure is not documented anywhere I found |
| 4 | Savings cycle activation | One cycle per member; payout order set once by the Rule Engine (`rankPayoutOrder`): lexicographic criteria, ties broken by a reproducible seeded SHA-256 draw, leader cannot choose | Schedule of expected contributions and payout dates committed (`group_cycles`) | — | Order is reproducible and auditable; decision snapshots can record it (flag OFF) | IMPLEMENTED NOT VERIFIED |
| 5 | Ongoing contribution monitoring | — | Contribution only counts when a successful ledger transaction exists (claim + atomic RPC); `checkGroupPools` compares pool balance to transaction history | `group_missed_contribution_detection` job, 3-day grace, consecutive-miss counters, reminders | Member sees own status; leader sees follow-ups; ledger is the source | IMPLEMENTED NOT VERIFIED; the job has never run in a deployed runtime |
| 6 | Risk detection and intervention | — | — | Free-rider flag + prediction log, group health recompute on every event, EF reliance flag, follow-ups queue (leader-only) | Notifications to members; no member-visible group-wide status | PARTIAL |
| 7 | Payout preparation and execution | Recipient from the schedule; automatic promotion only when the scheduled recipient has a current miss; no leader action possible | Pool must cover the payout; otherwise the payout fails and retries; held when recipient wallet is restricted (`payoutHold`) | Pending-payout classifier, frozen-recipient race fix | Payout hold and pool-insufficient notifications | PARTIAL: shortfall rule differs from founder rule (FP-B03) |
| 8 | Reconciliation and cycle completion | — | `checkGroupPools`, group money outcome reconciliation job, `rotationCompletion` (a rotation is complete only when every payout is ledger-backed and exactly once) | Reconciliation findings | Admin trace by reference | IMPLEMENTED NOT VERIFIED |
| 9 | Learning from completed groups | Completed circles feed Group Behaviour / Trust inputs | — | `postPayoutPerformance`, obligation evidence, `groupDescriptiveEvidence` are observer-only | Descriptive evidence has no consumer | PARTIAL by design: nothing may decide from them without founder approval |

---

## 3. Codebase implementation map, by principle

### 3A. MATCHING

| Matching decision | Mechanism today | Type | Evidence | Status |
|---|---|---|---|---|
| Suitable member → group | Admission only through Chiuba-run paths at launch; the join rule checks membership limit (2 active groups) and EF debt only. Public joining, invitations, join requests exist as code but are switched off by config constants | **Manual** at launch (rule-checked admission, human choice of who) | `groupSavingsConfig.ts` flags; `groupAdmission.ts`; `routes/groups.ts` `/join`, `/invites/*`; migration path `groupMigration.ts`, `group_migration_*` tables | IMPLEMENTED NOT VERIFIED |
| Member → contribution amount | Creator picks the amount; ceiling by creator's Trust band (Trusted ₦300k, Respected ₦650k, Elder ₦1m), floor ₦500. **No check of a joining member's capacity against the amount** | Rule-based for the creator only; **not implemented** for members | `rules.ts` `group_create`; `capacity.ts` computes capacity metrics but no decision module reads them for joining | OPEN |
| Member → cycle length and cadence | Frequency chosen at creation (daily/weekly/biweekly/monthly); cycle count = member count (activation requires members, target and planned cycles to agree) | Creator's choice; **no fit guidance** | `routes/groups.ts` `/create`, `/activate` | PARTIAL |
| Member → payout position | Rule Engine `rankPayoutOrder` at activation; lexicographic criteria (`payoutRanking.ts`), seeded reproducible tie-break (`payoutDraw.ts`); promotion on default and paid early access use the same engine; leader never decides | **Rule-based, data-supported** | `rules.ts`, `payoutEngine.ts`, `rankingEvidence.ts` (observer-only shadow of an unknown-aware order, not live, FD-03) | IMPLEMENTED NOT VERIFIED |
| Group composition / compatibility | Composition breakdown by member risk category (from Trust score), health score; gate OFF for MVP | **Data-supported, not enforced** | `groupHealth.ts`, `rules.ts` `checkGroupComposition`, `GROUP_HEALTH_CONFIG` | PARTIAL |
| Member financial capacity and behaviour | `capacity_metrics`, `behavioral_metrics`, `group_behavior_metrics`, `trust_engine` (+ history tables), obligation evidence, group reputation (per member × group) | Data exists; **three-state Trust enforcement is behind an env switch** (`TRUST_THREE_STATE` style switch, "true" turns on; hosted value not verified) | `capacity.ts`, `trust.ts`, `trustThreeState.ts`, `groupReputation.ts` | PARTIAL |
| Discovery | `/groups/discover`, `/:groupId/public-preview` | Present but unusable while public joining is off | `routes/groups.ts` | DEFERRED by configuration |

DB tables: `groups`, `group_members`, `group_rotations`, `group_rotation_members`, `group_migration_checkpoints`, `group_migration_members`, `group_invitation_links`, `capacity_metrics`(+history), `trust_engine`(+history), `group_behavior_metrics`(+history), `group_health_snapshots`, `decision_snapshots*`. Screens: `CreateGroupScreen`, `GroupDetailsScreen`, `GroupInvitesScreen`, `AvailableGroupsScreen`. Ops: `GroupsListPage`, `GroupDetailPage`, `MigrationsListPage`, `MigrationDetailPage`. Docs: `GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md`, `GROUP_HEALTH_RENEWAL_PROPOSAL.md`, `PRODUCT_DECISIONS.md`, `post-launch/invitation-network-and-emergency-loans.md`.

### 3B. BALANCING

Four different quantities must never be shown as one number:

| Quantity | Meaning | Where it exists today |
|---|---|---|
| **Expected** | What members are scheduled to pay this cycle and over the rotation | `group_cycles`, `group_cycle_contributions` (one row per member per cycle) |
| **Settled** | What actually reached the group pool, per the ledger | pool account balance via `ledger_entries`; contribution counts only with a successful transaction; reconciled by `checkGroupPools` against transaction history |
| **Committed** | What is already owed out: the next payout, plus per person pending obligations | payout amount from the schedule; per person `financialExposure.ts` (held / owed / committed / available) |
| **Available** | Settled minus committed | per person only (`financialExposure.ts`, read model, "no decision reads it"); **no group-level equivalent found** |

| Item | Mechanism | Evidence | Status |
|---|---|---|---|
| Contribution settles into the pool atomically with fee and (until switched off) the 3% Emergency Fund split | one atomic RPC; duplicate protection by database claim | `routes/groups.ts` `/contribute`; `contributionClaim.ts`; frozen Payments Hardening | IMPLEMENTED NOT VERIFIED |
| Pool vs expected | `checkGroupPools` recomputes expected pool/EF balances from transaction metadata | `reconciliation.ts` | IMPLEMENTED NOT VERIFIED (never run on a deployed runtime) |
| Unknown outcomes settled only by the ledger | `groupMoneyReconciliation` job | `groupMoneyReconciliation.ts`, scheduler `group_money_outcome_reconciliation` | IMPLEMENTED NOT VERIFIED |
| Payout when pool is short | Today the payout **fails with "Insufficient pool balance"**, notifies, and retries; Emergency Fund cover tops it up if enabled; **no partial payout of collected amount** | `payoutEngine.ts` ~l.340–520 | OPEN against founder statement (b) |
| Payout can never run without ledger backing; completion requires every payout ledger-backed exactly once | `rotationCompletion.ts`, atomic payout RPC, `payoutHold.ts` | files named | IMPLEMENTED NOT VERIFIED |
| Settlement and payment timing from the provider | deposits and webhooks via VFD | provider docs | BLOCKED — PRODUCTION API REQUIRED |
| Emergency Fund accounting and obligations | full debt attribution/repayment machinery exists | `emergencyFundDebt.ts`, `group_emergency_fund_debts*`, `checkEmergencyFundDebt` | IMPLEMENTED NOT VERIFIED, **to be switched off by founder before launch**: accounting, reconciliation check and gates must be confirmed consistent with "off" (FP-B04) |
| Liquidity coverage / contingency | Treasury float and `availableLiquidity` are Chiuba-level, not a group guarantee. Chiuba capital to absorb defaults is **not assumed** | `treasury.ts` | BY DESIGN: no guarantee |
| Group-level exposure | none computed | — | OPEN (FP-B01) |
| Stalled rotation / removed recipient with no substitute | reproduced (FI-045) | `launch/CHIUBA_FINANCIAL_INTEGRITY_FINDING_REGISTER.md` | OPEN, founder decision pending |
| 56 pending payouts classified 36 / 18 / 2 | reconciliation package, not run | six-pillar report, Pillar 4 | AWAITING FOUNDER |

### 3C. RISK MANAGEMENT

| Risk | Signal / mechanism today | Evidence | Status |
|---|---|---|---|
| Late and missed payments | `classifyContributionTiming` (paid_early / on_time / late / recovered / missed); 3-day grace; missed-detection job writes `missed` atomically and updates counters | `groupCalendar.ts`, `groupCycles.ts` | IMPLEMENTED NOT VERIFIED (job never deployed) |
| Member payment behaviour | Obligation evidence log (every obligation due, paid, missed, recovered), classes, exemptions model; group reputation per member × group; behavioural/trust metrics | `obligation*.ts`, `groupObligationEvidence.ts`, `groupReputation.ts` | evidence layer IMPLEMENTED NOT VERIFIED, observer-only; decision consumers each behind their own OFF switch |
| Group contribution reliability | `group_health_snapshots`, health recompute on every join/leave/contribution/miss/removal | `groupHealth.ts` | IMPLEMENTED NOT VERIFIED, informational |
| Payout position exposure | descriptive payout-position and early/reassigned-payout evidence | `groupDescriptiveEvidence.ts` | observer-only, no consumer |
| Outstanding obligations after payout | `postPayoutPerformance.ts` measures it (observed, not a rule). **Nothing tracks what a departed or removed member still owes** | `postPayoutPerformance.ts`; none for departed members | PARTIAL / OPEN (FP-R03) |
| Concentration and correlated risk | individual vs collective attribution of group defaults (shares reported, no threshold); `cross_account_intelligence` job (not inspected); no group-exposure or shared-member/same-leader concentration metric | `groupDescriptiveEvidence.ts`, scheduler | OPEN (FP-R04) |
| Early warning | reminders (due, overdue nudge, payout-turn approaching), leader follow-ups (leader-only), free-rider flag + prediction log with accuracy tracking, EF reliance flag, ops `RiskCompliancePage` (not inspected in detail) | `groupCycles.ts` reminders, `routes/groups.ts` `/follow-ups`, `predictions.ts`, `rules.ts` | PARTIAL |
| Default and recovery | removal after 2 consecutive misses via `removeDefaultingMember` (leader succession atomic); EF debt recovery by payout deduction (switching off). Recovered-miss resolver, excuse and platform-failure grace are built but OFF or undecided | `groupMembership.ts`, `obligationResolver.ts`, FI-045…FI-051 | PARTIAL, five founder decisions outstanding (Pillar 5) |
| Financial exposure and shortfall | per person only | `financialExposure.ts` | PARTIAL |
| Score is not risk management | Trust band gates early payout and group creation only; Rule Engine is sole decider; decision snapshots (record why) exist, flag OFF | `rules.ts`, `decisionSnapshots.ts` | BY DESIGN, stated boundary |

### 3D. TRUST & TRANSPARENCY

| Item | Mechanism | Evidence | Status |
|---|---|---|---|
| Accurate records | immutable hash-chained ledger; audit/evidence foundation (D-AUD-01..07) | `ledger.ts`, baseline triggers, `AUDIT_AND_EVIDENCE_FOUNDATION.md` | IMPLEMENTED NOT VERIFIED on a hosted runtime |
| Payment verification | status `paid` requires a matching successful transaction (guard prepared, migration `20261130100000`, NOT installed); screen shows success only when confirmed (FI-040) | six-pillar Pillar 3 | PARTIAL |
| Leader cannot falsify, alter or authorise | `/payout` returns "system-driven"; leader cannot set order (`payout_order_type` removed); no leader route writes contribution status or ledger; leader powers = edit name/location, activate, dissolve while forming, invite, transfer leadership | `routes/groups.ts` l.940–965, 1565–1600 | IMPLEMENTED NOT VERIFIED. Database-level proof that a leader's own session cannot write cycle rows was not inspected here |
| Member-visible group records | members see the schedule (cycle, payout position, recipient name, status), their own reputation, group preview (names, counts of contributions made). **Per-member "who paid this cycle" is visible to the leader (follow-ups), not to all members** | `/schedule`, `/follow-ups`, `GroupDetailsScreen`, `GroupLeaderDashboardScreen` | PARTIAL; founder statement says the app should show who didn't pay (FP-T01) |
| Payout progress and status | schedule status, payout hold/pool-insufficient events | `payoutHold.ts`, `payoutEngine.ts` | PARTIAL; held-payout wording undecided (FI-043) |
| Clear group rules | legal documents rewritten 2026-11-30 (commit `05be9a6`); in-app How It Works screen | `docs/legal/*`, `HowItWorksScreen` | PARTIAL: documents describe the founder rules that the code does not yet implement |
| Dispute resolution | support tickets, chargeback cases, internal dispute tracker; **no dispute route for a missed contribution, removal or debt; no reinstatement**; support not operated (363 tickets unassigned, no owner) | FI-052…FI-056 | OPEN |
| Reminders and delay explanations | notification platform (frozen); SMS Termii (sender ID approval pending per code comment), push via Expo; WhatsApp mock-only | `notificationProviders.ts` | BLOCKED — PRODUCTION API REQUIRED for real delivery; nothing runs without the runtime |
| Why a decision was made | decision snapshots and explanations, feature OFF; retention/privacy not approved (D-S2-06) | register Part 8 §C | DEFERRED |

---

## 4. Gap and dependency register

IDs `FP-…` are new in this document. Each needs a founder decision or an approved engineering task before anything changes. "Launch-critical" is marked **L**; others mature after launch **P**.

| ID | Gap | Principle | Evidence | Status | Depends on / blocker | L/P |
|---|---|---|---|---|---|---|
| FP-M01 | No documented vetting procedure for launch groups (who checks what before Chiuba sets up a group) | Matching | composition gate OFF; "manually vetted operationally" comment | OPEN | founder defines criteria and owner | **L** |
| FP-M02 | No member capacity vs contribution amount check or guidance at join | Matching | `rules.ts` join has no capacity step | OPEN | evidence from real groups; founder decision: advisory or restrictive; no automation without approval | P |
| FP-M03 | No cadence/duration fit guidance | Matching | creator free choice | OPEN | same | P |
| FP-M04 | Unknown-aware payout ranking (FD-03) not live | Matching | `rankingEvidence.ts` observer-only | DEFERRED | founder decision | P |
| FP-M05 | Trust three-state enforcement switch and group composition gate both off; hosted values unverified | Matching | env switch, `ENFORCE_ON_ACTIVATION=false` | OPEN | founder decision per switch | **L** (decide, even if "stay off") |
| FP-B01 | No group-level expected / settled / committed / available view (member-facing or ops) | Balancing | only per-person `financialExposure.ts` | OPEN | read-model design; no new numbers | **L** (ops view) |
| FP-B02 | Runtime not deployed: detection, payouts, reminders, reconciliation do not run | Balancing, Risk | OW-91, six-pillar §D | BLOCKED | approved hosted runtime | **L** |
| FP-B03 | Shortfall rule: code fails the payout and retries; founder rule is "recipient receives what was actually collected" | Balancing | `payoutEngine.ts` | OPEN | change to frozen payout engine needs impact analysis and approval | **L** |
| FP-B04 | Emergency Fund switch-off not implemented: 3% skim, cover, debt, eligibility gates, reconciliation check all active | Balancing, Risk | `routes/groups.ts` l.540, `payoutEngine.ts`, `rules.ts` | OPEN | frozen EF Debt layer; impact analysis and approval; decide what happens to any EF balance already held | **L** |
| FP-B05 | Refund of unpaid departed/removed members at end of rotation not implemented | Balancing, Trust | no refund path except admin dissolution | OPEN | decisions D-S1-04, atomic idempotent design | **L** |
| FP-B06 | Stalled rotation when a removed recipient has no substitute (FI-045); 56 pending payouts | Balancing | Pillar 4, 5 | AWAITING FOUNDER | decisions | **L** |
| FP-B07 | Provider settlement timing unverified | Balancing | VFD | BLOCKED — PRODUCTION API REQUIRED | VFD answers | **L** |
| FP-R01 | No defined human response for each early-warning signal (who acts, within what time) | Risk | signals exist, no playbook; no ops owner | OPEN | founder routine and owner | **L** |
| FP-R02 | Pillar 5 default decisions pending: slot policy, recovered misses, who may excuse, platform-failure grace, removal explanation | Risk | FI-045…051 | AWAITING FOUNDER | decisions | **L** |
| FP-R03 | Nothing records what a member still owes after leaving/removal; no reminders for it | Risk | none | OPEN | new additive table/RPC design | **L** |
| FP-R04 | No group exposure / concentration metric (largest single payout vs settled pool, shared members/leaders across groups) | Risk | none | OPEN | real data first; thresholds need founder | P |
| FP-R05 | Observer-only evidence (post-payout performance, descriptive evidence, obligation dimension) has no consumer, by design | Risk | tests/intelligence/decision-consumers | DEFERRED | evidence from real groups, founder approval | P |
| FP-T01 | Members cannot see who paid/missed in their group this cycle | Trust | follow-ups leader-only | OPEN | founder decision on visibility scope (names vs counts) | **L** |
| FP-T02 | No dispute route for missed contribution/removal/debt, no reinstatement authority (FI-053); support not operated (FI-055) | Trust | six-pillar §B | OPEN | decisions plus operating owner | **L** |
| FP-T03 | Legal documents state the founder rules; code and in-app screens do not yet behave that way | Trust | commit `05be9a6` | OPEN | FP-B03/B04/B05/R03 first; do not publish documents before | **L** |
| FP-T04 | Pillar 3 database guard (paid requires matching transaction) prepared not installed; DB-level leader-write exclusion not verified | Trust | `20261130100000` | OPEN | backup-gated install approval | **L** |
| FP-T05 | Decision snapshots/explanations OFF; retention not approved | Trust | D-S2-06, D-S2-09, D-S2-12 | DEFERRED | legal/privacy review (D-S2-12 is a production release gate) | **L** per existing gate |
| FP-T06 | Real delivery of reminders: SMS sender ID pending, WhatsApp mock-only, no worker | Trust | `notificationProviders.ts` | BLOCKED — PRODUCTION API REQUIRED | provider approvals | **L** |

---

## 5. Launch requirements

### 5.1 Must be operational before the first customers join (all need evidence, not claims)
1. **Runtime running** (FP-B02): scheduler executing the missed-contribution, payout, reminder, group-money-reconciliation and reconciliation jobs, with failures alerting a named person. *Evidence:* a run log from the deployed runtime for each job and a deliberately failed job producing an alert.
2. **Money truth for groups** (FP-B01, FP-T04): an ops view per group of expected, settled, committed and available; the paid-requires-transaction guard installed. *Evidence:* a disposable-then-hosted check that a contribution cannot be marked paid without a ledger entry, and the view matches `checkGroupPools` for a test group.
3. **Founder rules implemented or the documents held back** (FP-B03, B04, B05, R03, T03): Emergency Fund off, shortfall rule, refund rule, owed-after-exit tracking. *Evidence:* disposable-database scenario runs for each rule with ledger balance identities; legal documents published only after.
4. **Default handling decisions taken and verified** (FP-R02, FP-B06).
5. **Vetting procedure for the launch groups written down and used** (FP-M01) and a decision on each Matching switch (FP-M05).
6. **Member-visible records** (FP-T01) and an in-app route to report a problem with a contribution, removal or payout (FP-T02), with a named owner and a stated response time (founder-set).
7. **Real delivery of money notifications verified on a device** (FP-T06).
8. **Existing Stage 1 blockers remain mandatory:** hosted backup/PITR with restore, provider-backed transaction protection (register D-S1-01, D-S1-02/08). This framework does not replace them.

### 5.2 Monitored during the initial launch (daily by a named person)
Contribution settlement and misses per active group; any payout failing, held or short; reconciliation findings; unresolved unknown-outcome transactions; unanswered member problem reports; notification delivery failures; any leader or admin action on a group.

### 5.3 Measured once real groups run
The metrics in Section 6, reviewed on a fixed cadence, to decide with data which thresholds, matching guidance and early-warning rules (if any) to propose to the founder.

### 5.4 Matures after launch as groups grow
Capacity-aware guidance (FP-M02/M03), concentration and exposure measures (FP-R04), unknown-aware ranking (FP-M04), automated early-warning proposals, decision explanations (FP-T05), consumers for the observer-only evidence (FP-R05). Each is a proposal to the founder with evidence first; none is switched on by this framework.

---

## 6. Monitoring and measurement framework

No numerical targets are set. Where a threshold would be needed it is marked **[threshold: founder, after real data]**. Every metric is a ratio with its numerator and denominator shown, and "unknown" (not zero) when evidence is too thin, the convention already used by `groupObligationEvidence.ts`.

| Principle | Metric | Definition (source) | Cadence | Threshold |
|---|---|---|---|---|
| Matching | Groups set up with a recorded vetting check | groups activated ÷ groups with a documented vetting record (needs FP-M01) | per group | rule, not a number |
| Matching | Contribution amount relative to member capacity, descriptive | contribution ÷ member's measured inflow (`capacity_metrics`), reported only, shown with its evidence state | per group at setup | [founder, after data] |
| Matching | Payout-position evidence state | members with measured / insufficient / missing ranking inputs (`rankingEvidence.ts`) | per activation | none |
| Matching | Early exits | members who left or were removed ÷ members admitted, by cycle number | per group | [founder, after data] |
| Balancing | Settled vs expected, per cycle | settled contributions ÷ expected contributions for the cycle (ledger vs `group_cycle_contributions`) | per cycle | [founder, after data] |
| Balancing | Pool coverage of the next payout | settled pool ÷ next payout amount | daily in the payout window | [founder] |
| Balancing | Shortfall incidence | cycles where collected < scheduled payout ÷ cycles run; shortfall amount | per cycle | [founder, after data] |
| Balancing | Payout timeliness | payouts paid by due date ÷ payouts due; hours late; held/failed counts | per payout | [founder] |
| Balancing | Reconciliation | `checkGroupPools` mismatches, unknown-outcome transactions, age of oldest | daily | any unexplained mismatch investigated, no number needed |
| Risk | Late and missed rate | late ÷ due and missed ÷ due per group and per member; recovered after a miss | per cycle | [founder, after data] |
| Risk | Time to recovery | days from miss to settled | per miss | none |
| Risk | Post-payout continuation | obligations paid after payout ÷ obligations due after payout (`postPayoutPerformance.ts`, observed) | per rotation | none; not a rule |
| Risk | Owed by departed members | amount and count still owing (needs FP-R03) | weekly | none |
| Risk | Largest single payout vs settled pool | exposure ratio (needs FP-R04) | per cycle | [founder] |
| Risk | Early-warning precision | prediction-log accuracy (`predictions.ts`): flagged and later missed ÷ flagged | monthly | [founder] |
| Trust | Records match the ledger | contributions marked paid with no matching ledger transaction (should be none, by guard FP-T04) | daily | zero tolerated |
| Trust | Member problem reports | opened, linked to a transaction (FI-052), first response time, resolution time, by type (needs FP-T02) | daily | response time set by founder |
| Trust | Notification delivery | sent ÷ delivered per money event (existing delivery-health monitors) | daily | none |
| Trust | Explained decisions | holds, removals, early promotions with a member-visible reason ÷ total | per event | rule: all |
| Trust | Admin/leader actions on groups | count and audit completeness | weekly | none |

Existing instruments to reuse, not duplicate: reconciliation run history, `CHiUBA_DASHBOARD_METRIC_INVENTORY.md` metrics, ops dashboard group pages (`GroupsListPage`, `GroupDetailPage`, `GroupEconomicsPage`), `group_health_snapshots`, `opsAlerts`, job alerting.

**Evidence required before declaring any capability operational:** (1) code merged and deployed, not local; (2) a run in the hosted environment producing the expected rows; (3) a deliberate failure case producing a visible alert; (4) a device-verified member experience where a member sees it; (5) the metric above computing from real rows without manual repair; (6) the register entry updated in the same change.

---

## 7. Founder decisions this framework needs (none are taken by this document)

1. **Vetting:** what must be true of a group and its members before Chiuba sets it up, who decides, what is recorded (FP-M01).
2. **Matching switches:** keep Trust three-state enforcement and group composition gate off for launch, or turn on after evidence (FP-M05).
3. **Capacity guidance:** advisory only, or ever restrictive; evidence required first (FP-M02/M03).
4. **Shortfall:** confirm "recipient receives the amount collected" and confirm in writing that Chiuba does **not** advance money or guarantee payouts; approve the impact analysis for the payout-engine change (FP-B03).
5. **Emergency Fund off:** approve the impact analysis; decide treatment of existing EF balances and records (FP-B04).
6. **Refund and owed-after-exit:** approve the design direction; decide the dissolution refund policy D-S1-04 (FP-B05, FP-R03).
7. **Pillar 5 decisions** (FP-R02) and the 36/18/2 payout reconciliation (FP-B06), already in the packet.
8. **Visibility:** what members may see about each other's payments (FP-T01) balanced with privacy.
9. **Operating routine:** named owner, daily review, response-time promises (FP-R01, FP-T02).
10. **Thresholds** in Section 6: only after real operating data.

## 8. Links
Central register: `docs/CHIUBA_FOUNDER_DECISIONS_AND_POLICY_REGISTER.md` Part 10 (D-FP-01). Related: `docs/launch/CHIUBA_LAUNCH_READINESS_REGISTER.md`, `docs/CHIUBA_SIX_PILLAR_CONSOLIDATED_READINESS_REPORT_2026-11-29.md`, `docs/launch/CHIUBA_FINANCIAL_INTEGRITY_FINDING_REGISTER.md`, `docs/GROUP_MANAGEMENT_MODEL.md`, `docs/PRODUCT_DECISIONS.md`, `docs/CHiUBA_DASHBOARD_METRIC_INVENTORY.md`, `docs/legal/GROUP_SAVINGS_TERMS.md`.
