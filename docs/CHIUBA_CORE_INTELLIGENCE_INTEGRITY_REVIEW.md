# Chiuba core intelligence — integrity review and architecture protection (2026-10-30)

> **Extended by** `CHIUBA_CORE_INTELLIGENCE_ARCHITECTURE_AUDIT.md` (event lifecycle and history guarantees, Group Health, Financial Identity, capacity sources, underwriting readiness, staged correction plan). This review remains the detailed signal inventory.

**Investigation only.** No code, SQL, migration, score, backfill, payout, member operation, feature switch or database write was made. No production access. Read-only queries against Chiuba-dev (`pjvspgmciblnmmulkena`). No tests were run in this review. Read first: `RANKING_AUDIT_PHASE4.md`, `RANKING_AUDIT_PHASE4B.md` (this review corrects one further point in them, §4.2). No standalone TrustScore / Financial Identity design document exists in `docs/` (only references in `KNOWN_TECHNICAL_DEBT.md`, the AI-layer documents and `MIGRATION_ARCHITECTURE.md`); the source code, migrations and live catalog are therefore the evidence.

**Labels.** **[V]** verified in source or hosted catalog. **[H]** hypothesis (reasoned, not proven). **[R]** recommendation. **[U]** unknown / not verified. **[D]** founder decision needed.

**Data caveat.** Chiuba-dev is mostly test and simulation data (hundreds of `ZZ_`-named groups; 1,125 `payout_completed` signals against 87 `contribution_completed`). Counts below show how the code behaves, never how real customers behave.

---

## 1. Architecture and dependency map

```
 REAL-WORLD ACTION (member taps / provider webhook / scheduled job)
        │  server-side only; confirmed money movement or detected state
        ▼
 1 FINANCIAL & BEHAVIOURAL EVENTS ─ events (insert-only by RLS policy; no immutability trigger), transactions, ledger_entries (hash-chained, trigger-immutable)
        │                           group_cycle_contributions (per-cycle status; updated in place), group_members counters (derived caches)
        ▼
 2 BEHAVIOUR SIGNALS ─ behavioral_signals (one row per confirmed event; idempotent per tx+rule+user; daily saturation; weekly weight decay)
        │ emitSignal() ► triggerMetrics()                                     writer: lib/signals.ts only
        ▼
 3 TIME-BASED BEHAVIOURAL MEMORY ─ behavioral_metrics (windows 7/30/90d + lifetime; ratios, streak, recovery, stepped decay)   lib/metrics.ts
        │ triggerCapacity()
        ▼
 4 FINANCIAL CAPACITY ─ capacity_metrics (windows) ◄── ledger_entries of the user's own wallet (ALL credits and debits)       lib/capacity.ts
        │ triggerGroupBehavior()
        ▼
 5 GROUP BEHAVIOUR INTELLIGENCE ─ group_behavior_metrics (lifetime + 30d) ◄── group_members counters/status/position, rotation records,
        │                          peers' trust scores, EF debt rows                                                          lib/groupBehavior.ts
        │ triggerTrust()
        ▼
 6 TRUST ENGINE / TRUSTSCORE ─ trust_engine (30_day window, 1 row/user) ◄── behavioral_metrics(30d combined) + capacity_metrics(30d)
        │                       + 4 fields of group_behavior_metrics + account age + EF debt count                             lib/trust.ts
        │  (nightly 02:00) 
        ▼
 7 FINANCIAL IDENTITY ─ financial_identities (+ history, evidence, traits, snapshots) ◄── trust 0.30 + behavioural 0.25 + capacity 0.25 + group 0.20
        │                                                                                                                     lib/financialIdentity.ts
 ───────────────────────────────── consumers of the intelligence ─────────────────────────────────
 RULE ENGINE (lib/rules.ts): early_payout gate ◄ trust_engine.early_payout, group_health_score, group_members counters
                             rankPayoutOrder  ◄ group_behavior_score, in-group counters, trust band      → activation schedule, leader succession
 PAYOUT ENGINE (lib/payoutEngine.ts): promotion ranking ◄ same inputs but streak    → group_cycles swap
 GROUP HEALTH (lib/groupHealth.ts) ◄ members' trust (composition 40%) + group counters → groups.group_health_score → early_payout gate
```

Trigger chain on one successful contribution [V]: `emitSignal` → `triggerMetrics` → `triggerCapacity` → `triggerGroupBehavior` → `triggerTrust` (each fire-and-forget); the nightly batches (metrics 01:30, capacity 01:45, trust/identity 02:00 WAT) reconcile. `contribution` route additionally calls `triggerGroupBehavior` directly.

---

## 2. Signal-by-signal inventory (group and payout relevant, plus the others that feed Trust) [V]

Writer for every row below is the backend service role through `emitSignal()`; no client can write (`behavioral_signals` policies: insert/select service-only, no delete, no update). A signal is emitted only after the underlying event is confirmed. Unique key per (transaction, rule, user), so a replayed event is not double-counted. **Not immutable:** the weekly decay job updates `signal_weight` (a history trigger copies the prior row).

| Event / rule | Emitted by | Core, value, direction | Verified or reported? | Consumed by | Notes |
|---|---|---|---|---|---|
| `contribution_completed` (CONTRIBUTION_SUCCESS) | `routes/groups.ts` contribute (~L795) after money moved | reliability **+1.0**, positive | Verified (ledger transaction succeeded) | metrics → Trust; counted in FI | **Same +1.0 whether early, on time, late or recovered.** Only `cycleCompletionStreak` differs. `contribution_timeliness_days` is never passed (0 of 87 rows populated) |
| **missed contribution** | **no signal exists.** `groupCycles.ts` emits only an *event* `contribution_missed` | none | detection is system-verified (ledger/schedule) | counters → Group Behaviour only | **A missed contribution does not reach Trust.** The only negative group-obligation signal is removal after 2 consecutive misses |
| `member_removed` (MEMBER_REMOVED_FOR_DEFAULT) | `groupMembership.ts` (~L148) | reliability −0.35, negative, bad_intent | system decision | Trust, FI | fires once, after the second consecutive miss |
| `payout_completed` (PAYOUT_COMPLETED) | `payoutEngine.ts` (~L687) for the recipient | consistency **+0.5**, positive, good_intent | Verified (payout ledger success) | metrics → Trust | **Receiving money is scored as good behaviour** (§6) |
| `group_dissolved` (ADMIN_GROUP_DISSOLVED) | `routes/admin.ts` dissolve (~L1437) to **every member** | stability −0.15, negative | admin action | Trust | penalises members for an admin act, not their conduct (714 rows on Chiuba-dev, test data) |
| transfer / deposit / airtime / data / bill / withdrawal success | wallet, utilities, webhooks | engagement +0.2/+0.3, stability +0.3 etc., positive | Verified | **same `behavioral_metrics` ratios** | wallet activity raises the success ratio exactly as contributions do |
| failed / reversed transfer, withdrawal reversal | wallet, withdrawalRelease, strandedTransactionRecovery | recovery/stability −0.3, negative | Verified | Trust | a provider-side reversal is scored as the member's negative |
| admin freeze, KYC reject, risk flag, chargeback denied, AML cleared etc. | `routes/admin.ts`, `support.ts` | various ±0.1–0.3 | admin decision | Trust | human judgement enters Trust through signals |
| Emergency Fund debt | `group_emergency_fund_debts` rows (no signal) | — | system | Trust (count × 0.05, cap 0.20, permanent), Group Behaviour (window-scoped), Group Health (live) | three separate penalties by design |

Further facts [V]:
- Defaults in `emitSignal` (`computeUserDefaultMetrics`) are **failed or reversed contribution *transactions*** (a payment attempt that did not go through), not missed obligations; its "recovery rate" is `reversed / failed` where `failed` already includes `reversed`, so a refund is counted as a recovery. These two columns feed Financial Identity.
- Behavioural metrics treat any positive signal following a negative one as a "recovery" (`metrics.ts` D4), regardless of product or relevance.
- "Consistency" in Trust (weight 0.20) is `1 − stdDev(adjusted_signal)` over mixed-magnitude signals (+1.0, +0.5, +0.3, +0.2, −0.3): it measures how similar the signal *values* are, not how regular the member's behaviour is.
- Trust's behavioural score uses the **30-day** combined window across all products; frequency (weight 0.10) rewards more activity.

---

## 3. Writers and readers of the important records [V]

| Record | Writer(s) | Readers |
|---|---|---|
| `behavioral_signals` | `emitSignal` only (+ decay job updating weight) | `metrics.ts`, `financialIdentity.ts`, `rules.ts` (free-rider loop), `signals.ts` |
| `behavioral_metrics` (+history) | `metrics.ts` | `trust.ts`, `financialIdentity.ts`, admin ops |
| `capacity_metrics` (+history) | `capacity.ts` | `trust.ts`, `financialIdentity.ts`, admin ops |
| `group_behavior_metrics` (+history) | `groupBehavior.ts` | `trust.ts` (4 fields), `rules.ts rankPayoutOrder`, `payoutEngine.ts` (both promotion rankers), `financialIdentity.ts`, `businessMetrics.ts`, admin |
| `trust_engine` (+history) | `trust.ts` (service) | `rules.ts` (early-payout gate, ranking, other gates), `payoutEngine.ts`, `groupHealth.ts` (composition), `groupBehavior.ts` (peer trust), `financialIdentity.ts`, `fraud.ts`, `businessMetrics.ts`, admin, AI trust layer |
| `financial_identities` (+history/evidence/traits/snapshots) | `financialIdentity.ts` | admin ops, `analytics.ts`, `businessMetrics.ts`, AI trust layer, `auth.ts` |
| `groups.group_health_score` | `groupHealth.ts` | `rules.ts` early-payout gate, ops dashboards |
| `group_cycle_contributions` | contribute route; `runMissedContributionDetection`; payout EF-coverage claim | contribute duplicate guard, payout engine, health, reminders. **No history table, no trigger** (status updated in place: `missed` → `recovered`) |
| `group_members` counters | contribute route, detection job, devEdition simulation | every ranking and gate; Group Behaviour; Health. History exists only for **status** (`group_member_status_history`, new in Phase 2), not for the counters |
| `group_members.payout_position`, `group_cycles` recipient/position | activation, promotion swap | payout engine; Group Behaviour (early-position term) |

History capture [V]: a `BEFORE UPDATE` trigger copies the prior row into `trust_engine_history`, `group_behavior_metrics_history`, `behavioral_metrics_history`, `capacity_metrics_history`, `behavioral_signals_history`. `trust_engine` and `group_behavior_metrics` also carry an `inputs_snapshot` (populated for 2,922 and 5,076 rows) and `trust_model_version` / `computation_version`. Financial Identity has its own history and evidence tables (663 evidence rows on Chiuba-dev). **So the scores themselves are reconstructable as-of a time; the inputs to payout decisions are not (§11).**

---

## 4. Data-integrity and historical-memory risks

### 4.1 Verified risks (ordered by consequence)

| # | Risk | Evidence | Affects |
|---|---|---|---|
| I-1 | **Group obligation failure is nearly invisible to Trust.** A missed contribution emits no signal; a late or recovered payment emits the same +1.0 as an on-time one; timeliness is never recorded. Negative evidence reaches Trust only on removal (after two consecutive misses) | `groupCycles.ts` (no `emitSignal`), `groups.ts` ~L795, `signals.ts` rule list, 0/87 timeliness populated | TrustScore integrity, the Trust eligibility route, Financial Identity |
| I-2 | **Trust can be earned by activity unrelated to obligations.** The success ratio (0.25), recovery (0.15, essentially its complement), streak (0.10), frequency (0.10) and recency-weighted (0.20) all count transfers, airtime, deposits as positives | `trust.ts` L170-190, `metrics.ts` | what "Trusted" means; any gate using the band |
| I-3 | **Capacity counts every wallet credit as inflow, including group payouts, refunds, referral rewards and transfers from other accounts**; "max lump sum" is 70% of peak balance held. Receiving a pot therefore inflates capacity and, through Trust, rank and eligibility | `capacity.ts` L137-200 (credits = all `entry_type = credit`) | Trust, Financial Identity, early-payout eligibility (loop, §5) |
| I-4 | **Rank inputs are mutable caches, not the verified history.** Criteria 2-3 read `group_members` counters; the per-cycle ledger is the verified record. They agree for the 12 real-group members on Chiuba-dev and disagree for 356 of 776 members in `ZZ_` test groups (cause not established) | Phase 4B §4 | ranking correctness |
| I-5 | **The per-cycle ledger has no history.** `missed` is overwritten by `recovered`; a later change cannot be traced except through the `contribution_missed` event | no trigger/history on `group_cycle_contributions` | historical defensibility of any default |
| I-6 | **Events and signals are "insert-only" by RLS policy only.** The service role is unrestricted and there is no immutability trigger on `events` or `behavioral_signals` (unlike `ledger_entries`) | catalog: `events_triggers` null; `backend_service_role: ALL` policy | evidentiary strength of the audit trail |
| I-7 | **Identity uniqueness is not enforced by the database.** `profiles.bvn_hash`/`nin_hash` have no unique index; I found no duplicate check in the verification route; 2 of 14 BVN hashes on Chiuba-dev are shared by multiple accounts (test data). Any behaviour-based privilege depends on one person not owning many accounts | catalog indexes; `routes/auth.ts` L366-389 | farming resistance of any behavioural eligibility route; **[U]** whether another control exists |
| I-8 | **Admin dissolve penalises every member (−0.15)** and a provider reversal is scored as the member's failure | `admin.ts` ~L1437; `signals.ts` | Trust fairness |
| I-9 | **Missing score rows silently become 0** in ranking (177/432 live members have no trust row, 299 no behaviour row) | Phase 4 | ranking fairness |
| I-11 | **Trust discounts proven veterans.** The circle multiplier halves the behavioural component for members with 31+ completed circles (0.8 at 6+, 0.6 at 16+). Intended as "diminishing returns", but it makes Trust a weaker measure of group reliability for exactly the members with the longest record, and their Trust then rests more on capacity | `groupBehavior.ts` L55-60, `trust.ts` L243 | Trust integrity; any Trust-based eligibility |
| I-10 | **Recent contribution amounts are not in any signal.** `amountAdherenceRate` is always 1.0, so a ₦500 and a ₦50,000 contribution weigh the same | `groups.ts` signal call | exposure-aware eligibility cannot be built from signals today |

### 4.2 Correction to the earlier reports
Phase 4/4B described `group_behavior_score` as Trust-independent. That is right for the *score*, but Trust also depends on `circle_multiplier` (`groupBehavior.ts` L55-60; `trust.ts` L168, L243), which **multiplies Trust's behavioural component by 1.0 up to 5 completed circles, 0.8 from 6, 0.6 from 16 and 0.5 from 31**. So Group Behaviour does shape Trust, and in one direction only: the more rotations a member completes, the lower the weight of their behaviour in Trust (see I-11). I-1 above was not stated in Phase 4/4B and changes how much weight the "Trust route" in Approach C can bear.

---

## 5. Circular dependencies, feedback loops and double counting

| # | Loop / coupling | Direction | Severity |
|---|---|---|---|
| L-1 | **Payout → trust → early eligibility → payout.** Receiving a payout adds a +0.5 signal, a large wallet credit (capacity inflow and peak balance), and recomputes trust; the higher trust (`early_payout` flag) makes the member eligible to be promoted into further early payouts. Positive feedback on being paid | closed loop [V] | **High** |
| L-2 | **Trust → group health → early eligibility.** Members' trust sets group composition (40% of health); health ≥ 60 is required for anyone's early payout; early payout then changes their trust | peer-coupled [V] | High |
| L-3 | **Ranking output → Group Behaviour → next ranking.** Payout position feeds `positionSignal` (early positions reduce the score) | self-limiting [V] | Medium |
| L-4 | **Peer trust → my Group Behaviour (5%).** My score contains the average of my peers' *stored* trust, which lags one computation | coupling [V] | Low-Medium |
| L-5 | **Financial Identity double-counts Trust's inputs.** Identity = trust 0.30 + behavioural 0.25 + capacity 0.25 + group 0.20, but trust is itself 0.65 behavioural + 0.35 capacity. Rough effective weight (weights only, ignoring confidence, bonus and caps): behavioural ≈ 0.25 + 0.30 × 0.65 ≈ 0.45; capacity ≈ 0.25 + 0.30 × 0.35 ≈ 0.36; group ≈ 0.20 | double count [V arithmetic] | Medium |
| L-6 | **Inside Trust:** success ratio (0.25) and recovery = 1 − failure ratio (0.15) are near complements of the same counts; recency-weighted (0.20) and the stepped-decay score are two decays of the same signals; frequency rewards volume | double count [V] | Medium |
| L-7 | **Emergency Fund debt is counted three ways** (permanent Trust penalty, window-scoped Group Behaviour penalty, live Group Health penalty). Intended and documented, but additive effects on one event should be known when thresholds are set | by design [V] | Low |
| L-8 | **Group Behaviour feeds Financial Identity, Trust and payout ranking simultaneously**: any formula change spreads to all three | coupling [V] | High for change control |

No true calculation cycle (a score depending on itself in one computation) was found; the loops are across time, through events and money movement, which is why they are easy to miss.

---

## 6. Does receiving money demonstrate reliability?

**No.** Receiving a payout is something the group does *to* the member; it carries no information about whether they keep their word. The meaningful evidence is what happens **after**: whether the recipient keeps contributing for the remaining cycles, whether they repay any Emergency Fund cover, and whether they complete or renew the rotation. The codebase already contains the right concepts and does not use them as signals: `post_payout_continuation`, `payout_seeking_flag`, `renewalRate` and `circle completion` exist inside Group Behaviour, and `behavioral_signals` has unused columns (`post_payout_large_outflow`, `payout_goal_adherence`, `early_withdrawal_attempts`). [V] Today:
- receipt gives +0.5 consistency to the recipient (every automatic payout, because the recipient is the actor);
- receipt enlarges capacity (§4 I-3);
- the *absence* of continuation shows up only in Group Behaviour, and only after rotations end.

[R] Receipt should be a neutral event (no positive signal, no capacity credit for group payouts); the positive evidence should be recorded on **each post-payout on-time contribution** (stronger weight) and on **rotation completion**; the negative evidence should be **a miss after payout**, scored more heavily than a miss before it. [D] This changes Trust and is a policy decision (§13).

---

## 7. Historical behaviour and group memory

What is carried between groups [V]: Trust (one row per user, 30-day window); lifetime Group Behaviour (cross-group sums of made/missed, best streak, circles completed/abandoned, renewal and post-payout flags, EF debt events); the member's counters inside each group; EF debt rows; the Group Behaviour of peers (5%).

How the required properties are met today:

| Requirement | Today [V] | Gap |
|---|---|---|
| A default never disappears when repaid | EF debt rows stay (`repaid`, with repayment rows); counters never decrement; `contribution_missed` events persist; Trust's EF penalty is permanent by design | the per-cycle ledger overwrites `missed` with `recovered` and has no history (I-5) |
| A resolved default is distinguishable from an outstanding one | EF debt has `status` and `remaining_amount`; the cycle ledger has `recovered` vs `missed` | counters and ranking do not distinguish them |
| Recovery stays visible | `recovered` status (4 rows exist); `consecutive_on_time` rebuilds; Trust behavioural "recovery" exists but is not obligation-based | ranking treats a recovered member as defaulting forever |
| Consistency over different periods | Trust 30-day; Group Behaviour lifetime + 30-day; ledger has the full per-cycle sequence | ranking mixes lifetime ratio and streak |
| New members | 0.5 (ratio path), 0 (streak path), missing rows 0 | no explicit "unproven" state |
| Excellent behaviour, short platform history | strong in Group Behaviour/ledger, but Trust is age-capped (<180 days cannot reach Trusted) | the Trust route excludes them; the behavioural route is not built |

[R] Evidence for **future group formation, membership eligibility and payout decisions** should come from a single *obligation ledger view* (per-cycle statuses, EF debt and repayment, rotation outcomes, status history), read by Group Behaviour and by eligibility rules, and **never written back into Trust**. General trust remains a separate measure of platform-wide confidence; group-specific reliability is a different quantity and should not be blended into it.

---

## 8. Approach C: challenge and alternatives

**Approach C as stated:** ordinary payout ranking rewards behaviour and contribution history; a separate, stricter eligibility governs special early-payout promotion; Trust is one route; sufficiently proven behaviour is another; succession is separate.

### 8.1 Technical challenge
1. **The "Trust route" is a weaker credential than it appears (I-1, I-2).** A member can reach Trusted mainly through wallet activity, capacity and age, with no group-obligation record; and a member can miss group contributions with no effect on Trust until removal. Treating the band as sufficient for early payout assumes it measures obligation reliability. It mostly does not. [H] Trust is better used as a *supporting* credential (identity, capacity, platform tenure) than as a stand-alone key.
2. **The "behaviour route" is only as good as its evidence.** The per-cycle ledger is the right source, but it has no history (I-5), the counters can drift (I-4), amounts are not in signals (I-10), and identity uniqueness is not enforced (I-7). Until those are addressed, any behaviour route must read the ledger directly and must be gated on identity checks.
3. **Opening a route across trust bands increases the value of farming** (§8.2). The age cap that protects Trust does not protect a behaviour route.
4. **Two routes make the system harder to explain**, which conflicts with your goal of an understandable schedule. Mitigation: one rule name, one plain reason per refusal.

### 8.2 Financial challenge
- The advance is large relative to what an early recipient has put in (about ₦43,650 net of own contributions in the 10 × ₦5,000 example), and the Emergency Fund holds only a few thousand naira (3% of contributions).
- **Recoverability is weak after payout.** Emergency Fund debt is recovered by deduction from the member's own payout or by voluntary repayment (migration `20260906` header; RPC bodies not re-read). A member already paid has no payout left in that rotation to deduct from, so the remaining recourse is the lockout and the Trust/Behaviour penalties, which are deterrents, not cash recovery. Early payout therefore shifts risk to later-slot members precisely when recoverability is lowest. [V design; H on consequences]
- **Exposure must scale with evidence.** An evidence rule that is flat (for example "four clean cycles") is cheap to satisfy relative to a large pot.

### 8.3 Alternatives considered
| | Description | Strength | Weakness |
|---|---|---|---|
| A. Trust hard gate (today) | Trusted+ for promotion | simple; uses existing score | the score does not measure obligation reliability; excludes new honest members; group-health coupling |
| B. Behaviour across bands | any member with strong behaviour | rewards conduct | farming; evidence not yet reliable; no identity uniqueness |
| **C. Separate ordinary ranking and special eligibility** | as above | explicit; each decision explainable | needs reliable evidence; two routes |
| D. Exposure-capped eligibility | the privilege is available to anyone, but the advance (or the slot position) is limited by verified evidence: more evidence ⇒ earlier slot allowed | proportional to risk; no binary band | needs a defined exposure function; larger design change |
| E. No special early privileges | fixed schedule only; promotion on default removed | simplest; no new risk | removes the rotation's only response to a defaulting recipient; contradicts the stated principle |

[R] **Approach C is the right direction but must be built in the order: evidence quality first, eligibility second.** I recommend C with a refinement from D: the behaviour route's requirement scales with the pot (verified contribution value and completed cycles relative to the advance), and Trust is a *supporting* qualifier (capacity/identity/tenure) rather than a sufficient key by itself. [D] whether to adopt this refinement or the simpler two-route form.

---

## 9. Recommended separation of decisions

| Decision | Question it answers | Reads | Never reads / never writes |
|---|---|---|---|
| **Trust** (`trust.ts`) | How much confidence has Chiuba earned in this person across the platform? | verified signals (including, once corrected, group obligations), capacity, tenure | never reads eligibility or ranking outputs; never changed by payout decisions |
| **Obligation ledger view** | What exactly did this member owe, pay, miss, recover and repay, and when? | events, cycle ledger, EF debt, status history | append-only; the shared evidence base |
| **Group Behaviour** | How reliably does this member behave in groups? | the obligation ledger view | no payout-priority terms (leader bonus, position term) |
| **Eligibility** (per opportunity, `rules.ts`) | May this person take this opportunity now? | ledger view, Group Behaviour, Trust, current obligations, exposure | yes/no with reason codes; writes only its decision record |
| **Ranking** | Among eligible, in what order? | an immutable input snapshot | a pure function; no database reads after the snapshot |
| **Schedule / promotion** | Which slot does each person take, understandably? | ranking result | does not recompute trust |
| **Leadership suitability** | Who should lead if the leader leaves? | in-group standing, tenure, current obligations, leadership limit, EF debt | **not** payout priority; has its own ranker |

Information that may be shared: the obligation ledger view and Trust (read-only). Information that must stay separate: payout position and receipt (must not feed Trust), leadership roles (belongs to leadership suitability, not payout rank), and opportunity-specific rules (must not leak into Trust).

---

## 10. Concrete scenarios

Hypothetical members in a 10-person weekly group, ₦5,000 contribution, net pot ₦48,500; numbers are illustrative, outcomes follow the real rules described above.

1. **Known member, excellent history (Amara) vs Trusted member, weaker history (Bola).**
   Today: ordinary schedule puts Amara first (behaviour score is the first criterion). Promotion: Amara refused (band), Bola allowed if his group-health and in-group record pass. Trust sees Amara's 38 on-time contributions as +1.0 each, which is why she is Known only because of age and capacity limits, not conduct. Under C: Amara qualifies by the behaviour route if her verified record meets the exposure-scaled rule; Bola qualifies by the trust route plus common conditions; if both qualify, Amara ranks first. If her verified history is too thin for the advance, she waits because of evidence, not band.

2. **New member with insufficient history (Chidi).**
   Today: ratio path 0.5 (neutral), streak path 0 (worst), missing rows 0; the draw decides when criteria tie. Eligible for ordinary slots; refused promotion. Recommended: an explicit "unproven" state; ordinary slot by draw, not early.

3. **Member with a historical but recovered default (Dayo).**
   Today: the cycle ledger shows `recovered`; the counter shows `missed = 1` forever; ranking treats him as defaulting whenever his slot comes (promotion trigger) and as ineligible for early payout; Trust never saw the miss at all and saw the late payment as +1.0. Recommended: the miss stays visible in the ledger and history; for eligibility, a recovered miss carries a cooling period then stops barring; an *unrecovered* miss still bars.

4. **Member with outstanding Emergency Fund debt (Efe).**
   Today: blocked from creating or joining groups and from becoming leader (rule gates); Trust penalised permanently (0.05 per event, cap 0.20); Group Behaviour penalised in-window; group health lowered live; **not** blocked from promotion directly. Recommended: outstanding debt blocks any early privilege; repaid debt stays in history but stops blocking after repayment and a cooling period.

5. **Member who performs well in one group and badly in another (Gift).**
   Today: Group Behaviour combines both (cross-group consistency = 1 − std of per-group rates, plus a flag when the gap exceeds 0.30); in-group counters decide criteria 2-3 inside each group; Trust sees only signals (so the poor group's misses are invisible unless she is removed). In the good group she ranks high; in the poor group she is barred from early payout by `missed > 0`. This is the right outcome for the poor group and an open question for the good one: should the poor group's record limit her in the good group? [D] I recommend in-group evidence decides inside a group, with cross-group history used as the prior when in-group evidence is thin, and a severe event (removal, EF debt) following her everywhere.

---

## 11. Decision snapshots

[R] Adopt, as the first and only additive step. A snapshot makes a decision explainable without altering any financial or score record.

Minimum content per decision (activation, promotion, succession):
- **Header:** decision id, type, group, rotation, cycle (promotion), decided-at, trigger (who or what), engine version, eligibility-rule version, consistency-definition version, missing-data policy version, draw seed string, final outcome (order, swap, or successor), and links to the schedule rows or payout transaction.
- **One row per candidate considered, including exclusions:** user; eligible yes/no; each exclusion reason with its rule id; every input with its value **and its source and as-of time** (trust score + `computed_at`, trust band, group behaviour score + `computed_at`, ledger-derived counts as of the decision time, flags such as "no trust row"); the criteria vector; the draw key; the resulting rank.
- **Why a particular position or promotion:** the criteria vector plus the previous candidate's vector is enough to show which criterion decided between neighbours.

Constraints that keep it safe:
- Two new append-only tables (updates and deletes refused), written **in the same database transaction** as the decision they describe, so a decision and its record exist together or not at all. Activation: fail closed (rare, retryable). Daily promotion: if the snapshot cannot be written, skip that promotion for the run (the payout proceeds in the original order, as when no candidate exists) rather than blocking the payout.
- No change to `group_cycles`, `group_members`, ledger, balances, scores or any existing schedule; past decisions are marked "legacy, not reconstructable" (they cannot be rebuilt exactly because counters and live inputs were not versioned), with a best-effort approximation from the existing `*_history` tables available on request.
- Because inputs are stored with source timestamps, a snapshot can be re-scored later by a new ranking version in **shadow mode** to compare outcomes before any rule changes.

---

## 12. Staged implementation proposal (no implementation performed)

Every stage is a separate impact analysis and approval (these are frozen areas). No stage backfills or recomputes historical scores.

| Stage | Content | Tests | Rollback |
|---|---|---|---|
| 0 | Founder decisions in §13 (esp. 1-4) | — | — |
| 1 | **Decision snapshots** (two append-only tables; written with the decision, behind a switch that defaults off, then on) | unit: snapshot equals the ranking output for activation/promotion/succession; PGlite: atomic with the schedule write, append-only enforced; real PostgreSQL: concurrent activations/promotions write exactly one snapshot; mutation checks | turn the switch off; tables remain (append-only); no data in existing tables changed |
| 2 | **Evidence reconciliation (read-only)**: report where counters disagree with the cycle ledger and where score rows are missing; add history for `group_cycle_contributions` status changes (additive trigger) | report tests on seeded drift; trigger test on status transitions | drop the trigger; the history table stays |
| 3 | **Shadow evaluation**: compute proposed eligibility/ranking for each real decision and store the difference in the snapshot, without acting on it | determinism, no side effects (assert zero writes outside the snapshot tables) | stop the shadow job |
| 4 | **Evidence-quality signals** (prospective only, versioned via `trust_model_version`): record timeliness and amount on contribution signals, add a negative signal for missed contributions (heavier after payout), make payout receipt neutral, stop crediting group payouts as capacity inflow, exclude admin-dissolve and provider-side reversals from member blame | regression of the existing trust tests; golden before/after on synthetic cohorts; check that history rows and existing scores are untouched; compare shadow results | revert the model version; new signals are additive rows that can be ignored by the old version |
| 5 | **New special eligibility rule** (two routes, exposure-scaled, with identity-uniqueness check) behind a switch, default off; then pilot on Developer Edition and a small real cohort | rule tests for each scenario in §10; concurrency; farming simulation (accounts created, clean cycles, then default) | switch off returns to the existing gate |
| 6 | **Succession ranker** separated from payout ranking | succession tests incl. migrated-group exclusion; leadership-limit interplay | switch back to the shared ranker |
| 7 | **Single consistency definition and recovery handling** in ranking | ranking tests incl. the N7 divergence suite replaced by the new definition | version flag in the snapshot's engine version |

---

## 13. Founder decisions required

1. Is Approach C (with Trust as a *supporting* qualifier and an exposure-scaled behaviour route) the direction, or do you prefer the simpler two-route form, or Alternative D?
2. Should Trust start to see group-obligation failures (missed contribution signal, timeliness, amount), and should a miss **after** payout weigh more than one before?
3. Should receiving a payout stop being a positive Trust signal and stop counting as capacity inflow?
4. Should group payouts, refunds and rewards be excluded from "inflow" when computing capacity?
5. What identity control must exist before a behaviour-based privilege is allowed (unique BVN/NIN per person)?
6. How should recovered defaults, repaid debt and cooling periods work (length of cooling, what still bars, what is permanent)?
7. Should an admin dissolve or a provider reversal stop producing negative Trust signals for members?
8. Should the group-health floor stop depending on peers' trust?
9. Leadership: separate ranker and eligibility (tenure, standing); should leader/creator status count toward payout priority?
10. Are decision snapshots approved as the first change, and should activation fail closed?
11. Should events and signals get immutability triggers like the ledger?
12. Paid Early Access: if ever enabled, what eligibility and evidence apply?

---

## 14. What this review did not establish [U]
- Whether another control prevents one person from holding several accounts (none found).
- The real distribution of trust bands, misses and recoveries for actual customers (Chiuba-dev is mostly test data).
- Why counters and the cycle ledger disagree in `ZZ_` test groups.
- The bodies of the Emergency Fund debt RPCs were not re-read; recoverability statements rely on the migration header and the project record.
- No behavioural tests, simulations or recalculations were run; the scenarios apply the real rules by reasoning with hypothetical numbers.
- I did not verify every consumer of `financial_identities` (admin ops, analytics, AI layer read it; none of them gates money).
