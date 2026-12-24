# Phase 4B — Trust eligibility and behaviour-based payout priority: deep investigation (2026-10-30)

**Investigation and recommendation only.** Nothing was changed: no code, SQL, migration, formula, TrustScore, payout order, policy or switch; no database write; production not touched; no payout, promotion or succession run. Read-only queries were made against Chiuba-dev (`pjvspgmciblnmmulkena`). **No tests were run in this phase**; existing tests are cited only for what they assert. Read first: `docs/RANKING_AUDIT_PHASE4.md` (this report corrects two points in it, see §0).

Labels used throughout: **[CODE]** what the code or database does today (verified); **[INTENT]** the founder's stated principle; **[REC]** my recommendation; **[DECIDE]** needs a founder decision. Hosted-data figures come from a development database that is mostly test and simulation data (hundreds of `ZZ_`-named test groups); they show how the code behaves, not real customer behaviour.

---

## 0. Corrections to the Phase 4 report

1. Phase 4 listed "group composition rule on activation" as a mitigation for a low-trust first recipient. **It is not active.** `GROUP_HEALTH_CONFIG.ENFORCE_ON_ACTIVATION = false` (`config/groupSavingsConfig.ts`), so `checkGroupComposition()` is never called (`rules.ts:680`). The only activation requirements today are at least 5 members and size/leader consistency.
2. Phase 4 said the missed-contribution counter is permanent. That is right for the **counter** (`group_members.total_contributions_missed`, only ever incremented: `groupCycles.ts:334,386`), but the **per-cycle ledger** (`group_cycle_contributions`) does record recovery (status `recovered`). The raw material for a recovery-aware measure already exists (§4).

---

## 1. What Chiuba is trying to achieve (my reading)

Chiuba digitises a rotating savings group, where one member at a time receives the whole pot. **A payout position is therefore an advance of other members' money against the recipient's promise to keep contributing.** Every position except the last is credit: the earlier the slot, the larger the advance and the longer the recipient must keep paying with the least remaining incentive.

Your principle (trust earned by behaviour; opportunity and priority reward demonstrated responsibility) is, in credit terms: *the more of the group's money a member is given early, the stronger the verified evidence must be that they complete obligations, including after they have been paid.* That reframes the question. It is not "is Known less than Trusted?" but "what evidence supports lending this member this much, in this group, now?"

Three different questions are being asked of one set of numbers today:
1. **General confidence** (Trust): how reliable is this person across Chiuba?
2. **Group behaviour**: how reliably do they fulfil group obligations, including finishing rotations after being paid?
3. **Opportunity eligibility**: is it safe to give *this* person *this* slot in *this* group?

The current code answers 3 with a mix of 1, 2 and the *other members'* trust. That mix is the source of most of the problems below.

---

## 2. Implementation trace (verified)

| Concern | Where it lives |
|---|---|
| Per-cycle verified contribution record | table `group_cycle_contributions` (`status`: pending, paid_early, paid_on_time, recovered, missed; `paid_at`, `transaction_id`, `ef_coverage_claimed_at`). Written by `routes/groups.ts` contribute (~L560-610) and `groupCycles.ts runMissedContributionDetection` (L248-390). Due date and 3-day grace: `groupCalendar.ts` (`GRACE_PERIOD_DAYS = 3`, `CONSECUTIVE_MISSES_BEFORE_REMOVAL = 2`) |
| Member counters (derived caches) | `group_members.total_contributions_made / _missed / consecutive_on_time / consecutive_missed_cycles`. `made` +1 on any successful payment (including late); `missed` +1 per detected miss and **never decremented**; `consecutive_on_time` resets to 0 on a miss or a late payment |
| Group Behaviour Score | `lib/groupBehavior.ts` → `group_behavior_metrics` (lifetime and 30-day); history `group_behavior_metrics_history` (trigger `trg_group_behavior_metrics_history`). Cross-group: sums made/missed over all memberships, best streak over all memberships |
| TrustScore and band | `lib/trust.ts` → `trust_engine` (30-day window, one row per user; unique `(user_id, window_type)`); history `trust_engine_history` (trigger `trg_trust_engine_history`). **Only the SQL history functions touch ranking columns; all ranking logic is TypeScript, none is in SQL** |
| Early-payout hard gate | `rules.ts` `early_payout` (L568-625), reading stored `trust_engine.early_payout` (set by `limitsForBand`: true for Trusted, Respected, Elder) |
| Group health | `groupHealth.ts` → `groups.group_health_score = round(100 × (0.60 × performance + 0.40 × composition − EF usage penalty))`; composition counts each member as low (trust ≥ 0.6), medium (≥ 0.4) or high risk |
| Ranking engine, tie-break | `payoutRanking.ts`, `payoutDraw.ts` (details in Phase 4) |
| Activation schedule | `routes/groups.ts` activate (~L1090-1190): `rankPayoutOrder` → `group_members.payout_position` + `generateCycleSchedule` → `group_cycles` |
| Promotion on default | `payoutEngine.ts` `runAutomaticGroupPayouts` (~L1200-1245) → `rankEarlyPayoutCandidates` → `promoteEarlyPayoutCandidate` (two conditional row updates with undo) |
| Succession | `groupMembership.ts removeDefaultingMember` (L57) and `routes/groups.ts` leave (~L1261): `rankPayoutOrder` then first who passes `group_lead_transfer`; RPCs `leave_group_with_succession_atomic`, `remove_leader_with_succession_atomic` |
| Paid Early Access | `payoutEngine.ts rankPaidEarlyAccessCandidates`, table `group_early_access_requests`, switch `ENABLE_PAID_EARLY_ACCESS = false` |
| Emergency Fund | 3% of each contribution (`EMERGENCY_FUND_CONTRIBUTION_RATE`); debts and repayments in `group_emergency_fund_debts`, `group_emergency_fund_debt_repayments`; penalties `EMERGENCY_FUND_DEBT_CONFIG` (trust 0.05 per event capped 0.20, behaviour 0.05 capped 0.15) |
| Other consumers of the Group Behaviour Score | `lib/financialIdentity.ts` (L200, L295) reads it too, so any change to that score ripples into Financial Identity |

Facts that matter for the design:
- **Payout size.** `payoutAmount = (contribution − 3%) × current_member_count` (`payoutEngine.ts` ~L255): the recipient receives the whole pot each cycle.
- **What Trust measures.** Trust reads *general* behaviour from the **30-day** combined window plus capacity (35% of the score), capped by account age (under 30 days max 0.12, under 90 days 0.24, under 180 days 0.40, under 365 days 0.55, under 730 days 0.70). Trust reads only four fields from the Group Behaviour record (`circle_multiplier`, `circles_completed`, `minimum_circles_reached`, `diminishing_returns_active`), not its score, so **payout rules do not currently feed back into TrustScore through the group score.**
- **Payout feeds a positive trust signal.** On payout completion `executeGroupPayout` emits a positive "consistency" signal (raw 0.5, rule `PAYOUT_COMPLETED`) and recomputes the recipient's behaviour and trust. Being paid is therefore counted as good behaviour; the code does not distinguish receiving from obligation-keeping.
- **"Early" is already defined in code:** `groupBehavior.ts` treats a slot with `position / max_members ≤ 0.33` as early (and ≥ 0.67 late).

---

## 3. The central question

### 3.1 What the current code does with Member A and Member B

Define (hypothetical numbers, ranking order computed from the real lexicographic rule):
- **Amara**: Known (score 0.32, account 5 months old), behaviour score 0.78, 38 contributions on time, 0 missed, one circle completed and continued after being paid.
- **Bola**: Trusted (0.45, 14 months), behaviour score 0.41, missed 3 across other groups, in this group 4 made and 0 missed.

[CODE] **Ordinary schedule:** criteria are behaviour score first, trust band fourth, so Amara already ranks ahead of Bola. The ordinary schedule is already behaviour-first and has no trust gate.
[CODE] **Promotion/early payout:** Amara is rejected (band below Trusted). Bola is allowed (passes the band, made ≥ 2, missed = 0 *in this group*, group health ≥ 60). So Bola is the only possible early recipient although Amara is demonstrably more responsible. **This is the conflict you suspected, and it exists only in promotion.** It also requires the group's health to be ≥ 60 (next point).

### 3.2 The gate is not really about Member A or B

Three properties make the Trusted gate a poor proxy for "responsible with this advance":
1. **Account age is hidden inside it.** Trusted needs a score ≥ 0.40; the maturity cap holds a new account under 0.40 for roughly its first 180 days. Amara could be perfect for five months and still be unable to qualify. That is account age, not behaviour.
2. **It measures the wrong window and scope.** Trust is mostly the last 30 days of *all* activity (wallet, utilities, groups) plus inflow capacity. A member can be Trusted from steady payments elsewhere and still be unreliable inside a savings group, or the reverse.
3. **The group-health floor makes one person's opportunity depend on other people's trust.** Health = 0.6 × performance + 0.4 × composition; a member counts as "high risk" below 0.6 trust. In a group where every member is below 0.4 trust (Emerging or Known), composition is 0.2, so even perfect performance only reaches the floor of 60 late in the rotation (my calculation: perfect contributions give about 49 at cycle 3 of 10 and about 62 at cycle 8 of 10). On Chiuba-dev, **388 of 393 forming or active groups are below 60**, so promotion is structurally unavailable in almost every group whatever any individual does (test-data caveat above). An excellent member in a new-members group can never benefit.

### 3.3 Is the first scheduled slot protected by the rotation structure? No.

The recipient of cycle 1 has contributed one instalment and receives the whole pot. Worked example: 10 members, ₦5,000 weekly. Net pot = 10 × ₦4,850 = **₦48,500**; the cycle-1 recipient has put in ₦5,000 (₦4,850 net), so **about ₦43,650 of other people's money is out on trust**, with 9 instalments still owed. The Emergency Fund collects ₦150 per member per cycle (₦1,500 a cycle), a few thousand naira against that exposure. The only structural deterrents are removal after 2 consecutive misses, the Emergency Fund debt record (cross-group lockout, permanent trust and behaviour penalties) and the loss of later payouts. There is no hold-back or collateral. **The rotation therefore does not make early slots safe; the later-slot members are the creditors.** (This is the concern the "payout seeking" flag in `groupBehavior.ts` tries to detect after the fact: `renewalRate < 0.40 && !postPayoutContinuation && abandoned > completed`.)

At first activation **no member has any in-group evidence** (all counters are zero), so the ordinary ranking can only use cross-group behaviour, trust and the draw. In-group evidence exists only from the second rotation of a renewed group, or after the schedule is running.

### 3.4 The three approaches

| | A. Trust band is a hard gate (today, for promotion) | B. Behaviour can earn priority across bands | C. Separate ordinary ranking from special early-payout eligibility |
|---|---|---|---|
| How it works | Only Trusted+ may be promoted; ranking orders the eligible. Ordinary schedule has no gate | Priority and early slots follow behavioural evidence; band is not a barrier if "financial safety conditions" are met | Ordinary schedule: behaviour-first, all members. Early/promotion: its own, stricter, evidence-based eligibility, independent of the band alone |
| Amara (Known, excellent) | Excluded from promotion; ahead of Bola in ordinary schedule | Eligible and ranked ahead of Bola | Eligible if she meets the evidence rule; ahead of Bola |
| Bola (Trusted, weaker) | Promoted ahead of Amara | Below Amara; eligible only if his evidence meets the rule | Eligible through the trust route only if he also meets the evidence rule |
| Rewards real behaviour? | Partly: trust includes behaviour but also age, capacity and a 30-day window | Yes, most directly | Yes, and states plainly what is being rewarded |
| Financial exposure | Lowest *if* trust predicts completion; unproven | Highest, if "safety conditions" are loose. Risk of farming: build a short clean record, take the early slot, stop paying | Controlled: exposure-scaled evidence requirement, can include the trust route as one qualifying path |
| Fairness | Disadvantages new accounts and anyone in a low-trust group regardless of conduct | Rewards conduct; harder to explain if conditions are vague | Same as B, but the two decisions can each be explained in one sentence |
| Interaction with maturity cap | The cap blocks everyone under ~181 days | The cap is bypassed; must be replaced by an equally real time or evidence requirement or it invites farming | Trust route keeps the cap; behaviour route needs its own minimum verified history |
| Fit with architecture | Exists | Needs eligibility to stop depending on the band alone and on group health | Natural fit: eligibility (`rules.ts`) is already separate from ranking (`payoutRanking.ts`); only the rule's content changes |

**[REC] Approach C**, with the eligibility rule offering two routes (§7). Pure A fails your principle (it rewards age and peers' trust). Pure B is correct in spirit but removes the only time-based protection Chiuba has against cheap farming. C keeps the ordinary schedule behaviour-first (as it already is) and makes the *special* privilege explicit and evidence-based.

### 3.5 Farming risk (the main argument against B)

If a member qualifies after, say, four clean weekly cycles, an attacker (or just an opportunistic member) pays ₦20,000 over four weeks, then takes a ₦43,650 net advance and stops. Chiuba has no coordinated-account detection (a carry-forward recorded in `CLAUDE.md`). Therefore the evidence required must **scale with the advance** (verified on-time contribution value and number of completed cycles relative to the pot), and must include evidence of finishing after being paid (a completed circle or post-payout continuation), not only on-time payments before it. Any specific thresholds are [DECIDE]; I do not recommend numbers without data.

---

## 4. What behaviour and contribution history should mean

Distinguish three things that the code currently blurs:

| | General trustworthiness | Behaviour in a specific group | Eligibility for a payout opportunity |
|---|---|---|---|
| Question | Can Chiuba rely on this person? | Do they keep this group's obligations? | May this person receive this advance now? |
| Source | Trust (30-day, all activity, capacity, age-capped) | Per-cycle ledger for this group; cross-group Group Behaviour for prior | A rule over both, plus current obligations and exposure |
| Time scale | Recent (30 days) | Whole membership | Now |
| Should it be one number? | No | No | No: a yes/no with reasons |

Answers to your questions:
1. **Lifetime consistency vs current streak.** Different jobs. Lifetime reliability says whether the member is dependable; the streak says how recently they have been clean. [CODE] they are used interchangeably in different callers (the divergence pinned by `ranking-measure-divergence.isolated.test.ts`). [REC] one primary measure built from the per-cycle ledger, recency-weighted so old misses fade but never disappear, with the streak kept as a secondary signal and for display.
2. **New member with little history.** Today: 0.5 (neutral, ratio path) or 0 (worst, streak path); missing score rows are 0. [REC] treat "no evidence" as its own state, not a number: ranked below members with proven good conduct, above members with proven poor conduct, tied among themselves (resolved by the draw), and never eligible for special early privileges by default. [DECIDE] whether unproven sits above or below proven-poor.
3. **Missed then caught up.** [CODE] the ledger marks the cycle `recovered` (only 4 such rows exist on Chiuba-dev), while the counter keeps the miss and the made-count rises, so the ratio improves slowly and `missed > 0` blocks early payout and triggers promotion forever. [REC] a recovered miss counts as a smaller penalty than an unrecovered one, fades with time, and stays visible in history.
4. **History visible without blocking recovery.** [REC] two classes: *severe, lasting* events (removal, Emergency Fund debt, abandoning a rotation after being paid) that keep their weight, and *ordinary* misses that are weighted by recency and recovery. Today everything is the permanent kind.
5. **Repayment behaviour.** [CODE] Emergency Fund debt applies a permanent Trust penalty by design, and repaying never restores it (`trust.ts` L288-307; frozen decision). Group health lifts when debt is repaid. Voluntary early repayment is not rewarded anywhere in ranking. [DECIDE] whether lasting penalty stays (a deterrent that conflicts with "recover responsibly") or fades over time.
6. **Group-specific vs other-group behaviour.** [CODE] ranking criteria 2 and 3 are in-group counters; criterion 1 (the biggest) is cross-group. [REC] in-group evidence should dominate once it exists (it is the direct record), with cross-group history as the prior when it does not.
7. **High general trust, poor in a particular group?** Yes: Trust is 30-day, all-activity, capacity-weighted; a member can be Trusted and still miss this group's contributions. The in-group check (`missed = 0`) catches only already-recorded misses, permanently.
8. **Low general band, excellent in a group?** Yes: a Known member with 38 clean contributions is exactly Amara. The code ranks them first in the ordinary schedule and shuts them out of promotion.

**Data integrity note.** Rank criteria 2 and 3 read the member counters, not the ledger. On Chiuba-dev the counters equal the ledger for the 12 members in non-test groups, but disagree for 356 of 776 members in `ZZ_` test groups (counter `made` 1,845 vs ledger 2,355 paid; `missed` 181 vs 475). That looks like test setup writing ledger rows without counters, but I did not establish the cause. The consequence is a design rule: **ranking should read the verified ledger (or counters proven equal to it), not unreconciled caches.**

---

## 5. The first payout positions, separately from promotion

[CODE] Ordinary schedule: no trust gate, behaviour-first, draw as the last resort. Promotion: hard Trusted gate. [INTENT unknown] I found no document stating that an ungated base schedule was a deliberate safety decision; `rules.ts` calls trust "an information provider, not a decision-maker", and the composition protection that could have bounded risk was switched off by an explicit MVP decision (`ENFORCE_ON_ACTIVATION=false`). So it reads as a deliberate simplicity choice, with the exposure left to the Emergency Fund, removal and debt penalties; I cannot call it an oversight or a considered risk acceptance.

Analysis of the options for slots at or below the code's own "early" mark (position / members ≤ 0.33):
- **No requirement (today).** Simple and equal, and consistent with "the draw decides when evidence ties". Exposure: a brand-new low-trust member can be paid first with ~₦43,650 of others' money. At first activation nobody has in-group evidence, so this is also true of everyone else.
- **Trusted-only for early slots.** Concentrates the advance on the established, but replicates the age and peer problems and could leave early slots unfillable in a group of newcomers.
- **Evidence-based safety rule independent of ranking** [REC]: the earliest slots may be given only to members meeting the same evidence rule as promotion; if nobody qualifies, the rule must not freeze the group: it falls back to the draw (current behaviour) and the decision snapshot records that nobody qualified. That keeps every group functional and makes the exposure visible.
- **Entirely group-specific ordering** is impossible at first activation (no evidence) and arbitrary afterwards unless it is a rule about *later* rotations.

[DECIDE] whether the earliest slots need any safety rule, and the definition of "early".

---

## 6. The other Phase 4 findings, and what each affects

| Finding | Payout fairness | Financial safety | Trust integrity | Leadership quality | Auditability | Notes |
|---|---|---|---|---|---|---|
| Permanent miss counter | ✔ | ✔ | | | | recovered members treated as defaulting for ever; the ledger already distinguishes recovery |
| Missing trust/behaviour rows score 0 | ✔ | | | | ✔ | a member's rank depends on whether nightly jobs created their row (177/432 live members have no trust row, 299 no behaviour row on Chiuba-dev); it silently penalises, never flags |
| Leader and creator bonuses (+0.10 per leader role, +0.15 per group created, in the behaviour score) | ✔ | | | ✔ | | they raise payout priority for organising; mixes leadership with payout |
| Early-position penalty (`positionSignal`) | ✔ | | | | | past early payees rank lower later; an anti-seeking term that couples this rotation's order to earlier ones |
| Payout as positive trust signal | ✔ | ✔ | ✔ | | | receiving a payout raises signals, so early payees gain trust for being paid |
| Emergency Fund debt not an eligibility test for promotion | ✔ | ✔ | | | | only indirect (score penalties) |
| Succession reuses payout ranking | | | | ✔ | ✔ | the best payer becomes leader; no tenure, trust or in-group standing requirement beyond EF debt and the leadership limit; unpaid status irrelevant |
| Migrated first rotation | ✔ | | | ✔ | | positions come from the leader's attested order (no ranking), and `rankPayoutOrder` excludes members claimed as already paid, which also removes them from succession in that rotation |
| Paid Early Access (off) | ✔ | ✔ | | | | no eligibility gate at all; ranking by earliest payment would turn priority into a purchase |
| No decision record | | | | | ✔ | see §8 |
| Group-health gate uses peers' trust | ✔ | | | | | see §3.2 |

---

## 7. Recommended architecture (bottom-up)

Principle: **information flows one way, downward. Each layer reads the layers above it and never writes into them.** Ranking and eligibility never change Trust; decisions are recorded, not recomputed.

1. **Raw events** (`events`, `transactions`, ledger, `group_member_status_history`). Immutable facts. *Shared with everything; never altered.* (Already so.)
2. **Verified obligation history** (`group_cycle_contributions` per-cycle status and timestamps; Emergency Fund debts and repayments; rotation outcomes `group_rotation_members`). The single source for "did this person pay, when, did they recover, did they finish". Counters are caches derived from it and must be provably equal. *Shared: this is the common evidence base.*
3. **Group behaviour intelligence** (`group_behavior_metrics`): reliability, completion, post-payout continuation. Built only from layer 2. *It should not include payout-priority inputs (leader bonus, early-position term); those belong in layers 5-6.* Feeds Financial Identity today, so changes need that consumer in scope.
4. **General TrustScore and maturity** (`trust_engine`). Unchanged. *Read-only to everything below; never receives eligibility or ranking results.* Remove the "payout received" positive signal from the evidence it learns from only if you decide that rewarding receipt is wrong [DECIDE].
5. **Eligibility rules per opportunity** (`rules.ts`; each opportunity its own named rule with a reason code per refusal): *special early payout/promotion*, *earliest ordinary slots* (if adopted), *becoming leader*. Each answers yes/no from layers 2-4 plus current obligations and exposure. *Kept separate by opportunity because the risk differs.*
6. **Ranking among eligible** (`payoutRanking.ts`): a pure, versioned function of an input snapshot, behaviour-first, one consistency definition, an explicit unproven state, the draw last. *Leadership succession gets its own ranker with its own criteria (in-group standing, tenure), not payout priority.*
7. **Schedule, promotion, succession**: translate the ranking into an order the group can understand. Existing mechanics (stored schedule, conditional swap with undo, atomic succession RPCs) stay.
8. **Decision snapshots and audit**: see §8.

Recommended eligibility shape for the *special* privilege (parameters are [DECIDE]): **two routes to the same door, plus conditions common to both.**
- Common: no outstanding unrecovered miss in this group, no outstanding Emergency Fund debt, no active severe violation or recovery mode, member in good standing.
- Route 1, trust: Trusted or above (today's rule).
- Route 2, proven behaviour: verified on-time history in layer 2, at least one completed circle or demonstrated continuation after being paid, with the amount of verified history scaled to the size of the advance.
- The group-health floor [DECIDE]: replace the peer-composition component with a group-level exposure check (outstanding Emergency Fund use), so an individual's opportunity does not depend on strangers' trust.

### Worked outcomes (same group, same pot)

| Member | Today ordinary | Today promotion | Option A | Option B | Option C (recommended) |
|---|---|---|---|---|---|
| Amara, Known, excellent | ahead of Bola | refused (band) | refused | eligible, ranked first | eligible via Route 2 if her verified history meets the exposure rule; ranked first |
| Bola, Trusted, weaker | behind Amara | allowed | allowed, ranked first | eligible, ranked second | eligible via Route 1 if common conditions hold; ranked second |
| Chidi, Emerging, no history | by draw/middle | refused | refused | refused (no evidence) | refused; ordinary slot by draw, not early |
| Dayo, Elder, one recovered miss yesterday | ahead | refused for ever in this group (`missed > 0`) | refused | eligible after recovery decay | eligible once recovered and the rule's cooling period passes |

---

## 8. Decision snapshots

**Assessment: worthwhile and the safest first step.** It is additive, changes no score or schedule, and addresses the largest gap (today the inputs, candidates and reasons behind any position, promotion or leader are unrecoverable, and live inputs change over time).

Minimum content for each decision (activation, promotion, succession):
- Header: decision id, type, group, rotation number, cycle (for promotion), time, engine version, consistency-definition version, missing-data policy version, draw seed string, outcome (final order, or the swap/successor).
- One row per **candidate considered**, including those excluded: user, eligible or not, **every exclusion reason with its rule id**, each ranking input with the value used and where it came from (trust score + `computed_at`, behaviour score + `computed_at`, ledger-derived counts and the as-of time, flags such as "no trust row"), the criteria vector, the draw key, and the resulting rank.
- Link from the payout transaction metadata and the schedule rows to the decision id (the `payout_requested` / `payout_completed` events already carry `originalScheduledUserId` and the reason in their payload; the payout transaction does not).

How to add it safely: two new append-only tables (updates and deletes refused, like `group_member_status_history`), written in the **same database transaction** as the decision it records, so a decision and its record exist together or not at all. For daily promotions a failure to write the snapshot should stop that promotion for the run (the payout then proceeds in the original order, as it does today when no candidate exists), never block the payout; for activation, fail closed (activation is rare and retryable). No `group_cycles`, ledger, balance or existing-schedule row is touched. **Past decisions cannot be reconstructed exactly**; they can be marked "legacy, not reconstructable" with a best-effort approximation from the trust/behaviour history tables (which carry `computed_at`) but not from the unversioned counters. This is a frozen area (payout engine, rules); it needs an impact analysis and your approval first.

---

## 9. Answers to your nine questions

1. **Objective.** Rewarding provable responsibility with early access to the group's money, in a way members can understand, without exposing later-slot members to avoidable loss.
2. **Where the code conflicts.** The special privilege is gated by a proxy (the Trusted band) that contains account age, a 30-day window and the group's peers; a member who is more responsible than a Trusted member can be locked out; a single permanent miss ever bars and mislabels members; ranking inputs are partly unreconciled counters or silent zeros; leadership and organising inflate payout priority; and no decision can be reconstructed.
3. **Hard gate for all early positions?** No. Separate them (Option C). Ordinary ranking is already behaviour-first and ungated; the *special* eligibility should be evidence-based with trust as one qualifying route, not the only one.
4. **How history should influence priority.** Verified in-group history first, cross-group behaviour as the prior, recency-weighted and recovery-aware, one consistency definition, trust band last.
5. **Known-excellent vs Trusted-weaker.** Amara ranks ahead in the ordinary schedule (already true). For the special privilege Amara qualifies if her verified history meets an exposure-scaled rule; if both qualify she is ranked first. If her history is too thin for the size of the advance, she waits, and that is because of insufficient evidence, not her band.
6. **Defaults, repayment, new members, missing data.** Severe events keep lasting weight; ordinary misses decay and recovery counts; voluntary repayment is a positive signal; a new member is "unproven", not neutral or worst; missing data is recorded as missing and never silently scored.
7. **Can the scoring architecture support the model without corrupting Trust?** Yes. Trust is upstream and reads only four group fields; payout rules do not feed it through the group score today. The changes needed are in layers 3, 5 and 6, plus one decision on the payout-completion trust signal. The real risks are (a) Financial Identity also consuming the group score and (b) any "fix" that writes payout results back into Trust.
8. **Recommended architecture and why.** §7: one-way flow, eligibility separated by opportunity, ranking a pure versioned function, ledger as the evidence base, snapshots for audit. Reason: it answers three different questions with three different tools and makes every decision explainable.
9. **Risks, trade-offs, unresolved:** below.

---

## 10. Risks, trade-offs and founder decisions

Risks and trade-offs:
- **Farming** under any behaviour route; mitigated only by exposure-scaled evidence and by requiring proof of finishing after being paid, but there is no cross-account collusion detection.
- **Complexity**: two routes and exposure scaling are harder to explain than one band. Mitigation: every refusal returns one plain reason; the member sees what to do.
- **Cold start**: at first activation there is no in-group evidence, so the ordinary schedule necessarily leans on cross-group history and the draw.
- **Frozen areas**: Rule Engine, payout engine, Trust, Group Behaviour and Emergency Fund debt all need an impact analysis and explicit approval before any change; Group Behaviour changes also affect Financial Identity.
- **Small, synthetic data**: Chiuba-dev cannot validate thresholds; any parameters should be tested in the Developer Edition simulation and reviewed with real pilot data before use.
- **No schedule change for running groups**: any new rule would apply only to decisions made after it is adopted.

Founder decisions (in the order I would take them):
1. Is Option C the direction (ordinary behaviour-first; special early-payout eligibility separate and evidence-based with trust as one route)?
2. Do the earliest ordinary slots need a safety rule, and what counts as "early" (the code's one-third mark)?
3. What evidence, scaled to the advance, qualifies Route 2 (number of verified cycles, a completed circle, post-payout continuation)?
4. Should the group-health floor stay, and if so should it stop depending on peers' trust?
5. One consistency definition: which, how fast should old misses fade, and where does an unproven member sit relative to proven-poor?
6. Should a recovered miss stop barring a member, and for how long should it count?
7. Should Emergency Fund debt block promotion directly, and should the lasting trust penalty fade after repayment?
8. Should leader and creator status count toward payout priority? Should succession have its own ranker and eligibility (tenure, in-group standing)?
9. Should receiving a payout continue to generate a positive trust signal?
10. Do you approve decision snapshots as the first (additive) change, and fail-closed behaviour for activation?
11. Paid Early Access: if ever enabled, what eligibility gate applies?

**Recommended order of work, if approved:** (1) decision snapshots (additive, no behavioural change); (2) fix the ledger-versus-counter question and make missing data explicit (no change to outcomes beyond visibility); (3) one consistency definition and recovery handling; (4) the new special-eligibility rule; (5) succession's own ranker. Each is a separate impact analysis and approval.
