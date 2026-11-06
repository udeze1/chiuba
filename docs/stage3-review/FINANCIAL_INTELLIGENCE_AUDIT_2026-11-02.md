# Stage 3 — Financial Intelligence and Financial Identity: verification audit (2026-11-02)

> **CORRECTION NOTICE (2026-11-02):** a later pass (`docs/stage3-review/FINANCIAL_INTELLIGENCE_EXISTING_VS_REQUIRED_MATRIX_2026-11-02.md`) found this document under-reported existing components. Notably: (1) Stage 1 already built an append-only obligation evidence log (`group_obligation_events`, `group_schedule_events`), installed on Chiuba-dev only and read by no intelligence component, so the statement that no obligation history table or trigger exists (F-20, and the equivalent lines in the lineage sections) is incorrect for the *evidence* (it remains true of the cycle *row*); (2) a per-member, per-group read model exists (`groupReputation.ts`); (3) Obligation & Intent Intelligence, Cross-Account Intelligence, Prediction Intelligence and the Referral programme were not mapped; (4) the authoritative grace period is 3 days (`GRACE_PERIOD_DAYS`); (5) the configured response cap makes F-45 a verified defect. Finding IDs and decisions here are unchanged.


**Audit only.** No code, schema, migration, database record, score, policy or feature switch was changed. No database was started (free memory was about 340 MB), nothing connected to Chiuba-dev or production, `VFD_MOCK_MODE` is untouched, nothing was committed, pushed or deployed. The only file added to the repository is this report.

**Reading guide.** Every finding carries one classification: **VC** verified correct · **DEF** confirmed implementation defect · **INT** incorrect or unsupported interpretation · **INC** incomplete implementation · **INS** insufficient evidence · **DOC** documentation/code contradiction · **DEC** founder product or policy decision required. "Executed" means I ran the real production functions (`runMetricsPipeline`, `runCapacityPipeline`, `runGroupBehaviorPipeline`, `runTrustPipeline`, `computeFinancialIdentity`, `triggerGroupHealth`) over a synthetic in-memory database and read the results; "code-read" means established by reading the source; "prior audit" means taken from `docs/CHIUBA_CORE_INTELLIGENCE_ARCHITECTURE_AUDIT.md` and not re-verified.

## 0. Method, and what this audit cannot establish

1. Read the founder register and the existing 2026-10-30 intelligence audit, then **re-derived each important claim from the code** rather than trusting it (section 9 lists what was confirmed, corrected or not re-verified).
2. Traced five evidence types from source to final interpretation (section 3).
3. Ran the real pipeline over six synthetic users (section 4). The harness lives only in the job's temporary folder, not in the repository.
4. **Limits.** (a) No real customer data was read: every number in section 4 is a synthetic recalculation, never evidence of how real people behave. (b) The Capital Intelligence SQL (a PostgreSQL function) was read, not executed. (c) Live-database properties (triggers, grants, constraints, hosted row counts) cited from the prior audit were not re-checked. (d) The original product definition of Capital Dwell Time is **not in the repository or in project memory**; only the August 2026 methodology note exists (section 2, item 5).

## 1. Architecture map and actual implementation status

```
 REAL-WORLD EVENT (tap, webhook, scheduled job, admin action)
        │
 [A] FINANCIAL EVENTS ── ledger_entries (immutable, hash-chained) · transactions (mutable state)
        │                 group_cycle_contributions (status OVERWRITTEN: pending→missed→recovered)
        │                 events (insert-only by RLS policy) · group_members counters
        ▼
 [B] BEHAVIOURAL SIGNALS (emitSignal)  ── one fixed-value signal per SUCCESSFUL event; NONE for a miss
        ▼
 [B2] BEHAVIOURAL METRICS (metrics.ts) 7/30/90d + lifetime, per product context
        │            └──► [C] FINANCIAL CAPACITY (capacity.ts) ◄── raw ledger credits/debits, no source filter
        │
        │   [CI] CAPITAL INTELLIGENCE (FIFO lots, dwell time) ── built, runs nightly, READ BY NOTHING
        ▼
 [D] GROUP BEHAVIOUR (groupBehavior.ts) ◄── member counters, rotation records, peers' stored Trust, EF debts
        ▼
 [E] TRUST ENGINE (trust.ts)  = 0.65·behaviour(30d, combined) + 0.35·capacity(30d) + context bonus,
        │                       × confidence, − EF penalty, capped by velocity, drop, ACCOUNT AGE
        ├──► [G] GROUP HEALTH ◄── members' stored Trust (40%) + group counters (60%)
        ├──► decisions: early-payout gate, ranking tiers, composition risk
        ▼
 [F] FINANCIAL IDENTITY (financialIdentity.ts) = 0.30·Trust + 0.25·behaviour + 0.25·capacity + 0.20·Group Behaviour
        │      NO verified-identity (KYC) input.  Consumed only by admin views and one metric today.
 [K] KYC / IDENTITY (auth.ts) ── gates money movement (CBN tier, liveness); feeds NOTHING above except
                                  a +0.15 "behaviour" signal when an admin approves KYC
```

| Component | Status (what actually exists) | Class |
|---|---|---|
| 1. Financial events | Money events strong (ledger, idempotency). **Obligation events weak**: a miss is an event plus a counter; recovery overwrites the row | INC |
| 2. Behavioural signals | 25 rules, fixed values, no amount, no timeliness, no miss | INC |
| 3. Time-based memory | Windows exist. Trust reads only the 30-day combined row; "30-day" Group Behaviour equals lifetime | DEF |
| 4. Financial capacity | Computed from raw ledger flows; cannot tell income from payouts, refunds or peer transfers | INT |
| 5. Capital Dwell Time | Built and nightly, but a FIFO accounting construct; consumed by nothing; original definition not found | INC / DEC |
| 6. Group Behaviour | Implemented; several mislabelled fields and a perverse "consistency" term | DEF |
| 7. Trust Engine | Arithmetic faithful to its design (VC); inputs and some safeguards are not (below) | VC / DEF |
| 8. KYC link | Verification gates actions; **nothing verified reaches the financial record** | INC |
| Financial Identity | A composite score, **not** an identity record of verified, observed, calculated and unknown facts | INC |

## 2. Findings

### A. Capturing the right evidence

**F-01 · A missed contribution is invisible to behaviour, Trust and Identity — DEF/INC (known as D-S2-11, now measured).** `signals.ts` defines no rule for a missed contribution; `groupCycles.ts` emits only the `contribution_missed` event and moves counters. *Executed:* a member who missed **6 of 6** contributions finished with Financial Identity **54, class "established", confidence "high"**; a member who paid 3 and missed 3 scored **53** — *lower*. Trust separates them only through signal volume and confidence, not through failure. *Consequence:* the strongest evidence of unreliability does not move the score. *Next:* founder decision D-S3-01.

**F-02 · Late and recovered payments are scored exactly like on-time; timeliness and amount are never captured — DEF/DOC.** `groups.ts` emits `rawSignal 1.0` for every successful contribution; `contributionTimelinessDays` is never passed; `amountAdherenceRate` is the constant 1.0. The parameter `contributionConsistencyRate` is documented as on-time ÷ expected but is computed as (all payments including late) ÷ current group cycle, and is stored without being read by any metric. *Next:* D-S3-01.

**F-03 · Receiving a payout is treated as positive behaviour and as income — INT.** `payoutEngine.ts` emits `PAYOUT_COMPLETED +0.5`. *Executed:* two users with identical ledgers, one whose ₦120,000 credit was a group payout and one a salary deposit, receive **identical capacity (0.75, inflow ₦120,000, "max lump sum" ₦84,000) and identical Financial Identity (43)**; the payout user's Trust is also higher by exactly 0.05 × confidence because a payout signal creates a "group savings context" that earns the cross-context bonus. Contradicts founder principles 2, 3 and 5 of the prior audit. *Next:* D-S3-02.

**F-04 · Signals carry no monetary magnitude — INC.** A ₦100 and a ₦100,000 contribution produce the same +1.0. Not usable for exposure or affordability.

**F-05 · Attribution errors — INT.** An admin dissolving a group emits −0.15 to **every** active member (`admin.ts`); provider-caused reversals and failed transfers emit negatives against the member; an admin's KYC approval becomes a +0.15 *behaviour* signal (a verified fact entering as behaviour). *Next:* D-S3-04.

**F-06 · "Default" is measured from failed payment attempts, not missed obligations — INT.** `computeUserDefaultMetrics` counts contribution *transactions* that failed or reversed. A missed obligation creates no transaction, so default rate stays 0. The "default recovery rate" is reversed ÷ failed, where failed already includes reversed, so it is 1.0 whenever every failure was a reversal. Financial Identity subtracts up to 15 points of its behaviour score from this number.

### B. What the metrics actually measure

**F-07 · "Consistency" is the spread of signal *values* — INT.** `metrics.ts`: `1 − stdDev(adjusted_signal)`. *Executed:* six perfect contributions → **1.00**; the same six plus four airtime purchases → **0.657**. Doing more ordinary things lowers "consistency". It carries 0.20 of Trust's behaviour and 0.35 of Identity's behaviour.

**F-08 · "Recovery" is "the next signal is positive", across any product — INT.** *Executed:* a provider-caused reversal followed by an airtime purchase gives `recovery_score = 1.0`. Trust uses `1 − failure_ratio` (not recovery at all) at 0.15; Identity uses `recovery_score` at 0.30 of its behaviour. No obligation recovery is measured anywhere.

**F-09 · Small samples score as perfect — DEF.** `capacity.ts`: one credit gives zero variance, so **cashflow stability = 1.0**; exactly two credits give one gap, so **income rhythm = 1.0**. *Executed:* a user with one ₦50,000 deposit and two ₦1,000 debits has capacity **0.75, not cold start**; users with two equal deposits reach **1.0** and earn Trust's rhythm bonus. Unknown is being read as best.

**F-10 · Trust's rise and fall caps are per computation, not per time — DEF/DOC/DEC.** *Executed:* a user at 0.10 with perfect inputs reached **0.20, 0.30, 0.40, 0.50 in four calls within one second**. Computation runs on every event and nightly. The columns `max_rise_30_days … 365_days` are written as constants and enforced nowhere.

**F-11 · Trust "recovery mode" and "severe violation" are never switched on — INC.** Nothing in `src`, the tracked migrations or the scripts sets `in_recovery_mode` or `severe_violation` to true, yet the early-payout gate blocks on them. Hosted functions outside the tracked migrations could not be checked (INS).

**F-12 · Trust remembers 30 days of behaviour — DEC.** Behaviour older than 30 days leaves the Trust inputs; lifetime windows exist but are unused by Trust. The permanent parts of Trust are the Emergency Fund penalty and the age cap. Whether this satisfies "do not erase negative history" is a policy question.

**F-13 · Dormant credit-like output — INC/DEC.** Trust writes `emergency_loan_limit` (₦0 / 5,000 / 20,000 / 50,000 / 100,000 by band) and `emergency_access`. Only admin views read them today. Derived from an unvalidated score, these should not be wired to lending.

### C. Group Behaviour, Group Health, eligibility

**F-14 · "Consistency across groups" rewards uniform failure and absence of data — DEF.** `1 − stdDev(per-group rates)`: no data, a single group, or the *same bad rate everywhere* all give 1.0, worth 0.20 of the Group Behaviour score. *Executed:* the member who missed 6 of 6 scored **0.300**; the member who paid 6 of 6 scored **0.323**. This single term is 0.20 of the best member's 0.323 (62%) and 0.20 of the worst member's 0.300 (67%): the two members are separated by only 0.023.

**F-15 · The "30-day" Group Behaviour row is the lifetime row — DEF.** Counters are lifetime; the window only selects which memberships count. *Executed:* a member with 12 misses all older than 30 days shows `missed = 12` and an identical score in both windows.

**F-16 · Mislabelled fields — DOC.** `recovery_events` stores the **missed** count (12 = 12 in the run) while the recovery term is hard-wired to zero; `renewal_rate` is completed ÷ *all groups joined including in-progress ones*; Financial Identity's evidence type `payout_behavior` stores that "renewal rate".

**F-17 · Peer standing and assigned position are attributed to the member — INT/DEC.** 5% of the score is the average stored Trust of *other* members; the early-position term penalises a payout slot the system assigned by ranking; creator and leader roles add payout-priority points inside a behaviour score that is the *first* ranking criterion.

**F-18 · Group Health composition is largely account age — INT/DEC.** *Executed:* a perfect record is capped at 0.12 (10 days), 0.24 (45), 0.40 (100), 0.55 (200 and 300), 0.70 (400), 0.90 (800 days). "Low risk" needs ≥ 0.60, so **only accounts older than a year qualify**; a member with no Trust row counts as 0 (unknown = high risk). In a synthetic perfect group, health was **97** with 400-day accounts and **81** with 100-day accounts. Group counters never decrease, so a removed member's misses depress the group permanently (code-read).

**F-19 · Early-payout gate — INT/DEC.** `rules.ts`: "on-time contributions" is the count of all payments; any `missed > 0` is a permanent block even after full recovery. Conflicts with principle 7 (weigh severity, timing, frequency, recovery, exposure). Already a founder decision (register D-S2-08b).

**F-20 · Obligation history is overwritten — INC (E-1/E-2 of the prior audit, re-confirmed in code).** `group_cycle_contributions` is updated in place (`missed → recovered`), no history table exists in the tracked migrations; counters are read-then-write. The original miss survives only as an event and a counter.

### D. Financial capacity and Capital Dwell Time

**F-21 · Capacity cannot distinguish income from movement — INT.** It reads `amount`, `entry_type` and dates only: payouts, refunds, rewards, Emergency Fund disbursements, peer transfers and reversals are inflow; contributions and fees are outflow (lowering the cashflow ratio); "max lump-sum capacity" is 70% of peak balance, which one payout can create. The ledger is fetched without paging; whether the live 1,000-row response cap truncates it is **INS**. Frozen accounts are skipped (stale).

**F-22 · What Capital Dwell Time actually measures — INC/DEC (code-read of the RPC).** Each ledger credit becomes a lot, classified **only by `transactions.transaction_type`**; each debit consumes the oldest lots first (FIFO). *Dwell time = debit time − lot credit time for the lot the FIFO rule assigns.* It is an accounting convention chosen for reproducibility (the methodology says so), not a trace of specific money.
- *It can indicate:* how long an account's balance has sat before being spent, on a FIFO basis; what kinds of transactions produced credits and absorbed debits.
- *It cannot prove:* that a credit belongs to the holder (`external_deposit` includes a customer's payment, a relative's gift, a loan, a supplier refund); that money was earned; that it was disposable; why it moved. Obligation-driven spending (contributions, fees) appears as short dwell.
- *Observed limits:* the reversal tag applies only if the transaction is already `reversed` when ingested, so a later reversal is not retro-tagged (**DOC**: the methodology says "later reached"); averages are not weighted by amount; fragmentation is a FIFO artefact; the cursor orders by `created_at`, so an entry committed late with an earlier timestamp could be skipped (**INS**, hypothesis).
- *Consumers:* none (confirmed by search). It is correctly kept out of scoring.

**F-23 · Original definition of Capital Dwell Time not found — DEC.** Please state the product definition so the audit can compare it with the implementation (see D-S3-06).

### E. Financial Identity and KYC

**F-24 · Financial Identity contains no verified identity — INC.** `computeFinancialIdentity` reads behaviour, signals, capacity, Trust, Group Behaviour, existing identity and fraud flags; it reads **no** KYC, BVN, NIN, liveness or profile data (search: no reference). The classes "established / trusted / institutional" are score bands, not statements of verified fact. There is no separation of verified facts, observed patterns, calculated assessments and unknowns.

**F-25 · Double counting — DEF (arithmetic reproduced).** Nominal weights: behaviour 0.25 direct + 0.30×0.65 through Trust = **0.445**; capacity 0.25 + 0.30×0.35 = **0.355**; group 0.20 (plus the circle multiplier inside Trust); the behaviour and capacity components read the same 30-day rows both times.

**F-26 · Confidence reflects presence, not quality — DEF.** Points come from "a row exists" (+15 each for behaviour, signals, Trust; +10 capacity). *Executed:* a user with two signals, one deposit and no group is **"high" confidence**. `totalContribs` is actually circles completed.

**F-27 · Identity history is partial — INC.** The composite is overwritten between daily snapshots; a history row is written only when class or trajectory changes; inputs are the latest 100 signals regardless of age.

**F-28 · No decision consumes Financial Identity today — VC (a protection).** Admin screens and one coverage metric only. Nothing harmful flows from it yet.

**F-29 · BVN/NIN "one-way hash" is not a safe protection — DOC/INT (security).** `auth.ts` stores `sha256(value)` with no secret salt. The value space of an 11-digit number is small enough that exhaustive search is feasible, so "never recoverable" in CLAUDE.md §17 overstates it. *Next:* D-S3-07.

**F-30 · Identity uniqueness not enforced — INC.** No lookup before insert and no unique index in the tracked migrations; BVN **or** NIN is enough for level 1, so one person can hold two accounts. The prior audit reported 2 shared hashes of 14 on Chiuba-dev (not re-checked).

**F-31 · Link between the verified person and the account holder is only as strong as the provider's word — INS.** The selfie-to-ID `matchScore` is discarded; liveness is stored as `selfie_verified` on provider success; the NIN-only answer from VFD is pending (register D-S1-08).

**F-32 · Self-declared profile data — INF.** Occupation, date of birth and address are stored unverified; there is no source-of-funds or income evidence anywhere.

### Verified correct (so the founder knows what can be relied on)
- **VC-1** Ledger-level evidence of what moved, when, how much (immutable, hash-chained; prior audit, consistent with the code).
- **VC-2** Trust arithmetic reproduces the design exactly. I recomputed the "good" member by hand: behaviour 0.78979, capacity 0.97700, context bonus 0.10, raw 0.95531, confidence 0.75, age cap 0.70 → stored 0.70, "respected"; all matched.
- **VC-3** Maturity cap, confidence dampening, and the Emergency Fund penalty behave as coded.
- **VC-4** Capital Intelligence is additive, idempotent, scoped to user wallets and does not touch the ledger.

## 3. Evidence tracing

| # | Source → interpretation → consumer | Justified? |
|---|---|---|
| T1 Contribution paid | `transactions`+ledger → `emitSignal +1.0` (any timing, any amount) → `behavioral_signals` → 30d metrics → Trust (65%), Identity | Proves a payment succeeded. Does not prove on-time, full obligation, or capacity (F-02, F-04) |
| T2 Contribution missed | `group_cycle_contributions.status='missed'` → counters + event → Group Behaviour (counters), Group Health (group counters), early-payout block | Not reaching Trust or Identity (F-01); reaches decisions only as a permanent counter (F-19) |
| T3 Payout received | ledger credit → `+0.5` signal, capacity inflow, peak balance, context bonus → Trust → `early_payout` | Proves money arrived; interpreted as merit and income (F-03) |
| T4 Deposit | VFD webhook → ledger credit → `+0.2…0.3` engagement signal; capital lot `external_deposit` → capacity inflow | Proves a credit; cannot prove whose money (F-21/22) |
| T5 BVN/NIN | provider response → `identity_verification`, sha256 hash, tier 1 → CBN limits, liveness gate | Verifies the *claim passed the provider*; reaches no scoring input (F-24/31) |

## 4. Executed recalculations (synthetic; never real behaviour)

Six users, identical 400-day accounts. "Missall" misses every contribution and emits no contribution signal, exactly as the system does.

| User | Group counters (made/missed) | Capacity | Group Behaviour | Trust (band, early payout) | Identity (class, confidence) |
|---|---|---|---|---|---|
| good | 6 / 0 | 1.00 | 0.323 | 0.700 (respected, yes) | 61 (established, high) |
| **missall** | **0 / 6** | 1.00 | **0.300** | 0.383 (known, no) | **54 (established, high)** |
| half | 3 / 3 | 1.00 | 0.362 | 0.409 (trusted, **yes**) | 53 (established, high) |
| one deposit | — | 0.75 | 0.200 | 0.100 (emerging) | 37 (developing, **high**) |
| payout-only | — | 0.75 | 0.200 | 0.334 | 43 (developing) |
| salary-only | — | 0.75 | 0.200 | 0.311 | 43 (developing) |

Other executed results: age cap table (F-18); velocity 0.20 / 0.30 / 0.40 / 0.50 (F-10); consistency 1.00 vs 0.657 (F-07); recovery 1.0 for reversal-then-airtime (F-08); 30-day equals lifetime (F-15); Group Health 97 vs 81 (F-18).

## 5. Insufficient evidence (stated, not guessed)

Real distributions of any metric; live 1,000-row cap effect on the ledger fetch; hosted functions that might set recovery mode or severe violation; Capital Intelligence classifier accuracy on real flows and its handling of one person's several accounts; whether late-committed ledger entries are skipped by the cursor; whether any hosted control enforces BVN/NIN uniqueness; calibration of any score against real outcomes (none exist).

## 6. Risks to the future Financial Identity

1. **Wrong direction of error:** unknown and absent data score as good (F-09, F-14, F-26) and the strongest negative evidence is invisible (F-01, F-06).
2. **Merit and income confused with movement:** payouts and third-party credits (F-03, F-21, F-22).
3. **Domains blended and double counted,** so an explanation cannot say *why* (F-25, F-24).
4. **History that cannot be reconstructed:** overwritten obligations, 30-day memory, composite overwritten (F-12, F-20, F-27).
5. **Attribution:** admin and provider actions charged to members; peers and system-assigned positions scored (F-05, F-17).
6. **Identity assurance:** weak hash, no uniqueness, unverified person-to-account link (F-29–31). Any privilege tied to behaviour can be farmed with extra identities.
7. **Premature credit outputs:** dormant `emergency_loan_limit` (F-13).

## 7. Implications for lending, inventory and working-capital financing

- **Not suitable as a credit input today.** There is no income or source-of-funds evidence, no exposure view, no obligation timeliness, no outcome data to calibrate against, and the identity record contains no verified facts.
- **Traders pass other people's money through their wallets** (customers, suppliers, relatives). Current capacity and dwell time would overstate resources for exactly the target users. Inventory finance needs flows separated by counterparty and purpose, which no component records.
- **Group reliability is the product's real strength** and the one thing a lender could value, but it is the thing the pipeline currently under-records (misses, lateness, recovery, behaviour after payout).
- **Required before any lending use:** the corrections in section 9 (P0 and P1), verified identity evidence in the record, obligation history that cannot be overwritten, real-customer outcome labels, and a legal/regulatory review. Nothing here proposes a lending model.

## 8. Founder decisions required

| ID | Decision |
|---|---|
| D-S3-01 | Should missed, late and recovered contributions become behavioural evidence in their own group-obligation dimension (not blended into "combined")? How should they weigh, and does a recovery add evidence while the original miss stays permanently visible? |
| D-S3-02 | Payout receipt: neutral (no signal) and excluded from capacity income? What evidence of conduct *after* a payout should count instead? |
| D-S3-03 | Capacity: filter inflow by source using the existing Capital Intelligence classification? How should third-party credits (`external_deposit`) be treated, given they cannot be proven to be the holder's own? |
| D-S3-04 | Who bears an admin group dissolve and provider-caused reversals: nobody (no member signal)? KYC approval: an identity fact, not behaviour? |
| D-S3-05 | Unknown versus good: for too little data, should metrics return "unknown" (not 1.0) and should Identity confidence reflect data quality, volume and recency? |
| D-S3-06 | Capital Dwell Time: what was the original product definition and intended use (trust, capacity, lending)? Should it remain observer-only? |
| D-S3-07 | BVN/NIN hash: adopt a keyed hash for new records and a uniqueness rule (and a plan for the existing unsalted hashes and shared hashes)? Is one verified identity per person a hard requirement before any behaviour-based privilege? |
| D-S3-08 | Financial Identity: keep one composite, or expose verified facts, observed patterns, calculated assessments and unknowns as separate, versioned domains with KYC evidence included? |
| D-S3-09 | Memory: should Trust keep reading only 30 days, or also lifetime behaviour? Are rise and fall limits per time (as the stored columns imply) or per computation? |
| D-S3-10 | Group Health: should composition depend on account age and peers' Trust, should unknown be "unknown", and should it keep gating early payout? (links D-S2-08, prior audit decision 8) |
| D-S3-11 | Early payout and ranking: the permanent `missed > 0` block and the payout-priority terms inside Group Behaviour (links D-S2-08b). |
| D-S3-12 | Remove or keep dormant the Trust `emergency_loan_limit` and `emergency_access` outputs until a lending policy exists? |
| D-S3-13 | Immutability of obligation history, events and signals (prior audit decisions 10–13). |

## 9. Smallest necessary corrections (prioritised; none implemented)

**P0 — before anyone relies on these numbers for any new privilege or credit-like use**
1. Make "too little data" read as unknown, not 1.0 (capacity stability and rhythm, Group Behaviour consistency, Identity confidence). Small and local; needs D-S3-05.
2. Record missed, late and recovered contributions as group-obligation evidence, additively and as a new model version, shadow-tested first. Needs D-S3-01.
3. Stop payout receipt scoring as merit and as income. Needs D-S3-02/03.
4. Stop the Identity composite from implying verified identity: relabel classes, expose domains separately, add KYC facts as a distinct "verified" block. Needs D-S3-08.
5. Keyed hashing for new BVN/NIN values and an uniqueness rule. Needs D-S3-07.

**P1**
6. Make the "30-day" Group Behaviour window truly 30 days, or rename it.
7. Enforce rise and fall limits per time (or document per computation). D-S3-09.
8. Rename or repair the mislabelled fields (F-16) and correct the documentation claims (BVN/NIN "never recoverable", Capital reversal tagging, "on-time" early-payout wording).
9. Stop attributing admin dissolves and provider reversals to members. D-S3-04.
10. Group Health: unknown instead of 0; decouple from account age if so decided. D-S3-10.

**P2 (needs its own plan)** append-only obligation log; Capital Intelligence reversal re-tagging and cursor safety check; decision on whether any score may read Capital Intelligence.

## 10. Verification of the 2026-10-30 audit's claims

| Claim | Result |
|---|---|
| No missed-contribution signal; late = on time; +0.5 payout; all credits are capacity inflow | **Confirmed** (code and execution) |
| "Consistency" and "recovery" mean spread-of-values and next-signal-positive | **Confirmed** and demonstrated |
| Financial Identity re-adds Trust's inputs (≈ 0.45 / 0.36 / 0.20) | **Confirmed** (0.445 / 0.355 / 0.20) |
| Group Health 40% from stored Trust; unknown = high risk | **Confirmed**; **refined**: age-bounded, and a perfect 100-day group still scored 81 |
| "5 of 393 groups reach health 60" | Test data; not re-checked |
| Counter drift, mutable events and signals, service-role bypass | Code pattern confirmed; hosted properties **not re-verified** |
| Trust velocity cap | **Corrected**: it is per computation, so it does not bound the rate over time (F-10) |
| Not stated by the prior audit, **new**: small-sample perfection (F-09, F-14), Group Behaviour 30-day = lifetime (F-15), mislabelled fields (F-16), inert recovery mode (F-11), no KYC in Identity (F-24), weak BVN/NIN hash (F-29), dormant loan limits (F-13), KYC approval as behaviour (F-05) | |

## 11. Safety confirmation

Read-only inspection plus runs against an in-memory fake database in the job's temporary folder. No file in `backend/`, `src/`, `supabase/` or `docs/` (other than this new report) was edited; no migration, switch, attestation, commit, push or deployment; no PostgreSQL started; no connection to production or Chiuba-dev; `VFD_MOCK_MODE` untouched.


---

## Audit follow-up 2026-11-05 (eighth pass): findings closed, narrowed or still open
* **Closed on Chiuba-dev (with evidence):** Trust inputs read as favourable when unmeasured no longer grant capabilities (tests + one-time recomputation + direct database verification); decision snapshots now say which components contributed and what was unknown, with Trust confidence and observation window preserved where recorded; generated types match the live schema; hosted migration history agrees with the files except the one held migration.
* **Narrowed:** test administrator accounts (54 of 57 deactivated; 3 role-less remain); migration reproducibility (49 letter-suffixed legacy files applied but untrackable by the CLI: needs the schema rebaseline).
* **Still open (external or founder decisions):** attribution appointments; dual-run retention (counsel); GS-51 wording (compliance); activation-evaluation migration (proposed); Class D/E policy rows; VFD answers; Stage 1 launch blockers D-S1-01 / D-S1-02 / D-S1-08.
* **New finding, fixed:** a database function referenced a column that does not exist live; real-engine tests passed because the fixture had been given the column. A guard test now checks function column references against the generated live types.


---

## Audit follow-up 2026-11-06 (final closure pass)
* **New finding, open:** B-SEC-01 (section A of the decision register): customers can rewrite their own KYC tier, account status and recovery contact through the Data API because the API roles hold table-write privileges. Fix tested, not applied.
* **New finding, fixed:** the statement future-date check compared a Lagos calendar date with UTC midnight (refused "today" from 00:00 to 01:00 WAT).
* **New finding, fixed:** migration comments/privileges: the platform's default grants left `service_role` with more than SELECT/INSERT on append-only tables; corrected for the new table and the unapplied dual-run file (the existing activation log still has them, harmless because immutability triggers hold; recorded).
* **Closed:** migration reproducibility (baseline proven); object-level audit (all differences explained); activation observability.
