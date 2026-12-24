# Chiuba Financial Intelligence — Existing Architecture vs. Required Architecture Matrix (2026-11-02)

**Status:** documentation and architecture mapping only. No application code, schema, migration, database record, score, policy or feature switch was changed. No database was started, nothing connected to Chiuba-dev or production, no live customer data was read, `VFD_MOCK_MODE` is untouched, nothing was committed, pushed or deployed. Working-tree changes and backups are preserved.

**Revision (2026-11-02, finalisation):** referral and group-invitation intelligence are now **deferred until after launch** (Sections 2, 10, 15); the Stage 1 evidence description is clarified (storage implemented and verified on Chiuba-dev; intelligence does not yet consume it; installation elsewhere follows the separate verified deployment process); `groupReputation.ts` is explicitly kept in the preservation/correction plan; every matrix row now carries an explicit **Action** (preserve / correct / connect / build / verify / defer); a dependency-order section (4.1) and an active-decision list (11.5) were added; totals were recalculated. **No finding ID or decision ID was deleted, renumbered or merged.** The three-day grace period remains the current implementation; the 24-hour alternative remains an unresolved founder decision (D-S3-17).

**Built on (and preserving the IDs of):**
- **[MAP]** `docs/stage3-review/FINANCIAL_INTELLIGENCE_ARCHITECTURE_MAP_2026-11-02.md` — Complete Architecture Map (findings F-33 … F-45, decisions D-S3-14 … D-S3-16).
- **[AUDIT]** `docs/stage3-review/FINANCIAL_INTELLIGENCE_AUDIT_2026-11-02.md` — Stage 3 verification audit (findings F-01 … F-32, decisions D-S3-01 … D-S3-13).
- Earlier references used where cited: `docs/CHIUBA_CORE_INTELLIGENCE_ARCHITECTURE_AUDIT.md` **[ARCH]**, `docs/FOUNDER_DECISION_REGISTER.md`, `docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md` **[S1]**, `docs/archive/OBLIGATION_INTENT_INTELLIGENCE.md`, `docs/archive/CAPITAL_INTELLIGENCE_METHODOLOGY.md`.

## Legends

**Evidence labels (as required)**
| Label | Meaning |
|---|---|
| **V-SRC** | Verified through source inspection (read in this or the two source documents' passes) |
| **V-SYN** | Verified through synthetic execution (real functions over an invented in-memory database — **never** live or production evidence) |
| **PRIOR** | Reported by a previous audit/design but not re-verified here |
| **UNK** | Unknown — the available investigation does not establish it |

**Matrix classifications (as required)**
**EXISTING AND VERIFIED** · **EXISTING BUT DEFECTIVE** · **PARTIALLY IMPLEMENTED** · **MISSING** · **DESIGNED BUT DORMANT** · **UNKNOWN / NOT VERIFIED** · **DEFERRED**. In the long registers they are abbreviated **EV · ED · PI · MS · DD · UN · DF**.

---

# 1. Executive summary

**What this document does.** It sets every component of Chiuba's intelligence layer against what the current early-stage product genuinely needs, and says for each one whether to *preserve*, *correct*, *connect*, *build* or *defer* it. It does not replace the two source documents; it classifies their findings with the founder's seven categories and adds what this pass newly verified.

**The most important result is a correction to the two source documents.** While tracing the 24-hour/3-day grace question I found that the earlier documents **under-reported what Chiuba already has**:

1. **Stage 1 already built an append-only obligation evidence log, and it must be preserved.** `group_obligation_events` (migration `20261030160000`) records every change to a contribution obligation by database trigger — opened, claimed, paid, **missed**, **recovered** (linked to the exact miss through `recovers_seq`), Emergency Fund claims and debts — with the *ledger-authoritative payment time* (`payment_at_ledger`), `due_at` and `grace_ends_at` copied at the time. Companion tables: `group_schedule_events` (payout-recipient/position/promotion history and member payout fields), `evidence_capture_failures`, `evidence_divergence_findings`. It was **implemented and verified on Chiuba-dev** (real PostgreSQL engines: 59 tests, 11 mutation checks) **[S1 §14, PRIOR]**. Installation in any other environment must follow the normal, separately verified deployment process (decision R-045); **this document does not assume that any other environment exists or has been prepared.** **No intelligence component reads this evidence** (V-SRC: the only readers in `backend/src` are `evidenceMonitor.ts` and `decisionSnapshots.ts`). Two things are therefore kept apart: **evidence storage — implemented and verified (preserve); intelligence consumption — missing (connect).** The finding "obligation history is overwritten" (F-20) was true of the *row* but not of the *evidence*. The roadmap item "append-only obligation log" (P2-a) is not to be rebuilt: the intelligence layer must be **connected to this evidence and consume it.**
2. **A per-member, per-group read model already exists and is kept in the plan**: `groupReputation.ts` (`computeGroupReputation`). It is computed from the authoritative cycle rows and shows missed, recovered, EF defaults and exposure *distinctly*, returns `null` (not 0 or 1) when there is no evidence, and states its evidence. It is the closest existing match to the required Group Behaviour obligation view. Its only consumers are two leader-facing routes. **Plan: preserve its structure and correct/reconnect it** (derive from the obligation classes instead of the stored label; rename "participation"; count originals after recovery). It is not to be replaced without a demonstrated technical justification.
3. **Other intelligence modules the earlier map omitted:** Obligation & Intent Intelligence (`obligations.ts`, inferred recurring bill/airtime obligations, observed/inferred/declared separation), Cross-Account Intelligence (`crossAccountIntelligence.ts`: shared-device clusters, reciprocal transfer pairs, fan concentration), Prediction Intelligence (`predictions.ts`, free-rider flag accuracy) and the Risk Policy engine (`riskPolicy.ts`). (The referral programme also exists; it is **deferred until after launch** and untouched — see Sections 10 and 15.)
4. **The authoritative grace period is 3 days, not 24 hours** (`GRACE_PERIOD_DAYS = 3`, `groupCalendar.ts` L33; stored per cycle in `group_cycles.grace_ends_at`; `CONSECUTIVE_MISSES_BEFORE_REMOVAL = 2`). The 24-hour figure is a *working design recommendation*, not the current policy. The two conflict; this needs a founder decision (**D-S3-17, ADDITIONAL**) and is a frozen group-savings rule. All definitions below are therefore written to use the **stored** `grace_ends_at`, so they remain correct under either policy.

**What the architecture is, in one paragraph.** Money evidence is excellent and a rich obligation-evidence layer now exists beside it. The behavioural/metric/Trust/Identity layers, however, still read *activity-weighted signals and lifetime counters*, not that obligation evidence. They therefore do not see missed, late or recovered obligations, treat payouts as merit and income, and read too-little-data as perfect (all verified: V-SRC and V-SYN). The correction path is mostly **connection, not construction**: derive obligation classes from the existing evidence log, feed them to a distinct group-obligation dimension, and stop the blended layers re-counting the same evidence.

**Counts of the matrix:** **141 rows** in Section 4 (recalculated after referral rows were reclassified as DEFERRED and every row was given an Action). Primary classification of each row: EXISTING AND VERIFIED **36** · EXISTING BUT DEFECTIVE **43** · PARTIALLY IMPLEMENTED **18** · MISSING **16** · DESIGNED BUT DORMANT **12** · UNKNOWN / NOT VERIFIED **3** · DEFERRED **13**. (Rows that carry a second class are counted once, under the first; counting every class mentioned gives: EXISTING AND VERIFIED 36 · EXISTING BUT DEFECTIVE 44 · PARTIALLY IMPLEMENTED 19 · MISSING 18 · DESIGNED BUT DORMANT 13 · UNKNOWN / NOT VERIFIED 3 · DEFERRED 13.) **MISSING** is limited to evidence or functionality that genuinely does not exist (missed/late/recovered signals, obligation-size measure, payer identity, verified identity in Financial Identity, uniqueness, exposure view, derived timeliness classes, consumption of the Stage 1 log). **DEFERRED** now includes the ten referral rows (M-K01…M-K10) together with merchant cash-flow, partial payment and similar items. Most of the remaining work is **correction and connection**, not construction.

**What must not be rebuilt:** the ledger, idempotency, the Stage 1 evidence log and monitors, evidence-based rotation completion, Trust's arithmetic and history, Capital Intelligence's allocation mechanics, **`groupReputation.ts`'s null-aware structure (correct and reconnect, do not replace)**, the Emergency Fund debt model, decision snapshots, Cross-Account Intelligence, and the existing referral code, reward logic and tables (left unchanged and deferred).

**Dependency order of the work** (detail in Section 4.1): **evidence → classification → metrics → Group Behaviour and Group Health → Trust and Capital Intelligence → Financial Identity → future decision consumers.** Nothing downstream is corrected before what it depends on.

**Recommended next step (not authorised by this document):** the founder answers the active decisions listed in Section 11.5 (notably D-S3-01, -05, -17, -18), then design proceeds in the order of Section 12. Referral and group-invitation work is **not** part of this sequence.

---

# 2. Confirmed current product scope and exclusions

## 2.1 In scope for this design phase
Wallet and account activity · transfers · airtime and data · electricity and TV bills · group savings and contributions · group payouts and rotations · Emergency Fund, defaults, debts and repayments · KYC and identity verification · Trust and Financial Identity. The data foundation must be designed so it can **support responsible lending in the future**, without introducing any lending product or decision now.

## 2.2 Explicitly excluded (carried as DEFERRED, Section 15)
- **Merchant cash-flow intelligence**: merchant accounting, supplier/customer cash-flow analysis, inventory finance, working-capital assessment, merchant financial profiles. Findings in [MAP] Part 12 that mention trader or inventory financing are **DEFERRED**, including decision **D-S3-16** (business/personal separation and payer capture). It is retained in the register, not dropped.
- **Referral intelligence and group-invitation intelligence — both deferred until after launch.** Personal referral attribution, referral cohorts and quality, referral milestones, referral-based scoring, and any analysis of how someone was invited into a group are out of scope. They are not designed, investigated or expanded in this phase. Existing referral functionality, reward logic and database structures are **left exactly as they are** (not altered, not removed). See the short deferred-work note in Section 10 and the register in Section 15.
- **Lending products and lending decisions.** Financial Identity must not become a decision engine; Trust's dormant `emergency_loan_limit` stays dormant (D-S3-12).
- **Referral rewards or incentives**: no new incentive is designed; the existing reward mechanism is untouched, and any change needs an explicit product decision (deferred with the rest of referral work).

## 2.3 What stays in scope even though it touches the above
**Transaction-source classification for existing wallet and group-savings intelligence** (a payout is not earned income; a refund, reversal, reward and Emergency Fund disbursement are not genuine inflows). This does **not** authorise merchant cash-flow functionality. Third-party money in a personal wallet remains a wallet-level classification question (D-S3-03) but its merchant-oriented analysis (D-S3-16) is deferred.

## 2.4 Referral and invitation intelligence: deferred (not analysed here)
Both subjects are deferred to after launch. The only thing this document retains is a **deferred-work note** (Section 10) and register entries (Sections 11 and 15) so the subject is not lost. Nothing in this section authorises any change to existing referral or invitation code.

---

# 3. Existing architecture inventory

*"Consumers" means code in `backend/src` that reads the object, found by search (V-SRC) unless stated.*

## 3.1 Financial evidence
| Object | Fields / functions | Writer | Consumers | Mutable? | Label |
|---|---|---|---|---|---|
| `transactions` | id, reference, idempotency_key, transaction_type, status, total_amount, initiated_by, metadata | routes, jobs, webhooks (`insertIdempotentTransaction`) | everything | state mutable | V-SRC schema |
| `ledger_entries` | account_id, entry_type, amount, balance_before/after, entry_hash, previous_hash, transaction_id, reference_type | `process_ledger_credit/debit`, `process_wallet_transfer` | capacity, Capital Intelligence, reconciliation | **immutable** | PRIOR (frozen §17) |
| `accounts` | owner_id, owner_type, account_type, balance, account_status | provisioning | capacity (active only), Trust (age) | balance via RPC only | V-SRC |
| `payment_references`, `transaction_attempts` | provider refs, attempts | outward payments | reconciliation | append-oriented | PRIOR |
| `events` | event_type, aggregate_id, transaction_id, payload, hash, previous_hash | `emitEvent` (best-effort) | signals prerequisite, notifications, AI layer | insert-only by RLS only | V-SRC (F-33) |
| `group_cycles` | cycle_number, due_date, grace_ends_at, payout_position, payout_recipient_user_id, status | `groupCycles.ts` (schedule generation only) | missed detection, payout engine | in place | V-SRC |
| `group_cycle_contributions` | cycle_number, member_id, user_id, status, transaction_id, paid_at, ef_coverage_claimed_at | contribute route; missed job | Reputation, counters | **status overwritten** | V-SRC |
| **`group_obligation_events`** | seq, obligation_id, event_type (opened, payment_claimed, claim_released, paid, missed, recovered, ef_*…), provenance, from/to status, `due_at`, `grace_ends_at`, `payment_at_ledger`, `tx_created_at`, `row_paid_at`, `recovers_seq`, `detail.validation` | **database trigger** | `evidenceMonitor.ts`, `decisionSnapshots.ts` only | **immutable** (ALWAYS triggers) | V-SRC migration; tests PRIOR. *Storage implemented and verified on Chiuba-dev; not yet consumed by intelligence* |
| `group_schedule_events` | entity (cycle/member), previous/new recipient, position, payout fields, rotation | trigger | monitor only | immutable | V-SRC migration |
| `evidence_capture_failures`, `evidence_divergence_findings` | failure ledger; divergence findings | triggers; `run_evidence_divergence_check` | `evidenceMonitor.ts` (scheduled, paged) | append-only | V-SRC/PRIOR |
| `group_members` | counters (`total_contributions_made/missed`, `consecutive_on_time`, `consecutive_missed_cycles`), payout fields, role, status, join/leave/removal | routes, jobs | GBM, Health, rules, ranking | counters read-modify-write | V-SRC |
| `group_member_status_history` | status transitions | trigger | admin | append-only, forward from Phase 2 | PRIOR |
| `group_emergency_fund_debts` / `_debt_repayments` | original/repaid/remaining, status; repayment_type, transaction_id | RPCs | Trust, GBM, Health, Reputation, rules | debt row updates; repayments additive | V-SRC schema |
| `group_rotations`, `group_rotation_members` | kind, planned_cycles, outcome, credit_eligible, turn_cycle, turn_verified | rotation completion | GBM (circles) | written at completion | V-SRC |

## 3.2 Behavioural, memory, capacity
| Object | Key fields / functions | Consumers |
|---|---|---|
| `behavioral_signals` (79 columns) | `signals.ts emitSignal`, 25 `RULES` (23 emitted) | metrics, Financial Identity, `rules.ts` free-rider check |
| `behavioral_metrics` (+history) | `metrics.ts` windows 7/30/90/lifetime × contexts | Trust, Financial Identity |
| `capacity_metrics` (+history) | `capacity.ts` | Trust, Financial Identity |
| `capital_lots`, `capital_deployments`, `capital_retention_metrics`, `capital_intelligence_cursor` | RPC `process_capital_intelligence_ingestion`, `capitalIntelligence.ts` | **none** |
| `inferred_recurring_obligations`, `inferred_obligation_fulfillments`, `declared_intents` | `obligations.ts detectRecurringObligations` (scheduled) | no decision consumer found (UNK for AI-layer reads) |
| `cross_account_signals` | `crossAccountIntelligence.ts` (shared device, reciprocal pairs, fan concentration) | `fraud.ts enrichWithNetworkContext` |
| `predictions` | `predictions.ts` (free-rider flag accuracy) | admin/analytics |

## 3.3 Group, Trust, identity, decisions
| Object | Key fields / functions | Consumers |
|---|---|---|
| `group_behavior_metrics` (+history) | `groupBehavior.ts` | Trust (multiplier/circles), Identity, ranking |
| Group Reputation (no table; computed) | `groupReputation.ts computeGroupReputation` | `routes/groups.ts` L2857, L2904 (leader follow-ups) |
| `groups.group_health_score`, `group_health_snapshots` | `groupHealth.ts` | early-payout gate, ops |
| `trust_engine` (+history) | `trust.ts` | Health, Identity, rules, ranking, group_create |
| `financial_identities` (+history, evidence, traits, snapshots) | `financialIdentity.ts` | admin screens, one metric |
| `identity_verification`, `kyc_profiles`, `bvn_checks`, `nin_checks`, `profiles`, `devices` | `routes/auth.ts`, `lib/kyc/*`, `lib/deviceBinding.ts` | `rules.ts`, `fraud.ts`, sanctions |
| `referrals`, `referral_reward_policies`, `profiles.referral_code/referred_by` | `lib/referrals.ts`, `lib/referralRewardPolicy.ts`, `routes/referrals.ts` | **Existing; unchanged; deferred — not analysed in this phase** |
| `decision_snapshots*` (Stage 2) | `decisionSnapshots.ts` | explanations (OFF) |
| `rule_execution_log`, risk policy | `rules.ts`, `riskPolicy.ts` | admin |

## 3.4 Scheduled jobs that matter (from code comments; UNK where a time was not re-read)
metrics 01:30 · capacity 01:45 · Group Behaviour 01:50 · Trust 01:55 · Financial Identity 02:00 · Capital reconciliation 02:05 / rollup 02:10 · cross-account intelligence ≈ 02:20 · missed-contribution detection 05:00 WAT · automatic payouts after detection · evidence divergence check (hourly) and watchdog · Decision-snapshot gap check (every 3 h, switch OFF).


---

# 4. Existing Architecture vs. Required Architecture Matrix

*Columns: **ID** · **Required capability** · **What exists today** (table / field / service / function / document) · **Classification** · **Action** (Preserve / Correct / Connect / Build / Verify / Defer — see below) · **Evidence** · **Gap and action** · **Refs** (findings F-xx, decisions D-xx).*

**Action legend.** **Preserve** = keep as is (verified, do not rebuild). **Correct** = it exists but is defective; fix calculation/attribution/naming. **Connect** = it exists but is not consumed or not linked; wire it up. **Build** = genuinely missing; create. **Verify** = the investigation cannot yet establish the answer, or a founder definition is needed. **Defer** = deliberately excluded from this phase. A row may carry two actions (for example *Preserve; Connect*).

## A. Financial evidence foundation

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-A01 | Transaction record with idempotent state machine | `transactions`; `lib/idempotency.ts insertIdempotentTransaction`; deterministic keys | **EXISTING AND VERIFIED** | **Preserve** | V-SRC + PRIOR | Preserve. | CLAUDE.md §17 |
| M-A02 | Transaction state **history** (pending→failed→retried) | none; metadata merged in code; idempotency key and events help | **MISSING** | **Defer** | V-SRC | Low priority for intelligence; reconcile via ledger + events. | ARCH E-6 |
| M-A03 | Immutable, hash-chained ledger | `ledger_entries`; unconditional update/delete trigger | **EXISTING AND VERIFIED** | **Preserve** | PRIOR | Preserve; do not rebuild. | frozen §17 |
| M-A04 | Accounts, payment references, transaction attempts | `accounts`, `payment_references`, `transaction_attempts` | **EXISTING AND VERIFIED** | **Preserve** | PRIOR (schema V-SRC for accounts) | Preserve. | |
| M-A05 | Event record with provable integrity | `events` + `emitEvent` (best-effort, `Date.now()` in hash input not stored; linkage-only check; chain can fork) | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Correct: reproducible hash, detect fork, make emission failure visible; keep as *notification/behaviour* record, not the obligation authority. | **F-33**; D-S3-13 |
| M-A06 | Obligation row (current state per member per cycle) | `group_cycle_contributions` (status overwritten) | **EXISTING BUT DEFECTIVE** *(as sole evidence)* | **Preserve (as current state)** | V-SRC | Keep as *current state*; evidence lives in M-A07. | **F-20** (re-scoped) |
| M-A07 | Append-only obligation history incl. miss, recovery linked to the miss | **`group_obligation_events`** (trigger-captured; `recovers_seq`; `payment_at_ledger`; `due_at`/`grace_ends_at` copied; baseline 8,303 obligations on Chiuba-dev) | **EXISTING AND VERIFIED** (storage) | **Preserve** | V-SRC migration; tests/dev install PRIOR [S1 §14] | **Preserve. Do not rebuild.** Verified on Chiuba-dev; installation in any other environment follows the normal, separately verified deployment process (R-045). | F-20 corrected; P2-a re-scoped |
| M-A08 | Consumption of M-A07 by intelligence | none (readers: `evidenceMonitor.ts`, `decisionSnapshots.ts` only) | **MISSING** | **Connect** | V-SRC (search) | **Connect**: Financial Intelligence must read and consume this evidence (derive classes via M-A12; feed the group-obligation dimension). Storage is done; consumption is not. | F-46 |
| M-A09 | Schedule, payout-recipient and promotion history | `group_schedule_events` (cycle and member payout fields) | **EXISTING AND VERIFIED** (storage) | **Preserve; Connect** | V-SRC migration; PRIOR tests | Preserve; connect to payout-conduct design. | F-46 |
| M-A10 | Emergency Fund debts and repayments | `group_emergency_fund_debts`, `_repayments`, `efDisbursementEvidence.ts` (debt only for a *proven* disbursement); EF evidence capture in M1b | **EXISTING AND VERIFIED** | **Preserve** | V-SRC (module, schema); RPC bodies PRIOR | Preserve. Debt row updates in place but repayments + ledger + evidence preserve history. | D-S2-03 |
| M-A11 | Member counters (made, missed, streak) | `group_members.total_contributions_*`, `consecutive_*` (read-modify-write) | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC pattern; drift PRIOR | Correct: demote to a cache; read obligation evidence for decisions; Stage 1 divergence check already detects row/event disagreement. | F-20; D-S2-08c |
| M-A12 | Derived timeliness classes (early, on time, late within grace, late after grace undetected, missed unrecovered, recovered, missed while payment in flight, unknown) | **designed** in [S1 §4.2]; **not built** (the Stage 2 that was built is Decision Snapshots) | **MISSING** | **Build** | V-SRC (search) | **Build** as a read-only derivation over M-A07. | F-46 |
| M-A13 | Membership status history | `group_member_status_history` (forward-only since Phase 2) | **EXISTING AND VERIFIED** | **Preserve** | PRIOR | Preserve. | ARCH §2.6 |
| M-A14 | Evidence-based rotation completion (verified vs attested turns) | `rotationCompletion.ts evaluateRotationCompletion`, `rotationEvidence.ts`, `group_rotations/_members` | **EXISTING AND VERIFIED** | **Preserve** | V-SRC (header, types) | Preserve; the model for the rest. | F-41 |
| M-A15 | Correction path for a contribution/payout | admin reversal rejects those types | **MISSING** | **Build (design first)** | PRIOR | Design compensating-event policy (no deletion). | D-S3-13 |
| M-A16 | Counterparty/payer on inbound deposits | `WebhookEvent` lacks sender; deposit metadata = account id, source, providerReference | **MISSING** | **Verify (provider payload), then Build** | V-SRC | Capture what the provider supplies once its payload is known. | **F-36**; D-S1-08 |
| M-A17 | Evidence monitoring (divergence, capture failures, snapshot gaps) | `evidenceMonitor.ts`, `run_evidence_divergence_check`, `decisionSnapshotMonitor.ts` | **EXISTING AND VERIFIED** | **Preserve** | PRIOR/V-SRC | Preserve. | Stage 1/2 |
| M-A18 | Legacy obligations without a due date | groups with no schedule row classify every payment `paid_on_time`; Stage 1 flags "unknown timing" | **EXISTING BUT DEFECTIVE** (live label) / **EXISTING AND VERIFIED** (Stage 1 treats as unknown) | **Correct** | V-SRC | Use Stage 1 "unknown"; never assume a date. | **F-38** |
| M-A19 | Fee, refund, reversal, reward transaction types kept distinct | transaction_type enum; `fee`, `fee_reversal`, `refund`, `reversal`, `reward` | **EXISTING AND VERIFIED** | **Preserve** | PRIOR | Preserve; needed for source classification (M-D01). | frozen §17 |

## B. Behavioural signals

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-B01 | Idempotent, saturation-aware signal emission | `signals.ts emitSignal` (requires event id; daily saturation ×0.5/0.25/0.1) | **EXISTING AND VERIFIED** | **Preserve** | V-SRC | Preserve mechanism. | |
| M-B02 | Signal rules for daily money | deposit/transfer/withdrawal/airtime/data/bill success; failed/reversed negatives | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Correct attribution of provider-caused failures. | F-05 |
| M-B03 | **Missed contribution** signal | none (event + counters only) | **MISSING** | **Build** | V-SRC, V-SYN | Build as a distinct obligation dimension, not a blended signal. | **F-01**; D-S3-01 |
| M-B04 | **Late contribution** distinguished | `paid_late` label exists; signal still +1.0 | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Correct via M-A12 classes. | **F-02** |
| M-B05 | **Recovered contribution** as additional evidence | `recovered` label; Stage 1 `recovered` event; no signal | **PARTIALLY IMPLEMENTED** (evidence yes, signal no) | **Connect** | V-SRC | Connect. | F-01, F-08 |
| M-B06 | Contribution **amount vs obligation** | amount enforced exactly (`routes/groups.ts` L338); `amountAdherenceRate` constant 1.0 | **EXISTING BUT DEFECTIVE** (uninformative) / obligation size **MISSING** | **Correct; Build (obligation size)** | V-SRC | Adherence is true-but-empty; the missing measure is *obligation size and exposure* (see dimension 4). Partial payments are not supported by the product. | **F-04**, F-52 |
| M-B07 | **Timeliness** | `contribution_timeliness_days` param never passed (0 callers); ledger-authoritative time exists in M-A07 | **DESIGNED BUT DORMANT** | **Connect** | V-SRC | Populate from M-A12, not from the application's `paid_at`. | F-02, F-34 |
| M-B08 | Repayment behaviour | EF repayment rows exist; no signal | **MISSING** (as a signal) | **Build** | V-SRC | Design from `group_emergency_fund_debt_repayments` (kept distinct from the permanent penalty). | dim. 6 |
| M-B09 | Conduct after receiving a payout | columns `post_payout_large_outflow`, `payout_goal_adherence`, `payout_acceptance_speed_hours` unpopulated; GBM `post_payout_continuation`, `free_rider_score` exist | **DESIGNED BUT DORMANT** + **PARTIALLY IMPLEMENTED** | **Verify (definition); Build** | V-SRC | Define neutrally; evidence is in M-E (Capital Intelligence deployments of `group_payout` lots) and M-A09. | F-03, F-37; D-S3-02, -14 |
| M-B10 | Reinvestment | `reinvestment_rate` column unreferenced | **DESIGNED BUT DORMANT** | **Verify (definition)** | V-SRC | Needs a definition (see dimension 8). | F-34; D-S3-14 |
| M-B11 | Financial discipline | `obligations.ts` inferred recurring bill/airtime obligations with fulfilment timing via `classifyContributionTiming`; utility failure rate | **PARTIALLY IMPLEMENTED** | **Preserve; Verify** | V-SRC; real data sparse PRIOR | Keep observed/inferred/declared separation. | F-34 |
| M-B12 | Leadership effectiveness | `leadership_score`/`group_leader_effectiveness` never populated; GBM counts roles held | **DESIGNED BUT DORMANT** | **Verify (definition); Build** | V-SRC | Define outcome-based, context-aware. | F-17, F-34 |
| M-B13 | Participation beyond payments | voting, meeting, chat columns unpopulated; Reputation's "participation" = payment completion share | **DESIGNED BUT DORMANT** | **Verify (what counts); Defer until a product surface exists** | V-SRC | No product surface found that produces such evidence; decide what counts. | F-34; D-S3-14 |
| M-B14 | Free-rider / churn / debt-interference enrichment | `enrichUserSignals` writes into the latest signal row; payout + zero contributions = 100 | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Correct semantics; do not mutate signal rows. | **F-37** |
| M-B15 | Default metrics on signals | `computeUserDefaultMetrics` = failed/reversed contribution *transactions* | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Replace with obligation-based default; payment attempts ≠ missed obligations. | **F-06** |
| M-B16 | Payout receipt neutral | `+0.5` positive signal | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC, V-SYN | Make neutral. | **F-03**; D-S3-02 |
| M-B17 | Admin/KYC events kept out of behaviour | dissolve −0.15 to all; KYC approval +0.15 | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Remove attribution. | **F-05**; D-S3-04 |
| M-B18 | Unpopulated fields/parameters/rules inventory | 30 columns, 17 params, 2 rules (`ADMIN_GROUP_FROZEN/UNFROZEN`) | **DESIGNED BUT DORMANT** | **Verify (keep or retire)** | V-SRC | Decide keep/retire. | **F-34**; D-S3-14 |

## C. Behavioural metrics and historical memory

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-C01 | 7/30/90-day and lifetime windows per context | `behavioral_metrics` (`metrics.ts`) | **EXISTING AND VERIFIED** (structure) | **Preserve** | V-SRC | Preserve. | |
| M-C02 | Consistency/regularity | `1 − stdDev(adjusted_signal)` | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC, V-SYN | Replace with obligation regularity (due vs paid). | **F-07** |
| M-C03 | Streaks | any-product consecutive positives (`current_streak`); group `consecutive_on_time` separate | **EXISTING BUT DEFECTIVE** (name vs meaning) | **Correct** | V-SRC | Keep obligation streak separate from activity streak. | F-07 |
| M-C04 | Recovery | next signal positive, any product | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC, V-SYN | Obligation-level recovery from M-A07. | **F-08** |
| M-C05 | Behavioural change/trend | `computeRatioTrend` (share positive, ≥4 signals) | **PARTIALLY IMPLEMENTED** | **Correct** | V-SRC | Re-base on obligations. | |
| M-C06 | Recency and decay | exponential score + stepped buckets + weekly `signal_weight` mutation | **EXISTING BUT DEFECTIVE** (three decays, row mutation) | **Correct** | V-SRC | Consolidate; stop mutating evidence. | ARCH §5 |
| M-C07 | Insufficient-evidence handling | cold start <5 signals, <3 ledger rows; perfect values on 1–2 points | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC, V-SYN | Return **unknown**, not 1.0. | **F-09, F-14, F-26**; D-S3-05 |
| M-C08 | Score reproducibility | `*_history` triggers; Trust `inputs_snapshot` | **EXISTING AND VERIFIED** | **Preserve** | V-SRC/PRIOR | Preserve. | |
| M-C09 | Obligation-level reproducibility | M-A07 + M-A12 | **PARTIALLY IMPLEMENTED** (storage yes, derivation no) | **Connect** | V-SRC | Connect. | F-46 |
| M-C10 | Decision explainability | Stage 2 `decision_snapshots` (switch OFF) | **DESIGNED BUT DORMANT** | **Preserve; Verify (release gate)** | V-SRC | Release gate D-S2-12. | D-S2-12 |

## D. Cash-flow and financial capacity (existing wallet, bills, transfers, group savings only)

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-D01 | Classify each credit: external deposit, peer transfer in, **group payout**, **refund**, reversal, reward, EF disbursement, suspense resolution | Capital Intelligence RPC classifies by `transaction_type`; **capacity ignores it** | **PARTIALLY IMPLEMENTED** | **Connect** | V-SRC | **Connect** the existing classification to capacity. Payout/refund/reversal must not count as genuine inflow. | **F-21**; D-S3-03 |
| M-D02 | Classify each debit: contribution, EF repayment, fee, bill, airtime/data, transfer out, withdrawal | same RPC | **PARTIALLY IMPLEMENTED** | **Connect** | V-SRC | Connect; obligation outflow ≠ discretionary spending. | F-21 |
| M-D03 | Genuine-inflow estimate | `capacity_score` from raw credits | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC, V-SYN | Correct after M-D01. | F-03, F-21 |
| M-D04 | Small-sample safety | perfect stability on 1 credit; perfect rhythm on 2 | **EXISTING BUT DEFECTIVE** | **Correct** | V-SYN | Unknown below a minimum. | **F-09** |
| M-D05 | Balance patterns | peak/min balance, volatility, `max_lump_sum_capacity` = 70% of peak | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | A payout/refund can create the peak. | F-21 |
| M-D06 | Outstanding obligations, committed amounts, available funds per person | none aggregated; data: EF debt `remaining_amount`, pending cycle rows, `scheduled_payments`, group `contribution_amount` | **MISSING** | **Build** | V-SRC | **Build** an exposure/commitment view from existing rows. | **F-44** |
| M-D07 | Complete ledger retrieval for capacity | one unpaged select; `supabase/config.toml` `max_rows = 1000` | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC (config); hosted value PRIOR | Page it; otherwise large accounts lose older rows silently. | **F-45** (upgraded) |
| M-D08 | Frozen accounts handled | capacity skips non-active accounts | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Mark stale/unknown, not silently old. | F-45 |
| M-D09 | Fees and utility payments classified | fee txns separate; utilities by type | **PARTIALLY IMPLEMENTED** | **Connect** | V-SRC | Connect (M-D02). | |
| M-D10 | Dormant capacity outputs | `capacity_percentile`, `safe_contribution_estimate`, `sustainable_repayment_size`, `financial_load_capacity`; `repayment_pressure_ratio` null | **DESIGNED BUT DORMANT** | **Verify (use or retire)** | V-SRC | Decide use or retire; do not wire to lending. | **F-42** |
| M-D11 | Seasonal/resilience | `seasonal_dip_detected` unreferenced | **DEFERRED** (needs real history; merchant-leaning) | **Defer** | V-SRC | Out of phase. | |

## E. Capital Intelligence

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-E01 | Capital lots and deployments | `capital_lots`, `capital_deployments`, atomic idempotent RPC | **EXISTING AND VERIFIED** (mechanics) | **Preserve** | V-SRC SQL (not executed); tests PRIOR | Preserve. | |
| M-E02 | FIFO as allocation | documented convention; not literal money tracing | **EXISTING AND VERIFIED** (as convention) | **Preserve** | V-SRC | State publicly it is an allocation, not provenance. | F-22 |
| M-E03 | Reversal awareness | tag only if already `reversed` at ingestion; later reversal not re-tagged | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Correct tagging or event-source it. | **F-22** |
| M-E04 | Retention metrics | `capital_retention_metrics` (unweighted avg/median/p90; FIFO fragmentation) | **EXISTING BUT DEFECTIVE** (unweighted, destination-mixed) | **Correct** | V-SRC | Amount-weight; separate obligation-driven from discretionary. | F-22 |
| M-E05 | **Capital Dwell Time definition** | methodology note only; no founder definition in repository | **UNKNOWN / NOT VERIFIED** | **Verify (founder definition)** | V-SRC (search) | **Undefined — requires the founder.** | **F-23**; D-S3-06 |
| M-E06 | Provenance/ownership/earned-vs-borrowed | source = transaction type only | **MISSING** | **Defer (needs counterparty evidence)** | V-SRC | Cannot be inferred; needs counterparty evidence. | F-36 |
| M-E07 | Consumers | none | **DESIGNED BUT DORMANT** | **Preserve (observer-only)** | V-SRC (search) | Keep observer-only until M-E05. | D-S3-06 |
| M-E08 | Cursor ordering safety | `created_at, id` cursor; late-committed earlier timestamp could be skipped | **UNKNOWN / NOT VERIFIED** | **Verify** | UNK | Test under concurrency. | F-22 |
| M-E09 | Merchant/business capital analysis | — | **DEFERRED** | **Defer** | — | Out of scope. | D-S3-16 |

## F. Group Behaviour (an individual's behaviour across group participation)

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-F01 | Fulfilment rate (obligation-level) | GBM: `made/(made+missed)` from **lifetime counters**; Reputation: from **cycle rows** per group | **EXISTING BUT DEFECTIVE** (GBM) / **PARTIALLY IMPLEMENTED** (Reputation) | **Correct; Connect (preserve Reputation)** | V-SRC | Base on M-A12 classes; keep per-group and cross-group views. **Preserve `computeGroupReputation` and reconnect it to M-A12** (no replacement). | F-14, F-15, F-54 |
| M-F02 | Default rate | counters; Reputation `missedContributions` (currently missed only) | **PARTIALLY IMPLEMENTED** | **Connect** | V-SRC | Count originals via M-A07 even after recovery. | F-01 |
| M-F03 | On-time and late payment rates | GBM none; Reputation `onTimeRate` from stored label | **PARTIALLY IMPLEMENTED** | **Correct (preserve Reputation structure)** | V-SRC | Label conflates within-grace and undetected-late [S1 §4.3]; derive. **Correct `computeGroupReputation` (preserve its structure).** | F-02 |
| M-F04 | Partial payment | not supported: contribution must equal `contribution_amount` | **DEFERRED** (by product design) | **Defer** | V-SRC | Revisit only if the product allows partial payment; exposure is then the shortfall. | F-52 |
| M-F05 | Recovered defaults | GBM none (term hard-wired 0); Reputation counts `recovered` rows | **PARTIALLY IMPLEMENTED** | **Connect** | V-SRC | Use the linked recovery event. | F-16 |
| M-F06 | Recovery rate and recovery time | none; `payment_at_ledger − missed.occurred_at` derivable | **MISSING** | **Build** | V-SRC | Derive. `missed.occurred_at` is detection time, not the deadline; use `grace_ends_at` as the reference. | |
| M-F07 | Consecutive defaults | `consecutive_missed_cycles` (drives removal at 2) | **EXISTING AND VERIFIED** | **Preserve** | V-SRC | Preserve (a counter, reset on payment; history in M-A07). | |
| M-F08 | Outstanding exposure | GBM stores `emergency_fund_debt_outstanding_amount` but does not score it; Reputation reports it | **PARTIALLY IMPLEMENTED** | **Connect** | V-SRC | Connect to M-D06. | |
| M-F09 | Group completion and renewal | `circles_completed/abandoned`, rotation records | **EXISTING BUT DEFECTIVE** (`renewal_rate` = completed ÷ all joined) | **Correct** | V-SRC | Rename or correct. | **F-16** |
| M-F10 | Participation beyond payment | none | **DESIGNED BUT DORMANT** | **Verify (what counts)** | V-SRC | See dimension 11. | |
| M-F11 | Leadership effectiveness | roles held ×0.10, groups created ×0.15 | **EXISTING BUT DEFECTIVE** (roles ≠ effectiveness) | **Correct** | V-SRC | Outcome-based, context-aware. | F-17 |
| M-F12 | Historical windows | "30_day" row = lifetime counters | **EXISTING BUT DEFECTIVE** | **Correct** | V-SYN | Real windows from M-A07. | **F-15** |
| M-F13 | Individual vs group attribution | peers' Trust 5%; assigned position 10%; creator/leader 15% | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Separate. | **F-17** |
| M-F14 | Missing evidence ≠ perfect | consistency =1.0 for no data / one group / uniform failure | **EXISTING BUT DEFECTIVE** | **Correct** | V-SYN | Unknown. | **F-14** |
| M-F15 | Post-payout obligation performance (**ADDED 2026-11-03; additional to the 141 original rows, none renumbered**) | `post_payout_continuation` boolean (`groupBehavior.ts`: completed-membership ÷ payouts received ≥ 0.50, a membership measure); obligation evidence log; verified payout transactions + ledger entries | **PARTIALLY IMPLEMENTED** (the boolean exists and is preserved; an obligation-level measure against the actual payout date was missing) | **Build** | V-SRC, V-SYN | Pre-payout, post-payout and overall kept separate; unknown ≠ zero; observer only (no score/Trust/eligibility use). Related: F-06, F-15, M-F05, M-F07. | |

## G. Group Health (collective performance, kept separate from an individual's Group Behaviour)

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-G01 | Collective contribution fulfilment | group counters `made/(made+missed)` | **EXISTING BUT DEFECTIVE** (counters never decrease) | **Correct** | V-SRC | Compute from group-level obligation events over a window. | ARCH H-3 |
| M-G02 | Default and recovery patterns | `total_defaults ÷ made` | **PARTIALLY IMPLEMENTED** | **Build** | V-SRC | Add recovery. | |
| M-G03 | Group maturity | `min(1, current_cycle/12)`; payouts done ÷ planned | **EXISTING AND VERIFIED** (as defined) | **Preserve** | V-SRC | Note: payouts-done measures platform execution as well. | |
| M-G04 | Member composition | member Trust ≥0.6/0.4 buckets; missing Trust → 0 → high risk; bounded by account age | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC, V-SYN | Composition by *conduct*, unknown = unknown. | **F-18**; D-S3-10 |
| M-G05 | Retention and churn | none computed | **MISSING** | **Build** | V-SRC | Derive from status history. | |
| M-G06 | Outstanding exposure | live EF usage penalty | **PARTIALLY IMPLEMENTED** | **Connect** | V-SRC | Connect to M-D06. | |
| M-G07 | Removed-member attribution | removed member's misses stay in group totals forever | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Window and attribute; do not erase. | ARCH H-3 |
| M-G08 | Unknown/insufficient evidence | new group neutral 0.5 contribution rate; composition 0.2 for new accounts | **EXISTING BUT DEFECTIVE** | **Correct** | V-SYN | Explicit unknown state. | F-18 |
| M-G09 | Health as a gate | early payout ≥ 60; activation not gated | **EXISTING AND VERIFIED** (as coded) | **Verify (founder decision)** | V-SRC | Founder decision on whether it should gate. | D-S3-10 |

## H. Trust Engine

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-H01 | Inputs and weights (65/35) | `trust.ts`; hand-recomputed exactly | **EXISTING AND VERIFIED** | **Preserve** | V-SYN | Preserve arithmetic; change inputs, not the engine. | VC-2 |
| M-H02 | Behaviour/capacity overlap | success ratio and 1−failure ratio are near complements; recency and decay duplicate | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | De-duplicate. | ARCH L-6 |
| M-H03 | Confidence | volume/age bands 0.15–0.90 multiply the score | **EXISTING AND VERIFIED** (as defined) | **Preserve; Build (quality dimension)** | V-SYN | Quality dimension is missing. | F-26 |
| M-H04 | Recovery treatment | `in_recovery_mode`, `recovery_cap`, `clean_cycles` never set | **DESIGNED BUT DORMANT** (inert) | **Verify (decide whether to implement)** | V-SRC | Decide whether to implement. | **F-11** |
| M-H05 | Penalties | one-time EF debt penalty, permanent | **EXISTING AND VERIFIED** | **Preserve** | V-SRC | Preserve (founder rule). | D-S2 EF |
| M-H06 | Age/maturity | cap by account age | **EXISTING AND VERIFIED** (executed) | **Preserve** | V-SYN | Dominant limiter in year one; affects Health. | F-18 |
| M-H07 | Historical windows | 30-day only | **EXISTING AND VERIFIED** (as coded) / decision | **Verify (founder decision)** | V-SRC | Founder decision. | **F-12**; D-S3-09 |
| M-H08 | Rate limits | +0.10/−0.08 per computation | **EXISTING BUT DEFECTIVE** | **Correct** | V-SYN | Time-bound or document. | **F-10** |
| M-H09 | Group-obligation evidence in Trust | none | **MISSING** | **Connect** | V-SRC | Via the distinct dimension. | F-01; D-S3-01 |
| M-H10 | Existing consumers | early payout, group_create, composition, ranking tier | **EXISTING AND VERIFIED** | **Verify (after corrections)** | V-SRC | Re-validate after corrections. | |
| M-H11 | Explainability | `inputs_snapshot`, history | **EXISTING AND VERIFIED** (score), **MISSING** (conduct language) | **Correct** | V-SRC | Present domains, not blended inputs. | |
| M-H12 | Dormant outputs | `emergency_loan_limit`, `emergency_access`, `reliability_prediction`, `max_rise_*` | **DESIGNED BUT DORMANT** | **Preserve (keep dormant)** | V-SRC | Keep dormant. | F-13; D-S3-12 |

## I. KYC and identity evidence

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-I01 | BVN/NIN verification | `verifyBVN/verifyNIN` → `identity_verification`; either suffices | **EXISTING AND VERIFIED** (flow) | **Preserve** | V-SRC | Preserve; uniqueness below. | |
| M-I02 | Liveness | `selfie_verified`, `liveness_score`; selfie-to-ID `matchScore` discarded | **PARTIALLY IMPLEMENTED** | **Correct** | V-SRC | Retain the match result as evidence. | **F-31** |
| M-I03 | Verified identity fields kept as verified | `profiles.full_name`/`date_of_birth` editable via `PATCH /auth/profile` | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Lock/retain originals. | **F-35**; D-S3-15 |
| M-I04 | Identity correction history | none | **MISSING** | **Build** | V-SRC | Append-only. | F-35 |
| M-I05 | Hashing | unsalted SHA-256 of 11-digit values | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Keyed hash for new records; existing cannot be re-keyed. | **F-29**; D-S3-07 |
| M-I06 | Uniqueness | no lookup, no unique index in tracked migrations | **MISSING** | **Build** | V-SRC | Enforce. | **F-30**; D-S3-07 |
| M-I07 | Duplicate-identity detection signals | `cross_account_signals` (shared device, reciprocal transfers, fan concentration) | **EXISTING AND VERIFIED** (built) / effectiveness **UNKNOWN** | **Preserve; Verify** | V-SRC | Preserve; evaluate for duplicate identities. | F-50 |
| M-I08 | Device binding | one bound P-256 key, 24-hour outflow cap on replacement | **EXISTING AND VERIFIED** | **Preserve** | V-SRC | Preserve; not an intelligence input. | |
| M-I09 | Separation of identity from behavioural merit | admin KYC approval → +0.15 behaviour; Identity has no KYC | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Facts block vs behaviour. | **F-05, F-24** |
| M-I10 | Verification timestamps/provider | `identity_verification.updated_at`, `provider`, `provider_reference` | **EXISTING AND VERIFIED** | **Preserve** | V-SRC | Preserve. | |
| M-I11 | Provider payload / NIN-only answer | pending | **UNKNOWN / NOT VERIFIED** | **Verify** | UNK | Blocked on VFD. | D-S1-08 |

## J. Financial Identity

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-J01 | Verified facts block | none (no KYC input) | **MISSING** | **Build** | V-SRC | Build as unscored facts. | **F-24**; D-S3-08 |
| M-J02 | Observed patterns / calculated assessments / unknown as separate domains | single composite | **MISSING** | **Build** | V-SRC | Present domains side by side. | D-S3-08 |
| M-J03 | Score and weights | 0.30/0.25/0.25/0.20; effective 0.445/0.355/0.20 | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC (arithmetic) | De-duplicate. | **F-25** |
| M-J04 | Confidence | row-presence points | **EXISTING BUT DEFECTIVE** | **Correct** | V-SYN | Quality, volume, recency. | **F-26** |
| M-J05 | Evidence references | `financial_identity_evidence.evidence_reference` (uuid of source row) | **EXISTING AND VERIFIED** | **Preserve** | V-SRC; tests PRIOR | Preserve. | |
| M-J06 | Snapshots/history | daily snapshots; history on class/trajectory change | **PARTIALLY IMPLEMENTED** | **Correct** | V-SRC | Store domain sub-scores. | **F-27** |
| M-J07 | Versioning | `identity_version` increments per recompute (not a model version) | **PARTIALLY IMPLEMENTED** | **Build** | V-SRC | Add model version. | |
| M-J08 | Consumers | admin screens + one metric | **EXISTING AND VERIFIED** | **Preserve** | V-SRC | Keep: not a decision engine. | F-28 |
| M-J09 | Not presenting a behavioural score as proof of legal identity | labels "established/trusted/institutional" | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Relabel. | F-24 |

## K. Referral intelligence — **DEFERRED until after launch** (rows retained as a record; existing code, reward logic and tables unchanged; no further investigation in this phase)

| ID | Required capability | What exists today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-K01 | Personal referral code and link | `profiles.referral_code`; `buildReferralLink` → `https://chiuba.com/r/<code>`; `ReferralScreen`; `GET /referrals/me` | **DEFERRED** | **Defer** | V-SRC | Deferred to post-launch; no change, no further investigation this phase. (Observation as recorded earlier: Preserve.) | |
| M-K02 | Attribution at sign-up | backend `linkReferralOnSignup` (sets `profiles.referred_by`, creates/updates `referrals` row) called from `/auth/register` and `/auth/verify-identity` | **DEFERRED** | **Defer** | V-SRC | Deferred to post-launch; no change, no further investigation this phase. (Observation as recorded earlier: See M-K03.) | F-51 |
| M-K03 | Client/landing path that delivers the code | **none found**: the app's `verify-identity` request body has no `referredByCode`; nothing handles `/r/<code>`; website index does not reference it | **DEFERRED** | **Defer** | V-SRC (app, backend, website index searched) | Deferred to post-launch; no change, no further investigation this phase. (Observation as recorded earlier: Build (design decision on how the code reaches sign-up). External web hosting not inspected.) | **F-51**; D-S3-19 |
| M-K04 | Referral invitation by phone | `POST /referrals/invite` → SMS + `referrals` row (`invited`) | **DEFERRED** | **Defer** | V-SRC | Deferred to post-launch; no change, no further investigation this phase. (Observation as recorded earlier: Preserve.) | |
| M-K05 | Milestone tracking (phone, KYC, first activity, first contribution, first payout) | events exist (`phone_verified`, `identity_verification_completed`, `first_transaction_completed`, `first_contribution_completed`, `first_payout_completed`); referral hooks at first contribution, KYC verified, first payout | **DEFERRED** | **Defer** | V-SRC | Deferred to post-launch; no change, no further investigation this phase. (Observation as recorded earlier: Record milestones against the referral (not only the reward trigger).) | |
| M-K06 | Retention, group participation/completion of referred members | none | **DEFERRED** | **Defer** | V-SRC | Deferred to post-launch; no change, no further investigation this phase. (Observation as recorded earlier: Derive from existing tables.) | |
| M-K07 | Cohort quality (referred-member behaviour) | none | **DEFERRED** | **Defer** | V-SRC | Deferred to post-launch; no change, no further investigation this phase. (Observation as recorded earlier: Needs obligation dimension first.) | |
| M-K08 | Self-referral protection | only `referrer.user_id === newUserId` | **DEFERRED** | **Defer** | V-SRC | Deferred to post-launch; no change, no further investigation this phase. (Observation as recorded earlier: Same BVN/NIN, device, phone not checked.) | F-30, F-51 |
| M-K09 | Duplicate attribution | `referrals` has non-unique index on `referred_user_id`; two sign-up paths call the linker | **DEFERRED** | **Defer** | V-SRC + UNK (client flow) | Deferred to post-launch; no change, no further investigation this phase. (Observation as recorded earlier: Verify; enforce one attribution per referred user.) | F-51 |
| M-K10 | Reward mechanism | `creditReferralRewardIfEligible`, `referral_reward_policies` (policy-driven; funded from `chiuba_operating`; idempotent) | **DEFERRED** | **Defer (unchanged)** | V-SRC | Deferred to post-launch; no change, no further investigation this phase. (Observation as recorded earlier: Untouched. No new incentive designed.) | |

## L. Decision consumers

| ID | Decision | Evidence it consumes today | Classification | Action | Evidence | Gap and action | Refs |
|---|---|---|---|---|---|---|---|
| M-L01 | Early payout | Trust band (`early_payout`), severe/recovery flags (**inert**), group health ≥60, in-group `made≥2` and `missed=0` (counters; "on-time" counts all payments) | **EXISTING BUT DEFECTIVE** | **Correct** | V-SRC | Re-base on obligation evidence; severity/recovery. | **F-19, F-11**; D-S3-11 |
| M-L02 | Group creation | Trust score minimum + band ceilings; EF debt; leadership cap | **EXISTING AND VERIFIED** (as coded) | **Preserve; Verify** | V-SRC | Re-validate after Trust corrections. | |
| M-L03 | Joining | EF debt + membership cap | **EXISTING AND VERIFIED** | **Preserve** | V-SRC | | |
| M-L04 | Leadership transfer/succession | EF debt + leadership cap only; successor chosen by payout rank | **PARTIALLY IMPLEMENTED** | **Correct** | V-SRC | No reliability or tenure criterion. | **F-40**; D-S3-11 |
| M-L05 | Payout ranking (activation, succession) | GBM first, in-group consistency, completed history, Trust band, seeded draw | **EXISTING BUT DEFECTIVE** (first criterion contaminated) | **Correct** | V-SRC | Re-base on corrected dimensions. | F-17; D-S3-11 |
| M-L06 | Promotion on default | scheduled recipient with lifetime `missed > 0` is swapped | **EXISTING BUT DEFECTIVE** (permanent counter) | **Correct** | V-SRC | Severity/recovery aware. | **F-39**; D-S3-11 |
| M-L07 | Decision snapshots | Stage 2 recorders (OFF) | **DESIGNED BUT DORMANT** | **Preserve; Verify (release gate)** | V-SRC | Release gate. | D-S2-12 |
| M-L08 | Financial Identity as a decision | none | **EXISTING AND VERIFIED** (protection) | **Preserve** | V-SRC | **Do not activate.** | F-28 |
| M-L09 | Rotation completion | evidence-based | **EXISTING AND VERIFIED** | **Preserve** | V-SRC | Preserve. | F-41 |


## 4.1 Dependency order and action summary

```
  EVIDENCE ──► CLASSIFICATION ──► METRICS ──► GROUP BEHAVIOUR & GROUP HEALTH ──► TRUST & CAPITAL INTELLIGENCE ──► FINANCIAL IDENTITY ──► FUTURE DECISION CONSUMERS
  (ledger, Stage 1   (derived obligation   (real windows,   (individual vs collective,        (Trust re-fed with corrected     (verified facts · observed        (early payout, creation/joining,
   obligation log,    classes; money-source  unknown below    one shared derivation,           inputs; Capital Intelligence      history · calculated              leadership, ranking, promotion —
   events, KYC)       classification)        minimum sample)  Reputation preserved)           observer-only until defined)      assessments · unknown)            re-validated last; no lending)
```

| Layer | Components (matrix rows) | What already exists | Principal actions | Cannot start until |
|---|---|---|---|---|
| 1. Evidence | Ledger, idempotency, Stage 1 obligation/schedule/EF log, monitors, events, KYC records (M-A01…A19, M-I) | Strong; Stage 1 log verified on Chiuba-dev (**EXISTING AND VERIFIED**) | **Preserve** all; **Correct** events integrity (F-33) and counters (F-20); **Build** correction path and payer capture; **Verify** provider payload | — |
| 2. Classification | Derived obligation classes (M-A12); money-source classification (M-D01, M-D02); unassessable = unknown; personal vs excluded causes (D-S3-18) | Source classification exists in Capital Intelligence; derived classes **not built** | **Build** derivation over the existing log; **Connect** source classification | Layer 1 preserved; D-S3-17, D-S3-18 |
| 3. Metrics | Behavioural signals/metrics, capacity (M-B, M-C, M-D) | Pipeline exists, defective inputs | **Correct** signals and metrics; **Build** group-obligation dimension and exposure view; **Connect** classification to capacity | Layer 2; D-S3-01, -02, -03, -05 |
| 4. Group Behaviour and Group Health | GBM, **Group Reputation (preserve and reconnect)**, Group Health (M-F, M-G) | Exist, defective | **Correct** windows, fields, attribution; **Connect** Reputation and GBM to one derivation; keep individual and collective separate | Layer 3; D-S3-10, -11 |
| 5. Trust and Capital Intelligence | Trust engine (M-H); Capital Intelligence (M-E) | Trust arithmetic verified; CI mechanics verified; CI dormant, definition unknown | **Preserve** engines; **Correct** inputs and limits; **Verify** CI definition; CI stays observer-only | Layer 4; D-S3-06, -09, -12 |
| 6. Financial Identity | Verified facts · observed history · calculated assessments · unknown/insufficient (M-J, M-I) | Composite score, evidence references, snapshots; no KYC input | **Build** verified-facts block and domains; **Correct** weights/confidence; **Preserve** evidence references and the no-decision-consumer rule | Layers 1–5; D-S3-07, -08, -15 |
| 7. Future decision consumers | Early payout, creation/joining, leadership, ranking, promotion (M-L) | Exist, partly defective | **Verify** and **Correct** against corrected evidence; no lending; Financial Identity never activated as a decision engine | Layers 1–6 |

**Financial Identity stays explainable and evidence-linked:** every assessment cites its evidence references and version; verified facts (who the person is), observed history (what happened), calculated assessments (what the system concludes, with confidence and window) and unknown or insufficient evidence are kept as four distinct parts and are never collapsed into one number.

---

# 5. The eleven mandatory behavioural dimensions

*Each dimension is kept explicit and separate; none is hidden inside a generic score. Context is preserved: a withdrawal after a payout is not by itself poor conduct, and a re-contribution is not by itself good conduct. Evidence labels as in the legend.*

| # | Dimension | Exists today? | Actual source of evidence | Reliable? | Calculated now? | Consumed by | Missing or misleading | To correct / design |
|---|---|---|---|---|---|---|---|---|
| **1** | **Missed contribution** | **PARTIALLY IMPLEMENTED** — as obligation state, counters and an event; **no signal** (V-SRC) | cycle row `missed` (overwritten later); **`group_obligation_events` `missed` event** (preserved); `group_members.total_contributions_missed`; event `contribution_missed` | Mostly. Caveats: the `missed` time is **detection time** (daily job after grace), not the deadline; a payment in flight at that moment is flagged; groups without a schedule are unassessable; **no exemption** for provider/platform/admin failure (F-53) | Counters only | GBM timing/consistency, Group Health, early-payout block (`missed>0` forever), promotion, removal, EF coverage | No behavioural dimension; not visible to Trust/Identity (F-01); platform faults can become personal defaults (F-53); permanent block regardless of recovery (F-19, F-39) | Derive from `missed` events (M-A12); separate *personal* default from excluded causes (D-S3-18); keep original forever |
| **2** | **Late contribution** | **EXISTING BUT DEFECTIVE** | `paid_late` label on the cycle row; `payment_at_ledger` vs `due_at`/`grace_ends_at` in the event log | Label is **not** reliable: `paid_late` conflates "late within grace" and "after grace but not yet detected"; `recovered` vs `paid_late` depends on whether the daily job ran first [S1 §4.3] | Label only; Reputation counts it as not on time | Reputation `onTimeRate`; Trust treats as on-time (+1.0) | Same positive signal as on-time (F-02); legacy groups default to on-time (F-38) | Derive classes from ledger time and stored grace (M-A12) |
| **3** | **Recovered contribution** | **PARTIALLY IMPLEMENTED** | cycle row `recovered` (overwrites `missed`); **`recovered` event linked by `recovers_seq`** to the exact miss; counters never decrease | Linked event reliable; the label depends on job timing | Reputation `recoveryQuality` (share of misses recovered) | Reputation only; GBM recovery term is hard-wired 0 | Row overwrite hides the miss (mitigated by the log); GBM/Trust cannot see it (F-16, F-08) | Present the original default **and** the recovery as two facts; recovery time = `payment_at_ledger` − `grace_ends_at` (and − `missed` time) |
| **4** | **Contribution amount relative to the required amount** | **EXISTING BUT DEFECTIVE** (uninformative) | `groups.contribution_amount`; the route **rejects any other amount** (`routes/groups.ts` L338); `amountAdherenceRate` fixed 1.0 | The adherence value is true but carries no information | constant | none | **Obligation size / exposure is never used** (F-04, F-52): a ₦100 and a ₦100,000 contribution are equal. Partial payments do not exist in the product | Capture **obligation amount** per obligation (one snapshot at `opened` if it can change, [S1 §4.3.5] UNK) and relate it to capacity/exposure; partial payment **DEFERRED** |
| **5** | **Timeliness** | **DESIGNED BUT DORMANT** | `contribution_timeliness_days` (never passed); authoritative `payment_at_ledger` and `due_at` exist in the log | Ledger time reliable; application `paid_at` differs by −5 s to +29.5 s on dev [S1 §3.2 PRIOR] | no | none | Never populated (F-02, F-34) | Populate from the derived class and days relative to due/grace |
| **6** | **Repayment behaviour** | **MISSING** (as signal); data **EXISTING** | `group_emergency_fund_debt_repayments` (`repayment_type` automatic deduction vs voluntary), debt rows, ledger | Reliable (additive rows, ledger-backed) | Trust EF penalty (permanent), Health live penalty, GBM window penalty | those three | No repayment *conduct* evidence: time to repay, voluntary vs deducted, partial repayment | Define from repayment rows; keep distinct from the permanent penalty |
| **7** | **Conduct after receiving a payout** | **DESIGNED BUT DORMANT** + partial | GBM `post_payout_continuation` (rotation level), `free_rider_score` (payout with <3 contributions); Capital Intelligence deployments of `group_payout` lots; `group_schedule_events` payout fields; columns `post_payout_large_outflow`, `payout_goal_adherence` unpopulated | CI mechanics reliable; "conduct" interpretation not defined | rotation-level only | `payout_seeking_flag` → Identity anomaly flag; free-rider check | **No judgement may be assumed**: a withdrawal, a transfer or a bill after a payout is normal; only *obligation-relevant* conduct (continuing contributions, EF debt, completing the rotation) is evidence of commitment (F-03, F-37) | Define with the founder what counts (D-S3-02, D-S3-14) |
| **8** | **Reinvestment behaviour** | **DESIGNED BUT DORMANT** | `reinvestment_rate` unreferenced; derivable from Capital Intelligence (payout lot → `group_contribution` deployment) and rotation records (renewal/rejoin) | CI classification by type only | no | none | Needs a definition; "reinvestment" must not be equated with virtue or its absence with failure | Decide meaning (D-S3-14): e.g., continued participation after a payout, as opposed to spending patterns |
| **9** | **Financial discipline** | **PARTIALLY IMPLEMENTED** | `obligations.ts` inferred recurring bill/airtime/data patterns and fulfilment timing (via `classifyContributionTiming`); utility failure rate; `utility_insufficient_funds_streak` (param never passed) | Pattern inference is explicitly *inferred*, with `confidence`; real bill data was sparse [PRIOR] | scheduled detection | no decision consumer found | No composite; "discipline" undefined; outflow of obligations lowers capacity (F-21) | Keep observed/inferred/declared separation; define from obligation fulfilment, not from spending volume |
| **10** | **Leadership effectiveness** | **DESIGNED BUT DORMANT** (roles counted) | GBM `leadership_roles_held`, `groups_organized`; `leadership_score`, `group_leader_effectiveness` unpopulated; group outcomes derivable (completion, retention, collective fulfilment under a leader) | Roles held ≠ effectiveness | roles only | GBM social capital 15% → ranking | Group outcomes must not be attributed to a leader without context; leadership gate checks only EF debt/cap (F-40) | Outcome-based, context-aware, separate from payout priority (D-S3-11) |
| **11** | **Participation beyond making payments** | **DESIGNED BUT DORMANT** | `voting_participation_rate`, `meeting_attendance_rate`, `group_chat_post_count` unpopulated; **no product surface found that generates them**; Reputation `participation` is payment completion share (misnamed) | none | no | none | The evidence cannot exist until the product records such activity | Founder to decide what counts (e.g., leader reminders answered, join requests resolved) (D-S3-14) |

---

# 6. Financial evidence and obligation gaps

## 6.1 What exists and what is missing

The raw material for reliable obligation history **already exists** (Section 3.1). The gaps are:
1. **Consumption**: nothing reads `group_obligation_events` / `group_schedule_events` (F-46).
2. **Derivation**: the derived timeliness classes designed in [S1 §4.2] were never built (M-A12).
3. **Installation elsewhere**: the Stage 1 tables are verified on Chiuba-dev only. Installation in any other environment follows the normal, separately verified deployment process (decision R-045); this document does not assume any other environment exists or is ready.
4. **Correction path**: no supported compensating event for a wrong contribution/payout (M-A15).
5. **Counters** remain read-modify-write and drift (M-A11).
6. **Events** remain best-effort with a non-reproducible hash (M-A05, F-33).
7. **Payer identity** on deposits is not recorded (M-A16, F-36).
8. **Platform/provider/admin exemptions** from personal default are not modelled (F-53).

## 6.2 Default and recovery definitions to carry into the design

*These are **definitions of classes of evidence**, not scores, weights or thresholds. They are **PROPOSED** for design and need founder approval before any implementation. They rely only on stored timestamps: `due_at`, `grace_ends_at` (copied onto every event), `payment_at_ledger` (authoritative), and the event sequence.*

**Grace period.** *Working recommendation:* 24 hours. **Authoritative current policy:** `GRACE_PERIOD_DAYS = 3` (`backend/src/lib/groupCalendar.ts` L33), written per cycle as `group_cycles.grace_ends_at` at schedule generation; two consecutive misses after grace trigger removal. **These differ** and the group-savings rules are frozen, so the policy is **D-S3-17 (ADDITIONAL, OPEN)**. Because every definition below uses the stored `grace_ends_at`, they are **policy-parametric**: they hold for 3 days, 24 hours, or any future value, and historical cycles keep the grace that applied to them. Note too that missed detection runs once a day (~05:00 WAT), so a shorter grace would still be *detected* up to a day after it ends; the `missed` event's `occurred_at` is therefore never the deadline.

| Class (founder's list) | Condition on stored evidence | Source / state today | Preserved after recovery? |
|---|---|---|---|
| **On-time payment** | `payment_at_ledger` ≥ `due_at` and on the same Africa/Lagos calendar day, or earlier than `due_at` | label `paid_on_time`/`paid_early` (reliable except legacy groups) | n/a |
| **Late payment within the grace period** | later Lagos day than `due_at`, `payment_at_ledger` ≤ `grace_ends_at`, **no `missed` event before the payment** | label `paid_late` (conflated with next row) | n/a |
| **Default after the grace deadline** | a `missed` event exists (written by the daily job after `grace_ends_at`) | cycle `missed` + `missed` event | **permanent** — the event is never edited |
| **Late default subsequently recovered** | a `recovered` event linked by `recovers_seq` to that `missed` event | cycle `recovered` + linked event | **yes, both facts remain** (original default + recovery) |
| **Hard default still unpaid at the assessment date** | a `missed` event with no linked `recovered` event as of the assessment time | cycle `missed` | yes |
| **Late after grace but not yet detected** | `payment_at_ledger` > `grace_ends_at` with no prior `missed` event | label `paid_late` | yes; flagged as "undetected-late" |
| **Partial payment and remaining exposure** | not applicable while the product requires the exact amount; **exposure** today = unpaid obligation amount and EF `remaining_amount` | EF debt rows | n/a — partial payment **DEFERRED** |
| **Recovery duration** | `payment_at_ledger` of the recovery − `grace_ends_at` (and − the `missed` time for audit) | derivable | yes |
| **Outstanding default** | hard default as above, plus EF debt not repaid | cycle + EF rows | yes |
| **Missed while a payment was in flight** | `missed` event whose `transaction_id` is non-null | flagged in the log | yes; excluded from *personal* default until resolved |
| **Unassessable (unknown)** | `due_at` null (group predates the schedule) or `payment_at_ledger` null (no transaction/ledger) | legacy / simulated rows | n/a — **mark unknown; never assume a date; never rewrite** |

**Provider, platform and administrative failures are not personal defaults.** Required rule (PROPOSED, **D-S3-18 ADDITIONAL**): an obligation whose non-payment is attributable to a provider outage, platform fault, maintenance period, administrative freeze or admin action must be recorded as such and excluded from the member's *personal* default count while remaining in the evidence. Today the missed-contribution job (`groupCycles.ts runMissedContributionDetection`) scans active groups' current cycle for `pending` rows past grace and marks them missed, and **no exemption mechanism was found in the inspected section** (V-SRC; the whole file was not re-read) (**F-53**). Likewise `WITHDRAWAL_REVERSED`/`TRANSFER_FAILED` signals charge provider failures to the member (F-05).

## 6.3 Required measurable quantities (counts and rates defined from the classes above — PROPOSED)

Per member per group, over a stated window and lifetime, each reported **with its denominator and an explicit "unknown"** when too few assessable obligations exist: assessable obligations; on-time; late within grace; defaults (originals); recovered defaults; hard defaults outstanding; consecutive defaults; recovery duration (median, maximum); obligation amount; exposure (unpaid amount + EF remaining). No weight, threshold or band is proposed. Fulfilment, default, on-time and late **rates** are simple ratios of these counts.

## 6.4 Windows
Every window (30/90 days, lifetime) must be built from **dated obligation events**, never from lifetime counters (F-15). A window that has fewer than a founder-set minimum of assessable obligations reports **unknown** (D-S3-05).

---

# 7. Group Behaviour and Group Health gaps

## 7.1 Group Behaviour (individual) — gaps against the required list
| Required | Gap | Action | Refs |
|---|---|---|---|
| Obligation-level evidence everywhere | GBM reads counters; Reputation reads cycle labels; neither reads the event log | one definition derived from M-A07 | F-15, F-46, F-54 |
| Fulfilment/default/on-time/late rates, recovery rate/time, consecutive defaults, exposure | missing or label-based (Section 4 F-rows) | build from 6.3 | M-F01…M-F08 |
| Real 30-day window | lifetime counters | rebuild from dated events | F-15 |
| Participation beyond payment; leadership effectiveness | unpopulated | decide meaning, then define | D-S3-14 |
| No contamination by peers, assigned position, creator bonus | present | separate from behaviour; payout-priority terms are not behaviour | F-17; D-S3-11 |
| No perfect score for no data / uniform failure | consistency 1.0 | unknown | F-14 |
| Three competing definitions of reliability | GBM timing (counters), Health performance (group counters), Reputation reliability (cycle rows) disagree on "on time", "missed" and "participation" | one shared obligation derivation | **F-54** |

## 7.2 Group Reputation as the base
`computeGroupReputation` already (a) is scoped to one member in one group, (b) shows contributions completed, cycles completed, missed, recovered, EF defaults (outstanding vs recovered, with amounts) as separate components, (c) returns **`null` instead of a number** when there is no basis, (d) lists its evidence and history, (e) applies a present-day-only outstanding-default penalty. **Preserve it and re-point it at M-A12** rather than rebuilding. Known weaknesses: `participation` is the payment completion share (name); `missedContributions` counts only rows *currently* `missed` (recoveries hide the original); `onTimeRate` trusts the stored label; its tier thresholds (3/12 cycles) and 0.7/0.3, 0.40/0.35/0.15 weights are fixed formulas that this document does not change (**F-48**).

## 7.3 Group Health (collective) — gaps
Collective fulfilment must come from group-level obligation events over a window (not never-decreasing counters); default **and** recovery patterns; retention/churn from status history; outstanding exposure; removed members attributed in a way that does not erase the group's history yet does not make the group pay forever; **unknown** when evidence is insufficient. Group Health must stay **separate** from any individual's Group Behaviour: it should not read members' Trust as a proxy for conduct (F-18; D-S3-10). Account-age effects stay out of collective performance.

---

# 8. Cash-flow, capacity and Capital Intelligence gaps (existing wallet and group-savings activity only)

## 8.1 Required classification (in scope)
| Money event | Must be treated as | Today | Fix |
|---|---|---|---|
| External deposit | inflow from outside Chiuba; owner of funds **not established** | inflow | keep, label origin unknown (D-S3-03) |
| Peer transfer in | inflow from another account; not necessarily earned | inflow | label |
| **Group payout** | return of the member's pooled savings and turn — **not earned income, not merit** | inflow + positive signal | exclude from income; neutral signal (F-03) |
| **Refund / reversal / fee reversal** | restoration, **not genuine inflow** | inflow | exclude |
| Reward / referral reward | platform-paid benefit | inflow | label separately |
| EF disbursement / suspense resolution | internal movement | inflow | label |
| Contribution | **obligation fulfilment** | outflow (lowers "capacity") | classify as committed obligation |
| Fees, bills, airtime/data | consumption/obligation | outflow | classify |

## 8.2 Gaps
Classification exists (Capital Intelligence) but capacity does not use it (F-21); small-sample perfect values (F-09); peak-balance lump sum created by one payout (F-21); unpaged retrieval truncated at the 1,000-row configured cap (F-45); frozen accounts skipped; **no committed/available/owed view** (F-44); dormant outputs (F-42). Capacity must say what it measures: *regularity and size of money flowing through one wallet, after classification*, not earnings.

## 8.3 Capital Intelligence — what to preserve, correct, define
**Preserve:** lot/deployment mechanics, idempotency, atomic RPC, user-wallet scope. **Correct:** later-reversal tagging, unweighted averages, mixed destinations. **Undefined (founder):** the definition and intended use of Capital Dwell Time (D-S3-06, **UNKNOWN / NOT VERIFIED**). It remains an accounting allocation until counterparty/purpose evidence and a stated question exist; nothing may consume it before then. The merchant-oriented uses (supplier/customer cycles, stock turn) are **DEFERRED**.

---

# 9. Trust and Financial Identity gaps

## 9.1 Trust
Keep the engine and arithmetic (verified exactly). Change **inputs**, not machinery: add the distinct group-obligation dimension (D-S3-01); stop payout/KYC/admin events being behaviour (F-03, F-05); treat unknown as unknown (F-09, F-14); make rise/fall limits time-bound or document them (F-10); decide the fate of inert recovery/severe mechanisms (F-11) and the 30-day memory (F-12); keep `emergency_loan_limit` dormant (F-13). De-duplicate success-ratio/failure-ratio and the three decays.

## 9.2 Financial Identity
Must become a record of **domains**, not a score: (1) a **verified-facts block** (BVN/NIN status, provider, timestamp; liveness result and match; phone verified; bound device; *original* verified name/DOB with correction history) — unscored, never presented as behavioural merit; (2) **observed history** (obligation and transaction evidence, with evidence references); (3) **calculated assessments** (Trust, behavioural dimensions, capacity), each with its own confidence, window, version and "unknown" state, and **no re-counting** of the same evidence; (4) an explicit **unknown/insufficient** list. Keep: evidence references, daily snapshots, no decision consumers. Add: domain sub-scores in history, model version. Never label a score "established/trusted/institutional" as if it were a legal-identity statement (F-24, F-25, F-26, F-27). Whether any composite survives is **D-S3-08**.

---

# 10. Referral and group-invitation intelligence — DEFERRED until after launch

**Deferred-work note (retained so the subject is not lost).** Personal referral attribution, referral cohorts, referral quality, referral milestones and referral-based scoring, and any analysis of how a person was invited into a particular group, are **out of scope for this phase**. They are **not** designed, investigated or expanded here, and they are **not** part of the active roadmap (Section 12) or the acceptance criteria (Section 16).

- **Existing functionality is preserved untouched:** referral code and link generation, the `referrals` table and its reward logic (`lib/referrals.ts`, `lib/referralRewardPolicy.ts`, `routes/referrals.ts`, `referral_reward_policies`), and the group-invitation modules. Nothing is altered or removed.
- **Observations already recorded by earlier passes (kept for the post-launch pass; not acted on or re-investigated):** F-51 (no client/landing path found that delivers the code to sign-up; one attribution per referred user not enforced; self-referral guarded by user id only) and decision **D-S3-19** (marked DEFERRED).
- **Boundary to remember when the work resumes:** personal referral attribution and group invitations are separate mechanisms and must stay separate; no reward or incentive is decided by this document.

---

# 11. Full findings and founder-decision traceability register

## 11.1 Findings F-01 … F-54

*Every finding from the two source documents is retained under its original ID. "Matrix class" is the founder's category for the finding as it now stands. "Change" notes any re-scoping from this pass. Labels: V-SRC, V-SYN, PRIOR, UNK. Matrix rows refer to Section 4.*

| ID | Finding (short) | Matrix class | Label | Matrix rows | Decisions | Change vs source documents |
|---|---|---|---|---|---|---|
| F-01 | Missed contribution invisible to behaviour/Trust/Identity | MISSING (signal) | V-SRC, V-SYN | M-B03, M-H09 | D-S3-01 | unchanged; evidence for it exists (F-46) |
| F-02 | Late/recovered = on-time; timeliness/amount absent; mislabelled consistency rate | EXISTING BUT DEFECTIVE (+ timeliness DD) | V-SRC | M-B04, M-B07 | D-S3-01 | unchanged |
| F-03 | Payout = positive behaviour and income | EXISTING BUT DEFECTIVE | V-SRC, V-SYN | M-B16, M-D03 | D-S3-02, -03 | unchanged |
| F-04 | Signals ignore amount/obligation size | MISSING (obligation size) | V-SRC | M-B06 | D-S3-05 | re-framed with F-52 |
| F-05 | Admin dissolve, provider reversals, KYC approval scored as member behaviour | EXISTING BUT DEFECTIVE | V-SRC | M-B02, M-B17, M-I09 | D-S3-04 | linked to D-S3-18 |
| F-06 | "Default" = failed payment attempts | EXISTING BUT DEFECTIVE | V-SRC | M-B15 | D-S3-01 | unchanged |
| F-07 | Consistency = spread of signal values | EXISTING BUT DEFECTIVE | V-SRC, V-SYN | M-C02 | D-S3-05 | unchanged |
| F-08 | Recovery = next signal positive | EXISTING BUT DEFECTIVE | V-SRC, V-SYN | M-C04 | D-S3-01 | unchanged |
| F-09 | One/two data points score perfect (capacity) | EXISTING BUT DEFECTIVE | V-SRC, V-SYN | M-D04, M-C07 | D-S3-05 | unchanged |
| F-10 | Trust rise/fall caps per computation; `max_rise_*` unenforced | EXISTING BUT DEFECTIVE | V-SRC, V-SYN | M-H08 | D-S3-09 | unchanged |
| F-11 | Recovery mode / severe violation never set | DESIGNED BUT DORMANT (inert) | V-SRC | M-H04, M-L01 | D-S3-09 | unchanged; hosted functions UNK |
| F-12 | Trust remembers 30 days | EXISTING AND VERIFIED (as coded) — decision | V-SRC | M-H07 | D-S3-09 | unchanged |
| F-13 | Dormant `emergency_loan_limit`/`emergency_access` | DESIGNED BUT DORMANT | V-SRC | M-H12 | D-S3-12 | unchanged |
| F-14 | Group consistency =1.0 for no data/one group/uniform failure | EXISTING BUT DEFECTIVE | V-SRC, V-SYN | M-F14 | D-S3-05 | unchanged |
| F-15 | "30-day" Group Behaviour = lifetime | EXISTING BUT DEFECTIVE | V-SRC, V-SYN | M-F12 | D-S3-10 | unchanged |
| F-16 | Mislabelled fields (`recovery_events`, `renewal_rate`, evidence `payout_behavior`) | EXISTING BUT DEFECTIVE (naming) | V-SRC, V-SYN | M-F05, M-F09 | — | unchanged |
| F-17 | Peer trust, assigned position, creator/leader points in behaviour; first ranking criterion | EXISTING BUT DEFECTIVE | V-SRC | M-F11, M-F13, M-L05 | D-S3-11 | unchanged |
| F-18 | Health composition = account age; unknown = high risk; permanent counters | EXISTING BUT DEFECTIVE | V-SRC, V-SYN | M-G04, M-G07, M-G08 | D-S3-10 | unchanged |
| F-19 | Early payout: "on-time" counts all; `missed>0` permanent | EXISTING BUT DEFECTIVE | V-SRC | M-L01 | D-S3-11 | unchanged |
| **F-20** | Obligation overwritten; counters read-modify-write | **RE-SCOPED:** row = EXISTING BUT DEFECTIVE; **history = EXISTING AND VERIFIED** (Stage 1 log); **consumption = MISSING**; counters = EXISTING BUT DEFECTIVE | V-SRC; Stage 1 tests PRIOR | M-A06…M-A08, M-A11 | D-S3-13 | **corrected:** the "no history table or trigger" statement was wrong; the Stage 1 evidence is to be preserved and consumed, not rebuilt |
| F-21 | Capacity cannot tell income from movement | EXISTING BUT DEFECTIVE (classification exists, unconnected) | V-SRC, V-SYN | M-D01…M-D03 | D-S3-03 | unchanged |
| F-22 | Capital Dwell: FIFO convention; reversal tag timing; no consumer | EXISTING BUT DEFECTIVE / DESIGNED BUT DORMANT | V-SRC (SQL not executed) | M-E02…M-E07 | D-S3-06 | unchanged |
| F-23 | Original Capital Dwell Time definition not in repository | UNKNOWN / NOT VERIFIED | V-SRC (search) | M-E05 | D-S3-06 | unchanged |
| F-24 | Identity has no verified-identity input | MISSING | V-SRC | M-J01, M-J09 | D-S3-08 | unchanged |
| F-25 | Identity double counts | EXISTING BUT DEFECTIVE | V-SRC | M-J03 | D-S3-08 | unchanged |
| F-26 | Identity confidence = row presence | EXISTING BUT DEFECTIVE | V-SRC, V-SYN | M-J04 | D-S3-05 | unchanged |
| F-27 | Identity history partial | PARTIALLY IMPLEMENTED | V-SRC | M-J06 | D-S3-08 | unchanged |
| F-28 | No decision consumes Identity | EXISTING AND VERIFIED (protection) | V-SRC | M-L08 | — | unchanged; keep |
| F-29 | BVN/NIN unsalted hash | EXISTING BUT DEFECTIVE | V-SRC | M-I05 | D-S3-07 | unchanged |
| F-30 | No uniqueness | MISSING | V-SRC | M-I06 | D-S3-07 | unchanged; mitigations exist (F-50) |
| F-31 | Person-to-account link rests on provider; match score discarded | PARTIALLY IMPLEMENTED / UNKNOWN | V-SRC, UNK | M-I02, M-I11 | D-S3-07; D-S1-08 | unchanged |
| F-32 | Profile data self-declared | EXISTING AND VERIFIED (must be labelled "user-provided") | V-SRC | M-I03, §9.2 | D-S3-08 | classified |
| F-33 | Events best-effort, hash non-reproducible, linkage-only, forkable | EXISTING BUT DEFECTIVE | V-SRC | M-A05 | D-S3-13 | unchanged |
| F-34 | 30 columns, 17 parameters, 2 rules unpopulated | DESIGNED BUT DORMANT | V-SRC | M-B07…M-B13, M-B18 | D-S3-14 | unchanged |
| F-35 | Verified name/DOB editable, no history | EXISTING BUT DEFECTIVE | V-SRC | M-I03, M-I04 | D-S3-15 | unchanged |
| F-36 | Inbound deposit payer not recorded | MISSING | V-SRC; payload UNK | M-A16 | D-S3-16 (deferred part); D-S3-03; D-S1-08 | payer capture for **wallet** classification stays in scope; merchant analysis deferred |
| F-37 | Free-rider enrichment mutates one signal row | EXISTING BUT DEFECTIVE | V-SRC | M-B14 | D-S3-04 | unchanged |
| F-38 | Legacy groups default to on-time | EXISTING BUT DEFECTIVE (live label) | V-SRC | M-A18 | D-S3-05 | Stage 1 already treats as unknown |
| F-39 | Promotion on lifetime counter | EXISTING BUT DEFECTIVE | V-SRC | M-L06 | D-S3-11 | unchanged |
| F-40 | Leadership eligibility lacks reliability criterion | PARTIALLY IMPLEMENTED | V-SRC | M-L04 | D-S3-11 | unchanged |
| F-41 | Rotation completion evidence-based | EXISTING AND VERIFIED | V-SRC | M-A14, M-L09 | — | unchanged; preserve |
| F-42 | Dormant capacity outputs | DESIGNED BUT DORMANT | V-SRC | M-D10 | D-S3-03 | unchanged |
| F-43 | Tests prove plumbing, not business correctness | MISSING (business-correctness tests) | V-SRC | — | — | unchanged |
| F-44 | No owed/committed/available view | MISSING | V-SRC | M-D06 | D-S3-03 | unchanged |
| F-45 | Capacity ledger fetch unpaged; frozen accounts skipped | EXISTING BUT DEFECTIVE | V-SRC (config `max_rows=1000`) | M-D07, M-D08 | D-S3-03 | **upgraded** from "insufficient evidence": the configured response cap is verified |
| **F-46** *(new)* | Stage 1 evidence log (`group_obligation_events`, `group_schedule_events`, failure ledger, divergence findings) exists but no intelligence component reads it; derived timeliness classes never built; installed on Chiuba-dev only | EXISTING AND VERIFIED (storage) / MISSING (consumption, derivation) | V-SRC; tests PRIOR [S1 §14] | M-A07…M-A09, M-A12, M-C09 | D-S3-13 (partly addressed), D-S3-01 | corrects F-20, E-02, E-03, §3.5, A-09 context, roadmap P2-a |
| **F-47** *(new)* | Authoritative grace period is 3 days (`GRACE_PERIOD_DAYS`), not the 24-hour working recommendation | EXISTING AND VERIFIED (current policy) / policy conflict | V-SRC | §6.2 | **D-S3-17** | new |
| **F-48** *(new)* | Group Reputation per-member-per-group read model exists (null-aware, distinct components, evidence listed) but reads labels, names payment completion "participation", counts only currently-missed rows, and has two leader-route consumers | PARTIALLY IMPLEMENTED (best existing base) | V-SRC | M-F01…M-F05 | D-S3-01 | new; contradicts the map's "no group-obligation view" |
| **F-49** *(new)* | Obligation & Intent Intelligence (inferred recurring bill/airtime obligations, observed/inferred/declared) exists; sparse real data; no decision consumer found | PARTIALLY IMPLEMENTED | V-SRC; data PRIOR | M-B11 | D-S3-14 | new |
| **F-50** *(new)* | Cross-Account Intelligence exists (shared device, reciprocal pairs, fan concentration) feeding fraud context; effectiveness for duplicate identity / self-referral unverified | EXISTING AND VERIFIED (built) / UNKNOWN (effectiveness) | V-SRC | M-I07 | D-S3-07 | new |
| **F-51** *(new)* | Referral: backend attribution exists, but **no client/landing path delivers the code**; one attribution per user is not enforced (non-unique index; two sign-up paths); self-referral guard only by user id | **DEFERRED** (post-launch; existing referral code unchanged) | V-SRC; client flow UNK | M-K02…M-K09 | **D-S3-19** | D-S3-19 (**deferred**) | new; retained for the post-launch pass; not investigated further 
| **F-52** *(new)* | Contribution amount is enforced exactly, so adherence is constant; partial payments do not exist; the missing measure is obligation size/exposure | EXISTING BUT DEFECTIVE / DEFERRED (partial payment) | V-SRC | M-B06, M-F04 | D-S3-05 | new; refines F-04 |
| **F-53** *(new)* | Missed detection: current cycle of active groups only; no exemption found for provider/platform/administrative failure; `missed` time is detection time | EXISTING BUT DEFECTIVE | V-SRC (inspected section) | M-A12, §6.2 | **D-S3-18** | new |
| **F-54** *(new)* | Three competing definitions of reliability (GBM counters, Health group counters, Reputation cycle rows) | EXISTING BUT DEFECTIVE (duplication) | V-SRC | M-F01, M-G01 | D-S3-10 | new |

## 11.2 Verified-correct items carried forward (VC-1 … VC-4 of the audit)
VC-1 ledger evidence; VC-2 Trust arithmetic (V-SYN); VC-3 maturity cap, confidence dampening, EF penalty as coded; VC-4 Capital Intelligence additive and idempotent. All retained as **EXISTING AND VERIFIED**.

## 11.3 Founder decisions

### D-S3-01 … D-S3-16 (preserved verbatim from the two source documents; none merged, resolved or renumbered; all OPEN)
| ID | Decision | Status note (this pass) |
|---|---|---|
| **D-S3-01** | Should missed, late and recovered contributions become behavioural evidence in their own group-obligation dimension (not blended into "combined")? How should they weigh, and does a recovery add evidence while the original miss stays permanently visible? | Evidence to support it already exists (F-46); the matrix requires the dimension (Section 5). |
| **D-S3-02** | Payout receipt: neutral (no signal) and excluded from capacity income? What evidence of conduct *after* a payout should count instead? | Conduct evidence sources identified (dim. 7). |
| **D-S3-03** | Capacity: filter inflow by source using the existing Capital Intelligence classification? How should third-party credits (`external_deposit`) be treated, given they cannot be proven to be the holder's own? | Wallet classification is in scope. |
| **D-S3-04** | Who bears an admin group dissolve and provider-caused reversals: nobody (no member signal)? KYC approval: an identity fact, not behaviour? | Linked to D-S3-18. |
| **D-S3-05** | Unknown versus good: for too little data, should metrics return "unknown" (not 1.0) and should Identity confidence reflect data quality, volume and recency? | |
| **D-S3-06** | Capital Dwell Time: what was the original product definition and intended use (trust, capacity, lending)? Should it remain observer-only? | Still undefined. |
| **D-S3-07** | BVN/NIN hash: adopt a keyed hash for new records and a uniqueness rule (and a plan for the existing unsalted hashes and shared hashes)? Is one verified identity per person a hard requirement before any behaviour-based privilege? | |
| **D-S3-08** | Financial Identity: keep one composite, or expose verified facts, observed patterns, calculated assessments and unknowns as separate, versioned domains with KYC evidence included? | |
| **D-S3-09** | Memory: should Trust keep reading only 30 days, or also lifetime behaviour? Are rise and fall limits per time (as the stored columns imply) or per computation? | |
| **D-S3-10** | Group Health: should composition depend on account age and peers' Trust, should unknown be "unknown", and should it keep gating early payout? (links D-S2-08, prior audit decision 8) | |
| **D-S3-11** | Early payout and ranking: the permanent `missed > 0` block and the payout-priority terms inside Group Behaviour (links D-S2-08b). | |
| **D-S3-12** | Remove or keep dormant the Trust `emergency_loan_limit` and `emergency_access` outputs until a lending policy exists? | |
| **D-S3-13** | Immutability of obligation history, events and signals (prior audit decisions 10–13). | **Partly addressed by Stage 1** for obligation, schedule and Emergency Fund evidence (installed on Chiuba-dev only). **Still open:** `events` and `behavioral_signals` immutability, reproducible event hash, installation in any other environment through the normal, separately verified deployment process (R-045). |
| **D-S3-14** *(ADDITIONAL, from [MAP])* | Which designed-but-unbuilt signals belong in the intended product (post-payout outflow, reinvestment, seasonal dip, income–contribution correlation, leadership, participation) and in what order should any be built? | Maps to dimensions 7–11. |
| **D-S3-15** *(ADDITIONAL, from [MAP])* | Identity-correction policy: are verified fields locked after KYC, corrected only through re-verification, with the original and every change retained? | |
| **D-S3-16** *(ADDITIONAL, from [MAP])* | Will Chiuba separate business from personal money and capture payer/payee identity and purpose of flows (depends on D-S1-08)? | **Merchant-facing scope DEFERRED** for this phase; payer capture for wallet classification remains relevant to D-S3-03. Decision text unchanged. |

### New decisions required by this pass (ADDITIONAL; proposed; D-S3-17 and D-S3-18 are open, **D-S3-19 is deferred**)
| ID | Why it is genuinely needed | Decision |
|---|---|---|
| **D-S3-17** | The authoritative grace period is **3 days**; the working recommendation is **24 hours**; group-savings rules are frozen (F-47) | Which grace period applies to new cycles, and may a change apply only to cycles created after approval (existing cycles keep the grace stored in `grace_ends_at`)? |
| **D-S3-18** | Provider, platform and administrative failures must not become personal defaults, and no exemption mechanism was found (F-53, F-05) | Which causes exempt an obligation from a member's personal default (outage, maintenance, freeze, admin action), who records the cause, and is the exemption retroactive for the evidence (never for the history)? |
| **D-S3-19 — DEFERRED (post-launch; not an active founder decision)** | Referral attribution has no client/landing path and no single-attribution rule (F-51); this is a product choice, not only engineering | (Text preserved) How does a referral code travel to sign-up (link landing, install referrer, manual entry), and is one immutable attribution per referred user required? *No reward or incentive is decided here.* *This decision is deferred together with all referral and invitation intelligence and is excluded from the active decision list.* |

### Earlier founder decisions referenced (not altered)
D-S1-01 (hosted managed backup/PITR and independent restore, OPEN) · D-S1-02 (provider-backed first-debit protection, OPEN) · D-S1-08 (VFD requirements/sandbox/integration, OPEN) · D-S2-01 … D-S2-12 (Decision Snapshots: D-S2-02 wiring, D-S2-03 fail-open visible, D-S2-06 retention NOT approved, D-S2-07 explanation access in principle, D-S2-08a/b/c Stage 3 deferrals — payout receipt vs reliability, permanent missed-contribution block, counters vs authoritative evidence — D-S2-09 switch not approved, D-S2-11 missed-contribution signal gap, D-S2-12 release gate) · the approved founder principles of the 2026-10-30 audit (group-obligation evidence in a distinct dimension; payout receipt not positive; payout not earned capacity; positive evidence from conduct after payout; no circular reward; history never overwritten and recoveries additive; defaults weighed by severity, timing, frequency, recovery and exposure rather than permanent blocks). Their wording is in the register and is not restated here.

## 11.4 Remediation roadmap items carried forward
| Source item | Content | Status in this matrix |
|---|---|---|
| P0-a / audit P0-1 | "too little data" → unknown | Carried unchanged |
| P0-b / P0-2 | miss/late/recovered as group-obligation evidence | Carried; **now a connection task** (derive from M-A07) |
| P0-c / P0-3 | payout neutral; capacity ignores payout/refund/reward | Carried |
| P0-d / P0-4 | Identity stops implying verified identity; verified-facts block | Carried |
| P0-e / P0-5 | keyed hash, uniqueness, no overwrite of verified fields | Carried |
| P1-a … P1-f | real 30-day window; rate limits per time; stop attribution; documentation corrections; Health unknown; business-correctness tests | Carried |
| **P2-a** | append-only obligation log, immutable events/signals, reproducible event hash | **Split:** the obligation/schedule/EF evidence log is **already built and verified on Chiuba-dev (Stage 1) → preserve it and make intelligence consume it; do not rebuild**; installation elsewhere follows the separately verified deployment process. Events/signals immutability and the reproducible event hash remain |
| P2-b / P2-c / P2-d | Capital Intelligence definition; retire/build unpopulated signals; eligibility rebuilt on verified view | Carried |
| P3 | lending-data readiness | Carried; no lending built |

## 11.5 Unresolved founder decisions — active list

| ID | Subject | Needed before |
|---|---|---|
| D-S3-01 | Group-obligation dimension (missed, late, recovered; weighting; permanence of the original) | Layer 3 |
| D-S3-02 | Payout receipt neutral; what post-payout conduct counts | Layer 3 |
| D-S3-03 | Capacity source filtering; treatment of third-party credits (wallet scope only) | Layer 3 |
| D-S3-04 | Attribution of admin dissolve, provider-caused reversals, KYC approval | Layer 3 |
| D-S3-05 | Unknown versus good; minimum samples; confidence meaning | Layers 3–6 |
| D-S3-06 | Capital Dwell Time definition and intended use | Layer 5 |
| D-S3-07 | Keyed BVN/NIN hash; uniqueness; one verified identity per person | Layer 6 |
| D-S3-08 | Financial Identity: composite vs separate domains | Layer 6 |
| D-S3-09 | Trust memory (30 days or lifetime); time-bound rise/fall limits | Layer 5 |
| D-S3-10 | Group Health composition, unknown state, gating | Layer 4 |
| D-S3-11 | Early payout / ranking: permanent `missed>0` block; payout-priority terms | Layers 4, 7 |
| D-S3-12 | Trust `emergency_loan_limit` / `emergency_access` stay dormant? | Layer 5 |
| D-S3-13 | Immutability of obligation history, events and signals (partly addressed by Stage 1) | Layer 1 |
| D-S3-14 | Which designed-but-unbuilt signals are in the product | Layer 3 |
| D-S3-15 | Identity-correction policy | Layer 6 |
| D-S3-16 | Business/personal separation and payer/payee capture (**merchant-facing part deferred**; wallet-classification part linked to D-S3-03) | Layer 3 (wallet part only) |
| D-S3-17 | Grace period: keep the current 3 days (`GRACE_PERIOD_DAYS`) or move to 24 hours — **unresolved; no policy changed** | Layer 2 |
| D-S3-18 | Causes that exempt an obligation from personal default | Layer 2 |
| ~~D-S3-19~~ | **DEFERRED (post-launch) — not an active decision** | — |

Earlier open decisions referenced and unchanged: D-S1-01, D-S1-02, D-S1-08, D-S2-06, D-S2-07, D-S2-12 and the D-S2-08 family.

---

# 12. Recommended remediation order

*A recommended sequence, **not** permission to implement. Each step is its own impact analysis and approval; frozen areas need explicit authorisation. No step recomputes or rewrites history; new capture is prospective and versioned; derived outputs are shadow-compared before they influence anyone. Items marked ✔BUILT already exist.*

| # | Founder's priority | What the matrix recommends | Matrix rows / findings | Decisions needed |
|---|---|---|---|---|
| 1 | Protect existing financial evidence | **Preserve** ledger/idempotency and the Stage 1 log and monitors (✔BUILT and verified on Chiuba-dev; installation elsewhere follows the separately verified deployment process, R-045); **Correct** event hash reproducibility and fork detection; stop enrichment mutating signal rows | M-A03, M-A05, M-A07, M-A09, M-A17; F-33, F-37, F-46 | D-S3-13 |
| 2 | Make obligation history reliable | **Connect** to the existing log: build the **derived timeliness classes** (read-only) over it; mark legacy/unassessable as unknown; record the attributable cause for exempt obligations | M-A12, M-A18; F-38, F-47, F-53 | D-S3-17, D-S3-18 |
| 3 | Correct missing and misleading behavioural signals | Group-obligation dimension (miss, late, recovered, obligation size), payout neutral, remove admin/KYC/provider misattribution, repayment conduct | M-B03…M-B09, M-B14…M-B17; F-01…F-06, F-37, F-52 | D-S3-01, -02, -04, -14, -18 |
| 4 | Correct time-based metrics and insufficient-data handling | Real windows from dated events; unknown below a minimum; consistency/recovery/streak redefined on obligations; consolidate decay | M-C02…M-C07, M-F12, M-F14; F-07…F-09, F-14, F-15, F-26 | D-S3-05, D-S3-09 |
| 5 | Correct cash-flow classification and exposure | Connect existing source classification to capacity; page the ledger; add owed/committed/available view; decide dormant outputs | M-D01…M-D10; F-21, F-42, F-44, F-45 | D-S3-03 |
| 6 | Correct Group Behaviour and Group Health | **Preserve and reconnect `computeGroupReputation`**, and re-point it and GBM at one derivation; separate individual from group and from peers/position/creator; Health from collective events, unknown state, churn/retention, removed-member handling | M-F01…M-F14, M-G01…M-G09; F-14…F-19, F-48, F-54 | D-S3-10, D-S3-11 |
| 7 | Correct Capital Intelligence definitions and consumers | Obtain the founder's definition; fix later-reversal tagging, amount-weighting; keep observer-only until defined | M-E01…M-E09; F-22, F-23 | D-S3-06 |
| 8 | Correct Trust calculations | New inputs through the existing engine; time-bound or documented limits; decide inert recovery/severe, 30-day memory; keep loan outputs dormant | M-H01…M-H12; F-09…F-13 | D-S3-09, D-S3-12 |
| 9 | Correct Financial Identity and confidence | Verified-facts block, domains side by side, no re-counting, quality-based confidence, domain history, model version; identity corrections append-only; keyed hash + uniqueness | M-I03…M-I06, M-J01…M-J09; F-24…F-27, F-29…F-31, F-35 | D-S3-07, D-S3-08, D-S3-15 |
| 10 | *(Founder's item: referral attribution and quality)* | **DEFERRED until after launch — removed from the active roadmap.** Existing referral code, reward logic and tables unchanged (Sections 10, 15) | M-K01…M-K10 (deferred); F-51 | D-S3-19 (deferred) |
| 11 | Validate downstream decision consumers | Re-validate early payout, creation/join, leadership, ranking, promotion against corrected evidence; business-correctness tests; decision snapshots release gate | M-L01…M-L09; F-17, F-19, F-39, F-40, F-43 | D-S3-11; D-S2-12 |
| 12 | Establish future lending-data readiness | Only after 1–11: exposure view, outcome labels, calibration, external data, regulatory review — **no lending product** | Part 12 of [MAP] | founder + legal |

**Order of dependency:** evidence → classification → metrics → Group Behaviour and Group Health → Trust and Capital Intelligence → Financial Identity → future decision consumers (Section 4.1). The twelve rows above follow that order; row 10 is deferred.

---

# 13. What must be preserved and not rebuilt

| Component | Why it stays |
|---|---|
| Immutable hash-chained ledger; idempotency; atomic RPCs | the money foundation; frozen and verified |
| **`group_obligation_events`, `group_schedule_events`, failure ledger, divergence check and monitors (Stage 1)** | implemented and verified on Chiuba-dev; they already provide immutable obligation, recovery-linked and schedule evidence; rebuilding would duplicate and risk divergence — **Financial Intelligence must connect to and consume this evidence** |
| Evidence-based rotation completion (verified vs attested) | the model for evidence quality |
| `groupReputation.ts` / `computeGroupReputation` | null-aware, distinct components, evidence listed; **preserve, correct and reconnect — do not replace without a demonstrated technical justification** |
| Trust engine machinery and history triggers; `inputs_snapshot` | arithmetic verified; change inputs only |
| Capital Intelligence ingestion mechanics | additive, idempotent, auditable; correct tagging, do not rebuild |
| Financial Identity evidence references and daily snapshots; **no decision consumer** | traceability; keeping it non-decisive is a protection |
| Cross-Account Intelligence | an existing detector for duplicate identity and collusion |
| Obligation & Intent separation (observed / inferred / declared) | the right discipline |
| Decision snapshots (Stage 2), release gate | explainability for future decisions |
| Existing referral code, reward logic and tables | untouched and deferred; not altered or removed |
| Emergency Fund debt model and permanent Trust penalty | founder-approved rule; preserve |

---

# 14. What requires further investigation

1. **Capital Dwell Time's original definition** (founder).
2. **Grace period policy** (3 days vs 24 hours) and whether `groups.contribution_amount` can change after activation ([S1 §4.3.5] UNK).
3. *(Removed from active investigation: referral and group-invitation questions are deferred until after launch — see Section 10.)*
4. **Missed-detection exemptions:** the full `groupCycles.ts` and any maintenance/freeze interaction; behaviour during provider outages.
5. **Hosted properties:** triggers/functions outside tracked migrations that might set `in_recovery_mode`/`severe_violation`; BVN/NIN uniqueness controls; RLS on `events`/`behavioral_signals`.
6. **The real VFD inbound payload** (payer fields) and NIN-only answer (D-S1-08).
7. **Capital Intelligence under concurrency** (cursor ordering) and with one person's several wallets.
8. **Cross-Account Intelligence effectiveness** on real shared-device data.
9. **Obligation & Intent data volume** on real bills; whether electricity/TV payments recur enough to infer anything.
10. **Installation of the Stage 1 evidence tables in any other environment** must follow the normal, separately verified deployment process (R-045), including a rehearsal against that environment's schema. This document does not assume any such environment exists or is ready.
11. **Real distributions** of every metric once real, consented customer data exists; calibration against outcomes.
12. **Frozen-account handling** and capacity staleness; effect of the 1,000-row cap on real accounts.

---

# 15. What is explicitly deferred

| Item | Why deferred |
|---|---|
| Merchant cash-flow intelligence, merchant accounting, supplier/customer cash-flow, inventory finance, working-capital assessment, merchant profiles (incl. the merchant-facing part of D-S3-16 and [MAP] Part 12 trader/inventory/working-capital rows) | outside the current product |
| **Referral intelligence** (personal attribution, cohorts, quality, milestones, referral-based scoring) and **group-invitation intelligence** | deferred until after launch. Existing referral code, reward logic and database structures are left unchanged. Deferred-work note: Section 10; findings F-51 (deferred) and decision D-S3-19 (deferred) retained |
| Lending products and decisions (incl. Trust `emergency_loan_limit` wiring) | not part of the current product; only the data foundation is designed |
| Partial contribution payments and remaining-exposure-by-shortfall | the product requires the exact amount |
| Participation signals that need product features that do not exist (voting, meetings, chat) | evidence cannot exist until the product records it; the decision of what counts is D-S3-14 |
| Seasonality / resilience models | need real history; merchant-leaning |
| Capital Dwell Time consumers | blocked on the definition (D-S3-06) |
| Referral rewards or incentives | deferred with the rest of referral work; require an explicit product decision |
| Counterparty/payer capture beyond what wallet classification needs | depends on the provider payload (D-S1-08) |
| Financial Identity as an eligibility/lending decision engine | explicitly not to be activated |

---

# 16. Acceptance criteria for the next design stage

The next stage (formal design of the foundation) is acceptable only if it:

1. **Preserves** every item in Section 13 and every finding/decision ID in Section 11, introducing no renumbering.
2. **Builds on the Stage 1 evidence log**; derives obligation classes from it and does not create a parallel obligation history; the log is preserved, and installation in any other environment follows the separately verified deployment process.
3. Defines each of the **eleven dimensions** in Section 5 separately, with its evidence source, window, unknown state and consumers, and **no blended score hides one**.
4. Uses **stored `grace_ends_at`** (policy-parametric), marks unassessable obligations **unknown**, and **never rewrites or assumes** history; the original default always remains visible after recovery.
5. Separates **personal defaults from provider/platform/administrative causes** (D-S3-18) with a recorded cause.
6. Treats **absence of negative evidence as unknown**, never as good (D-S3-05), with minimum-sample rules defined by the founder.
7. Specifies the **Financial Identity domains** (verified facts, observed history, calculated assessments, unknown), forbids re-counting, and does not present a behavioural score as proof of legal identity.
8. Keeps **identity verification separate from behavioural merit** and specifies correction history, keyed hashing and uniqueness (D-S3-07, D-S3-15).
9. Keeps **Group Health collective** and **Group Behaviour individual**, with no peer, position or creator contamination in behaviour; `computeGroupReputation` is preserved and reconnected rather than replaced.
10. Specifies **cash-flow source classification** for existing products only (payout ≠ income, refund ≠ inflow) and an owed/committed/available view; **no merchant functionality**.
11. Leaves **Capital Dwell Time** observer-only and states plainly that its definition is pending (D-S3-06).
12. Keeps referral and group-invitation intelligence **out of the design** (deferred until after launch) and leaves existing referral code, reward logic and database structures unchanged.
13. Defines **business-correctness tests** for every corrected formula (a miss lowers its dimension; a payout does not raise capacity or merit; one data point is unknown; a recovery adds evidence and leaves the default).
14. Shows for every connection whether it is **existing, proposed or absent**, and names the code that implements the existing ones.
15. Contains **no lending logic** and activates **no switch**, and is submitted for founder approval before any implementation or migration.

---

# Appendix — Scope of this pass and its limits

**Inspected in this pass (source only):** `groupCalendar.ts`, `groupCycles.ts` (missed detection), `groupReputation.ts`, `obligations.ts` (header), `crossAccountIntelligence.ts`, `predictions.ts` (header), `riskPolicy.ts` (header), `referrals.ts`, `routes/referrals.ts`, `routes/auth.ts` (referral calls, identity routes), `lib/signals.ts` (parameters/callers), `routes/groups.ts` (contribution amount check, signal call), migrations `20261030160000`–`20261031110000` (headers/definitions), `20260922_inferred_recurring_obligations.sql`, `20260829_referral_program.sql` (indexes), `supabase/config.toml`, `docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md` §3, §4, §14, `src/lib/linkConfig.ts`, `src/screens/ReferralScreen.tsx`, `VerifyIdentityScreen.tsx`, `website/index.html` (search), and both source documents.

**Not done:** no code or SQL was executed in this pass; synthetic results cited (V-SYN) come from the two source documents' earlier runs and are **not** live or production evidence. No database was started or contacted. The Stage 1 tests are cited as PRIOR. Hosted properties, real data distributions, the real VFD payload and the founder's Capital Dwell Time definition remain **UNKNOWN**. Referral and invitation questions are deferred and were not investigated further in this finalisation.

**Corrections to the two source documents** are recorded in Section 1 and Section 11.1 (F-20, F-45, P2-a) and in the short notices added to the top of each source document. **Finalisation changes** (referral/invitation deferral, Stage 1 wording, Group Reputation preservation, Action column, dependency order, recalculated totals) are listed in the Revision note at the top.

---

# 17. Implementation status addendum (2026-11-03) - reconciled with the Execution Roadmap
*This addendum records the implementation state of every matrix row after the Stage 3 roadmap execution (2026-11-02), the A-E completion (2026-11-03) and the focused follow-up. The original columns above are unchanged: baseline class and action are history; status here is current. Source of truth for detailed notes: `FINANCIAL_INTELLIGENCE_EXECUTION_ROADMAP.md` Sections 10 and 16, and `STAGE3_FOLLOWUP_2026-11-03.md`. **Verification level reached for every row: at most 2 (isolated tests with a fake database). No local database engine, Chiuba-dev or production verification has been done.** Rows: 141 original, none renumbered or removed, plus M-F15 added.*

| Row | Requirement | Baseline class (unchanged) | Baseline action (unchanged) | Current status bucket | Verification level |
|---|---|---|---|---|---|
| M-A01 | Transaction record with idempotent state machine | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-A02 | Transaction state **history** (pending→failed→retried) | **MISSING** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-A03 | Immutable, hash-chained ledger | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-A04 | Accounts, payment references, transaction attempts | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-A05 | Event record with provable integrity | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-A06 | Obligation row (current state per member per cycle) | **EXISTING BUT DEFECTIVE** *(as sole evidence)* | **Preserve (as current state)** | Preserved and verified | level 1-2 (source + isolated) |
| M-A07 | Append-only obligation history incl. miss, recovery linked to the miss | **EXISTING AND VERIFIED** (storage) | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-A08 | Consumption of M-A07 by intelligence | **MISSING** | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-A09 | Schedule, payout-recipient and promotion history | **EXISTING AND VERIFIED** (storage) | **Preserve; Connect** | Preserved and verified | level 1-2 (source + isolated) |
| M-A10 | Emergency Fund debts and repayments | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-A11 | Member counters (made, missed, streak) | **EXISTING BUT DEFECTIVE** | **Correct** | Partially complete | level 1-2 (source + isolated) |
| M-A12 | Derived timeliness classes (early, on time, late within grace, late after grace undetected, missed unrecovered, recovered, missed while payment in flight, unknown) | **MISSING** | **Build** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-A13 | Membership status history | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-A14 | Evidence-based rotation completion (verified vs attested turns) | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-A15 | Correction path for a contribution/payout | **MISSING** | **Build (design first)** | Still unknown or unverified | level 1-2 (source + isolated) |
| M-A16 | Counterparty/payer on inbound deposits | **MISSING** | **Verify (provider payload), then Build** | Blocked pending approval | level 1-2 where built; blocked |
| M-A17 | Evidence monitoring (divergence, capture failures, snapshot gaps) | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-A18 | Legacy obligations without a due date | **EXISTING BUT DEFECTIVE** (live label) / **EXISTING AND VERIFIED** (Stage 1 treats as unknown) | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-A19 | Fee, refund, reversal, reward transaction types kept distinct | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-B01 | Idempotent, saturation-aware signal emission | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-B02 | Signal rules for daily money | **EXISTING BUT DEFECTIVE** | **Correct** | Partially complete | level 1-2 (source + isolated) |
| M-B03 | **Missed contribution** signal | **MISSING** | **Build** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-B04 | **Late contribution** distinguished | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-B05 | **Recovered contribution** as additional evidence | **PARTIALLY IMPLEMENTED** (evidence yes, signal no) | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-B06 | Contribution **amount vs obligation** | **EXISTING BUT DEFECTIVE** (uninformative) / obligation size **MISSING** | **Correct; Build (obligation size)** | Partially complete | level 1-2 (source + isolated) |
| M-B07 | **Timeliness** | **DESIGNED BUT DORMANT** | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-B08 | Repayment behaviour | **MISSING** (as a signal) | **Build** | Partially complete | level 1-2 (source + isolated) |
| M-B09 | Conduct after receiving a payout | **DESIGNED BUT DORMANT** + **PARTIALLY IMPLEMENTED** | **Verify (definition); Build** | Partially complete | level 1-2 (source + isolated) |
| M-B10 | Reinvestment | **DESIGNED BUT DORMANT** | **Verify (definition)** | Partially complete | level 1-2 (source + isolated) |
| M-B11 | Financial discipline | **PARTIALLY IMPLEMENTED** | **Preserve; Verify** | Preserved and verified | level 1-2 (source + isolated) |
| M-B12 | Leadership effectiveness | **DESIGNED BUT DORMANT** | **Verify (definition); Build** | Partially complete | level 1-2 (source + isolated) |
| M-B13 | Participation beyond payments | **DESIGNED BUT DORMANT** | **Verify (what counts); Defer until a product surface exists** | Deferred by an existing decision | n/a (deferred) |
| M-B14 | Free-rider / churn / debt-interference enrichment | **EXISTING BUT DEFECTIVE** | **Correct** | Preserved and verified | level 1-2 (source + isolated) |
| M-B15 | Default metrics on signals | **EXISTING BUT DEFECTIVE** | **Correct** | Partially complete | level 1-2 (source + isolated) |
| M-B16 | Payout receipt neutral | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-B17 | Admin/KYC events kept out of behaviour | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-B18 | Unpopulated fields/parameters/rules inventory | **DESIGNED BUT DORMANT** | **Verify (keep or retire)** | Preserved and verified | level 1-2 (source + isolated) |
| M-C01 | 7/30/90-day and lifetime windows per context | **EXISTING AND VERIFIED** (structure) | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-C02 | Consistency/regularity | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-C03 | Streaks | **EXISTING BUT DEFECTIVE** (name vs meaning) | **Correct** | Still unknown or unverified | level 1-2 (source + isolated) |
| M-C04 | Recovery | **EXISTING BUT DEFECTIVE** | **Correct** | Still unknown or unverified | level 1-2 (source + isolated) |
| M-C05 | Behavioural change/trend | **PARTIALLY IMPLEMENTED** | **Correct** | Still unknown or unverified | level 1-2 (source + isolated) |
| M-C06 | Recency and decay | **EXISTING BUT DEFECTIVE** (three decays, row mutation) | **Correct** | Still unknown or unverified | level 1-2 (source + isolated) |
| M-C07 | Insufficient-evidence handling | **EXISTING BUT DEFECTIVE** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-C08 | Score reproducibility | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-C09 | Obligation-level reproducibility | **PARTIALLY IMPLEMENTED** (storage yes, derivation no) | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-C10 | Decision explainability | **DESIGNED BUT DORMANT** | **Preserve; Verify (release gate)** | Preserved and verified | level 1-2 (source + isolated) |
| M-D01 | Classify each credit: external deposit, peer transfer in, **group payout**, **refund**, reversal, reward, EF disbursement, suspense resolution | **PARTIALLY IMPLEMENTED** | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-D02 | Classify each debit: contribution, EF repayment, fee, bill, airtime/data, transfer out, withdrawal | **PARTIALLY IMPLEMENTED** | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-D03 | Genuine-inflow estimate | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-D04 | Small-sample safety | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-D05 | Balance patterns | **EXISTING BUT DEFECTIVE** | **Correct** | Preserved and verified | level 1-2 (source + isolated) |
| M-D06 | Outstanding obligations, committed amounts, available funds per person | **MISSING** | **Build** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-D07 | Complete ledger retrieval for capacity | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-D08 | Frozen accounts handled | **EXISTING BUT DEFECTIVE** | **Correct** | Still unknown or unverified | level 1-2 (source + isolated) |
| M-D09 | Fees and utility payments classified | **PARTIALLY IMPLEMENTED** | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-D10 | Dormant capacity outputs | **DESIGNED BUT DORMANT** | **Verify (use or retire)** | Preserved and verified | level 1-2 (source + isolated) |
| M-D11 | Seasonal/resilience | **DEFERRED** (needs real history; merchant-leaning) | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-E01 | Capital lots and deployments | **EXISTING AND VERIFIED** (mechanics) | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-E02 | FIFO as allocation | **EXISTING AND VERIFIED** (as convention) | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-E03 | Reversal awareness | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-E04 | Retention metrics | **EXISTING BUT DEFECTIVE** (unweighted, destination-mixed) | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-E05 | **Capital Dwell Time definition** | **UNKNOWN / NOT VERIFIED** | **Verify (founder definition)** | Preserved and verified | level 1-2 (source + isolated) |
| M-E06 | Provenance/ownership/earned-vs-borrowed | **MISSING** | **Defer (needs counterparty evidence)** | Deferred by an existing decision | n/a (deferred) |
| M-E07 | Consumers | **DESIGNED BUT DORMANT** | **Preserve (observer-only)** | Preserved and verified | level 1-2 (source + isolated) |
| M-E08 | Cursor ordering safety | **UNKNOWN / NOT VERIFIED** | **Verify** | Still unknown or unverified | level 1-2 (source + isolated) |
| M-E09 | Merchant/business capital analysis | **DEFERRED** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-F01 | Fulfilment rate (obligation-level) | **EXISTING BUT DEFECTIVE** (GBM) / **PARTIALLY IMPLEMENTED** (Reputation) | **Correct; Connect (preserve Reputation)** | Blocked pending approval | level 1-2 where built; blocked |
| M-F02 | Default rate | **PARTIALLY IMPLEMENTED** | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-F03 | On-time and late payment rates | **PARTIALLY IMPLEMENTED** | **Correct (preserve Reputation structure)** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-F04 | Partial payment | **DEFERRED** (by product design) | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-F05 | Recovered defaults | **PARTIALLY IMPLEMENTED** | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-F06 | Recovery rate and recovery time | **MISSING** | **Build** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-F07 | Consecutive defaults | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-F08 | Outstanding exposure | **PARTIALLY IMPLEMENTED** | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-F09 | Group completion and renewal | **EXISTING BUT DEFECTIVE** (`renewal_rate` = completed ÷ all joined) | **Correct** | Still unknown or unverified | level 1-2 (source + isolated) |
| M-F10 | Participation beyond payment | **DESIGNED BUT DORMANT** | **Verify (what counts)** | Partially complete | level 1-2 (source + isolated) |
| M-F11 | Leadership effectiveness | **EXISTING BUT DEFECTIVE** (roles ≠ effectiveness) | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-F12 | Historical windows | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-F13 | Individual vs group attribution | **EXISTING BUT DEFECTIVE** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-F14 | Missing evidence ≠ perfect | **EXISTING BUT DEFECTIVE** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-F15 | Post-payout obligation performance (**ADDED 2026-11-03; additional to the 141 original rows, none renumbered**) | **PARTIALLY IMPLEMENTED** (the boolean exists and is preserved; an obligation-level measure against the actual payout date was missing) | **Build** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-G01 | Collective contribution fulfilment | **EXISTING BUT DEFECTIVE** (counters never decrease) | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-G02 | Default and recovery patterns | **PARTIALLY IMPLEMENTED** | **Build** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-G03 | Group maturity | **EXISTING AND VERIFIED** (as defined) | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-G04 | Member composition | **EXISTING BUT DEFECTIVE** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-G05 | Retention and churn | **MISSING** | **Build** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-G06 | Outstanding exposure | **PARTIALLY IMPLEMENTED** | **Connect** | Partially complete | level 1-2 (source + isolated) |
| M-G07 | Removed-member attribution | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-G08 | Unknown/insufficient evidence | **EXISTING BUT DEFECTIVE** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-G09 | Health as a gate | **EXISTING AND VERIFIED** (as coded) | **Verify (founder decision)** | Blocked pending approval | level 1-2 where built; blocked |
| M-H01 | Inputs and weights (65/35) | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-H02 | Behaviour/capacity overlap | **EXISTING BUT DEFECTIVE** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-H03 | Confidence | **EXISTING AND VERIFIED** (as defined) | **Preserve; Build (quality dimension)** | Partially complete | level 1-2 (source + isolated) |
| M-H04 | Recovery treatment | **DESIGNED BUT DORMANT** (inert) | **Verify (decide whether to implement)** | Blocked pending approval | level 1-2 where built; blocked |
| M-H05 | Penalties | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-H06 | Age/maturity | **EXISTING AND VERIFIED** (executed) | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-H07 | Historical windows | **EXISTING AND VERIFIED** (as coded) / decision | **Verify (founder decision)** | Preserved and verified | level 1-2 (source + isolated) |
| M-H08 | Rate limits | **EXISTING BUT DEFECTIVE** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-H09 | Group-obligation evidence in Trust | **MISSING** | **Connect** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-H10 | Existing consumers | **EXISTING AND VERIFIED** | **Verify (after corrections)** | Preserved and verified | level 1-2 (source + isolated) |
| M-H11 | Explainability | **EXISTING AND VERIFIED** (score), **MISSING** (conduct language) | **Correct** | Partially complete | level 1-2 (source + isolated) |
| M-H12 | Dormant outputs | **DESIGNED BUT DORMANT** | **Preserve (keep dormant)** | Preserved and verified | level 1-2 (source + isolated) |
| M-I01 | BVN/NIN verification | **EXISTING AND VERIFIED** (flow) | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-I02 | Liveness | **PARTIALLY IMPLEMENTED** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-I03 | Verified identity fields kept as verified | **EXISTING BUT DEFECTIVE** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-I04 | Identity correction history | **MISSING** | **Build** | Blocked pending approval | level 1-2 where built; blocked |
| M-I05 | Hashing | **EXISTING BUT DEFECTIVE** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-I06 | Uniqueness | **MISSING** | **Build** | Blocked pending approval | level 1-2 where built; blocked |
| M-I07 | Duplicate-identity detection signals | **EXISTING AND VERIFIED** (built) / effectiveness **UNKNOWN** | **Preserve; Verify** | Preserved and verified | level 1-2 (source + isolated) |
| M-I08 | Device binding | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-I09 | Separation of identity from behavioural merit | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-I10 | Verification timestamps/provider | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-I11 | Provider payload / NIN-only answer | **UNKNOWN / NOT VERIFIED** | **Verify** | Blocked pending approval | level 1-2 where built; blocked |
| M-J01 | Verified facts block | **MISSING** | **Build** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-J02 | Observed patterns / calculated assessments / unknown as separate domains | **MISSING** | **Build** | Connected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-J03 | Score and weights | **EXISTING BUT DEFECTIVE** | **Correct** | Still unknown or unverified | level 1-2 (source + isolated) |
| M-J04 | Confidence | **EXISTING BUT DEFECTIVE** | **Correct** | Corrected and verified (isolated tests only) | level 1-2 (source + isolated) |
| M-J05 | Evidence references | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-J06 | Snapshots/history | **PARTIALLY IMPLEMENTED** | **Correct** | Partially complete | level 1-2 (source + isolated) |
| M-J07 | Versioning | **PARTIALLY IMPLEMENTED** | **Build** | Partially complete | level 1-2 (source + isolated) |
| M-J08 | Consumers | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-J09 | Not presenting a behavioural score as proof of legal identity | **EXISTING BUT DEFECTIVE** | **Correct** | Partially complete | level 1-2 (source + isolated) |
| M-K01 | Personal referral code and link | **DEFERRED** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-K02 | Attribution at sign-up | **DEFERRED** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-K03 | Client/landing path that delivers the code | **DEFERRED** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-K04 | Referral invitation by phone | **DEFERRED** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-K05 | Milestone tracking (phone, KYC, first activity, first contribution, first payout) | **DEFERRED** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-K06 | Retention, group participation/completion of referred members | **DEFERRED** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-K07 | Cohort quality (referred-member behaviour) | **DEFERRED** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-K08 | Self-referral protection | **DEFERRED** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-K09 | Duplicate attribution | **DEFERRED** | **Defer** | Deferred by an existing decision | n/a (deferred) |
| M-K10 | Reward mechanism | **DEFERRED** | **Defer (unchanged)** | Deferred by an existing decision | n/a (deferred) |
| M-L01 | Early payout | **EXISTING BUT DEFECTIVE** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-L02 | Group creation | **EXISTING AND VERIFIED** (as coded) | **Preserve; Verify** | Preserved and verified | level 1-2 (source + isolated) |
| M-L03 | Joining | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-L04 | Leadership transfer/succession | **PARTIALLY IMPLEMENTED** | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-L05 | Payout ranking (activation, succession) | **EXISTING BUT DEFECTIVE** (first criterion contaminated) | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-L06 | Promotion on default | **EXISTING BUT DEFECTIVE** (permanent counter) | **Correct** | Blocked pending approval | level 1-2 where built; blocked |
| M-L07 | Decision snapshots | **DESIGNED BUT DORMANT** | **Preserve; Verify (release gate)** | Preserved and verified | level 1-2 (source + isolated) |
| M-L08 | Financial Identity as a decision | **EXISTING AND VERIFIED** (protection) | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |
| M-L09 | Rotation completion | **EXISTING AND VERIFIED** | **Preserve** | Preserved and verified | level 1-2 (source + isolated) |

**Totals by bucket:** Preserved and verified: 43; Corrected and verified (isolated tests only): 17; Connected and verified (isolated tests only): 20; Implemented but not yet database-verified: 0; Partially complete: 15; Deferred by an existing decision: 16; Blocked pending approval: 22; Still unknown or unverified: 9.

**Finding and decision IDs (F-01...F-54, D-S3-01...19):** unchanged; their statuses are in Roadmap Sections 11-12. New this pass: no new finding or decision IDs were created; M-F15 is a requirement row added to Group Behaviour.

**Open founder decisions** (identical to Roadmap 16.7): Trust unknown-input option; cold-start NULL consequence; attribution operating rules; whether completed-cycle counts or the post-payout measure may ever influence decisions; class-D items (M-F10, M-F11, M-F13, M-G04, M-G08, M-G09, M-H02, M-H08); applying the two unapplied migrations to Chiuba-dev. Stage 1 blockers D-S1-01/02/08 remain OPEN.

---

# 18. Evidence-to-consumer integration status (2026-11-03)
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

# 19. Stage 3 closure reconciliation (2026-11-03)

*Source of the per-row data: the working roadmap traceability (Section 10), which carries every original and later note. **Original columns above and every ID are unchanged**; this section only adds the closure view. 142 rows (141 original + M-F15). Baseline dispositions are those of the matrix action column (Preserve / Correct / Connect / Build / Verify / Defer; a row may carry several).*

**Totals (142 rows):** CLOSED - evidence-backed 80; CLOSED for Stage 3 scope (remaining part awaits a founder decision) 10; DEFERRED - existing decision 16; DEFERRED - definition recorded, build awaits a product decision 5; DEFERRED - exact evidence needed 9; OPEN DECISION - frozen policy 15; ESCALATED (identity, class E) 5; BLOCKED - provider 2. Baseline dispositions (rows may count in several): Preserve 39; Defer 16; Correct 50; Connect 14; Build 19; Verify 20.

## 19.1 Per-row closure table

| Row | Requirement | Baseline disposition | Final outcome | Verification level reached | What remains / evidence note |
|---|---|---|---|---|---|
| M-A01 | Transaction record with idempotent state machine | Preserve | CLOSED - evidence-backed | 2 |  |
| M-A02 | Transaction state **history** (pending→failed→retried) | Defer | DEFERRED - existing decision | 2 |  |
| M-A03 | Immutable, hash-chained ledger | Preserve | CLOSED - evidence-backed | 2 |  |
| M-A04 | Accounts, payment references, transaction attempts | Preserve | CLOSED - evidence-backed | 2 |  |
| M-A05 | Event record with provable integrity | Correct | CLOSED - evidence-backed | 2 |  |
| M-A06 | Obligation row (current state per member per cycle) | Preserve | CLOSED - evidence-backed | 2 |  |
| M-A07 | Append-only obligation history incl. miss, recovery linked to the miss | Preserve | CLOSED - evidence-backed | 2 |  |
| M-A08 | Consumption of M-A07 by intelligence | Connect | CLOSED - evidence-backed | 2 (+3: local engine) |  |
| M-A09 | Schedule, payout-recipient and promotion history | Preserve + Connect | CLOSED - evidence-backed | 2 |  |
| M-A10 | Emergency Fund debts and repayments | Preserve | CLOSED - evidence-backed | 2 |  |
| M-A11 | Member counters (made, missed, streak) | Correct | CLOSED for Stage 3 scope - evidence/description delivered; remaining part is a policy or schema change awaiting a founder decision | 2 | Partially complete (read-only drift report; counters still read-then-write) |
| M-A12 | Derived timeliness classes (early, on time, late within grace, late af | Build | CLOSED - evidence-backed | 2 (+3: local engine) |  |
| M-A13 | Membership status history | Preserve | CLOSED - evidence-backed | 2 |  |
| M-A14 | Evidence-based rotation completion (verified vs attested turns) | Preserve | CLOSED - evidence-backed | 2 |  |
| M-A15 | Correction path for a contribution/payout | Build | DEFERRED - exact evidence needed (documented) | 2 | Not executed - design needed (touches money records); escalated |
| M-A16 | Counterparty/payer on inbound deposits | Build + Verify | BLOCKED - external provider answer (D-S1-08) | 2 | Blocked - provider payload (D-S1-08) |
| M-A17 | Evidence monitoring (divergence, capture failures, snapshot gaps) | Preserve | CLOSED - evidence-backed | 2 |  |
| M-A18 | Legacy obligations without a due date | Correct | CLOSED - evidence-backed | 2 (+3: local engine) |  |
| M-A19 | Fee, refund, reversal, reward transaction types kept distinct | Preserve | CLOSED - evidence-backed | 2 |  |
| M-B01 | Idempotent, saturation-aware signal emission | Preserve | CLOSED - evidence-backed | 2 |  |
| M-B02 | Signal rules for daily money | Correct | CLOSED for Stage 3 scope - evidence/description delivered; remaining part is a policy or schema change awaiting a founder decision | 2 (+3: local engine) | Partially complete - confirmed provider/admin reversals no longer scored; cause-unconfirmed transfer/deposit failures unchanged |
| M-B03 | **Missed contribution** signal | Build | CLOSED - evidence-backed | 2 |  |
| M-B04 | **Late contribution** distinguished | Correct | CLOSED - evidence-backed | 2 |  |
| M-B05 | **Recovered contribution** as additional evidence | Connect | CLOSED - evidence-backed | 2 |  |
| M-B06 | Contribution **amount vs obligation** | Correct + Build | CLOSED for Stage 3 scope - evidence/description delivered; remaining part is a policy or schema change awaiting a founder decision | 2 | Partially complete - obligation size/exposure in the dimension; signal unchanged |
| M-B07 | **Timeliness** | Connect | CLOSED - evidence-backed | 2 |  |
| M-B08 | Repayment behaviour | Build | DEFERRED - definition recorded, build awaits a product decision (D-S3-14) | 2 | Section 6 definition; no build |
| M-B09 | Conduct after receiving a payout | Build + Verify | DEFERRED - definition recorded, build awaits a product decision (D-S3-14) | 2 | Section 6 definition; no build |
| M-B10 | Reinvestment | Verify | DEFERRED - definition recorded, build awaits a product decision (D-S3-14) | 2 | Section 6 definition; no build |
| M-B11 | Financial discipline | Preserve + Verify | CLOSED - evidence-backed | 2 |  |
| M-B12 | Leadership effectiveness | Build + Verify | DEFERRED - definition recorded, build awaits a product decision (D-S3-14) | 2 | Section 6 definition; no build |
| M-B13 | Participation beyond payments | Verify + Defer | DEFERRED - existing decision | 2 | (no product surface) |
| M-B14 | Free-rider / churn / debt-interference enrichment | Correct | CLOSED - evidence-backed | 2 |  |
| M-B15 | Default metrics on signals | Correct | CLOSED for Stage 3 scope - evidence/description delivered; remaining part is a policy or schema change awaiting a founder decision | 2 | Partially complete - superseded by the obligation dimension; legacy default metric unchanged |
| M-B16 | Payout receipt neutral | Correct | CLOSED - evidence-backed | 2 |  |
| M-B17 | Admin/KYC events kept out of behaviour | Correct | CLOSED - evidence-backed | 2 |  |
| M-B18 | Unpopulated fields/parameters/rules inventory | Verify | CLOSED - evidence-backed | 2 |  |
| M-C01 | 7/30/90-day and lifetime windows per context | Preserve | CLOSED - evidence-backed | 2 |  |
| M-C02 | Consistency/regularity | Correct | CLOSED - evidence-backed | 2 |  |
| M-C03 | Streaks | Correct | DEFERRED - exact evidence needed (documented) | 2 | Not executed - documented; streak maths unchanged |
| M-C04 | Recovery | Correct | DEFERRED - exact evidence needed (documented) | 2 | Not executed in metrics; obligation-level recovery delivered in P2/P3 |
| M-C05 | Behavioural change/trend | Correct | DEFERRED - exact evidence needed (documented) | 2 | Not executed |
| M-C06 | Recency and decay | Correct | DEFERRED - exact evidence needed (documented) | 2 | Not executed - decay consolidation/row mutation deferred |
| M-C07 | Insufficient-evidence handling | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 (+4: history append-only on Chiuba-dev) | Complete for metrics, capacity and Identity confidence; Group Behaviour score is shadow (class D) |
| M-C08 | Score reproducibility | Preserve | CLOSED - evidence-backed | 2 |  |
| M-C09 | Obligation-level reproducibility | Connect | CLOSED - evidence-backed | 2 |  |
| M-C10 | Decision explainability | Preserve + Verify | CLOSED - evidence-backed | 2 |  |
| M-D01 | Classify each credit: external deposit, peer transfer in, **group payo | Connect | CLOSED - evidence-backed | 2 |  |
| M-D02 | Classify each debit: contribution, EF repayment, fee, bill, airtime/da | Connect | CLOSED - evidence-backed | 2 |  |
| M-D03 | Genuine-inflow estimate | Correct | CLOSED - evidence-backed | 2 |  |
| M-D04 | Small-sample safety | Correct | CLOSED - evidence-backed | 2 |  |
| M-D05 | Balance patterns | Correct | CLOSED - evidence-backed | 2 |  |
| M-D06 | Outstanding obligations, committed amounts, available funds per person | Build | CLOSED - evidence-backed | 2 |  |
| M-D07 | Complete ledger retrieval for capacity | Correct | CLOSED - evidence-backed | 2 |  |
| M-D08 | Frozen accounts handled | Correct | DEFERRED - exact evidence needed (documented) | 2 | Not executed - account-status vocabulary not verified |
| M-D09 | Fees and utility payments classified | Connect | CLOSED - evidence-backed | 2 |  |
| M-D10 | Dormant capacity outputs | Verify | CLOSED - evidence-backed | 2 |  |
| M-D11 | Seasonal/resilience | Defer | DEFERRED - existing decision | 2 |  |
| M-E01 | Capital lots and deployments | Preserve | CLOSED - evidence-backed | 2 |  |
| M-E02 | FIFO as allocation | Preserve | CLOSED - evidence-backed | 2 |  |
| M-E03 | Reversal awareness | Correct | CLOSED - evidence-backed | 2 |  |
| M-E04 | Retention metrics | Correct | CLOSED - evidence-backed | 2 |  |
| M-E05 | **Capital Dwell Time definition** | Verify | CLOSED - evidence-backed | 2 |  |
| M-E06 | Provenance/ownership/earned-vs-borrowed | Defer | DEFERRED - existing decision | 2 | (needs counterparty evidence) |
| M-E07 | Consumers | Preserve | CLOSED - evidence-backed | 2 |  |
| M-E08 | Cursor ordering safety | Verify | DEFERRED - exact evidence needed (documented) | 2 | Not executed - needs a database concurrency test |
| M-E09 | Merchant/business capital analysis | Defer | DEFERRED - existing decision | 2 |  |
| M-F01 | Fulfilment rate (obligation-level) | Preserve + Correct + Connect | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 (+3: local engine) | Partially complete - Reputation reconnected additively; Group Behaviour lifetime score unchanged (class D) |
| M-F02 | Default rate | Connect | CLOSED - evidence-backed | 2 (+3: local engine) |  |
| M-F03 | On-time and late payment rates | Preserve + Correct | CLOSED - evidence-backed | 2 (+3: local engine) |  |
| M-F04 | Partial payment | Defer | DEFERRED - existing decision | 2 |  |
| M-F05 | Recovered defaults | Connect | CLOSED - evidence-backed | 2 (+3: local engine) |  |
| M-F06 | Recovery rate and recovery time | Build | CLOSED - evidence-backed | 2 (+3: local engine) |  |
| M-F07 | Consecutive defaults | Preserve | CLOSED - evidence-backed | 2 (+3: local engine) |  |
| M-F08 | Outstanding exposure | Connect | CLOSED - evidence-backed | 2 |  |
| M-F09 | Group completion and renewal | Correct | DEFERRED - exact evidence needed (documented) | 2 | Not executed - rename would break the API; additive aliases added |
| M-F10 | Participation beyond payment | Verify | DEFERRED - definition recorded, build awaits a product decision (D-S3-14) | 2 | Section 6 definition; no build |
| M-F11 | Leadership effectiveness | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Not executed - class D |
| M-F12 | Historical windows | Correct | CLOSED - evidence-backed | 2 (+3: local engine) |  |
| M-F13 | Individual vs group attribution | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Not executed - class D (pending approval) |
| M-F14 | Missing evidence ≠ perfect | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Shadow - the dimension reports unknown; the legacy score is unchanged (class D) |
| M-F15 | Post-payout obligation performance (added 2026-11-03; additional to th | Build | CLOSED - evidence-backed | 2 (+3: local engine) |  |
| M-G01 | Collective contribution fulfilment | Correct | CLOSED - evidence-backed | 2 |  |
| M-G02 | Default and recovery patterns | Build | CLOSED - evidence-backed | 2 |  |
| M-G03 | Group maturity | Preserve | CLOSED - evidence-backed | 2 |  |
| M-G04 | Member composition | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Partially complete - unknownCount reported; score unchanged (class D) |
| M-G05 | Retention and churn | Build | CLOSED - evidence-backed | 2 |  |
| M-G06 | Outstanding exposure | Connect | CLOSED for Stage 3 scope - evidence/description delivered; remaining part is a policy or schema change awaiting a founder decision | 2 | Partially complete - exposure view; Health penalty unchanged |
| M-G07 | Removed-member attribution | Correct | CLOSED - evidence-backed | 2 |  |
| M-G08 | Unknown/insufficient evidence | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Partially complete - unknownCount; neutral defaults unchanged (class D) |
| M-G09 | Health as a gate | Verify | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Verify - founder decision; gate unchanged |
| M-H01 | Inputs and weights (65/35) | Preserve | CLOSED - evidence-backed | 2 |  |
| M-H02 | Behaviour/capacity overlap | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Not executed - class D |
| M-H03 | Confidence | Preserve + Build | CLOSED for Stage 3 scope - evidence/description delivered; remaining part is a policy or schema change awaiting a founder decision | 2 | Partially complete - sufficiency recorded in the snapshot; confidence formula unchanged |
| M-H04 | Recovery treatment | Verify | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Verified inert; decision pending |
| M-H05 | Penalties | Preserve | CLOSED - evidence-backed | 2 (+4: history append-only on Chiuba-dev) |  |
| M-H06 | Age/maturity | Preserve | CLOSED - evidence-backed | 2 |  |
| M-H07 | Historical windows | Verify | CLOSED - evidence-backed | 2 (+4: history append-only on Chiuba-dev) |  |
| M-H08 | Rate limits | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Not executed - class D; documented and characterised |
| M-H09 | Group-obligation evidence in Trust | Connect | CLOSED - evidence-backed | 2 |  |
| M-H10 | Existing consumers | Correct + Verify | CLOSED - evidence-backed | 2 |  |
| M-H11 | Explainability | Correct | CLOSED for Stage 3 scope - evidence/description delivered; remaining part is a policy or schema change awaiting a founder decision | 2 | Partially complete - evidence block added to the snapshot |
| M-H12 | Dormant outputs | Preserve | CLOSED - evidence-backed | 2 |  |
| M-I01 | BVN/NIN verification | Preserve | CLOSED - evidence-backed | 2 |  |
| M-I02 | Liveness | Correct | ESCALATED - identity/KYC schema or customer-facing change (class E); needs a founder decision | 2 | Escalated - needs a schema change (class E) |
| M-I03 | Verified identity fields kept as verified | Correct | ESCALATED - identity/KYC schema or customer-facing change (class E); needs a founder decision | 2 | Escalated - customer-facing (class E); record labels edited fields as user-provided |
| M-I04 | Identity correction history | Build | ESCALATED - identity/KYC schema or customer-facing change (class E); needs a founder decision | 2 | Escalated (class E) |
| M-I05 | Hashing | Correct | ESCALATED - identity/KYC schema or customer-facing change (class E); needs a founder decision | 2 | Escalated - key management (class E) |
| M-I06 | Uniqueness | Build | ESCALATED - identity/KYC schema or customer-facing change (class E); needs a founder decision | 2 | Escalated - affects onboarding (class E) |
| M-I07 | Duplicate-identity detection signals | Preserve + Verify | CLOSED - evidence-backed | 2 |  |
| M-I08 | Device binding | Preserve | CLOSED - evidence-backed | 2 |  |
| M-I09 | Separation of identity from behavioural merit | Correct | CLOSED - evidence-backed | 2 |  |
| M-I10 | Verification timestamps/provider | Preserve | CLOSED - evidence-backed | 2 |  |
| M-I11 | Provider payload / NIN-only answer | Verify | BLOCKED - external provider answer (D-S1-08) | 2 | Blocked - VFD |
| M-J01 | Verified facts block | Build | CLOSED - evidence-backed | 2 |  |
| M-J02 | Observed patterns / calculated assessments / unknown as separate domai | Build | CLOSED - evidence-backed | 2 |  |
| M-J03 | Score and weights | Correct | DEFERRED - exact evidence needed (documented) | 2 | Not executed - composite weights unchanged; labelled legacy in the record |
| M-J04 | Confidence | Correct | CLOSED - evidence-backed | 2 |  |
| M-J05 | Evidence references | Preserve | CLOSED - evidence-backed | 2 |  |
| M-J06 | Snapshots/history | Correct | CLOSED for Stage 3 scope - evidence/description delivered; remaining part is a policy or schema change awaiting a founder decision | 2 (+4: history append-only on Chiuba-dev) | Partially complete - record carries dates/versions; stored history unchanged |
| M-J07 | Versioning | Build | CLOSED for Stage 3 scope - evidence/description delivered; remaining part is a policy or schema change awaiting a founder decision | 2 (+4: history append-only on Chiuba-dev) | Partially complete - record version and per-assessment versions |
| M-J08 | Consumers | Preserve | CLOSED - evidence-backed | 2 |  |
| M-J09 | Not presenting a behavioural score as proof of legal identity | Correct | CLOSED for Stage 3 scope - evidence/description delivered; remaining part is a policy or schema change awaiting a founder decision | 2 | Partially complete - legacy composite labelled; stored class names unchanged |
| M-K01 | Personal referral code and link | Defer | DEFERRED - existing decision | 2 |  |
| M-K02 | Attribution at sign-up | Defer | DEFERRED - existing decision | 2 |  |
| M-K03 | Client/landing path that delivers the code | Defer | DEFERRED - existing decision | 2 |  |
| M-K04 | Referral invitation by phone | Defer | DEFERRED - existing decision | 2 |  |
| M-K05 | Milestone tracking (phone, KYC, first activity, first contribution, fi | Defer | DEFERRED - existing decision | 2 |  |
| M-K06 | Retention, group participation/completion of referred members | Defer | DEFERRED - existing decision | 2 |  |
| M-K07 | Cohort quality (referred-member behaviour) | Defer | DEFERRED - existing decision | 2 |  |
| M-K08 | Self-referral protection | Defer | DEFERRED - existing decision | 2 |  |
| M-K09 | Duplicate attribution | Defer | DEFERRED - existing decision | 2 |  |
| M-K10 | Reward mechanism | Defer | DEFERRED - existing decision | 2 | (unchanged) |
| M-L01 | Early payout | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Verified unchanged; correction pending approval (class D) |
| M-L02 | Group creation | Preserve + Verify | CLOSED - evidence-backed | 2 |  |
| M-L03 | Joining | Preserve | CLOSED - evidence-backed | 2 |  |
| M-L04 | Leadership transfer/succession | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Verified unchanged; correction pending approval (class D) |
| M-L05 | Payout ranking (activation, succession) | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Verified unchanged; correction pending approval (class D) |
| M-L06 | Promotion on default | Correct | OPEN DECISION - frozen policy (class D); behaviour unchanged and pinned by tests | 2 | Verified unchanged; correction pending approval (class D) |
| M-L07 | Decision snapshots | Preserve + Verify | CLOSED - evidence-backed | 2 |  |
| M-L08 | Financial Identity as a decision | Preserve | CLOSED - evidence-backed | 2 |  |
| M-L09 | Rotation completion | Preserve | CLOSED - evidence-backed | 2 |  |

## 19.2 Specific verification (each item with its evidence)

| # | Requirement | Result | Evidence (level) |
|---|---|---|---|
| 1 | Unknown or insufficient evidence never becomes favourable evidence | **True for every Stage 3 output; two LEGACY formula paths are documented exceptions, unchanged by founder decision (FD-03/FD-05)** | Stage 3 outputs: `unknown-not-zero`, `fd-decisions`, `failure-attribution`, comparison and post-payout tests report null/unknown and never "safe" (2, 3). Legacy exceptions, flagged `reads_as_favourable` and tracked: a missing or insufficient `failure_ratio` reads as a perfect recovery input in Trust; unknown cross-group consistency reads as 1.0 (cold-start Group Behaviour score 0.2, I-10). |
| 2 | Failure attribution separates member from provider, platform and administrative causes | Yes | `failure-attribution` (31), 72/72 engine checks, 19 real-engine module tests (2, 3) |
| 3 | Three-day grace decision intact | Yes | `decision-consumers`, `stage3-closure`: GRACE_PERIOD_DAYS = 3, removal after 2 (2) |
| 4 | Recovery adds evidence, never erases the miss or duplicates an obligation | Yes | `financial-integrity`; engine: a second recovery of the same miss is refused by the unique index (2, 3) |
| 5 | Each obligation counted once; legacy 7-vs-6 defect tracked | Yes; defect **tracked, open** (I-12) | `financial-integrity` and the real-engine regression: 6 obligations, counters imply 7 attempts (2, 3). Not fixed: it belongs to the FD-01 consumer migration |
| 6 | Payout receipts not income or proof of merit | Yes | `classifyFlow` tests (payout and EF disbursement excluded from genuine inflow); payout receipt signal made neutral (P3); D-S2-08a direction met (2) |
| 7 | Contributions and EF repayments not spending | Yes | `classifyFlow` tests (2) |
| 8 | Post-payout measures actual fulfilment after the ledger-backed time | Yes | `post-payout-performance` (23), `integration-dataflow`, real-engine regression (2, 3) |
| 9 | Completed-cycle counts need valid completion evidence; verified vs attested | Yes | `completed-cycles` (14) and the admin views (2). **Not verified on a database engine** |
| 10 | Financial Capacity distinct from Capital Intelligence / Dwell Time | Yes | `stage3-closure`, `fd-decisions`: capacity.ts reads no capital data; no decision module touches dwell or retention (2) |
| 11 | Trust, Group Behaviour, Group Health do not treat missing evidence as good/bad without an approved rule | **Unchanged legacy behaviour, recorded**: the formulas still read missing as 0 (and the two favourable paths in #1). No approved rule exists yet; the three-state record is stored beside them. | `unknown-not-zero`, `fd-decisions`, `legacy-conflicts` (2); founder decisions FD-03/FD-05 open |
| 12 | Financial Identity explainable, four domains | Yes | `financial-identity-record` (8) (2) |
| 13 | Outputs carry evidence, observation period, confidence and calculation version | Yes | evidence + as-of time + confidence in each; versions in `lib/intelligenceVersions.ts`, returned by both admin views (`stage3-closure`) (2) |
| 14 | No unintended lending, eligibility, ranking or payout consumer | Yes | `decision-consumers` (23), `legacy-conflicts`, `history-immutability-callers` (2) |
| 15 | History cannot be rewritten (F-DB-1) | Yes, on Chiuba-dev | migration 20261103110000 applied; 90/90 checks; recorded once (4) |

## 19.3 Stage 3 completion gate

| Gate condition | Status | Evidence |
|---|---|---|
| 1. Matrix reconciled; every row has an evidence-backed status and disposition | **Met** | 142 rows, none renumbered; table 19.1; every row carries a disposition, outcome, verification level and a remaining-work note |
| 2. Critical gaps closed or documented deferrals | **Met, with carried conditions** | No critical gap is represented as closed that is not. Deferrals are each tied to a named founder decision, the founder's own scoping (exemption/attribution migrations excluded from today's authorisation), or an existing deferral (referral, merchant, lending) |
| 3. F-DB-1 applied and verified on Chiuba-dev | **Met** | recorded once; 14 always-enabled triggers; mutation privileges revoked; 90/90; rows 3427/12/1613/3830/2817/6/118 unchanged |
| 4. Regression suites pass | **Met** | see the closure report (final batch) |
| 5. No unresolved critical integrity/attribution defect represented as complete | **Met** | I-12 (legacy 7-vs-6), I-04 (legacy consumers) and F-DB-3 are open and labelled as open; none is counted as closed |
| 6. Documentation matches the implementation | **Met** | architecture notes, dataflow, roadmap, matrix and register updated in this pass |
| 7. Founder decisions still required are listed | **Met** | section 19.4 |

**Finding: Stage 3 passes its completion gate.** It is complete as the Financial Intelligence *evidence, description and integration* stage. It is **not** a statement that the legacy decision rules are corrected: those switches are deliberately left to founder-approved, staged steps (19.4).

### Conditions carried into Stage 4 (not blockers to starting the Decision Snapshot design; they affect what a snapshot can claim)
1. The failure-attributions and exemptions migrations are applied only on a **local disposable engine** (level 3). On Chiuba-dev the maker-checker capability and the exemption overlay are dormant until separately authorised.
2. Legacy removal, promotion, early-payout and ranking consumers still read the counters; a snapshot must record the counter values actually used (D-S2-08c).
3. Stage 3 outputs are computed on read; they are not persisted. Their persistence is the Stage 4 task.
4. Completed-cycle counts and the new admin routes were not run on a database engine / over HTTP with real roles.

## 19.4 Founder decisions still required (none made on the founder's behalf)

| ID | Decision |
|---|---|
| FD-01 (staged) | Switch each legacy consumer (removal guard, promotion, early payout, ranking, Group Behaviour) from counters to evidence only after the comparison shows safe equivalence on Chiuba-dev data; includes I-12 (7-vs-6 denominators) |
| FD-03 | Adopt the unknown band in real ranking (changes payout order); I-10 cross-group consistency default |
| FD-04 | Cut-over and retirement of the legacy identity composite |
| FD-05 | Trust treatment of insufficient/unknown inputs (formula decision) and the cold-start consequence |
| FD-06 | The exact evidence keys; independent dispute reviewer routing; member notification (needs a canonical event); compliance review items (notice, reasons, retention, dispute promises) |
| F-DB-3 | Whether and how a negative signal from a later-overturned member finding is withdrawn or compensated |
| D-S2-08b | Does one missed contribution permanently block early-payout eligibility (options A-D) |
| D-S3-class D items | M-F10 participation, M-F11/B12 leadership effectiveness, M-F13 attribution use, M-G04/G08 unknown members in Health, M-G09 Health as a gate, M-H02 overlap, M-H04 recovery treatment, M-H08 rate limits, M-L01/L04/L05/L06 |
| Class E (identity) | M-I02 liveness, M-I03 verified fields, M-I04 correction history, M-I05 hashing/key management, M-I06 uniqueness — each needs a schema or customer-facing decision |
| Provider | M-A16, M-I11: VFD answers (D-S1-08) |
| Access | Applying the exemptions and failure-attributions migrations to Chiuba-dev (separate authorisation) |
| Stage 1 blockers | D-S1-01, D-S1-02, D-S1-08 remain OPEN and untouched |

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

**Stage 3B Part 2 update (2026-11-04) — operational closure, partial.** Full report: `STAGE3_FOLLOWUP_2026-11-03.md` **Part VI**. **No matrix row's disposition was changed and all 142 IDs are preserved** (totals in 19.1 unchanged), because the work below is default-off, not verified on live data, or incomplete.

| Finding / row | Update | Status |
|---|---|---|
| Attribution + exemption tables (M-B02, M-F05 and the Stage 4 condition 1 above) | both migrations **applied to Chiuba-dev only** (`pjvspgmciblnmmulkena`), history recorded, catalog and behaviour verified (self-confirm blocked, immutable, no anon access, counts unchanged) | **Applied and verified on Chiuba-dev**; condition 1 above is now met for Chiuba-dev; production untouched |
| I-13 permissions (M-B02) | `confirm_failure_attribution` granted to `risk_officer` only; record and resolve keys granted to nobody; wildcard roles cannot satisfy the keys | **Live on Chiuba-dev**; role designation for record/resolve is a founder decision |
| FD-01 / R3 resolver (M-A11, M-F01) | wired through one gateway `obligationAssessment.ts` into early payout and promotion; **six separate switches, all OFF**; four consumers (removal, ranking, Behaviour, Health) not yet wired | **Built, tested, mutation-checked; nothing switched on** |
| I-14 (M-L-series signals) | the four administrative signals are withheld at `emitSignal`; history preserved; reads exclude old rows by rule id | **Implemented (founder decision D7); isolated-verified** |
| D3 early payout (D-S2-08b) | evidence-based rule behind its switch: a recovered/exempt miss does not block; unknown blocks; no new number | **Implemented behind switch; activation needs approval** |
| F-DB-3, D4 comparison, D5/D6 tests, D8 recorder, D9 remainder, D10 reports, Class D/E | not completed (see Part VI sections 1 and 8) | Open |

---

**Stage 3B Part 3 update (2026-11-04, execution programme).** Detail: `STAGE3_FOLLOWUP_2026-11-03.md` **Part VII**; reports: `STAGE3B_D10_IMPACT_REPORT_2026-11-04.md`. **All 142 IDs preserved; no disposition changed; closure totals unchanged (80 / 10 / 16 / 5 / 9 / 15 / 5 / 2 = 142).**

| Row / finding | Update | Status |
|---|---|---|
| M-L01, M-L05, M-L06 (class D) | all six consumers (early payout, promotion, removal, ranking, Group Behaviour, Group Health) now connected to the shared resolver through batch loading; every switch OFF | **Built; activation needs individual approval** and the baseline-only decision |
| M-A11, M-F01, I-16 | D10 report on Chiuba-dev: 10,879 of 10,881 events baseline; 0 dated misses; equivalence cannot be shown; fixture groups show 50 removals / 511 promotions that would turn adverse on undated evidence | **Limitation reported, not closed** |
| M-B02, F-DB-3 | correction/withdrawal table prepared; proven on a real local engine incl. concurrency and rollback; **not applied to Chiuba-dev (awaiting approval)** | **Prepared** |
| M-J09 / FD-04 | dual-run comparator built and shown in the operator view; legacy composite never authoritative; not persisted | **Built (computed on read)** |
| I-13 | `record_failure_cause` now explicit too (wildcard no longer records); confirm held by `risk_officer` only (9 holders); resolve and correct held by nobody | **Hardened** |
| M-G04, M-G08, M-H02, M-H04, M-H08 (D5/D6) | five representative Trust cases pinned; unknown inputs separate; formula unchanged | **Cases tested; policy open (FD-05)** |

---

**Stage 3B Part 4 update (2026-11-04, Part VII follow-through).** Detail: `STAGE3_FOLLOWUP_2026-11-03.md` **Part VIII**. **All 142 IDs preserved; no disposition changed; closure totals unchanged (80 / 10 / 16 / 5 / 9 / 15 / 5 / 2 = 142).**

| Row / finding | Update | Status |
|---|---|---|
| M-B02, F-DB-3 | `20261104100000_failure_attribution_corrections.sql` **applied to Chiuba-dev** (rehearsed locally and on the hosted engine in a rolled-back transaction; history, catalog, triggers, counts verified); correction route `POST /admin/failure-attributions/:id/correct`; metrics exclude an overturned finding's signal without deleting anything; independent-review rule (recorder/confirmer cannot overturn); HTTP and concurrency verified on a real local engine | **Built and verified; migration live on Chiuba-dev** |
| New finding | concurrent conflict resolution has no database guard (3 parallel sessions all accepted) | **Open - needs a fourth migration decision** |
| M-L01, M-L05, M-L06 (class D) | baseline-only or uncertain evidence cannot justify a NEW adverse decision (removal, ranking penalties, promotion, early-payout restriction): Unknown, legacy stands; all six switches still OFF | **Built; still OPEN (activation)** |
| M-A11, M-F01, I-16 | D10 re-run: 50 removals / 511 promotions no longer turn adverse; no dated evidence exists on Chiuba-dev | **Limitation reported** |
| M-G04, M-G08, M-H02, M-H04, M-H08 | Trust three-state comparison on 8 representative users; five bands withheld, none changed; missing capacity scores identically to measured zero; decisions T1-T5 listed | **Comparison done; policy open (FD-05)** |
| M-J09 / FD-04 | dual-run persistence migration `20261104110000_financial_identity_dual_runs.sql` prepared, rehearsed locally, **not applied**, no writer wired | **Prepared; awaiting approval** |
| I-13 | no existing role fits record, resolve or correct; confirm held by `risk_officer` (9 active holders are all `ZZ_TEST` accounts) | **Gap reported; no grant made** |

---

**Stage 3B Part 5 update (2026-11-04, final closure execution).** Detail: `STAGE3_FOLLOWUP_2026-11-03.md` **Part IX**. **All 142 IDs preserved; no disposition changed; closure totals unchanged (80 / 10 / 16 / 5 / 9 / 15 / 5 / 2 = 142).** Reason: every new capability is switched OFF, awaiting migration approval, or not verifiable on real dated data.

| Row / finding | Update | Status |
|---|---|---|
| M-B02 / I-13 (attribution authority) | confirm key removed from the nine `ZZ_TEST` `risk_officer` holders (accounts not deactivated); record, resolve and correct keys unassigned (no suitable role); wildcard roles cannot act (HTTP-verified) | **Fail-closed state on Chiuba-dev; roles to be designated** |
| New finding (Part VIII) closed in code | concurrent conflict resolution: database compare-and-set, one winner per state, explicit 409 for losers, audit of lost attempts; 6 truly parallel sessions -> exactly one | **Verified on a real engine; `20261104120000` awaiting approval to apply** |
| M-G04 / M-G08 / M-H02 / M-H04 / M-H08 (Trust) | T1-T5 decided and **implemented** for the Trust-band decision consumers (group creation, early payout, Paid Early Access, three ranking sites, peer-trust input) behind `TRUST_THREE_STATE_ENFORCEMENT` (OFF); the scoring changes these rows describe (overlap, rate limits, composition, recovery) are not part of T1-T5 and stay class D | **Implemented, OFF; class D scoring items open** |
| M-J09 / FD-04 (dual-run persistence) | migration `20261104110000` reviewed: SQL sound; code corrected (values stored once); **not recommended for approval until the retention/erasure decision (D-S2-06)** | **Reviewed; not applied** |
| M-B02 / F-DB-3 (corrections) | integrity verified (append-only, independent authority, no positive signal, overturned findings excluded from metrics); risk-flag and account-freeze findings now linked to their signals | **Done**; member notification **blocked** (frozen registry + FD-06 compliance content) |
| M-L01 / M-L05 / M-L06 (activation) | evidence-gated automatic activation built: per-consumer readiness, dated-evidence floor (existing floor only), attribution roles assigned, no unexplained counter drift, integrity; append-only activation log with compare-and-set; no timer, no count threshold; master switch OFF; migration `20261104130000` awaiting approval | **Mechanism verified; nothing can activate on current data (0 dated obligations, no role holders)** |
| M-A11 / M-F01 / I-16 | unchanged limitation; activation cannot qualify on baseline-only evidence | **Open** |
| Batch loader (Layer: performance) | PostgreSQL benchmark: 200-member group 58 -> 17 queries (exemptions looked up only for missed obligations), classification 1.9 s -> 0.11 s (shared date formatter, identical output) | **Measured and optimised** |
| M-I02-M-I06 (class E), M-A16, M-I11, Stage 1 blockers D-S1-01 / D-S1-02 / D-S1-08, VFD questions | untouched | **Open / blocked** |

---

**Stage 3B Part 6 update (2026-11-04, the eight remaining actions).** Detail: `STAGE3_FOLLOWUP_2026-11-03.md` **Part X**. **All 142 IDs preserved; no disposition changed; closure totals unchanged (80 / 10 / 16 / 5 / 9 / 15 / 5 / 2 = 142).**

| Row / finding | Update | Status |
|---|---|---|
| M-B02 (attribution authority) and the concurrent-resolution finding | `20261104120000` (compare-and-set) **applied to Chiuba-dev**, verified; one winner per conflict state, explicit 409, audit kept | **Closed on Chiuba-dev** |
| M-L01 / M-L05 / M-L06 (activation) | `20261104130000` (activation log) **applied to Chiuba-dev** (empty; mechanism OFF); per-consumer conditions documented; journey proof; no consumer can qualify on current data | **Mechanism live and inert; rows stay open** |
| M-G04 / M-G08 / M-H02 / M-H04 / M-H08 (Trust) | T1-T5 implemented for every Trust-band decision consumer **and the decision-snapshot paths**; switch OFF; historical snapshots unaffected; scoring changes these rows describe stay class D | **Implemented, OFF; class D scoring open** |
| M-J09 / FD-04 (dual-run persistence) | retention options A-F and the exact decision prepared; same question as D-S2-06 | **Awaiting founder/counsel decision; migration NOT applied** |
| M-B02 / F-DB-3 (correction notification) | registry patch (GS-51, 149 -> 150), emitter and draft wording prepared and validated; frozen files untouched | **Prepared; needs founder approval of the registry change and compliance review** |
| I-13 (roles) | verified live: no role holds any attribution key; wildcard cannot act; record / resolve / correct unassigned | **Fail-closed; appointments needed** |
| M-A11 / M-F01 / I-16 | still no dated evidence on Chiuba-dev; the evidence needed per consumer is stated | **Open (needs real customers)** |
| M-I02-M-I06 (class E), M-A16, M-I11, D-S1-01, D-S1-02, D-S1-08, VFD questions | untouched | **Open / blocked** |

---

**Stage 3B Part 7 update (2026-11-05, the six closure areas).** Detail: `STAGE3_FOLLOWUP_2026-11-03.md` **Part XI**. **All 142 IDs preserved; no disposition changed; closure totals unchanged (80 / 10 / 16 / 5 / 9 / 15 / 5 / 2 = 142).** No shared-environment write was made this pass.

| Row / finding | Update | Status |
|---|---|---|
| I-13 / M-B02 (roles, test accounts) | live census: 59 active admin accounts, 57 recognisably test; no role holds any attribution key; dependency analysis of the nine `ZZ_TEST` accounts (none depended on; the scripts depend on the ROLE's powers); leftover accumulation fixed at its source in the two scripts that created the nine; least-privilege deactivation PLAN prepared, not executed | **Verified; plan awaiting authorisation; appointments needed** |
| M-J09 / FD-04 (dual-run retention) | personal-data field inventory, reader/exposure map, append-only implications, options A-G with consequences and the seven exact decisions for counsel; same question as D-S2-06 | **Design prepared; migration NOT applied** |
| M-B02 / F-DB-3 (GS-51 notification) | behaviour tested by compiling the proposal (off by default, no duplicate per correction, failure cannot reverse a correction, four-field payload); two wording sets prepared for compliance (fault-naming set and a no-cause alternative) | **Ready for compliance review; registry NOT updated** |
| M-G04 / M-G08 / M-H02 / M-H04 / M-H08 (Trust) | T1-T5 verified; no audit-only score reaches a decision consumer; **readiness finding: all 3,033 Chiuba-dev Trust rows lack recorded input states (newest 2026-10-09), so enabling now would withhold every band**; readiness gate scripted | **Switch OFF; recompute-then-check gate documented** |
| M-L01 / M-L05 / M-L06 (activation) | evidence floor now counts only RELIABLE dated obligations; operator readiness routes added (counts only; GET read-only, POST gated and audited); transitions logged, evaluations without a transition are not (needs a separate approved schema change) | **Mechanism complete and verified; nothing can activate on current data** |
| Class D/E, M-A16, M-I11, D-S1-01, D-S1-02, D-S1-08, hosted backup/PITR, VFD | untouched; no evidence supplied | **Open / blocked** |

---

**Stage 3B delegated-window update (2026-11-05, seventh pass).** Detail: `STAGE3_FOLLOWUP_2026-11-03.md` **Parts XII and XIII**. **All 142 IDs preserved; no disposition changed; closure totals unchanged (80 / 10 / 16 / 5 / 9 / 15 / 5 / 2 = 142).**

| Row / finding | Update | Status |
|---|---|---|
| I-13 / M-B02 (test accounts, wildcard roles) | the earlier census missed 3 role-less test accounts (inner join); true count 59 active = 57 test + 2 real-looking. **54 role-holding test accounts deactivated on Chiuba-dev (reversible, backed up, roles untouched, history intact)**; 3 role-less accounts remain active (write refused by the permission layer, not retried); six verification scripts still leave admins behind in local databases (all eight are guard-protected and cannot run on Chiuba-dev, so no recurrence there) | **Largely closed on Chiuba-dev; 3 role-less accounts open; 6 scripts are local-only hygiene** |
| M-H05 / F-11 / FD-05 (Trust: insufficient evidence must not establish a favourable capability) | **fixed in `trust.ts`**: when any Trust input is not measured, early payout, emergency access and the emergency loan limit are stored as not granted; score, weights, confidence factors and band lines unchanged; 7 tests + mutation check | **Fixed (code); recomputation: see Part XII** |
| M-H08 (rate limits) | analysed on 3,033 rows: the single-drop limit (0.08) is applied before the account-age ceiling by design; for engine-produced scores a drop larger than 0.08 cannot happen (the ceiling only rises with age); all 103 larger drops are seeded fixture rows above any ceiling the engine could produce | **Verified as designed (class D unchanged)** |
| M-J / Decision Snapshot (explainability) | every ranking and eligibility snapshot now records which intelligence components contributed, which did not, their kind (fact / observation / assessment / unknown), per-subject states and what was unknown; `explainDecision` answers the thirteen questions from the stored snapshot only and reports `not_recorded` for older snapshots; 8 tests on a real engine + 4 mutation checks | **Aligned (code); snapshots remain OFF** |
| M-L01 / M-L06 / FD-01 (activation observability) | evaluation record designed, tested and prepared as a **proposed, unapplied** migration with a fail-soft, default-OFF writer | **Ready for approval** |
| Migration reconciliation | 182 local migration files vs the hosted history: exactly one unapplied (`20261104110000`, held for counsel); 414 expected objects, 407 present, the 7 absent are 5 from the held migration, 1 index dropped with its table by a deliberate revert, 1 dynamic-name artefact | **Reconciled** |
| Class D/E, M-A16, M-I11, D-S1-01, D-S1-02, D-S1-08 | exact blockers recorded (Part XIII T7-T9); fresh read-only evidence: hosted `backups: []`, `pitr_enabled: false` | **Open / blocked** |


---

**Stage 3B / Decision Snapshot closure update (2026-11-05, eighth pass).** Detail: `STAGE3_FOLLOWUP_2026-11-03.md` Parts XIV and XV. **All 142 IDs preserved; no disposition changed; closure totals unchanged (80 / 10 / 16 / 5 / 9 / 15 / 5 / 2 = 142).**

| Row / finding | Update | Status |
|---|---|---|
| Decision Snapshot explainability (confidence, observation period, sufficiency) | ranking-inputs function extended (migration 20261105110000, applied to Chiuba-dev, history recorded, rollback tested); component block v2; eligibility capture extended; unknown preserved; inconsistent values listed, not repaired; 13 new real-engine tests, 4 fault-injection checks, and a column-existence guard | **Completed and verified** |
| Trust recomputation (T1) | re-verified directly: 3,033 rows, one per user, one history version each, weights 0.65/0.35, 0 capabilities with any unmeasured input, 0 events / notifications | **Completed and verified (Chiuba-dev)** |
| Migration reconciliation | 500 expected objects, 493 present, 7 explained; 49 letter-suffixed legacy files untrackable by the CLI (reproducibility gap, pre-existing) | **Reconciled; one gap documented** |


---

**Stage 3 final closure pass (2026-11-06).** Detail: `STAGE3_FOLLOWUP_2026-11-03.md` Part XVI. **All 142 IDs preserved; no disposition changed; closure totals unchanged (80 / 10 / 16 / 5 / 9 / 15 / 5 / 2 = 142).**

| Row / finding | Update | Status |
|---|---|---|
| M-L01 / FD-01 (activation observability) | evaluation record applied to Chiuba-dev (migration 20261105100000), exact least privilege, 8 parallel sessions tested; writer OFF | **Completed and verified** |
| I-13 / M-B02 (test accounts) | 3 role-less test accounts investigated (reserved test domain, 0 admin actions, test customers); deactivation declined twice by the permission layer; left untouched and documented | **Closed except 3 accounts, deliberately left** |
| Migration reproducibility (49 letter-suffixed legacy files; stale legacy column definitions) | generated schema baseline proven equal to Chiuba-dev (4,761 objects, 0 differences, two engines); fresh-build script; reference-data exporter | **Resolved (reference-data rows need your curation)** |
| Individual database-object audit | 1,251 migration-derived expectations, 44 differences all explained; exposure audit | **Completed** |
| Security finding B-SEC-01 (API-role privileges allow a customer to edit their own KYC tier / account status / recovery contact) | reproduced on a catalog-identical local database; fix tested (10 tests), NOT applied (permission layer declined); production unchecked | **OPEN launch blocker** |
| Statement periods (Lagos calendar day) | real server defect (00:00 to 01:00 WAT) fixed with `lagosDate.ts`; test fixed; 49/49 at eight clock positions | **Completed and verified** |
| Trust recomputation side effect | 234 append-only trust-change decision snapshots created by the database trigger (122 band, 112 maturity; 224 for fixture users) | **Disclosed; legitimate audit records** |
