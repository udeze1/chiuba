# Chiuba core intelligence — end-to-end evidence-integrity and architecture audit (2026-10-30)

**Investigation only.** No code, SQL write, migration, schema change, score recomputation, backfill, payout or member operation, feature-switch change, local database start, deployment, commit or production access. Read-only queries were made against Chiuba-dev (`pjvspgmciblnmmulkena`). No tests or simulations were run.

**Builds on, and does not duplicate:** `CHIUBA_CORE_INTELLIGENCE_INTEGRITY_REVIEW.md` (signal inventory, writers/readers, loops; this audit extends it to event lifecycle, history guarantees, Group Health, Financial Identity, capacity sources, underwriting readiness and a correction plan), `RANKING_AUDIT_PHASE4.md`, `RANKING_AUDIT_PHASE4B.md`. Where those are correct they are referenced, not repeated.

**Labels:** **[V]** verified in source or hosted catalog · **[H]** hypothesis · **[R]** recommendation · **[U]** unknown · **[D]** founder decision. **Data caveat:** Chiuba-dev is mostly test and simulation data (many `ZZ_` groups; 1,125 payout signals against 87 contribution signals). Counts show what the code does, never how real customers behave.

**Founder principles applied as constraints [D-approved]:** (1) group-obligation evidence reaches broader Trust through its own distinct, validated dimension; (2) receiving a payout is not itself positive evidence; (3) a payout is not automatically earned capacity; (4) positive evidence comes from what the recipient does after being paid; (5) Trust must not be circularly rewarded by decisions Trust helped make; (6) history is never overwritten; recoveries are additional events linked to the original obligation; (7) historical defaults stay visible and matter, weighted by severity, timing, frequency, recovery and current exposure rather than becoming permanent blocks.

---

## 1. Architecture and dependency diagram

```
 REAL-WORLD ACTION ── member tap · provider webhook · scheduled job · admin action
        │ (server-side only; money events confirmed before anything below is written)
        ▼
 ┌─ A. EVIDENCE OF WHAT HAPPENED ──────────────────────────────────────────────────────────────┐
 │ transactions        mutable state machine (pending→processing→success|failed|reversed); no guard trigger │
 │ ledger_entries      IMMUTABLE: BEFORE UPDATE/DELETE trigger, unconditional, every role; hash-chained     │
 │ events              insert-only by RLS policy only (service role unrestricted); no trigger                 │
 │ group_cycle_contributions  per-cycle obligation row; status updated IN PLACE; no history; no trigger      │
 │ group_cycles        schedule/recipient; updated in place (promotion swap); no history                      │
 │ group_members       membership + COUNTERS (made/missed/streak) + payout flags; status history only since   │
 │                     Phase 2 (group_member_status_history, append-only, forward-only)                       │
 │ group_emergency_fund_debts / _repayments   debt row mutable (remaining_amount, status) + repayment rows    │
 │ group_rotations / group_rotation_members   rotation record & per-member outcome (written at completion)     │
 └──────────────────────────────────────────────────────────────────────────────────────────────┘
        │ emitSignal() after confirmed success
        ▼
 B. behavioral_signals ─(trigger)► behavioral_metrics (7/30/90d, lifetime; product_context combined|group_savings|daily_utilities)
        │                                  │ triggerMetrics → triggerCapacity
        ▼                                  ▼
 C. capacity_metrics ◄── ledger_entries of the user's wallet (ALL credits/debits; no source filter)       ┐  Capital Intelligence
        │ triggerGroupBehavior                                                                           │  (capital_lots, capital_deployments)
        ▼                                                                                                │  classifies source/destination
 D. group_behavior_metrics (lifetime + 30d) ◄── group_members counters/status/position, rotation records,│  of every credit/debit and the dwell
        │                                        peers' stored trust, EF debt rows                       │  time. NOT read by capacity, Trust,
        │ triggerTrust                                                                                    ┘  eligibility or ranking today.
        ▼
 E. trust_engine / TrustScore (30_day) ◄── behavioral_metrics(30d, combined) + capacity_metrics(30d) + 4 GBM fields + account age + EF debt count
        │ nightly 02:00
        ▼
 F. financial_identities (+history, evidence, traits, snapshots) ◄── trust 0.30 + behavioural 0.25 + capacity 0.25 + group 0.20
 ─────────────────────────── DECISION CONSUMERS ───────────────────────────
 G. groups.group_health_score ◄── members' stored trust (40%) + group counters (60%) − EF penalty;  history: group_health_snapshots (append-only)
 H. rules.ts  early_payout gate ◄ trust_engine.early_payout, group_health_score, member counters
              rankPayoutOrder ◄ GBM score, in-group counters, trust band  → activation schedule; leader succession
 I. payoutEngine  promotion ranking ◄ same inputs (streak instead of ratio) → group_cycles swap
 J. Future: credit underwriting (not built) ◄ F, E, C, D + identity/KYC
```

Scheduled jobs and triggers [V]: per-event chain `emitSignal → triggerMetrics → triggerCapacity → triggerGroupBehavior → triggerTrust` (all fire-and-forget); nightly metrics 01:30, capacity 01:45, trust and identity 02:00 WAT; weekly signal decay; `triggerGroupHealth` after contribution/miss/payout/removal; missed-contribution detection (5 am WAT) before the payout engine. A failure in any fire-and-forget step is logged and not retried until the nightly pass, so a score can be stale for up to a day [V].

---

## 2. Event-to-decision data lineage

### 2.1 Contribution (on time, late, recovered)
`POST /groups/contribute` → idempotency-keyed `transactions` insert (`pending`) → atomic claim of the `group_cycle_contributions` row (`transaction_id IS NULL`) → ledger RPC (`creditAccountsSplit`: 97% pool / 3% Emergency Fund) → **separate** writes (not one transaction): `transactions.status='success'`, member counters `+1` (read-modify-write in application code), cycle row status (`paid_early|paid_on_time|paid_late|recovered`), group counter → platform fee as a second transaction → event → `emitSignal` (+1.0 reliability) → `triggerGroupHealth`, `triggerGroupBehavior → triggerTrust`.
Integrity observations [V]:
- Money, ledger and transaction are protected (idempotency, atomic claim, immutable ledger). The bookkeeping after the ledger step is several independent writes; the code itself documents that a failed write leaves a **paid member showing `pending`**, handled later by the detection job checking the claimed transaction.
- **Counters are updated by read-then-write** (`(member.total_contributions_made ?? 0) + 1`; same pattern in `groupCycles.ts` for misses). Two writers on one member row (a payment and the detection job, or two cycles) can lose an update [H on occurrence; V on pattern]. This is a credible cause of counter/ledger drift but it is **not established** that this explains the test-data disagreement (§4).
- Late and recovered payments receive the same +1.0 signal as on time (`groups.ts` ~L795); `contribution_timeliness_days` is never passed (0 of 87 rows).

### 2.2 Missed contribution
Detection job (`groupCycles.ts`): for each `pending` row past grace, checks the claimed transaction (a paid-but-unmarked row is repaired, not penalised), then **atomically claims** `status='missed'`, increments `consecutive_missed_cycles` and `total_contributions_missed`, zeroes `consecutive_on_time`, emits the **event** `contribution_missed`, triggers Group Health and Group Behaviour. **No behavioural signal is emitted** and no transaction exists. After two consecutive misses `removeDefaultingMember` runs and emits the only negative group signal (`member_removed`, −0.35). Emergency Fund coverage is claimed per missed row (`ef_coverage_claimed_at`) when the payout pool is short.

### 2.3 Recovery
A later payment for a `missed` row writes `status='recovered'` **over** the row. The original miss survives only as the `contribution_missed` event and in the lifetime counter; the "recovery" is not a linked second record. [V] `group_cycle_contributions` has no history table or trigger, and the row's `paid_at` and `transaction_id` are written onto the same row.

### 2.4 Payout, failure and reversal
`executeGroupPayout`: idempotent transaction (`pending`) → ledger RPC (or the debt-repayment variant) → `success`; `payout_collected` and amount written on the member row; `payout_completed` event and a +0.5 signal; Group Behaviour and Trust recomputed. Failure leaves the transaction `failed` (row kept) and emits `payout_failed`. A stuck payout is resumed by an idempotent recovery path. **There is no supported way to reverse a payout or a contribution:** the generic admin reversal explicitly rejects every type except withdrawal, airtime, data and bill (`admin.ts` ~L900), and the 61 `reversal` transactions on Chiuba-dev are all of those kinds. A corrected payout would therefore have to be a new compensating transaction; no such tool exists [V].

### 2.5 Emergency Fund coverage and repayment
Coverage creates an `emergency_fund_disbursement` transaction and a debt row against the member whose miss was covered; repayment is by automatic deduction from the member's own later payout (`process_group_payout_with_debt_repayment`) or voluntary (`process_emergency_fund_debt_voluntary_repayment`), recorded as `emergency_fund_repayment` transactions plus `group_emergency_fund_debt_repayments` rows; the debt row's `status`, `repaid_amount`, `remaining_amount` are updated in place (originals recoverable from the repayment rows and the immutable ledger). [V per migration header; RPC bodies not re-read.]

### 2.6 Removal and re-entry
Removal sets `status='removed'`, `removed_at`, `removal_reason` (and for a leader runs succession). Re-entry paths (invitation link, join request) **reset the same row** and null `left_at`, `removed_at`, `removal_reason`. Before Phase 2 this overwrote the removal evidence; since Phase 2 every status change is appended to `group_member_status_history` (forward-only, append-only, with the `left_at`/`removed_at` values at the time). Removals before that date are recoverable only from events and signals [V].

### 2.7 Completion, renewal, dissolution
Completion marks members `completed` (counters retained) and the group `completed`; a rotation record and per-member outcomes are written (`group_rotations`, `group_rotation_members`: outcome, credit_eligible, turn_cycle, turn_verified). Renewal reopens the same group row, creates a new rotation and **clears the per-rotation member fields** (`payout_collected`, `payout_amount`, `payout_position`) on the member rows; the finished rotation's turns survive in `group_cycles`, `group_rotation_members`, the transactions and the ledger. Dissolution updates group status only (member rows kept) and an admin dissolve emits −0.15 to every member. 0 rotations are `completed` on Chiuba-dev, so the rotation-history path has never run on real data [V].

### 2.8 Wallet transactions related to group savings
Contributions are wallet debits and payouts wallet credits in the member's own ledger; both enter capacity as ordinary outflow and inflow (§6) and are classified by Capital Intelligence (destination `group_contribution`, source `group_payout`).

---

## 3. Event and historical-record integrity audit

Principle under audit: **immutable historical event** (what happened) · **current operational state** (what is outstanding now) · **derived metrics** (calculated from the first two).

| Record | Role today | Immutable? | Overwrites evidence? | Service-role bypass? | Reconstructable? |
|---|---|---|---|---|---|
| `ledger_entries` | event (money) | **Yes**: `prevent_ledger_mutation` raises on any UPDATE/DELETE, no role exception, hash-chained | no | not via DML; only by a superuser altering the trigger (DDL) | Yes, fully |
| `transactions` | event + state | **No**: status, metadata updated in place; `transactions_service_only` policy; no trigger | status transitions overwrite; metadata is merged in code (a past bug replaced it) | yes | Money yes (ledger); state history no |
| `events` | event | RLS: insert-only for ordinary roles; **service role is unrestricted and there is no trigger** | possible | **yes** | Only as long as nobody edits it |
| `behavioral_signals` | derived evidence | not immutable by design (weekly weight decay updates it); history trigger copies prior row | weight overwritten (history kept) | yes | Mostly |
| `group_cycle_contributions` | event + state | **No**: `missed → recovered` in place; `transaction_id` released and re-claimed; no history | **yes** (the miss) | yes | The miss only via event and counter |
| `group_cycles` | schedule | No: recipient and position swapped in place by promotion | yes (original recipient) | yes | Original recipient only in the payout events' payload (after a payout runs) |
| `group_members` | membership + counters + payout flags | No; status history only since Phase 2 | counters, `left_at`, `removed_at`, payout fields overwritten | yes (the `members_no_delete` policy does not bind the service role) | status: forward-only; counters: no |
| `group_emergency_fund_debts` | state | No: remaining/status updated in place; repayment rows are additive | partly | yes | Yes from repayments + ledger |
| `trust_engine`, `group_behavior_metrics`, `behavioral_metrics`, `capacity_metrics` | derived | updated in place **with a BEFORE UPDATE history trigger** | no (prior row kept) | trigger applies to all roles | Yes, as-of `computed_at` |
| `financial_identities` | derived | updated in place; history row **only when class or trajectory changes**; evidence per computation; daily snapshots | composite `reputation_strength` overwritten between snapshots | yes | Daily |
| `group_health_snapshots` | derived history | append-only by use (insert only in code), no trigger | no | yes | Yes |
| `group_member_status_history` | event log | **Yes** (trigger refuses update/delete; since Phase 2) | no | trigger applies to all roles | Forward from Phase 2 |

**Findings [V]:**
- **E-1** The ledger is the only truly protected event store. Contribution obligation, missed/recovered, payout flags, and promotion swaps live in mutable rows with no history. **The ledger's pattern (unconditional trigger) is directly reusable** for an obligation log and for event/signal stores.
- **E-2** The principle "a recovery is an additional event linked to the original obligation" is **not** met: recovery replaces the status. The original miss is preserved only by the event and the counter.
- **E-3** `events` and `behavioral_signals` rely on RLS for protection, which the service role (the backend) bypasses. Anyone with the service key, or a coding error, can alter evidence.
- **E-4** Payout history is safe (immutable ledger and the transaction row), but the **member-level payout fields are cleared on renewal** and the original recipient of a swapped slot is only in the `payout_requested` / `payout_completed` event payload (not in transaction metadata).
- **E-5** Duplicate protection is good for money (idempotency keys, atomic claims, unique indexes) and for signals (unique per transaction + rule + user). Counter updates have no equivalent protection (read-modify-write).
- **E-6** No history exists for the transaction state machine, so "this payout was `failed` then retried" cannot be reconstructed from the transaction row alone (the idempotency key and events help).

---

## 4. Behavioural signal inventory

The full per-signal table (writer, direction, verification, consumers, manipulation) is in `CHIUBA_CORE_INTELLIGENCE_INTEGRITY_REVIEW.md` §2. Summary by domain, with what each signal actually proves:

| Domain | Signals today | What it proves | What it does not |
|---|---|---|---|
| **A. Daily financial behaviour** | transfer, deposit, withdrawal, airtime, data, bill success (+0.2 to +0.3); failed transfers, reversals (−0.3) | the account is used; a payment succeeded | reliability in obligations; a provider reversal is scored as the member's negative |
| **B. Group obligation** | contribution success (+1.0, any timing); payout (+0.5); removal (−0.35); admin dissolve (−0.15 to all members) | a payment succeeded; a payout arrived; a member was removed | **missed** (none), **late** (same as on time), **recovered** (none), **amount** (always 1.0), **post-payout** conduct (none) |
| **C. Platform / identity** | KYC rejected, AML cleared, risk flag, freeze (admin decisions, ±0.1 to 0.3) | an administrator judged something | member conduct |

Dimension handling [V]: `behavioral_metrics` already carries `product_context` (`combined`, `group_savings`, `daily_utilities`), but **Trust reads only `combined` over 30 days**. The infrastructure to compute a separate group-savings behavioural dimension exists in the schema; it is not used by Trust [R: this is the "distinct, validated behavioural dimension" the founder principle asks for].

Do the metrics measure what their names say? [V]
- **"Consistency"** (Trust weight 0.20) = `1 − stdDev(adjusted_signal)`: spread of signal *values* across mixed products and magnitudes, not regularity of behaviour. A member with only +1.0 contributions scores 1; adding ordinary transfers (+0.3) lowers it.
- **"Recovery"** (metrics D4, used by Trust at 0.15 as `1 − failure_ratio`, and by Financial Identity as `recovery_score`) = "the next signal after a negative one is positive", across any product. Not obligation recovery.
- **"Frequency"** (0.10) = signals per day: rewards activity volume.
- **"Streak"** (0.10) = consecutive positive signals of any kind (distinct from the group `consecutive_on_time`).
- **Default metrics on signal rows** = failed or reversed contribution *transactions* (a payment attempt), with `recovery = reversed / failed` where `failed` already contains `reversed`.
- **Timeliness** is never captured; **amount adherence** is always 1.0.

---

## 5. Behavioural memory and metrics audit

| Property | Finding [V] |
|---|---|
| Windows | 7/30/90 days and lifetime; Trust uses 30-day combined; Financial Identity uses 30-day combined plus the latest 100 signals; Group Behaviour uses lifetime and 30-day |
| Decay | Two overlapping mechanisms: stepped bucket weights in the metric (1.0 / 0.7 / 0.5 / 0.2 by age) and a weekly `signal_weight` update (same steps); plus exponential `recency_weighted`. Three views of the same decay feed different weights |
| Cold start | `isColdStart` when signals are few; Trust divides by confidence (0.15 to 0.90) instead of treating "unknown" as a state |
| Preservation | Prior rows are copied to `*_history` on every update with a trigger, so scores are reconstructable as-of; **inputs to a payout decision are not stored** |
| Staleness | Fire-and-forget triggers; nightly reconciliation; peers' trust inside Group Behaviour and Group Health is the stored (possibly day-old) value |
| Multi-source double counting | Success ratio and (1 − failure ratio) are near-complementary; recency and stepped decay are two decays of the same set (details: Integrity Review L-6) |

---

## 6. Financial capacity audit

What the calculation uses [V]: `capacity.ts` reads, for the user's wallet account, only `amount, entry_type, created_at, balance_after, balance_before` from `ledger_entries` and treats **every `credit` as inflow and every `debit` as outflow**. The transaction behind each entry (`ledger_entries.transaction_id`, `reference_type`) is available but **not read**.

| Question | Answer today |
|---|---|
| Genuine external income vs other credits | **Not distinguished.** Deposits, transfers from other people, group payouts, refunds, reversals, rewards, Emergency Fund disbursements and suspense resolutions are all inflow |
| Transfers between a person's own accounts | Not distinguishable (one account per user; a second account of the same person looks like another person) |
| Borrowed funds | Not represented |
| Obligations and exposure | Contributions and withdrawals are outflow; outstanding obligations are not read |
| Balance history | Used (peak balance held, floor, volatility). **"Max lump-sum capacity" = 70% of peak balance**, which a single group payout can create |
| Recurring inflows | `income_rhythm` measures regularity of credit *dates*, not of income |

**Capital Intelligence already holds the missing distinction [V].** `capital_lots` classifies every credit by source (hosted: external_deposit 3,385; group_payout 1,106; internal_transfer_in 243; reward 61; reversal 44; refund 5; fee_reversal 3) and `capital_deployments` classifies every debit by destination with FIFO dwell time (group_contribution 2,335; group_obligation_repayment 244; internal_transfer_out 244; external_withdrawal 205; …). It is "reversal-aware" and idempotent. **No score, rule or ranking reads it.** Practical consequences: (1) capacity can mistake a group payout or a peer transfer for income; (2) the data needed to see **what a recipient does with a payout** (how long it sits, whether it is redeployed to contributions or withdrawn) already exists and is unused [R].

Not established [U]: the accuracy of the classifier on real flows, and how it treats the two accounts of one person. This audit does not propose an income model.

---

## 7. Trust Engine audit

Detailed formula, caps and loops: Integrity Review §2-§6 and `trust.ts`. Verified headline facts:

- Score = behavioural 65% (success ratio .25, consistency .20, recency-weighted .20, recovery .15, streak .10, frequency .10, × circle multiplier) + capacity 35% (capacity .40, cashflow stability .30, inflow rhythm .20, max-lump-sum/100k .10) + cross-context bonus (0, 0.05, 0.10), × confidence, − one-time Emergency Fund penalty, with velocity (+0.10) and drop (−0.08) caps, a **maturity cap by account age**, and a recovery cap.
- **Group-obligation evidence is under-represented** (no missed, timeliness or amount signal) while **activity is over-represented** (any positive signal helps). [V]
- **Payout circularity** [V]: a +0.5 signal, an inflow and peak-balance credit, and a recompute on receipt; Trust then sets `early_payout`, the group's health composition, and rank band. This violates founder principles 2, 3 and 5.
- **Circle multiplier** halves the behavioural component for 31+ circles (0.8 at 6+, 0.6 at 16+): the most proven members have the least behavioural weight [V].
- **Missing data** is mostly handled as a state (`isColdStart`, confidence), but downstream consumers turn a missing row into 0 (ranking, group composition).
- **Explainability:** each row stores every input, weight, cap and `inputs_snapshot` (2,922 populated); the history trigger preserves the prior state. The score can be explained from stored inputs, but the *inputs themselves* mix domains (so the explanation says "success ratio 0.8", not "paid 9 of 10 group obligations on time").
- Admin decisions and provider reversals enter as negative signals attributed to the member.

Mapping to the founder principles:

| Principle | Today |
|---|---|
| 1 distinct group-obligation dimension | not met (group evidence is blended into `combined`; `group_savings` context exists but unused) |
| 2 payout receipt not positive | **violated** (+0.5) |
| 3 payout not earned capacity | **violated** (all credits are inflow) |
| 4 evidence from conduct after payout | not captured (data exists in Capital Intelligence and Group Behaviour) |
| 5 no circular reward | **violated** (loop L-1) |

---

## 8. Group Behaviour audit

Formula (verified, `groupBehavior.ts`): 0.35 × commitment [0.40 timing (cross-group made/(made+missed) × 0.70 + best streak/10 × 0.30) + 0.35 circle completion + 0.25 renewal] + 0.20 × cross-group consistency (1 − std of per-group rates) + 0.15 × social capital (+0.10 per leader role, +0.15 per group created) + 0.10 × (1 − share of early positions) + 0.05 × average peer trust (+ a recovery term that is hard-wired to 0) − EF penalty.

| Question | Finding |
|---|---|
| On time vs late | **Not distinguished**: timing score uses made/(made+missed) from counters plus a streak |
| Missed vs recovered | **Not distinguished**: `contributions_missed` is the permanent counter |
| Outstanding obligations | Not read |
| Historical defaults | Counted (counter); `payout_seeking_flag` needs renewal < 0.4, no post-payout continuation and abandoned > completed |
| Emergency Fund obligations | window-scoped penalty on events created in the window; repayment does not lift it; outstanding amount stored but not scored |
| Behaviour after payout | `post_payout_continuation` = completed ÷ paid ≥ 0.5 (only measurable after rotations end); no per-cycle post-payout evidence |
| Completion and renewal | Counted; **0 completed rotations exist on Chiuba-dev**, so this branch is untested on real data |
| Several groups | Cross-group sums, spread flag; in-group reliability is not separated from cross-group in the score |
| Payout-priority terms | Leadership and creator bonuses and the early-position term are **payout concerns inside a behaviour score**; the score also feeds Financial Identity and Trust fields |
| Input source | **Counters** (`group_members`), not the per-cycle ledger; rotation credit uses rotation records |

Good performance in one group and poor in another is represented only as an average and a spread flag; the member's record in each group is not separately exposed to decisions [V]. Evidence mapping to decisions is in §11.

---

## 9. Group Health audit

Formula [V] (`groupHealth.ts`): `score = round(100 × (0.60 × performance + 0.40 × composition − EF usage penalty))`.
- **Composition (40%)**: each *active* member is low (trust ≥ 0.6), medium (≥ 0.4) or high (below) risk; score = low×1.0 + medium×0.6 + high×0.2 as shares. **A member with no trust row falls back to `trust_score_at_join ?? 0`, which makes unknown = high risk.**
- **Performance (60%)**: cycle completion (payouts done ÷ planned, rotation-aware after renewal) .35 + contribution completion (made ÷ made+missed from **group-level lifetime counters**) .35 + (1 − defaults ÷ contributions made) .20 + cycle maturity (cycle/12) .10.
- **EF usage penalty**: live, currently-outstanding debt only (lifts on repayment).
- **Freshness:** recomputed after each contribution, miss, payout and removal, and nightly; composition uses the stored trust (up to a day old). **History:** every computation inserts a `group_health_snapshots` row with counts and sub-scores (good).

Findings:
- **H-1 It is substantially a function of individual TrustScores.** Composition is 40% and is the only input that cannot be changed by the group's own conduct; a group of newcomers is capped (all-high composition = 0.2).
- **H-2 It does not read outstanding obligations or the current cycle's unpaid members.** It reads cumulative counters.
- **H-3 One member's history distorts the group permanently.** The group counters (`total_contributions_missed`, `total_defaults`) never decrease; removing a defaulting member improves composition but leaves the performance penalty.
- **H-4 Leader or peers' trust is not separated** from member reliability; a single low-trust member costs composition the same as any other.
- **H-5 It gates opportunity.** Early payout requires health ≥ 60 regardless of the individual (live gate); group activation does **not** (`ENFORCE_ON_ACTIVATION=false`), nor does group formation or membership. 5 of 393 forming/active groups on Chiuba-dev reach 60 (test data).
- It does not measure resilience (no stress test of the Emergency Fund versus remaining obligations, except the separate `ef_risk_band` used only for a leader alert).

---

## 10. Financial Identity audit

Computation [V] (`financialIdentity.ts`): composite = trust 0.30 + adjusted behavioural 0.25 + capacity 0.25 + group-behaviour score 0.20 (all 0-100); behavioural = consistency .35 + recovery_score .30 + predictability .20 + stability .15 from the *same* `behavioral_metrics` row Trust uses, minus a signals penalty (default rate ×15, utility failure rate ×7, free-rider ×8, max 25); classes by composite (emerging <25, developing, established ≥45, trusted ≥65, institutional ≥82). Evidence rows are written per computation; daily snapshots; a history row only when class or trajectory changes.

| Question | Finding |
|---|---|
| Same event counted more than once? | **Yes.** Trust already contains behavioural and capacity; identity adds them again (effective weights roughly behavioural 0.45, capacity 0.36, group 0.20, by weights alone). The group-behaviour score is also an input to ranking |
| Domains distinguishable? | **No.** One composite; domain sub-scores are not stored as separate history |
| Recovery represented properly? | No: uses the same "next signal positive" metric and a default rate from failed/reversed contribution transactions |
| Current condition and history? | Class and trajectory yes; the composite (`reputation_strength`) is overwritten between daily snapshots; the inputs read the latest 100 signals only |
| Reconstructable? | Largely yes (evidence + snapshots) as a *score*; not as an explanation of group-obligation conduct |
| Confidence | Counts presence of layers and counts (`totalContribs` is actually circles completed), not data quality or recency |
| Suitable for financial assessment? | Not as an input to credit: it blends activity, capacity (unfiltered), identity and group conduct into one number whose parts cannot be separated |

---

## 11. Eligibility, payout scheduling and ranking audit

Mechanics and formulas: Phase 4 §2-§3. What matters here is how the current implementation treats the six situations you listed (all [V] from code):

| Situation | Ordinary ranking (activation, succession) | Promotion / early-payout eligibility | Trust / identity |
|---|---|---|---|
| 1. Historical default, later recovered | one extra "missed" in the lifetime ratio (small); streak reset then rebuilt | **permanently** the member is treated as defaulting for promotion (`missed > 0`) and **permanently ineligible** for early payout in that group | Trust never saw the miss; saw a normal +1.0 payment |
| 2. Recent default | same as 1 (no recency) | same | none |
| 3. Repeated default | counted in ratio; removal after 2 *consecutive* | same | −0.35 only on removal |
| 4. Outstanding obligation | not read | `missed > 0` is counter-based, not current-state; outstanding EF debt does not block promotion | EF debt: permanent Trust penalty, live Health penalty |
| 5. Default followed by sustained good behaviour | streak rebuilds; ratio improves slowly | still ineligible for ever | Trust unaffected either way |
| 6. Default after an early payout | miss → counter, EF coverage creates a debt, removal after 2; **no deduction possible** from a payout already received | n/a | −0.35 only if removed; positive +0.5 was already credited at receipt |

None of this implements "preserve the evidence and weigh severity, timing, frequency, recovery and exposure": it is a single permanent counter used as a hard block in eligibility and as a ratio in ranking [V]. The ranking reads **mutable counters and stored scores**, not the verified per-cycle history (Phase 4B §4).

Separation of decisions [R]: eligibility (per opportunity, yes/no with reasons), ranking (pure function among eligible), leadership suitability (own eligibility and ranker; today it reuses payout rank and, in a migrated first rotation, silently excludes members the leader marked as already paid).

Evidence needed by each decision [R]:

| Decision | Evidence it should draw on |
|---|---|
| Group formation (creator) | creator's history of completing rotations and leading; outstanding EF debt; leadership limit |
| Membership eligibility | outstanding obligations and EF debt (already gated), recent severe events, identity uniqueness |
| Payout eligibility (special) | in-group verified history, post-payout conduct in past rotations, outstanding exposure, advance size, severe events with decay |
| Payout ranking | the same verified ledger view, one consistency definition; Trust band last |
| Leadership suitability | in-group standing and tenure, current obligations, leadership limit; not payout rank |

---

## 12. Future underwriting data-readiness (assessment only)

No lending model, threshold or approval is proposed.

| Underwriting question | Data available today [V] | Missing / unreliable | Cannot responsibly be inferred |
|---|---|---|---|
| Does the person fulfil obligations? | per-cycle ledger (paid/missed/recovered), EF debts and repayments, completion records | recovery overwrites the miss; counters drift; no timeliness in signals | a probability of default (no outcome labels at real scale) |
| How consistent are cash flows? | wallet ledger statistics | all credits counted as income; no source filter in capacity | income, employment, sustainable earnings |
| Outstanding obligations? | EF debt `remaining_amount`; current-cycle pending rows | obligations outside Chiuba; no consolidated "exposure" view | total indebtedness |
| How much exposure can they carry? | peak balance, flows, contribution amounts | no affordability model; "max lump-sum" is 70% of peak balance (can be a payout) | repayment capacity |
| Behaviour after receiving substantial money? | Capital Intelligence deployments with dwell time; post-payout continuation flag | not used by any score; renewals untested on real data | intent |
| Recovery after difficulty? | `recovered` rows (4), debt repayments | metric conflates unrelated events | resilience |
| Is identity sufficiently verified? | BVN/NIN verification via provider (hashed), KYC tier, liveness flag, device binding, sanctions screening | **liveness score never stored (0 populated); selfie flag was grandfathered for early users; BVN/NIN hashes are not unique-indexed (2 shared of 14 on Chiuba-dev)**; VFD NIN-only answer pending | that one person has one account |
| How reliable is the evidence? | history tables, evidence rows, hash-chained ledger | events/signals/obligation rows mutable by the service role; read-modify-write counters | — |
| What uncertainty remains? | confidence bands exist in Trust and Identity | confidence reflects volume, not quality; no calibration against real outcomes | — |
| External credit data | none ingested (`external_statements` appears to be provider reconciliation records, **[H]** not user bank statements); bureau enrichment is a planned later phase | all of it | — |

Conclusion: Chiuba has strong *transaction-level* evidence (ledger, Capital Intelligence) and weak *interpretation-level* evidence (scores whose meaning is blended). Underwriting readiness depends on correcting the interpretation layer and the history guarantees first (§16).

---

## 13. Feedback loops and double-counting map

Condensed from Integrity Review §5, plus items found in this audit:

| # | Item | Type |
|---|---|---|
| L-1 | payout → +0.5 signal, inflow, peak-balance → Trust → `early_payout` → promotion → payout | circular reward |
| L-2 | member trust → group composition → health → early-payout gate → payout → trust | peer-coupled |
| L-3 | payout position → Group Behaviour early-position term → next ranking | self-limiting |
| L-4 | peers' stored trust → my Group Behaviour (5%) | lagged coupling |
| L-5 | Financial Identity re-adds Trust's behavioural and capacity inputs | double count |
| L-6 | Trust: success ratio and (1 − failure ratio); recency and stepped decay; frequency of activity | double count |
| L-7 | Emergency Fund debt: Trust (permanent), Group Behaviour (window), Group Health (live) | triple, by design |
| L-8 | Group Behaviour feeds Trust fields, Financial Identity and ranking | shared dependency |
| **L-9** | **Counters ← read-modify-write** from payment and detection paths; ranking/eligibility read counters | consistency risk |
| **L-10** | **Group counters never decrease** and feed Group Health, so a removed member's misses depress health, which gates other members' opportunity | permanent coupling |
| **L-11** | **Admin dissolve → −0.15 to all members → Trust → their eligibility** | attribution error |

No calculation is literally self-referential within a single computation; the loops run through time, money movement and shared tables.

---

## 14. Verified risks ranked by consequence

| Rank | Risk | Basis |
|---|---|---|
| 1 | **Historical evidence can be overwritten**: obligation status (`missed → recovered`), schedule recipient, counters, payout fields, `events`/`signals` (service role) | §3 E-1…E-4 |
| 2 | **Trust does not see group-obligation failure, and rewards receipt of money** (no missed signal; late = on time; +0.5 on payout; capacity inflow) | §4, §7 |
| 3 | **Circular reward**: payout → Trust → eligibility → payout | §13 L-1 |
| 4 | **Ranking and eligibility read mutable counters; counters are updated non-atomically** and disagree with the ledger in test data | §2.1, Phase 4B |
| 5 | **A recovered default is treated as a permanent default; severity, timing, frequency and exposure are not distinguished** | §11 |
| 6 | **Capacity mistakes money movement for income** (payouts, refunds, rewards, peer transfers) while the classifier exists unused | §6 |
| 7 | **Identity uniqueness not enforced** (hash not unique); any behaviour-based privilege is exposed to multiple-account farming | §12 |
| 8 | **Group Health is largely a function of individual TrustScores and permanent group counters**, and gates early payout | §9 |
| 9 | **Financial Identity double counts and blends domains**; unfit as a credit input | §10 |
| 10 | **Attribution errors**: admin dissolve and provider reversals scored against members | §13 L-11 |
| 11 | **No supported correction path for a contribution or payout** (generic reversal rejects them) | §2.4 |
| 12 | **Decisions cannot be reconstructed**: no snapshot of candidates and inputs | Phase 4 §6 |
| 13 | Veterans discounted by the circle multiplier | Integrity Review I-11 |
| 14 | Staleness: fire-and-forget chain, up to a day for peers' trust | §1 |

---

## 15. Missing evidence and unresolved questions [U]

- The real-world cause of counter/ledger disagreement (test data only so far); whether the read-modify-write races occur in practice.
- Behaviour of renewal, completion and rotation credit on real data (0 completed rotations).
- Accuracy of the Capital Intelligence classifier on real flows; handling of one person's several accounts.
- Whether any control prevents duplicate identities beyond what was found.
- Real distributions of trust, misses, recoveries and Emergency Fund use for actual customers.
- The Emergency Fund debt RPC bodies were not re-read; the statement that debt is recovered from the member's own payout rests on the migration header and project record.
- The purpose and content of `external_statements` (judged to be provider reconciliation, not verified).
- Whether `transactions` state changes are logged elsewhere (not found).
- Whether the service role is the only privileged path or other roles exist that can edit evidence tables.

---

## 16. Recommended staged correction plan (no implementation)

Order: **protect and preserve evidence → capture the right evidence → interpret it → decide with it → audit it.** Each stage is its own impact analysis and approval (frozen areas). None backfills or recomputes history; new capture is prospective, versioned (`trust_model_version`, `computation_version` already exist) and shadow-tested before it affects anyone.

| Stage | Correction | Dependencies | Affected consumers | Principal risks | Tests required | Rollback |
|---|---|---|---|---|---|---|
| 1 | **Append-only obligation log**: an additive table recording every status change of `group_cycle_contributions` (original missed event preserved; recovery as a linked later row) and promotion swaps; later, the ledger's unconditional-trigger pattern applied to it | Phase 2 `group_member_status_history` pattern; ledger trigger pattern | none initially (write-only) | write volume; must be in the same transaction as the change | PGlite: row per transition, update/delete refused; real-PG concurrency; mutation checks | stop writing; table stays |
| 2 | **Decision snapshots** (candidates, inputs with as-of times, exclusions, engine versions, draw seed, outcome), written in the same transaction | Stage 1 helpful; Phase 4B §8 design | activation, promotion, succession writers | blocking payouts if misplaced; fail-closed only for activation | content equals ranking output; atomicity; concurrency; no writes elsewhere | switch off; tables stay |
| 3 | **Evidence reconciliation (read-only)**: report counter vs ledger drift, missing score rows, score staleness; decide atomic derived counters | Stage 1 | ops dashboard | none (read-only) | seeded-drift reports | n/a |
| 4 | **Protect `events` and `behavioral_signals`**: immutability trigger like the ledger (decay moved to a side table or an allowed column) | decay job redesign | metrics, signals | breaking the decay job | trigger tests for every role; decay regression | drop trigger |
| 5 | **Capture group-obligation evidence prospectively**: signals for missed, timeliness and amount (stronger after payout); payout receipt neutral; admin dissolve and provider reversals not attributed to members; a distinct `group_savings` behavioural dimension | founder decisions 1-6; Stage 3; metrics `product_context` | metrics, Trust (new model version), Identity, Group Behaviour | changes Trust outputs; double counting if added on top of existing | golden tests on synthetic cohorts; before/after on shadow; the existing trust test suite; history untouched | revert model version; new rows ignorable |
| 6 | **Capacity source filter**: read the existing source classification so payouts, refunds, rewards, reversals and peer transfers are not treated as income | Capital Intelligence coverage; Stage 5 decisions | capacity, Trust, Identity | classifier errors; one person, several accounts | classification fixtures; capacity before/after; no change to ledger | revert reader |
| 7 | **Identity uniqueness**: unique constraint on BVN/NIN hash with a plan for the 2 shared hashes | verification flow, VFD answer | onboarding | blocking legitimate users | duplicate-attempt tests; migration rehearsal | drop constraint |
| 8 | **Group Health redesign** (peer-trust coupling, missing = unknown, current-obligation view, member-level distortion) | Stage 3, decisions | early-payout gate, ops | shifting who is eligible | scenario tests; compare shadow | feature flag |
| 9 | **Financial Identity**: de-duplicate inputs, keep domains separate, store composite history, evidence quality | Stages 5-6 | admin, analytics, AI layer | consumers of the composite | domain-wise regression | version flag |
| 10 | **New special eligibility and ranking over the verified view; separate succession ranker** (Phase 4B §7) | Stages 1-3, 5 | payout engine, rules, groups routes | financial exposure; farming | scenario suite of §11 and Phase 4B; concurrency; shadow period | switch off |
| 11 | **Underwriting-readiness data** (consolidated exposure view, external data, calibration against outcomes) | all above; real customer data | future lending only | regulatory; model risk | — | — |

---

## 17. Founder decisions required before implementation

Carried forward from the Integrity Review (1-12) and extended:

1. Direction for special early-payout eligibility (Approach C refinement, evidence route, Trust as supporting qualifier).
2. Scope of group-obligation evidence entering Trust: missed, timeliness, amount; heavier after payout.
3. Payout receipt becomes neutral; group payouts and refunds stop counting as capacity.
4. Whether to read Capital Intelligence for source classification and post-payout conduct (new dependency of capacity and Trust).
5. Identity control required before any behaviour-based privilege (unique BVN/NIN).
6. Rules for recovered defaults, cooling periods, severity, and what stays permanent (e.g. removal, debt).
7. Treatment of admin dissolve and provider reversals in member evidence.
8. Group Health: decouple from peers' trust? treat missing as unknown? include current obligations? stay a gate for early payout?
9. Leadership: separate eligibility and ranker; leader/creator status excluded from payout priority.
10. Approve the append-only obligation log and decision snapshots as the first changes; fail-closed for activation.
11. Immutability for `events` and `behavioral_signals` (and what to do about the decay job).
12. Atomic or derived counters (or ranking reads the ledger directly).
13. A supported correction path for a contribution or payout (compensating event) — policy and tooling.
14. Financial Identity: keep a composite at all, or expose domains separately.
15. Paid Early Access gate (if ever enabled).
16. What evidence and calibration are required before any underwriting work begins.

---

## 18. Executive summary

**What the architecture does.** Real money events become behavioural signals, time-windowed metrics, capacity, a TrustScore, a group-behaviour score, a Group Health score and a Financial Identity; the rule engine and payout engine consume these to rank members, gate early payout, choose successors and (for health) gate opportunity. The money layer is excellent; the interpretation layer is thinner than its names suggest.

**What its data can reliably prove.** That a payment or payout happened, when, for how much (immutable, hash-chained ledger; idempotent transactions); who was a member and when since Phase 2; which cycles were paid, missed or recovered *as current state*; how long money dwelt and where it went (Capital Intelligence); and what each score was at a past time (history triggers).

**What it cannot reliably prove.** That a member keeps group obligations (missed and late are invisible to Trust); that a missed payment was ever missed once recovered; income or capacity (payouts and peer transfers count as inflow); conduct after a payout; why a particular payout position or promotion was decided; that one person owns one account.

**Most consequential risks.** Overwritable obligation evidence; Trust blind to group failure while rewarding receipt (circular with eligibility); rankings and gates driven by mutable counters; a recovered default treated as permanent; unfiltered capacity; unenforced identity uniqueness; Group Health tied to individual trust and permanent counters.

**Suitable for group decisions today?** Money handling and membership limits: yes. Payout schedule and ranking: usable and explainable at the draw level, but not defensible at the evidence level. Early-payout eligibility: not as a measure of obligation reliability; it mostly measures activity, capacity, age and peers' trust.

**Before responsible underwriting.** Preserved, linked obligation history; group-obligation evidence in its own dimension; source-aware capacity; post-payout conduct evidence; unique verified identity; domain-separated Financial Identity; decision snapshots; and outcome data from real customers to calibrate against.

**Recommended next stage.** Stage 1-3 of §16: the append-only obligation log, decision snapshots and a read-only evidence reconciliation report. They are additive, change no score or payout, and create the evidence everything else depends on. Nothing has been changed; awaiting your review and approval.


---
## Addendum 2026-11-01: Stage 3 requirements
The concerns in sections 2-17 above are the starting scope of the Stage 3 full-pipeline audit, listed explicitly in `docs/FOUNDER_DECISION_REGISTER.md` section E. Stage 2 decision snapshots do not fix any of them (notably the missed-contribution signal gap, D-S2-11).
