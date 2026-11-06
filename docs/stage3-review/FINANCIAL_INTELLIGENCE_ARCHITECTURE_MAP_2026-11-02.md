# Chiuba Financial Intelligence — Complete Architecture Map (2026-11-02)

> **CORRECTION NOTICE (2026-11-02):** a later pass (`docs/stage3-review/FINANCIAL_INTELLIGENCE_EXISTING_VS_REQUIRED_MATRIX_2026-11-02.md`) found this document under-reported existing components. Notably: (1) Stage 1 already built an append-only obligation evidence log (`group_obligation_events`, `group_schedule_events`), installed on Chiuba-dev only and read by no intelligence component, so the statement that no obligation history table or trigger exists (F-20, and the equivalent lines in the lineage sections) is incorrect for the *evidence* (it remains true of the cycle *row*); (2) a per-member, per-group read model exists (`groupReputation.ts`); (3) Obligation & Intent Intelligence, Cross-Account Intelligence, Prediction Intelligence and the Referral programme were not mapped; (4) the authoritative grace period is 3 days (`GRACE_PERIOD_DAYS`); (5) the configured response cap makes F-45 a verified defect. Finding IDs and decisions here are unchanged.


**Status:** documentation and investigation only. No code, schema, migration, database record, score, policy or feature switch was changed. No database was started, nothing connected to Chiuba-dev or production, `VFD_MOCK_MODE` is untouched, nothing was committed, pushed or deployed. This file is the only addition. It extends, and does not replace, `docs/stage3-review/FINANCIAL_INTELLIGENCE_AUDIT_2026-11-02.md` (the "Stage 3 audit"), whose 32 findings (F-01 … F-32) and 13 founder decisions (D-S3-01 … D-S3-13) are preserved here with their original numbers.

**Labels used throughout**
- **[V]** verified by reading the cited source in this pass · **[X]** verified by *executing* the real function over a synthetic in-memory database · **[P]** taken from an earlier report and not re-verified here · **[U]** unknown / not recoverable from the repository · **[PROPOSED]** an architectural relationship that does **not** exist today.
- Status words for mechanisms: **ACTIVE** (runs and influences an output) · **DORMANT** (computed or stored, influences nothing) · **INERT** (a guard whose triggering condition can never occur) · **INCOMPLETE** (partly built) · **DOCUMENTED-ONLY** (described, not implemented).

**Data caveat.** Everything marked [X] used invented users. It shows what the code does, never how real people behave. No real customer data was read.

---

## 0. Executive overview

Chiuba's intelligence pipeline turns **successful money events** into a Trust score, a Group Behaviour score, a Group Health score and a "Financial Identity" composite, and uses a few of them to gate early payouts, rank payout order and choose successor leaders. The **money layer is excellent**: an immutable, hash-chained ledger with idempotent transactions. The **interpretation layer is much thinner than its names suggest**.

What the founder most needs to know:

1. **Financial Identity today is not an identity.** It contains no verified-identity evidence (no KYC input at all) and is a weighted score of Trust, behaviour, capacity and group behaviour that double counts. Nothing yet *decides* anything with it, which is the only reason it is not already harmful.
2. **The strongest negative evidence is missing.** A missed contribution creates an event and a counter but **no behavioural signal**, so Trust and Identity cannot see it. [X] a member who missed 6 of 6 contributions was classed "established, high confidence" (54) — above a member who paid 3 of 6 (53).
3. **Movement of money is read as merit and income.** A payout earns a positive signal and counts as capacity inflow like salary. [X] identical Financial Identity (43) for a payout-only user and a salary-only user.
4. **Unknown is read as good** in several places (one data point = perfect stability; no group data = perfect consistency; row existence = "high" confidence).
5. **History is partly overwritable.** A missed contribution is overwritten when recovered; counters are read-then-write; Trust remembers only 30 days.
6. **Capital Dwell Time is a FIFO accounting construct**, not (yet) intelligence about ownership, provenance or capacity. It is correctly kept out of scoring. Its original product definition **cannot be recovered from the repository** and needs the founder.
7. **Strengths worth protecting:** the ledger; evidence-based rotation completion (verified vs attested turns); decision snapshots (Stage 2); the history triggers on the score tables; the Trust arithmetic, which reproduces its own design exactly [X].

**Bottom line for Financial Identity and lending:** the architecture has the right *raw* evidence (ledger, per-cycle obligation rows, events, EF debt rows, KYC records) but the *interpretation* layer must be corrected, and verified identity must be brought into the record, before any score is allowed to influence an opportunity (Part 12).

---

## 0.1 Complete architecture diagram (existing connections only)

```
┌───────────────────────────── ORIGINAL EVENTS (server-side only) ─────────────────────────────┐
│ member tap · provider webhook (VFD) · scheduled job · admin action · KYC provider callback    │
└───────────────┬──────────────────────────────────────────────────────────────────────────────┘
                ▼
 ┌─ EVIDENCE STORES ─────────────────────────────────────────────────────────────────────────────┐
 │ FINANCIAL        transactions (mutable state) · ledger_entries (IMMUTABLE, hash-chained)      │
 │                  payment_references · transaction_attempts · accounts                         │
 │ OBLIGATION       group_cycles (schedule) · group_cycle_contributions (STATUS OVERWRITTEN)     │
 │                  group_members (membership + COUNTERS) · group_emergency_fund_debts (+repayments)│
 │                  group_rotations / group_rotation_members (evidence-based completion)         │
 │                  group_member_status_history (append-only, forward from Phase 2)              │
 │ BEHAVIOURAL EVENT events (hash-linked per aggregate; best-effort emission)                    │
 │ IDENTITY         identity_verification · kyc_profiles · bvn_checks/nin_checks · profiles      │
 │                  devices (bound P-256 key) · fraud_flags/aml cases                            │
 └───────────────┬──────────────────────────────────────────────────────────────────────────────┘
                 │ emitSignal(requires an event id)                      │ ledger credits/debits
                 ▼                                                        ▼
        behavioral_signals ──trigger──► behavioral_metrics         capacity_metrics (capacity.ts)
        (fixed values; no miss)         (7/30/90d, lifetime ×            ▲ raw ledger, NO source filter
                 │                       combined|group|utilities)       │
                 │ triggerMetrics → triggerCapacity ─────────────────────┤
                 │                                  └─► capital_lots / capital_deployments
                 │                                       / capital_retention_metrics  (DORMANT: read by nothing)
                 ▼
        group_behavior_metrics (groupBehavior.ts) ◄── group_members COUNTERS, rotation records,
                 │                                    peers' stored Trust, EF debt rows
                 ▼ triggerTrust
        trust_engine (trust.ts) = 0.65·behaviour(30d combined) + 0.35·capacity(30d) + context bonus
                 │             × confidence − EF penalty; caps: velocity/drop (per computation), age, recovery(INERT)
                 ├────────────► groups.group_health_score (groupHealth.ts) ◄── members' stored Trust 40% + group counters 60%
                 │
                 ▼ nightly 02:00
        financial_identities (+history, evidence, traits, snapshots)
          = 0.30 Trust + 0.25 behaviour + 0.25 capacity + 0.20 Group Behaviour     [NO KYC INPUT]
 ─────────────────────────────────────── DECISION CONSUMERS ───────────────────────────────────────
  rules.ts enforceRules: CBN tier/limits (kyc_tier) · liveness (selfie_verified) · risk state ·
     early_payout (trust_engine.early_payout, severe/recovery flags, group_health_score, member counters)
     group_create (Trust score/band) · group_join / group_lead_transfer (EF debt, membership/leadership caps)
  payout order at activation + leader succession: rankPayoutOrder (GBM first, in-group counters, Trust band, seeded draw)
  payoutEngine promotion: scheduled recipient with lifetime missed > 0 is swapped for a better-ranked candidate
  Financial Identity ─► admin screens and one coverage metric ONLY (no decision)
```

---

## 0.2 Component-by-component implementation matrix

| # | Component | Purpose | Implementation (files / objects) | Status | Reads | Read by | Main defects |
|---|---|---|---|---|---|---|---|
| 1 | Financial events | Record what happened | `transactions`, `ledger_entries`, `payment_references`, `events`, `group_cycle_contributions`, `group_members`, `group_emergency_fund_debts` | ACTIVE; ledger strong, obligations weak | routes, webhooks, jobs | everything below | F-20, F-33, F-36, F-38 |
| 2 | Behavioural signals | Turn events into observations | `signals.ts` `emitSignal`, 25 `RULES`, `behavioral_signals` (79 columns) | ACTIVE for 23 rules; many columns DORMANT | events | metrics, Identity, rules.ts:896 | F-01…F-06, F-34, F-37 |
| 3 | Time-based memory | Windows, decay, streaks | `metrics.ts`, `behavioral_metrics`, `*_history` triggers, weekly decay job | ACTIVE | signals | Trust, Identity | F-07, F-08, F-12 |
| 4 | Financial capacity | Estimate resources | `capacity.ts`, `capacity_metrics` | ACTIVE | raw `ledger_entries` | Trust, Identity | F-09, F-21, F-44, F-45 |
| 5 | Capital Intelligence | FIFO lots, dwell time | `capitalIntelligence.ts`, RPC `process_capital_intelligence_ingestion`, `capital_*` | ACTIVE producer, DORMANT (no consumer) | ledger, transactions | nothing | F-22, F-23 |
| 6 | Group Behaviour | Individual standing across groups | `groupBehavior.ts`, `group_behavior_metrics` | ACTIVE | member counters, rotation records, peer Trust | Trust, Identity, ranking | F-14…F-17 |
| 7 | Trust Engine | Explainable trust assessment | `trust.ts`, `trust_engine` (+history) | ACTIVE; recovery/severe INERT | metrics, capacity, GBM | Health, Identity, rules, ranking | F-09…F-13 |
| 8 | Group Health | Group-level risk | `groupHealth.ts`, `groups.group_health_score`, `group_health_snapshots` | ACTIVE | group counters, member Trust | early-payout gate | F-18 |
| 9 | KYC / verified identity | Who the person is | `routes/auth.ts`, `lib/kyc/*`, `identity_verification`, `kyc_profiles`, `bvn_checks`, `nin_checks`, `profiles` | ACTIVE for gating; NOT an intelligence input | provider | rules.ts, fraud.ts | F-24, F-29…F-32, F-35 |
| 10 | Financial Identity | Unified product | `financialIdentity.ts`, `financial_identities*` | ACTIVE producer, no decision consumer | Trust, metrics, capacity, GBM, signals | admin screens | F-24…F-28 |
| 11 | Decisions | Eligibility and ranking | `rules.ts`, `payoutRanking.ts`, `payoutEngine.ts`, `decisionSnapshots.ts` | ACTIVE; snapshots OFF | scores, counters | members | F-19, F-39, F-40 |

---

## How to read the rest

Parts 1–14 follow the founder's order. Each part states what the code does (not what names suggest), what it can and cannot prove, and which findings it produces. **Part 14 contains the master findings register, the founder decision list (D-S3-01 … D-S3-13 preserved, three additions marked ADDITIONAL) and the prioritised roadmap.**


---

# PART 1 — Financial events and the evidence foundation

## 1.1 Three different kinds of record (they must not be mixed)

| Kind | Meaning | Where it lives | Example |
|---|---|---|---|
| **Financial transaction** | Money moved (or was attempted) | `transactions` (state) + `ledger_entries` (the money) | a contribution debit, a payout credit |
| **Behavioural event / observation** | Something a person did or failed to do, as the platform noticed it | `events`, `group_cycle_contributions.status`, counters, `behavioral_signals` | `contribution_missed`, a streak |
| **Identity-verification evidence** | A claim about *who* the person is, checked by a provider | `identity_verification`, `kyc_profiles`, `bvn_checks`/`nin_checks`, `profiles` | BVN verified, liveness passed |

A missed contribution is a **behavioural** event with **no transaction** (nothing moved). A KYC approval is **identity** evidence. The code currently turns the second into a behavioural signal (F-05) and cannot see the first as a signal at all (F-01) — a category confusion in both directions.

## 1.2 Storage facts common to all events

- **`transactions`** [V schema.ts]: `id, reference, idempotency_key, transaction_type, status, total_amount, currency, initiated_by, metadata, settlement_batch_id, created_at, updated_at`. Mutable state machine (`pending → processing → success | failed | reversed`). Types: `deposit, withdrawal, transfer, contribution, payout, airtime, data, bill, reversal, fee, fee_reversal` plus provisioned `utility_payment, reward, interest, refund, emergency_fund_disbursement` (CLAUDE.md §17 frozen entry).
- **`ledger_entries`** [V]: `id, account_id, transaction_id, entry_type, amount, balance_before, balance_after, entry_hash, previous_hash, reference_id, reference_type, fee_amount, metadata, created_at`. Immutable (unconditional update/delete trigger, hash chain) [P].
- **`events`** [V `lib/events.ts`]: `id, event_type, aggregate_id, aggregate_type, transaction_id, payload, amount, hash, previous_hash, source, status, correlation_id, created_at`. Created by `emitEvent()`. See F-33 for its guarantees (linkage chain only; best-effort).
- **`group_cycle_contributions`** [V]: `id, group_id, cycle_number, member_id, user_id, status, transaction_id, paid_at, ef_coverage_claimed_at`. One row per member per cycle. Statuses seen in code: `pending, missed, paid_early, paid_on_time, paid_late, recovered`. **Updated in place; no history table or trigger exists in the tracked migrations** [V grep].
- **`group_cycles`** [V]: schedule per cycle: `due_date, grace_ends_at, payout_position, payout_recipient_user_id, status`. Updated in place when promotion swaps recipients.
- **`group_members`** [V]: membership plus counters: `total_contributions_made, total_contributions_missed, consecutive_on_time, consecutive_missed_cycles, payout_collected, payout_position, joined_at, left_at, removed_at, removal_reason, role, status, trust_score_at_join`. Counters are read-modify-write [V `routes/groups.ts`, `lib/groupCycles.ts`].

## 1.3 Event-by-event documentation

For each: (1) represents · (2) authoritative source · (3) stored · (4) identifiers · (5) mutability · (6) proves · (7) cannot prove · (8) consumers.

### E-01 Contribution paid (on time, early, late)
1. A member's wallet was debited and the group pool credited for a cycle's obligation.
2. The **ledger** (money) and the claimed `group_cycle_contributions` row (obligation).
3. `POST /groups/contribute` (`routes/groups.ts` ≈ L495–900): idempotent `transactions` insert, atomic claim of the cycle row (`transaction_id IS NULL`), ledger RPC `creditAccountsSplit` (97% pool / 3% Emergency Fund), then separate writes: `transactions.status='success'`, member counters +1, cycle row status, group counter. A platform fee is a second `fee` transaction.
4. Ids: `transactions.id`, `ledger_entries.transaction_id`, `group_cycle_contributions.transaction_id/member_id/group_id/cycle_number`, event `contribution_paid_*` (aggregate = user).
5. Money: immutable. Obligation row: **mutable**; bookkeeping after the ledger step is several independent writes, and the code documents that a failure can leave a paid member showing `pending`, repaired later by the detection job [V `routes/groups.ts` ≈ L700–715].
6. **Proves:** the specific payment succeeded, when, for how much, from which wallet.
7. **Cannot prove:** that the money was the member's own; that it was *on time* for legacy groups with no schedule row — `classifyContributionTiming` (`lib/groupCalendar.ts` L101–117) returns `paid_on_time` whenever there is no due date [V], so for those groups "on time" is an assumption, not evidence (F-38).
8. **Consumers:** `+1.0 reliability` signal; counters → Group Behaviour, Group Health, early-payout gate, ranking, promotion.
- *Classification note:* `paid_late` is any payment after the due **day**; the grace period belongs to missed-detection, not to this classification.

### E-02 Missed contribution
1. A cycle's obligation was still unpaid after the grace period. **No money moved.**
2. `lib/groupCycles.ts` (missed-contribution job, 5 am WAT): checks the claimed transaction first (a paid-but-unmarked row is repaired, never penalised), then atomically claims `status='missed'`.
3. Writes: cycle row `missed`, `group_members.consecutive_missed_cycles+1`, `total_contributions_missed+1`, `consecutive_on_time=0`, `groups.total_contributions_missed+n`; emits **only the event** `contribution_missed` (aggregate = user, payload `{groupId, groupName, cycle}`); triggers Group Health and Group Behaviour recomputation; two consecutive misses → `removeDefaultingMember`.
4. Ids: cycle row id, member id, event id (best-effort).
5. Cycle row: **overwritten when recovered**. Counter: never decreases. Event: insert-only by RLS policy only [P]; may be absent if emission failed (F-33).
6. **Proves:** an obligation existed and was unpaid at a point in time (cycle row + event + counter).
7. **Cannot prove:** why (illness, platform failure, insufficient funds, refusal), severity, whether the member communicated, whether the group or the leader contributed to the miss.
8. **Consumers:** counters → Group Behaviour timing/consistency, Group Health, early-payout block (`missed > 0` forever), promotion at payout time, free-rider enrichment. **No behavioural signal → not Trust, not Identity** (F-01).

### E-03 Late payment, recovery and repayment
- **Late contribution:** status `paid_late`; same +1.0 signal as on time (F-02).
- **Recovery of a missed contribution:** a later payment for a `missed` row writes `status='recovered'` **over** the row (`classifyContributionTiming` returns `recovered` when `wasMissed`). The original miss survives only in the `contribution_missed` event and the lifetime counter; no linked second record exists. This violates the principle "recovery is additional evidence, not deletion" at the record level (F-20), although the *counter* still remembers.
- **Emergency Fund repayment:** debt row in `group_emergency_fund_debts` (`original_amount, repaid_amount, remaining_amount, status`) plus additive `group_emergency_fund_debt_repayments` rows (`repayment_type`, `transaction_id`), from payout deduction or voluntary repayment (RPCs named in CLAUDE.md §17; bodies not re-read [P]). The debt row is updated in place; the repayment rows and ledger preserve the history.
- **Proves:** that a debt arose and money was later returned to the reserve.
- **Cannot prove:** that the original miss was "forgiven" — the system keeps a permanent Trust penalty by design (`trust.ts` L288–310).
- **Consumers:** Trust (EF event count → permanent penalty), Group Behaviour (window penalty), Group Health (live outstanding penalty), `group_lead_transfer`/`group_join` EF-debt block.

### E-04 Group payout
1. The pool paid a member their turn.
2. Ledger + `transactions.transaction_type='payout'`; payout engine `lib/payoutEngine.ts` (idempotent; retried by a recovery path).
3. `group_members.payout_collected/payout_amount/payout_collected_at`; `group_cycles.status`; event `payout_completed`; signal `+0.5` (consistency); renewal **clears per-rotation member fields** (`payout_collected` etc.) — the rotation's record persists in `group_cycles`, `group_rotation_members`, transactions and ledger.
4. Ids: `transactions.id`, `group_cycles.payout_recipient_user_id`, decision-snapshot link `ranking_decision_id` in transaction metadata (Stage 2; switch off).
5. Money immutable; no supported reversal for a payout (admin reversal rejects it) [P].
6. **Proves:** the member received the money.
7. **Cannot prove:** merit, intent, income, what they did afterwards.
8. **Consumers:** the +0.5 signal and cross-context bonus (F-03), capacity inflow, peak balance/“max lump sum”, free-rider enrichment (`payout_collected`), Group Behaviour `post_payout_continuation`.

### E-05 Wallet deposit — including third-party / customer money
1. Money arrived in the user's virtual account (VFD inbound credit) or via another funding route.
2. The **provider webhook** (`routes/webhooks.ts` `handleInboundCredit`) → a `deposit` transaction + ledger credit; unmatched credits stage into the `suspense` account.
3. Stored: `transactions.metadata = { account_id, source: "inbound_webhook", providerReference }`. The normalised `WebhookEvent` type (`lib/payments/PaymentProvider.ts` L40–52) carries `eventType, providerReference, status, amount, destinationAccountNumber, raw` — **no payer name, bank or account** [V]. Whether VFD's real payload contains sender fields is **[U]** (sandbox access pending, register D-S1-08), and the `raw` payload is not copied into the deposit's metadata.
4. Ids: `providerReference`, deposit `idempotency_key = inbound-credit-<provider>-<ref>`.
5. Money immutable; transaction state mutable; duplicate protection is deterministic.
6. **Proves:** a credit of that amount arrived via that provider reference at that time.
7. **Cannot prove (central for traders):** *whose money it was* — own funds, a customer's payment, a supplier refund, a relative's gift, a loan. Today the platform does not even record who sent it (F-36).
8. **Consumers:** `+0.2…0.3` engagement signal; capacity inflow; capital lot `external_deposit`; large-deposit notification logic (30-day average or ₦500,000 floor).

### E-06 Withdrawal
1. Money left to an external bank account. 2. Ledger debit + provider outcome; manual-review hold for high-risk. 3. `transactions` `withdrawal`; states include the double-failure recovery cases (CLAUDE.md §17). 4. Reference ids, `transaction_attempts`. 5. State mutable; money immutable; failed provider calls produce compensating reversal entries, never edits. 6. **Proves:** funds left (or were returned). 7. **Cannot prove** purpose or destination ownership. 8. **Consumers:** `+` signal on success, `withdrawal_reversed` negative signal if reversed (attributed to the member even when the provider failed — F-05), capacity outflow, capital deployment `external_withdrawal`.

### E-07 Transfers
- **Internal (CHiUBA→CHiUBA):** pure ledger transfer (`process_wallet_transfer`); recipient sees `internal_transfer_in` in Capital Intelligence. **Proves** a transfer between two accounts; **cannot prove** relationship, payment for goods, or that two accounts belong to different people (one person may hold two — F-30). Consumers: signals (+0.3 / −0.3 failed), capacity both sides.
- **External:** outward payment through the `PaymentProvider` abstraction; same state machine as withdrawal.

### E-08 Airtime, data, bill payments
Utility purchases (`routes/utilities.ts`): ledger debit + provider call; `+0.2/0.3` engagement signals; a failed or reversed purchase is a negative signal and counts toward the *utility failure rate*. **Proves** payment of a bill/airtime; **cannot prove** capacity or reliability in obligations. Consumers: behaviour metrics (daily_utilities context), cross-context bonus, Identity signals penalty (`utility_failure_rate × 7`), capital deployment (`bill_payment`, `airtime`, `data`).

### E-09 Failed, reversed and pending transactions
- `pending/processing`: in flight; capacity ignores `transactions` entirely and reads only the ledger, so a pending item that has debited counts as outflow.
- `failed`: money never moved (or was returned); `reversed`: a compensating ledger entry exists. Reversal credits are `reversal`-typed transactions.
- **Proves** the attempt and its outcome. **Cannot prove** fault: a provider failure and a user error look the same to the signal layer (F-05). Capital Intelligence tags a debit `*_reversed` only if the transaction is already `reversed` at ingestion time (F-22).

### E-10 Emergency Fund coverage and debt
Coverage creates an `emergency_fund_disbursement` transaction and a debt row against the member whose miss was covered; one coverage claim per missed row (`ef_coverage_claimed_at`). **Proves** the reserve was used for that obligation. **Cannot prove** the member's intent. Consumers: Trust permanent penalty, GBM penalty, Health live penalty, leadership/join gates.

### E-11 Group creation, admission, membership, removal, renewal, leadership
- Events: `group_created, group_joined, group_left, member_removed, group_leadership_changed, group_activated, group_dissolved, group_frozen/unfrozen, group_join_requested/resolved`.
- State: `groups`, `group_members` (reset in place on re-entry), `group_member_status_history` (append-only, forward-only from Phase 2 [P]), `group_rotations`/`group_rotation_members` (written at completion), Stage 2 `decision_snapshots` (OFF).
- **Evidence-based completion (strong):** `lib/rotationCompletion.ts` `evaluateRotationCompletion` declares a rotation complete only if every cycle exists exactly once and is completed, every Chiuba-run cycle has exactly one successful payout transaction **backed by balanced ledger entries** and paid to the scheduled member, nobody is paid twice, and every participating member has a turn — separating **verified** turns (a Chiuba payout) from **attested** turns (a leader's statement about before Chiuba). [V read of the header and types; not executed.] This is the model the rest of the intelligence layer should follow.
- **Proves:** who was a member when (since Phase 2), who led, whether a rotation truly completed.
- **Cannot prove:** the quality of participation within the rotation; before Phase 2, removal evidence was overwritten on re-entry [P].
- Consumers: circles completed/abandoned (Group Behaviour), renewal rate, creator/leader social-capital points, group counters (Health).

### E-12 KYC and identity-verification events
- `POST /auth/verify-identity` (`routes/auth.ts` L254–470): BVN **or** NIN → provider `verifyBVN/verifyNIN` → `identity_verification` (`bvn_verified` XOR `nin_verified`, `verification_level=1`, `provider`, `provider_reference`), `bvn_checks/nin_checks` (hash, `match_score`, status), `profiles.bvn_hash/nin_hash`, `kyc_profiles.kyc_tier` (after sanctions screening), events `kyc_submitted`, `identity_verification_completed`.
- `POST /auth/verify-liveness` (L514): provider liveness → `identity_verification.selfie_verified`, `liveness_score`. The provider's selfie-to-ID `matchScore` is **returned but not stored or used** [V].
- Phone verification: `identity_verification.phone_verified` set at `routes/auth.ts` L935 + event `phone_verified`.
- Device binding: `lib/deviceBinding.ts` — a P-256 public key per device, one bound device per user, a ₦20,000 first-24-hours external-outflow cap after a replacement. Gates money movement; feeds **no** intelligence.
- **Proves:** that a provider accepted the claim at a time (and, for liveness, that a live face was present). **Cannot prove** that the person *is* the BVN/NIN holder beyond the provider's word (F-31), that the person has only one account (F-30), or any financial fact.
- **Consumers:** `rules.ts` (CBN tier limits from `kyc_profiles.kyc_tier`, liveness gate from `selfie_verified`), `fraud.ts` (`verification_level`), sanctions screening. **Not** Trust, **not** Financial Identity; only an admin KYC approval is converted into a +0.15 *behaviour* signal.

## 1.4 Summary: what each event class can legitimately prove

| Event | Proves | Does not prove |
|---|---|---|
| Ledger credit | money arrived | ownership, income, loan vs gift |
| Ledger debit | money left | purpose, that it was the holder's own |
| Contribution paid | a payment succeeded | timeliness (legacy groups), obligation size relative to capacity |
| Contribution missed | an unpaid obligation at a time | reason, severity |
| Recovery | money later arrived | that the earlier miss did not matter |
| Payout | money received | merit, income |
| Verification | provider accepted a claim | person ↔ account holder, uniqueness |

---

# PART 2 — Behavioural signals

## 2.1 How an event becomes a signal [V `lib/signals.ts`]

`emitSignal(params)` is called by 39 call sites (routes, jobs, admin actions). It **returns without writing if there is no event id** (L~246: the event table is therefore a prerequisite, and `emitEvent` is best-effort — F-33). It computes, at insert time, from `transactions`: the user's *contribution default metrics* (failed/reversed contribution **transactions**, F-06) and *utility attempt/failure counts*; applies **daily saturation** (more than 3/5/… same-core signals per day get ×0.5, ×0.25, ×0.1); inserts one row into `behavioral_signals` (idempotent per transaction + rule + user); then fires `triggerMetrics` and `triggerFraudCheck`.

A weekly job decays `signal_weight`; a periodic **enrichment** job (`enrichUserSignals`) writes `free_rider_score`, `churn_risk_score`, `debt_interference_detected` into the **most recent row whose `free_rider_score` is null** (so a signal row is *not* immutable: enrichment mutates it, and Identity later picks "the latest non-null" value).

## 2.2 Rule inventory [V `RULES`, callers by search]

| Group | Rules (value) | Status |
|---|---|---|
| Group obligation | `CONTRIBUTION_SUCCESS` (+1.0, reliability, any timing/amount); `PAYOUT_COMPLETED` (+0.5, consistency); `MEMBER_REMOVED_FOR_DEFAULT` (−0.35); `ADMIN_GROUP_DISSOLVED` (−0.15 to every active member) | ACTIVE |
| Daily money | deposit/transfer/withdrawal/airtime/data/bill success (+0.2…+0.3); `DEPOSIT_FAILED`, `TRANSFER_FAILED`, `WITHDRAWAL_REVERSED` (−0.3) | ACTIVE |
| Admin decisions | account frozen/unfrozen, KYC approved (+0.15)/rejected, AML cleared, fraud flag resolved, dispute resolved, risk flag created/resolved, chargeback denied | ACTIVE |
| **Never emitted** | `ADMIN_GROUP_FROZEN`, `ADMIN_GROUP_UNFROZEN` (0 callers) | DORMANT |
| **Does not exist** | missed contribution · late contribution · recovered contribution · amount · post-payout conduct | **MISSING** |

## 2.3 Signal-by-signal review of what the founder listed

| Concept | Definition in code | Source events | Calculation | Window | What it actually measures | Limitations / consumers |
|---|---|---|---|---|---|---|
| **Contribution consistency** | `contribution_consistency_rate` stored on the contribution signal | contribution paid | `(made+1) / max(1, current group cycle)` in `routes/groups.ts` | point-in-time | paid-so-far ÷ group's current cycle number, *counting late payments and ignoring when the member joined* | documented as "on-time ÷ expected"; **stored, read by nothing** (F-02) |
| **Obligation fulfilment** | none as a signal | — | counters only | lifetime | — | invisible to Trust (F-01) |
| **Timeliness** | `contribution_timeliness_days` | — | **never passed by any caller** | — | nothing | MISSING (F-02) |
| **Missed obligations** | counters + event | miss | counters | lifetime | an unpaid cycle | no signal (F-01) |
| **Recovery after default** | `recovery_score` / `recovery_ratio` in `behavioral_metrics`; `user_default_recovery_rate` on signals | any negative signal followed by a positive signal; reversed ÷ failed | `metrics.ts` L248–268; `signals.ts computeUserDefaultMetrics` | per window | *the next signal was positive, any product* | not obligation recovery (F-08); recovery rate inflated because failed ⊇ reversed (F-06) |
| **Repayment behaviour** | none as a signal | EF repayment rows | — | — | — | only the permanent EF Trust penalty; no repayment-conduct signal |
| **Financial discipline** | none | — | — | — | — | MISSING; `savings`/`reinvestment_rate` columns exist but nothing fills them |
| **Group participation** | counters / GBM | — | — | lifetime | — | see Part 6 |
| **Leadership behaviour** | `leadership_score` param | — | **never passed**; GBM counts leader roles held | — | roles held, not conduct | F-17 |
| **Long-term consistency** | `consistency_score` | all signals in the window | `1 − stdDev(adjusted_signal)` | 7/30/90d, lifetime | *spread of signal values*, not regularity | F-07 |
| **Changes in behaviour** | the ratio trend (`computeRatioTrend`: "improving / stable / declining") | positives in recent vs older half of a window | `computeRatioTrend` | per window | share-of-positives drift | needs ≥4 signals; any product |
| **Streak** | `current_streak` | consecutive positive signals of any kind | `computeCurrentStreak` | per window | run of positive signals | distinct from `consecutive_on_time` (group counter) |

## 2.4 Designed but unpopulated signal fields (F-34)

`behavioral_signals` has **79 columns**. [V by search]:
- **30 columns are not referenced anywhere in `backend/src`**: `active_without_contribution, app_time_during_contribution_mins, auto_debit_success_rate, contribution_rate_at_emergency, dashboard_view_frequency, deviation_from_personal_avg, emergency_buffer_usage_rate, emergency_fund_default_rate, emergency_request_frequency, extra_income_contribution_rate, free_rider_concentration, group_chat_post_count, group_emergency_fund_usage_rate, group_leader_effectiveness, group_velocity_trend, income_contribution_correlation, meeting_attendance_rate, new_member_success_rate, notification_response_time_mins, peer_influence_score, post_payout_large_outflow, recovery_speed_after_emergency, referral_count, reinvestment_rate, seasonal_dip_detected, slot_payment_consistency_rate, slot_payment_default_rate, slot_upgrade_behavior, top_up_frequency, voting_participation_rate`.
- **Of the `EmitSignalParams` parameters, 17 have no caller**: `contributionTimelinessDays, payoutAcceptanceSpeedHours, earlyWithdrawalAttempts, utilityAttemptCount/FailureCount/RecoveryRate/InsufficientFundsStreak, helpingBehaviorCount, leadershipScore, disputeInvolvementRate, payoutGoalAdherence, groupContributionRate, groupCycleCompletionRate, groupDefaultRate, groupPayoutDisputeRate, groupRecoveryRate, groupChurnRate, groupAvgTimelinesScore` (the utility counts are computed internally instead).
- Several of these (post-payout outflow, reinvestment, seasonal dip, income–contribution correlation) are **exactly the conduct-after-payout and capacity evidence the founder's principles call for**. They are design intent without implementation. Whether they remain in the product vision is decision **D-S3-14 (ADDITIONAL)**.

## 2.5 Signals that are missing, misleading, duplicated or misnamed

| Kind | Item |
|---|---|
| Missing | missed, late, recovered contributions; amount/size; post-payout conduct; repayment conduct; timeliness |
| Misleading | payout +0.5 as merit (F-03); admin dissolve −0.15 to all (F-05); KYC approval as behaviour (F-05); "consistency" as value spread (F-07); "recovery" as next-signal-positive (F-08) |
| Duplicated | success ratio and `1 − failure_ratio` are near-complements (both in Trust); recency-weighted and stepped decay are two decays of one set; Identity reads the same 30-day row Trust uses |
| Misnamed | `recovery_events` (GBM) = missed count; `renewal_rate` = completed ÷ joined; evidence type `payout_behavior` = renewal rate; `totalContribs` in Identity = circles completed |

**Principle check ("recovery is additional evidence"):** the *metric layer* has no concept of an obligation, so it can neither preserve a miss nor add a recovery. Preserving the miss requires an obligation-level record (Part 3, F-20).

---

# PART 3 — Time-based memory

## 3.1 What the system remembers, and for how long

| Mechanism | Detail [V] | Effect |
|---|---|---|
| Windows | `behavioral_metrics` 7/30/90 days + lifetime (5 years), per `product_context` (`combined`, `group_savings`, `daily_utilities`); `capacity_metrics` same; GBM lifetime + "30_day" | storage is rich |
| What Trust reads | **only** `behavioral_metrics` 30-day `combined`, `capacity_metrics` 30-day, GBM lifetime (circles, multiplier) | behaviour older than 30 days leaves Trust (F-12) |
| What Identity reads | 30-day combined metrics + the **latest 100 signals regardless of age** + GBM lifetime | mixes a 30-day frame with an unbounded-age frame |
| Decay | three overlapping views: stepped bucket weights (1.0/0.7/0.5/0.2 by 30/90/180 days) in `decayed_behavior_score`; exponential `recency_weighted_score` (half-lives 3/10/20/30 days); weekly `signal_weight` mutation | three decays of the same set; only `recency_weighted_score` reaches Trust |
| Cold start | metrics: fewer than 5 signals; capacity: fewer than 3 ledger rows; Trust: both cold | thresholds are tiny; see Part 13 |
| Caps | Trust: +0.10 rise / −0.08 fall **per computation**; maturity cap by account age; stored `max_rise_30/90/180/365_days` **never enforced** | F-10 |
| Permanent memory | EF debt penalty (`ef_debt_penalty_total`, never decremented), lifetime counters, circles completed/abandoned | the only intentionally permanent components |

## 3.2 Temporary event versus established pattern

The system has **no explicit notion** of "pattern". It approximates it with: streak (consecutive positive signals), `ratio_trend`, windows, and the confidence band (signals ≥ 20 and account ≥ 30 days → 0.90). It cannot distinguish a one-off from a pattern for *obligations*, because obligations are not signals. In particular:
- A single missed contribution shapes only counters; after 30 days nothing in Trust remembers it.
- A recovery overwrites the status; whether the miss was an isolated event or the third in a row is knowable only from `consecutive_missed_cycles` (reset on payment) and the lifetime counter.

## 3.3 Chronology, frequency, duration, consecutive runs

- **Chronology:** `events.created_at`, `behavioral_signals.created_at`, ledger `created_at`; schedule `group_cycles.due_date/grace_ends_at`.
- **Frequency:** `activity_frequency_score` (signals per day, capped /2 in Trust). It rewards volume of *any* activity.
- **Duration / recovery timeline:** `recovery_velocity` is the mean days between a negative signal and the next positive; no obligation-level recovery timeline exists (per-contribution timestamps are not recorded beyond `paid_at` overwritten on the row; GBM comments state recovery speed "cannot be computed").
- **Consecutive successes:** `group_members.consecutive_on_time` (maintained by the contribution route) and metric `current_streak`.
- **Consecutive misses:** `consecutive_missed_cycles` (drives removal at 2).

## 3.4 Behaviour across multiple savings cycles

Only through lifetime counters, circles completed/abandoned (from member status and `group_rotation_members`), and the circle multiplier (halves the behaviour weight for 31+ completed circles: ×1.0 <6, ×0.8 at 6, ×0.6 at 16, ×0.5 at 31) — the most proven members get the least behavioural weight in Trust (F-17 context). Per-cycle behaviour inside a rotation is not retained in any queryable history except the overwritten cycle rows.

## 3.5 Can history be reconstructed? Can past decisions be explained?

| Question | Answer | Basis |
|---|---|---|
| Money | Yes, fully | immutable ledger [P] |
| Scores as of a past date | **Yes** for Trust, behavioural, capacity, Group Behaviour: a `BEFORE UPDATE` history trigger copies the prior row (`*_history`, migrations `20260720d`, `20260916`, `20260917`) [P]; Trust stores `inputs_snapshot` of every input [V `trust.ts` L376–393]; Identity keeps evidence rows and daily snapshots | explainable as a *score* |
| Group Health trend | Yes (`group_health_snapshots`, insert-only by use) [V] | |
| Obligation conduct | **No**: the cycle row is overwritten; only counters, events survive | F-20 |
| Why a payout order / succession was chosen | **Only if** `ENABLE_DECISION_SNAPSHOTS` is on (Stage 2); the switch is OFF, so no past decision is explained | register D-S2-12 |
| Identity composite | Between daily snapshots the composite is overwritten; a history row is written only when class or trajectory changes | F-27 |
| Events | Linkage chain only; hash not reproducible (F-33) | |

**Stale / incomplete evidence.** Peers' trust inside Group Behaviour and Health is the *stored* value (up to a day old); fire-and-forget triggers can fail and are only reconciled nightly; frozen accounts are skipped by capacity; the Trust row can lag its inputs. There is no staleness label on any consumer except Stage 2's `STALE_AFTER_HOURS` annotation (OFF).


---

# PART 4 — Financial capacity intelligence

## 4.1 What the current calculation actually is [V `lib/capacity.ts`, X]

`computeCapacityForUser(userId)`:
1. Finds the user's one **active** user wallet (`accounts` with `owner_type='user'`, `account_status='active'`); a frozen account is skipped, leaving capacity stale.
2. Reads **every ledger row** of that account — `amount, entry_type, created_at, balance_after, balance_before` only — in one unpaged select (whether the platform's 1,000-row response cap truncates it is [U]).
3. For each window (7/30/90 days, lifetime = 5 years) computes, treating **every `credit` as inflow and every `debit` as outflow**: totals, `cashflow_ratio`, mean/std of credits and debits, `peak_balance_held`, `min_balance_maintained`, `income_rhythm` (regularity of credit *dates*), `cashflow_stability_score = 1 − CV(credit amounts)`, `outflow_consistency = 1 − CV(debit amounts)`, volatility from balance swings, and
   `capacity_score = 0.35·stability + 0.25·rhythm + 0.20·outflowConsistency + 0.20·min(1,(ratio−1)/2)`,
   `max_lump_sum_capacity = round(0.7 × peak_balance_held)`, `safe_contribution_estimate`, `sustainable_repayment_size`, `financial_load_capacity` (functions of net cash flow ×0.3/0.5 capped by the lump sum), `capacity_band` from average **daily inflow** (<500 micro, <3,000 low, <15,000 mid, else high), a confidence of `min(1, n/20)·(1 − 0.5·CV)`, and a percentile among all users (nightly job).
4. `isColdStart = fewer than 3 ledger rows`.

**What it measures:** the *regularity and size of money flowing through one wallet*. It does not read `transactions`, so it cannot tell what any entry was.

Outputs read downstream: Trust reads `capacity_score, cashflow_stability_score, income_rhythm_score, max_lump_sum_capacity, capacity_trend, is_cold_start` (30-day); Financial Identity reads `capacity_score, capacity_band, capacity_trend`. `capacity_percentile`, `safe_contribution_estimate`, `sustainable_repayment_size`, `financial_load_capacity` are computed and read by **nothing** in `backend/src` [V search] — DORMANT. `repayment_pressure_ratio` is written `null` with a comment "computed by trust engine"; Trust does not compute it (DOC).

## 4.2 Executed demonstrations [X]

| Case | Ledger | Result | Lesson |
|---|---|---|---|
| One deposit of ₦50,000, two ₦1,000 debits | 3 rows | capacity **0.75**, stability **1.0**, not cold start | one data point = perfect stability (F-09) |
| Two equal ₦60,000 deposits 14 days apart + 4 small debits | 6 rows | stability **1.0**, rhythm **1.0**, capacity **1.0** | two data points = perfect rhythm; earns Trust's rhythm bonus |
| ₦120,000 as a group **payout** vs ₦120,000 as **salary**, identical debits | identical rows | identical capacity 0.75, inflow ₦120,000, lump sum ₦84,000, **identical Identity 43** | payout = income (F-03, F-21) |

## 4.3 Money categories — what the system can and cannot say

| Concept | Meaning | Does the platform have evidence? |
|---|---|---|
| **Received** | credit arrived | **Yes**: ledger credit, with `transaction_type` and (for deposits) provider reference. Payer identity: not recorded (F-36) |
| **Earned** | arrived as income for work/sales | **No.** No source-of-funds, employment or income evidence anywhere. `profiles.occupation` is self-declared text |
| **Owned** | belongs to the holder | **Not established.** A balance includes customer money, loans, gifts, refunds |
| **Held** | sat in the wallet | **Yes** (`balance_after` history; Capital Intelligence dwell, FIFO) |
| **Owed** | obligations to others | **Partly**: EF debt rows (`remaining_amount`); unpaid current-cycle rows (`pending`/`missed`) exist but are never aggregated into a per-user exposure; obligations outside Chiuba unknown |
| **Committed** | will leave | **Partly**: group schedule (`group_cycles.due_date`, `groups.contribution_amount`), `scheduled_payments`; not read by capacity |
| **Available** | free to use now | **Not computed for a person.** `accounts.balance` less pending outflows is not modelled in capacity (treasury computes it for the *platform*, not users) |

## 4.4 Traps the founder named

- *A ledger credit must not be income.* Today it is (F-21).
- *High volume must not be capacity.* `capacity_band` is purely average daily inflow; `inflow_frequency` counts credits; Trust's frequency input rewards signal count. Pass-through volume (a trader receiving customers' money and paying suppliers) raises all of them.
- *A balance must not be money owned.* `peak_balance_held` → `max_lump_sum_capacity` (70%) → Trust's `input_financial_strength = min(1, lump/100,000)` (10% of the capacity component). A single payout or customer deposit creates it.
- *Group contributions as outflow* reduce `cashflow_ratio` and so "capacity": a member who honours obligations looks less capable than one who does not (a direction-of-error issue).

## 4.5 Seasonality, resilience, business versus personal

None implemented: no seasonal model (`seasonal_dip_detected` column unreferenced), no resilience/stress measure, no separation of business turnover from personal resources (one wallet per user). [V]

## 4.6 Evidence necessary for reliable capacity (requirements, not proposals to build)

1. **Counterparty and purpose** for every credit and debit (payer identity for inbound deposits; payee type for outbound), so own-funds, customer money, supplier flows and gifts can be separated. Depends on the provider payload ([U], D-S1-08).
2. **Source classification feeding capacity** (the classification already exists in Capital Intelligence for `transaction_type`; it cannot tell own versus third-party funds).
3. **A business/personal distinction** for traders (product decision, D-S3-16 ADDITIONAL).
4. **Obligation exposure** aggregated per person (EF debt, unpaid cycle rows, scheduled payments).
5. **Verified income/turnover evidence** (bank statements, bureau data, merchant records) — none ingested; `external_statements` appears to be provider reconciliation, not user statements [P/H].
6. **Minimum sample rules** so that "too little data" is *unknown*, not 1.0 (D-S3-05).
7. **Outcome data** from real customers to calibrate any threshold.

---

# PART 5 — Capital Dwell Time and Capital Intelligence (dedicated investigation)

## 5.1 What exists

- **Documentation:** only `docs/archive/CAPITAL_INTELLIGENCE_METHODOLOGY.md` ("Phase 1, built 2026-08-12") and mentions in the closure reports. **No original product definition of "Capital Dwell Time" exists in the repository, the docs, or project memory** [V by repository-wide search of `docs/`, root documents and the memory index]. This is stated plainly: **the founder's original definition is not recoverable and requires clarification (D-S3-06).** I have not inferred it.
- **Schema** (`supabase/migrations/20260918_capital_intelligence_core.sql`, `…19_…_ingestion_rpc.sql`, `…20_…_retention_metrics.sql`): `capital_lots` (one per credit ledger entry: `source_classification, original_amount, remaining_amount, credited_at`), `capital_deployments` (one per lot-to-debit match: `amount_allocated, dwell_time_seconds, destination_classification/subclass, deployed_at`), `capital_intelligence_cursor` (per-account bookmark and lock), `capital_retention_metrics` (nightly roll-up: average, median, p90 dwell; 7- and 30-day retention; velocity; fragmentation; totals; reversed counts).
- **Code:** `lib/capitalIntelligence.ts` (wrapper, retention roll-up, reconciliation backstop) and the SQL function `process_capital_intelligence_ingestion(account)` (atomic, idempotent). Fired from `capacity.ts triggerCapacity` and by two nightly jobs.

## 5.2 The ten questions

1. **What does it currently measure?** For each ledger credit, a "lot". Each debit consumes the **oldest open lots first** (FIFO). `dwell_time_seconds = debit.created_at − lot.credited_at` for each lot slice a debit consumes. So dwell time is *the elapsed time between a credit and the debit that FIFO assigns to it*.
2. **Is FIFO only an accounting allocation convention?** **Yes.** The methodology itself says money is fungible and FIFO is "a chosen, documented estimation convention … never presented as literal fact about which money moved where." The dwell number depends on the convention: LIFO or pro-rata would give different dwell times for the same ledger.
3. **How long does money remain in an account/ecosystem?** Only for money that has *left*; money still in a lot has no dwell yet (reported as `remaining_amount`/retention %). It measures time in **one wallet**; it says nothing about time in the wider ecosystem (group pools and EF accounts are out of scope by design: `owner_type <> 'user'` raises).
4. **Origin and provenance?** Each credit is classified **only from `transactions.transaction_type`**: `deposit→external_deposit`, `transfer→internal_transfer_in`, `payout→group_payout`, `emergency_fund_disbursement`, `reward`, `refund`, `fee_reversal`, `reversal`, `suspense_credit→suspense_resolution`, else `other`. `internal_transfer_in` means "from another Chiuba account", not "from the user themself". No counterparty, no payer name.
5. **User's or a third party's?** **Cannot be determined.** `external_deposit` includes a customer's payment, a relative's gift, a loan disbursed to the account, a supplier refund and the holder's own transfer from another bank — all identical. The sender is not recorded (F-36).
6. **Earned, borrowed, transferred, or payout?** Only *payout* (`group_payout`), *reward*, *refund*, *internal transfer*, and *external deposit* are distinguished. **Earned and borrowed are not.**
7. **Stable, temporary, circulating, committed?** Not classified. Debits are classified by destination type (`group_contribution`, `external_withdrawal`, `bill_payment`, `airtime`, `data`, `fee`, `group_obligation_repayment`, `internal_transfer_out`), which separates *obligation-driven* spending from *discretionary* only by transaction type. A short dwell followed by a group contribution looks the same as a short dwell followed by a withdrawal in the dwell figures.
8. **Relation to liquidity and capacity?** Conceptually adjacent but not connected: no score, rule, ranking or eligibility reads any `capital_*` table [V search: only the scheduler and the module itself]. Capacity is computed independently from raw ledger rows.
9. **What can it legitimately tell us?** (a) On a stated FIFO basis, how long this wallet's balance typically sat before being spent; (b) the mix of **transaction types** that funded it and absorbed it; (c) how much of money older than 7/30 days is still unspent; (d) whether a credit was reversed (subject to the caveat below). It is also a **reproducible, auditable feature** over an immutable ledger.
10. **What can it not establish without more evidence?** Ownership; whether money was earned, borrowed or a customer's; whether it was disposable; which obligations it was reserved for; the person's intent; behaviour of the same person across several accounts; anything about money outside the wallet.

## 5.3 Verified characteristics and limitations [V reading of the RPC and `computeRetentionForUser`; the SQL was not executed]

| Item | Finding |
|---|---|
| Reversal tagging | A debit is tagged `*_reversed` only if its transaction is **already `reversed` at the moment of ingestion**. Ingestion runs right after the money event, when a later reversal has not happened, so a later reversal is **not retro-tagged**; the methodology says "later reached `reversed`". **Documentation/code contradiction (F-22).** The reversal *credit* is correctly tagged `reversal` |
| Averaging | Average/median/p90 are over individual allocations, **not amount-weighted**; FIFO splitting inflates allocation counts, so `deployment_fragmentation_index` (allocations ÷ lots touched) is an artefact of the convention |
| Mixed destinations | Fees and group contributions count as "deployment" with everything else; a user who funds a contribution right after a deposit has a short dwell for an obligation-driven reason |
| Retention % | `pct_retained_7d/30d` = remaining ÷ original for lots older than 7/30 days. Because FIFO spends the oldest first, high retention of old lots means *low spending relative to inflow*, not necessarily "stable holding" |
| Excess debits | Debits exceeding all open lots (first run, pre-launch balance) are silently unattributed |
| Ordering/cursor | The cursor advances by `created_at, id`; an entry committed late with an earlier timestamp could be skipped permanently — **hypothesis [U]**, not demonstrated |
| Scope | User wallets only; one person with two wallets is two people |
| Consumers | None. Correctly kept out of scoring until its meaning is settled |

## 5.4 Accounting allocation versus capital intelligence

**Allocation** (what exists): a deterministic bookkeeping rule that pairs credits with debits. **Intelligence** (what the founder describes: provenance, ownership, stability, circulation) would require **counterparty and purpose evidence** and a defined question to answer (e.g. "how long does a trader keep customers' money before paying a supplier?"). The present layer is a sound *foundation* for the second but is not yet the second. Treating the first as the second would be the error the founder warned about.

## 5.5 What is needed to turn it into intelligence (requirements only)

1. The founder's definition and the decision it must inform (D-S3-06).
2. Counterparty/purpose evidence per credit and debit; provider payload fields ([U]).
3. A business/personal separation for traders (D-S3-16).
4. Re-tagging or event-sourced handling of later reversals.
5. Amount-weighted, destination-aware metrics (obligation-driven vs discretionary).
6. Validation on real flows, including one person with several accounts.

---

# PART 6 — Group Behaviour Intelligence

## 6.1 Individual versus group evidence — what exists

| Level | Object | Contents |
|---|---|---|
| Individual in a group | `group_members` row | made/missed counters, streak, position, payout flags, role, join/leave/removal dates |
| Individual across groups | `group_behavior_metrics` (lifetime + "30_day") | about 50 fields (circles, timing, consistency, social capital, peer trust, EF penalty, composite) |
| Group | `groups` row | `total_contributions_made/missed`, `total_defaults`, `total_payouts_completed`, `current_cycle`, `group_health_score`, `ef_risk_band` |
| Rotation | `group_rotations`, `group_rotation_members` | outcome, `credit_eligible`, `turn_cycle`, `turn_verified` |

## 6.2 Group Behaviour score, as computed [V `lib/groupBehavior.ts` L77–290; X]

```
timing      = min(1, 0.70·(made/(made+missed)) + 0.30·min(1, bestStreak/10))          summed over ALL memberships
commitment  = min(1, 0.40·timing + 0.35·circleCompletionRate + 0.25·renewalRate)
consistency = max(0, 1 − stdDev(per-group made/(made+missed)))                          (1.0 if 0 or 1 group)
social      = min(1, 0.10·leaderRolesHeld + 0.15·groupsCreated)
score       = clamp( 0.35·commitment + 0.20·consistency + 0.15·social
                     + [recovery term: hard-wired 0]
                     + 0.10·(1 − earlyPositionRate) + 0.05·avgPeerTrust − efDebtPenalty )
```
- `circleCompletionRate` = completed ÷ (completed + abandoned); `renewalRate` = completed ÷ **all groups joined (including in-progress)**; early position = payout slot in the first third.
- Migration boundary: attested pre-Chiuba history earns no completion credit; rotation records preserve completed circles after renewal (`lib/rotationCredit.ts`, `lib/migrationTrustBoundary.ts`).
- `circle_multiplier` (×0.5–1.0) and `circles_completed` are what Trust reads.

## 6.3 Findings specific to this component

- **F-14** "Consistency across groups" is 1.0 for no data, a single group, or the *same poor rate everywhere* — worth 0.20. [X] member missing 6/6: **0.300**; member paying 6/6: **0.323**.
- **F-15** The "30_day" row uses lifetime counters, only filtering *which memberships* count. [X] a member with 12 misses all older than 30 days: identical rows in both windows.
- **F-16** Mislabelled fields: `recovery_events` = missed count [X: 12 = 12]; `renewal_rate`; recovery term 0.
- **F-17** Peer standing (5%) and a payout slot assigned by the system (10%) are attributed to the individual; creator/leader points (15%) are payout-priority terms inside a behaviour score that is the **first** payout-ranking criterion (`payoutRankCriteria`: group behaviour score, consistency, completed history, Trust band, seeded draw).
- Counters, not the ledger, are the evidence; counters are read-then-write (F-20).

## 6.4 How individual and group evidence interact — and where they must stay apart

| Flow | Direction | Risk |
|---|---|---|
| Member counters → group counters → Group Health performance | individual → group | group totals mix members; a removed member's misses stay in the group's totals forever (counters never decrease) |
| Members' stored Trust → Group Health composition | individual → group | a group is scored by who its members are *by account age*, not by what the group did (Part 8) |
| Peers' stored Trust → each member's Group Behaviour (5%) | group → individual | **attributes others' standing to the member** |
| Group Health → early-payout gate for an individual | group → individual | a member's opportunity depends on group-level numbers they did not produce |
| Admin group dissolve → −0.15 to every member | group/admin → each individual | attribution error (F-05) |
| Leader's conduct → group | not measured | `leadership_score`, `group_leader_effectiveness` unpopulated |

**Rule to preserve:** an individual's record in one group must not be inferred from the group's totals, and the group's health must not be inferred from one member. Today the *score* mixes both; the underlying *rows* (per-member counters, per-cycle rows) could keep them apart if the obligation record were made immutable and per-cycle (roadmap P2).

## 6.5 Other group-level dimensions the founder listed

| Dimension | Present? |
|---|---|
| Default patterns | counters only; no per-cycle pattern analysis |
| Recovery patterns | none (recovery term hard-wired 0) |
| Participation | none beyond payments (voting/meeting/chat columns unpopulated) |
| Leadership behaviour | roles held only |
| Payout-cycle performance | `cycleCompletionRate` in Group Health = payouts done ÷ planned (a *platform execution* measure) |
| Group maturity | `current_cycle/12` capped; circles completed |
| Retention / stability | removal count only through counters and status history; no churn metric computed |
| Collective discipline | group contribution completion = group-level made ÷ (made+missed) |


---

# PART 7 — Trust Engine and Trust Score

## 7.1 Pipeline and trigger structure [V]

`triggerTrust(userId)` (`lib/trust.ts`) runs (a) after **every** `triggerGroupBehavior` — which itself runs after every capacity computation, which runs after every metrics computation, which runs after **every emitted signal** — and (b) nightly for all active accounts. It reads, then upserts one row per user and window (`trust_engine`, unique on `user_id, window_type`), with a `BEFORE UPDATE` history trigger [P].

Inputs read (all by `user_id`):
| Source | Fields |
|---|---|
| `behavioral_metrics` 30-day `combined` | success_ratio, failure_ratio, consistency_score, recency_weighted_score, current_streak, activity_frequency_score, stability_score, volatility_index, predictability_score, behavioral_class, signals_processed, is_cold_start |
| `behavioral_metrics` 30-day `group_savings` / `daily_utilities` rows | only *existence* (cross-context bonus) |
| `capacity_metrics` 30-day | capacity_score, cashflow_stability_score, income_rhythm_score, max_lump_sum_capacity, capacity_trend, is_cold_start |
| `group_behavior_metrics` lifetime | circle_multiplier, circles_completed, minimum_circles_reached, diminishing_returns_active |
| `accounts.created_at` | account age |
| `group_emergency_fund_debts` | count of debt events (all statuses) |
| previous `trust_engine` row | previous score, recovery/severe flags, EF penalty totals |

## 7.2 The calculation (reproduced exactly [X])

```
behaviour  = clamp01( ( 0.25·success_ratio + 0.20·consistency + 0.20·recency_weighted
                      + 0.15·(1 − failure_ratio) + 0.10·min(1, streak/10) + 0.10·min(1, frequency/2) ) × circle_multiplier )
capacity   = clamp01( 0.40·capacity_score + 0.30·cashflow_stability + 0.20·income_rhythm + 0.10·min(1, max_lump_sum/100,000) )
bonus      = 0.10 if (group_savings context ∧ daily_utilities context ∧ income_rhythm>0.5), 0.05 if any two, else 0
raw        = min(1, 0.65·behaviour + 0.35·capacity + bonus)
confidence = 0.15 (cold or <3 signals) · 0.45 (<10 signals) · 0.55 (account <30d) · 0.90 (≥20 signals ∧ ≥30d) · else 0.75
score      = raw × confidence − efPenalty(one-time per EF debt event, cumulative cap)
then:      rise capped at previous+0.10; fall capped at previous−0.08;          (per computation)
           capped by account-age maturity; capped by recovery cap if in_recovery_mode
```
- **Maturity (age) cap [X]:** <30d 0.12 · <90d 0.24 · <180d 0.40 · <365d 0.55 · <730d 0.70 · else 1.00. Executed ceilings with a perfect record: 10d→0.12, 45d→0.24, 100d→0.40, 200/300d→0.55, 400d→0.70, 800d→0.90 (confidence 0.90 is the effective ceiling).
- **Bands (`scoreToBand`):** <0.20 emerging, <0.40 known, <0.60 trusted, <0.80 respected, else elder. `maturity_stage` is a separate classification by score and age.
- **Hand check [X]:** for the "good" synthetic member: behaviour 0.78979, capacity 0.97700, bonus 0.10, raw 0.95531, confidence 0.75 (10 signals, age ≥ 30d), age cap 0.70 → stored 0.70 ("respected"). Every number matched the stored row.

## 7.3 Mechanism-by-mechanism status

| Mechanism | Implementation | Status | Note |
|---|---|---|---|
| Behaviour 65% / capacity 35% | as above | ACTIVE | arithmetic faithful (VC) |
| Cross-context bonus | existence of rows in other contexts | ACTIVE | a payout signal creates a "group savings context" → +0.05 (F-03) |
| Confidence dampening | multiplies the score | ACTIVE | volume/age based, not quality |
| Maturity (age) cap | by account age | ACTIVE | the dominant limiter in year one |
| Rise cap (+0.10) / fall cap (−0.08) | per computation | ACTIVE but **not time-bound** | [X] 0.20→0.30→0.40→0.50 in four calls (F-10) |
| `max_rise_30/90/180/365_days` | constants written to the row (0.08/0.18/0.30/0.43) | **DOCUMENTED-ONLY** | never enforced; read only by an admin view |
| Recovery mode / recovery cap | read from the previous row, written back | **INERT** | nothing sets `in_recovery_mode` true (F-11) |
| Severe violation | read and written back | **INERT** | same |
| Clean-cycles-after-failure | written back unchanged | **INERT** | |
| EF debt penalty | one-time per debt event, cumulative cap, never reversed | ACTIVE | by design permanent |
| Circle multiplier | ×1.0/0.8/0.6/0.5 by circles completed | ACTIVE | veterans get least behavioural weight |
| `diminishing_returns` (local var) | constant false | DORMANT (the stored field comes from GBM) | |
| Reliability prediction | constant 0 ("V2 only") | DOCUMENTED-ONLY | |
| Limits per band | `early_payout` true from "trusted"; `emergency_access` from "respected"; `emergency_loan_limit` ₦0/5k/20k/50k/100k | `early_payout` ACTIVE (gate); `emergency_access` raises an event; `emergency_loan_limit` **DORMANT** (admin view only) | F-13 |
| Promotion/demotion of bands | events `trust_band_changed`, `trust_score_declining` | ACTIVE (notifications) | |
| Historical score changes | history trigger + `inputs_snapshot` | ACTIVE | explainable as scores |

## 7.4 How behavioural evidence and capacity influence Trust — precisely

- **Behaviour** enters through the 30-day `combined` row, i.e. *all* signals of both products mixed. Group-obligation evidence is one signal type (+1.0 per successful contribution) among deposits/transfers/airtime. There is **no** group-obligation dimension, no miss, no timeliness.
- **Capacity** enters at 35% through four inputs that all derive from raw ledger flows. Payouts, refunds, rewards, customer deposits and single data points inflate it (F-09, F-21).
- **Group Behaviour** enters only through `circle_multiplier` (dampening) and circle counts — not its score. Group Behaviour's *score* reaches Identity and ranking, not Trust.
- Because every signal triggers a recomputation and the rise cap is per computation, a burst of activity can lift Trust faster than the design's time-scale suggests (F-10).

## 7.5 Decisions that read Trust

| Decision | Reads | Code |
|---|---|---|
| Early payout gate | `early_payout` (band ≥ trusted), `severe_violation`, `in_recovery_mode` (both inert), group health ≥ 60, in-group `made ≥ 2` and `missed = 0` | `rules.ts` ≈ L563–630 (**"on-time" counts all payments; missed>0 is permanent**, F-19) |
| Group creation | Trust score minimum, band-based contribution ceilings | `rules.ts` / `decisionSnapshots.ts` `CreateInputs` |
| Payout ranking (activation, succession) | Trust **band** as the 4th tie-break after Group Behaviour, consistency, completed history | `payoutRanking.ts`, `rules.ts rankPayoutOrder` |
| Promotion on default | scheduled recipient's lifetime `missed > 0` → swapped for a better-ranked candidate | `payoutEngine.ts` ≈ L1296–1330 (F-39) |
| Leadership eligibility (`group_lead_transfer`) | **only** outstanding EF debt and the leadership cap — no Trust, no behaviour, no tenure | `rules.ts` L698–727 (F-40) |
| Group composition risk | member Trust: ≥0.6 low, ≥0.4 medium, else high | `groupHealth.ts memberRiskCategory` |

## 7.6 Existing tests and their limits

No test asserts a *business* property of the score (that a miss lowers it, that a payout does not raise it, that one data point is not "perfect"). Tests prove plumbing and traceability: `tests/systemIntegration/full-chain-trace.test.ts` (a deposit traces through every layer: ids match, scales 0–1 vs 0–100 match, nothing orphaned); `tests/financialIdentity/*` (evidence references and snapshot parity); `scripts/verify_trust_and_groupbehavior_fixes.ts` (live script). Per the test file header: nightly pipelines are explicitly out of scope. **Test names are not evidence of business correctness.** (F-43)

---

# PART 8 — Group Health intelligence

## 8.1 What it computes [V `lib/groupHealth.ts`; X]

```
composition = Σ members: low(Trust≥0.6)·1.0 + medium(≥0.4)·0.6 + high·0.2   ÷ members   (missing Trust row → trust_score_at_join ?? 0 → high)
performance = 0.35·cycleCompletion + 0.35·contributionCompletion + 0.20·(1 − defaults/made) + 0.10·min(1, cycle/12)
health      = round(100·( 0.60·performance + 0.40·composition − efUsagePenalty ))
```
- `cycleCompletion` = payouts done ÷ planned cycles (re-based after renewal using `group_cycles`); `contributionCompletion` = group `made ÷ (made+missed)` (0.5 when no history); `defaults` = `groups.total_defaults`.
- Bands: ≥86 resilient, ≥71 healthy, ≥51 stable, ≥31 fragile, else unhealthy. A `group_health_snapshots` row per computation. Recomputed after each contribution, miss, payout, removal, and nightly.
- A separate `ef_risk_band` (debt ÷ EF balance ≥0.5 elevated, ≥1 critical) raises a leader alert only.

## 8.2 Account-age effects [X]

Because composition reads Trust and Trust is capped by account age, a perfect record can be "high risk" for the first 100 days and cannot be "low risk" until the account is older than a year (Trust ≥ 0.6 requires the 365-day cap to lift). Executed with five perfect members and perfect group performance: health **97** with 400-day accounts, **81** with 100-day accounts. Composition therefore partly measures *how long people have had Chiuba accounts*, not group conduct. Score 60 is the early-payout threshold; a brand-new forming group with no history scores roughly 30–40 (cycle completion is 0 once cycles are planned; composition is at best 0.2 for new accounts), so it could not pass the early-payout gate until it has history.

## 8.3 What Group Health measures, and what it must not be used to infer

| It measures | It must not be used to infer |
|---|---|
| a blend of: how long members have been on the platform and how their stored Trust rates them (40%); and cumulative group-level payment and payout counts (60%) | any individual member's reliability or willingness |
| group-level history since formation (counters never decrease) | the group's *current* condition after a bad member was removed |
| platform execution progress (`payouts done ÷ planned`) | member behaviour (a payout delayed by the platform lowers it) |

## 8.4 Misleading windows, duplicated signals, unsupported assumptions

- **Time window:** lifetime counters only; there is no recent-window health. Removing a defaulting member improves composition but the performance penalty remains (counters never decrease) — H-3.
- **Duplication:** the same behaviour reaches Health through counters *and* through members' Trust (which came from signals and capacity) *and* through the EF penalty (triple, by design L-7).
- **Unsupported assumptions:** "low trust = high risk" where low trust is often "new account"; unknown member = high risk; `defaultRate = total_defaults ÷ made` mixes different denominators; group performance measured by group counters, so one chronic non-payer is indistinguishable from several occasional ones.
- **Gates opportunity:** early payout requires health ≥ 60. Activation does **not** (`ENFORCE_ON_ACTIVATION=false`).

## 8.5 Relationship to Trust and Group Behaviour

Health reads **Trust** (composition) but not Group Behaviour; Group Behaviour reads **peers' Trust**, not Health; Identity reads Trust and Group Behaviour, not Health. Health and Group Behaviour share the same underlying counters. Neither feeds back into Trust directly, but Health gates early payout, which changes payout position, which changes the early-position term in Group Behaviour (L-3, self-limiting) and the payout signal that Trust rewards (L-1, circular).

---

# PART 9 — KYC and verified identity

*No actual BVN, NIN, document or secret appears in this report. Only structure and behaviour are described.*

## 9.1 What is collected and where

| Item | Mechanism | Storage | Notes |
|---|---|---|---|
| BVN **or** NIN | `verifyBVN/verifyNIN` (`lib/kyc/*`, VFD provider; mock mode in development) | `identity_verification.bvn_verified` **XOR** `nin_verified`, `verification_level=1`; `bvn_checks`/`nin_checks` (hash, `match_score`, status, provider); `profiles.bvn_hash/nin_hash` | the raw number is not stored by this code; one of the two suffices |
| Verified name | provider response `verifiedFullName` | `profiles.full_name` at account creation (`provisionChiubaAccount`) | **then editable by the user** (F-35) |
| Phone verification | OTP | `identity_verification.phone_verified`, event `phone_verified` | login identity |
| Liveness | `POST /auth/verify-liveness` | `selfie_verified`, `liveness_score` | provider-defined; mock in development |
| Selfie-to-ID match | returned by the provider as `matchScore` | **discarded** | F-31 |
| Device binding | P-256 public key per device | `devices` (public key, fingerprint) | one bound device; 24-hour outflow cap on replacement; feeds no intelligence |
| KYC tier | after sanctions screening | `kyc_profiles.kyc_tier` | drives CBN limits |
| Timestamps/provider | `identity_verification.updated_at`, `provider`, `provider_reference`; `bvn_checks.checked_at` | | |
| Date of birth, address, occupation, gender | `PATCH /auth/profile` (self-declared) | `profiles` | unverified |

## 9.2 Verified, user-provided and inferred — the three-way split the founder asked for

| Class | Items today |
|---|---|
| **Verified** (provider-accepted claim) | BVN/NIN status; verified name *at the time of verification*; liveness pass; phone OTP; bound device key |
| **User-provided** (unverified) | edited full name, date of birth, gender, address, occupation, language |
| **Inferred / computed** | KYC tier (rule + sanctions), `verification_level`, risk state, fraud score |
| **Not collected** | income, employer/business, source of funds, business registration, guarantors |

## 9.3 Security and integrity limitations

- **Hashing (F-29).** `routes/auth.ts` stores `sha256(value)` with no secret salt/pepper. The set of possible values is only 10¹¹ numbers; an attacker holding the hashes can test them offline. CLAUDE.md §17 states the hashes are "never recoverable" — **not supported**. Mitigations are available (a keyed hash, with a migration plan; the existing unsalted hashes cannot be re-keyed without the original values).
- **Uniqueness (F-30).** The code does not check for an existing hash before inserting, and the tracked migrations contain no unique index on either hash [V]. The prior audit reported two shared hashes among 14 sampled on Chiuba-dev [P]. Because BVN or NIN suffices, one person can hold two verified accounts (one of each).
- **Person-to-account link (F-31).** The verification takes the number; the selfie-to-ID match is discarded. The strength of "this holder is the BVN owner" is the provider's, and the VFD NIN-only answer is pending (D-S1-08).
- **Identity corrections (F-35).** `PATCH /auth/profile` accepts `fullName` and `dateOfBirth` with no re-verification, history or retention of the verified original. After an edit the platform can no longer show what the provider verified.
- **Account deletion** nulls the hashes (`20260716_account_deletion.sql`).
- **Duplicate identity risks:** multiple accounts via the other identifier; shared BVN/NIN; devices are per-user keys, not per-person identifiers. Any privilege tied to behaviour (early payout, ranking) is exposed to farming with extra identities until uniqueness is enforced.

## 9.4 Where KYC connects to the intelligence layer today

| Connection | Fact |
|---|---|
| KYC → money-movement rules | `rules.ts` reads `kyc_profiles.kyc_tier` (CBN limits) and `identity_verification.selfie_verified` (liveness gate) — ACTIVE |
| KYC → fraud/AML | `fraud.ts` reads `verification_level`; sanctions screening — ACTIVE |
| KYC → behaviour | admin KYC approval emits +0.15 *behaviour* signal; rejection a negative signal — ACTIVE (category confusion, F-05) |
| KYC → Trust | **none** (`admin.ts` comment: deliberate separation) |
| KYC → Financial Identity | **none** (F-24) |

---

# PART 10 — Financial Identity: the unified product

## 10.1 What `computeFinancialIdentity` does today [V; X]

Reads, in parallel: 30-day `combined` behavioural metrics; the **latest 100** `behavioral_signals`; 30-day capacity; 30-day Trust; lifetime Group Behaviour and its 30-day `circles_active`; the existing identity row; open `fraud_flags`. Computes
```
behaviour' = round(100·(0.35 consistency + 0.30 recovery_score + 0.20 predictability + 0.15 stability)) − min(25, 15·defaultRate + 7·utilityFailureRate + 8·freeRiderScore/100)
composite  = round( 0.30·Trust·100 + 0.25·behaviour' + 0.25·capacity·100 + 0.20·GroupBehaviour·100 )
class      = emerging <25 · developing <45 · established <65 · trusted <82 · institutional ≥82
confidence = points for row presence/volume: groups(25/12) + circles(20/10) + behaviour(15) + signals(15) + Trust(15) + capacity(10)
trajectory = class movement, else Trust delta ±8
```
Writes `financial_identities` (one row/user, `reputation_strength` = composite), `financial_identity_history` (only on class or trajectory change), `financial_identity_evidence` (4 rows per computation: trust, contribution pattern, payout behaviour [= renewal rate], capacity), traits, and a daily snapshot. **Consumers: admin screens and one coverage metric. No decision.**

## 10.2 Why one composite cannot be the identity

1. **It has no verified identity** (no KYC input) and no distinction among verified facts, observed patterns, calculated assessments and unknowns (F-24).
2. **It double counts** (F-25): nominal behaviour weight 0.25 + 0.30×0.65 = 0.445; capacity 0.25 + 0.30×0.35 = 0.355; group 0.20 (plus the circle multiplier inside Trust).
3. **It hides direction:** the same score can come from many causes. [X] missed-all 54, paid-half 53, paid-all 61.
4. **It inherits every upstream defect** (missing misses, payout-as-merit, payout-as-income, small-sample perfection).
5. **Its confidence is presence-based** (F-26).
6. **Its history is partial** (F-27).

## 10.3 Feasibility of separating the eight domains

| Domain (founder's list) | Where the evidence would come from | Already exists? | Feasible without new data? |
|---|---|---|---|
| **Verified identity** | `identity_verification`, `kyc_profiles`, hash checks, device binding, provider/time | stored, unused by Identity | Yes — as a *facts block*, timestamped, no score |
| **Observed financial history** | ledger, transactions, cycle rows, EF debts, rotations | yes | Yes, but obligation history needs an immutable log (F-20) |
| **Behavioural intelligence** | corrected signals/metrics (miss, late, recovered, post-payout) | partly | Needs D-S3-01/02 |
| **Financial capacity** | source-aware ledger, obligations, counterparty data | partly | Needs D-S3-03, provider data ([U]) |
| **Capital intelligence** | `capital_*` plus counterparty/purpose | stored, dormant | Needs D-S3-06, D-S3-16 |
| **Group intelligence** | per-member, per-cycle obligations; group conduct kept apart | counters only | Needs obligation log; keep individual and group apart |
| **Trust assessment** | an explainable function of the above with versioned rules | exists (blended inputs) | Needs corrected inputs and D-S3-09 |
| **Unknown / insufficient evidence** | explicit states, never numeric 0 or 1 | **absent** | Yes — design principle, D-S3-05 |

## 10.4 Relationships and the double-counting rule

```
 observed history ─► behaviour ─┐
        │                       ├─► Trust  (consumes behaviour + capacity; never re-counted elsewhere)
        ├──────────► capacity ──┘
        └─► group intelligence (individual rows kept separate from group rows)
 verified identity  ─► facts block (not scored; gates, explains confidence in the person)
 capital intelligence ─► feeds capacity only after provenance is defined
 EACH piece of evidence enters exactly one domain; Identity presents domains side by side with
 their own confidence and an explicit "unknown" list, and does NOT re-add Trust's inputs.
```
This is a **[PROPOSED]** structure; the repository does not contain it. Whether Chiuba should keep any composite at all is D-S3-08.

## 10.5 What Financial Identity must never present as fact

An inference is never a verified fact. Today the labels "established", "trusted", "institutional" and confidence "high" are score bands and counts of rows. They must not be shown to a lender as statements about the person.


---

# PART 11 — Intelligence flow and dependencies

Every row is a dependency **found in code** unless marked **[PROPOSED]** (does not exist) or **[ABSENT]** (a connection one might assume exists but does not).

## 11.1 Existing connections

| # | From → To | Mechanism and location | Notes |
|---|---|---|---|
| C-01 | route / job / webhook → `events` | `emitEvent()` in `lib/events.ts` | best-effort; failure returns `{id:null}` and the caller continues |
| C-02 | route / job → `transactions` + `ledger_entries` | `lib/ledger.ts` RPCs (`process_ledger_credit/debit`, `process_wallet_transfer`, `creditAccountsSplit`) | strong, atomic, immutable |
| C-03 | event → `behavioral_signals` | `emitSignal()` (`lib/signals.ts`) — **requires an event id** | missing event → no signal |
| C-04 | signal insert → `behavioral_metrics` | `triggerMetrics` (fire-and-forget) + nightly `runMetricsPipeline` | |
| C-05 | metrics → capacity | `metrics.ts triggerMetrics` → `triggerCapacity` | |
| C-06 | capacity → Group Behaviour → Trust | `capacity.ts triggerCapacity` → `triggerGroupBehavior` → `triggerTrust` (`groupBehavior.ts` L526–535) | one chain per signal |
| C-07 | capacity → Capital Intelligence | `capacity.ts` → `triggerCapitalIntelligence` (RPC `process_capital_intelligence_ingestion`) | nightly reconciliation backstop |
| C-08 | ledger → capacity | `capacity.ts computeCapacityForUser` reads `ledger_entries` (amount/type/date/balances only) | no `transactions`, no source |
| C-09 | Trust ← metrics, capacity, GBM, account age, EF debts | `trust.ts triggerTrust` | see §7.1 |
| C-10 | GBM ← member counters, rotation records, peers' Trust, EF debts | `groupBehavior.ts computeGroupBehaviorForUser` | peers' *stored* Trust |
| C-11 | Group Health ← group counters, member Trust, cycles, EF | `groupHealth.ts computeGroupHealth` | writes `groups.group_health_score` and `group_health_snapshots` |
| C-12 | Financial Identity ← Trust, metrics (30d combined), latest 100 signals, capacity, GBM, fraud flags | `financialIdentity.ts computeFinancialIdentity` (nightly 02:00) | no KYC |
| C-13 | Trust → early-payout gate | `rules.ts getUserEarlyPayoutSignals` reads `trust_engine.early_payout/severe_violation/in_recovery_mode` | two of three inputs inert |
| C-14 | Group Health → early-payout gate | `rules.ts getGroupHealthScore` (≥ 60) | |
| C-15 | member counters → early-payout gate and promotion | `rules.ts` ≈ L611–625; `payoutEngine.ts` ≈ L1296–1330 | `missed > 0` permanent |
| C-16 | GBM + counters + Trust band → payout order and succession | `rules.ts rankPayoutOrder`; `payoutRanking.ts payoutRankCriteria`; `decisionSnapshots.ts` records it (OFF) | |
| C-17 | Trust score/band → group creation | `rules.ts` `group_create` | |
| C-18 | EF debts → join, lead-transfer, create | `rules.ts` | |
| C-19 | KYC → money movement | `rules.ts` reads `kyc_profiles.kyc_tier`, `identity_verification.selfie_verified` | |
| C-20 | KYC → fraud/AML | `fraud.ts`, `sanctionsScreening.ts` | |
| C-21 | admin KYC decision → behavioural signal | `routes/admin.ts` ≈ L561 | identity fact enters as behaviour |
| C-22 | Trust / GBM / Health / Identity → AI layer | `lib/ai/aiEvidenceResolver.ts`, `trustIntelligence.ts` | observer only |
| C-23 | Identity → admin screens / metric | `routes/admin.ts`, `routes/adminOps.ts`, `businessMetrics.ts` | no decision |
| C-24 | `scheduler.ts` | nightly metrics 01:30, capacity 01:45, Group Behaviour 01:50, Trust 01:55, Identity 02:00, Capital reconciliation 02:05 and rollup 02:10 (times taken from code comments and the methodology note) | ordering matters |
| C-25 | decision recorders → `decision_snapshots` | Stage 2, switch OFF | |

## 11.2 Connections that do **not** exist (assumed by names, absent in code)

| # | Conceptual link | Reality |
|---|---|---|
| A-01 | Missed contribution → behavioural signal | **absent** (event + counter only) |
| A-02 | Capital Intelligence → capacity / Trust / ranking / eligibility | **absent** |
| A-03 | KYC / verified identity → Financial Identity | **absent** |
| A-04 | KYC → Trust | **absent** (deliberate, per comment) |
| A-05 | Group Health → Group Behaviour or Trust | **absent** |
| A-06 | Group Behaviour *score* → Trust | **absent** (only multiplier and circle counts) |
| A-07 | Financial Identity → any eligibility decision | **absent** |
| A-08 | Device binding → any score | **absent** |
| A-09 | Obligation timeliness / amount → any score | **absent** |
| A-10 | Payout conduct after receipt → any score | **absent** (columns exist, nothing writes them) |
| A-11 | Trust `emergency_loan_limit` → any lending flow | **absent** (dormant output) |
| A-12 | Counterparty identity of deposits → anything | **absent** (not recorded) |

## 11.3 Proposed relationships (labelled; none implemented, none approved)

| # | Proposal | Needs |
|---|---|---|
| P-01 | Append-only obligation log (every status change; recovery as a linked later row) | D-S3-13 |
| P-02 | Group-obligation evidence as a distinct dimension (miss, late, recovered, amount) | D-S3-01 |
| P-03 | Payout receipt neutral; capacity excludes payout/refund/reward | D-S3-02, D-S3-03 |
| P-04 | Capacity reads source classification from Capital Intelligence | D-S3-03, D-S3-06 |
| P-05 | Verified-identity facts block inside Financial Identity | D-S3-08 |
| P-06 | Unknown as an explicit state | D-S3-05 |

---

# PART 12 — Future financial applications

*Nothing here is built or activated. For each application: what must be true, what exists, what is missing, and the risk of using today's numbers.*

| Application | Evidence required | Available today | Missing | Risk of relying on current calculations |
|---|---|---|---|---|
| **Personal lending** | verified identity (one person, one record); income and obligations; timely repayment history; severity/recovery of past defaults; outcome-calibrated risk | verified-status flags (BVN/NIN, liveness); ledger; group payment history (counters, per-cycle rows overwritten) | income/source of funds; uniqueness; timeliness; miss/recovery as evidence; calibration | missed obligations invisible; payouts read as income; unknown read as good; identity not verified in the record |
| **Trader / merchant lending** | separation of business turnover from personal and third-party money; customer receipts; supplier payments; stock cycle | wallet flows; capital lots by transaction type | counterparty/purpose; business wallet or tagging; merchant records | pass-through money inflates capacity and dwell time exactly for this segment |
| **Inventory financing** | purchase-to-sale cycle length, turnover, margin, repayment source tied to sales | none | all of it | capital dwell time is a FIFO artefact, not stock turn |
| **Working-capital financing** | predictable inflows (customers), seasonality, short-term obligations | inflow dates, amounts (unfiltered) | source/customer evidence; seasonal model; obligations view | rhythm and stability score perfect on two data points |
| **Business cash-flow assessment** | categorised inflows/outflows over ≥ 6–12 months, business vs personal | ledger | categories, counterparty, history length | single-wallet, uncategorised; contributions counted as outflow |
| **Credit limits** | repayment capacity net of obligations, risk grade | `max_lump_sum_capacity` (70% of peak balance), `sustainable_repayment_size` (dormant), `emergency_loan_limit` (dormant) | defensible affordability model | a single payout or deposit sets "capacity"; limits derive from an unvalidated band |
| **Repayment capacity** | free cash after obligations | net cash flow × 0.5 | owed/committed/available | direction-of-error: honouring group obligations lowers it |
| **Risk assessment** | calibrated probability of default from real outcomes | no outcome labels at scale; test data only | calibration, backtesting | scores have never been validated against a real default |

**Preconditions common to all:** the P0 corrections (Part 14.4); verified identity in the record; immutable obligation history; real-customer outcome data; a legal/regulatory review; and a founder decision that a particular output is fit for a particular decision. No lending model, threshold or approval is proposed here.

---

# PART 13 — Data quality, confidence and explainability

## 13.1 The four evidence states the system must tell apart

| State | Meaning | How the code handles it today |
|---|---|---|
| **Good evidence** | verified, recent, sufficient | indistinguishable from the rest; no quality field |
| **Bad evidence** | present but wrong, disputed or misclassified | not represented (e.g. a provider reversal scored against the member; a payout as income) |
| **Insufficient evidence** | too little to conclude | partly: metrics `is_cold_start` (<5 signals), capacity (<3 rows), Trust `confidence` (0.15–0.90); **but** several formulas return *perfect* values on 1–2 points (F-09, F-14) |
| **No evidence** | nothing recorded | mostly numeric 0 (Trust inputs default to 0; Health: missing Trust → 0 → "high risk"; Identity default rate → 0 = "no defaults"), sometimes numeric 1 (GBM consistency) |

**Absence of negative evidence is converted into positive evidence in:** capacity stability/rhythm on few points; GBM consistency with no or single-group data; Identity `defaultRate ?? 0`; Identity confidence from row existence; legacy groups with no schedule classed "on time".

## 13.2 Catalogue

| Topic | Finding |
|---|---|
| **Missing evidence** | missed/late/recovered signals; amount; counterparties; post-payout conduct; the original verified name after an edit |
| **Stale evidence** | peers' stored Trust (≤ 1 day); fire-and-forget failures reconciled nightly; frozen accounts skipped by capacity; Identity uses the latest 100 signals of any age; `free_rider_score` on one row |
| **Disputed evidence** | support/chargeback outcomes exist (`CHARGEBACK_DENIED` signal) but there is no "disputed" flag on a score input; AML cases cleared emit +signals |
| **Duplicate events** | money duplicates are prevented (idempotency keys, atomic claims). Signals are idempotent per transaction+rule+user. Counters have no equivalent protection (read-then-write). Events are idempotent only when a `transactionId` exists |
| **Incorrect classifications** | provider reversal as member negative; payout as positive; KYC as behaviour; Capital reversal tag timing |
| **Reversed transactions** | reversal entries exist; Capital Intelligence tags only if already reversed at ingestion; reversal not scored as a recovery of anything |
| **Incomplete histories** | obligation rows overwritten; renewal clears per-rotation member fields; removal evidence overwritten before Phase 2; no transaction-state history |
| **Confidence calculations** | Trust: volume/age bands; Identity: presence points; capacity: `min(1,n/20)·(1−0.5·CV)`; none measures quality or recency |
| **Insufficient sample sizes** | 5-signal / 3-row thresholds; no minimum on rates computed from 1–2 points |
| **Historical corrections** | no supported correction path for a contribution or payout (admin reversal rejects those types) [P] |
| **Evidence provenance** | Identity evidence rows carry `evidence_reference` to the source row (live-confirmed uuid); Trust `inputs_snapshot`; decision snapshots (OFF) |
| **Decision explanations** | score explanations: yes (stored inputs). Decision explanations: only with Stage 2 on. Obligation-conduct explanations: not possible after overwrite |

## 13.3 Events as evidence (F-33)

- `emitEvent` is **best-effort**: on failure it logs "[AUDIT FAILURE]" and returns an object with `id: null`. Callers continue. `emitSignal` then skips (no event id). So a transient event failure silently removes *both* the event and the signal for that action.
- The hash is `sha256(eventType:aggregateId:payload:previousHash:Date.now())`. `Date.now()` is **not stored**, so the hash cannot be recomputed from the row to prove the payload is unchanged. `verifyChainIntegrity` checks only that each `previous_hash` equals the prior row's `hash` (linkage), not content.
- The chain is per aggregate; two concurrent emits for one aggregate can both read the same last hash and fork the chain (no lock).
- Protection of `events` rests on a row-level-security policy that the backend's service role bypasses [P].

## 13.4 Explainability verdict

| Question | Answer |
|---|---|
| Can a score be explained from stored inputs? | Yes (Trust `inputs_snapshot`; history rows) |
| Can it be explained in terms a person or lender understands ("paid 9 of 10 obligations on time")? | **No** — the inputs mix domains |
| Can a past *decision* (payout order, succession) be explained with the evidence available then? | Only with `ENABLE_DECISION_SNAPSHOTS` on |
| Can obligation conduct be reconstructed? | Only roughly, from counters and events |


---

# PART 14 — Complete findings and founder decisions

## 14.1 Component-by-component record

Format per component: **Purpose · Implementation · Tables/fields · Functions · Inputs → outputs · Downstream · Tests and limits · Verified defects · Missing · Implications · Decisions.**

### K-1 Financial events and evidence foundation
- **Purpose:** be the authoritative record of what happened.
- **Implementation:** `transactions` + ledger RPCs (`lib/ledger.ts`), `lib/idempotency.ts`, `lib/events.ts`, `routes/groups.ts`, `lib/groupCycles.ts`, `lib/payoutEngine.ts`, `routes/webhooks.ts`.
- **Tables:** `transactions, ledger_entries, payment_references, transaction_attempts, accounts, events, group_cycles, group_cycle_contributions, group_members, group_emergency_fund_debts(+_repayments), group_rotations, group_rotation_members, group_member_status_history`.
- **Inputs→outputs:** user/provider/job actions → durable records.
- **Downstream:** every other component.
- **Tests:** strong money tests (`tests/transactions`, `tests/groupSavings`, `tests/evidence`, `tests/reconciliation`); they prove money integrity and claims, not interpretation.
- **Defects:** F-20 (obligation overwritten), F-33 (events), F-36 (payer unknown), F-38 (legacy on-time).
- **Missing:** immutable obligation log; counterparty on deposits; a correction path for contributions/payouts.
- **Implications:** money safe; behavioural record of obligations not yet defensible to a lender.
- **Decisions:** D-S3-13, D-S3-03 (and ADDITIONAL D-S3-16).

### K-2 Behavioural signals
- **Purpose:** turn events into comparable observations.
- **Implementation:** `lib/signals.ts` (`emitSignal`, `enrichUserSignals`, decay), 25 `RULES`.
- **Tables:** `behavioral_signals` (79 columns), `rule_definitions`.
- **Inputs→outputs:** event + params → one fixed-value row → metrics/Identity.
- **Downstream:** `metrics.ts`, `financialIdentity.ts`, `rules.ts` ≈ L896 (free-rider read).
- **Tests:** plumbing (idempotency, saturation) only.
- **Defects:** F-01, F-02, F-03, F-04, F-05, F-06, F-34, F-37.
- **Missing:** miss/late/recovered/amount/post-payout signals; timeliness; 30 columns and 17 parameters unpopulated.
- **Implications:** evidence feeding Trust is activity-weighted, not obligation-weighted.
- **Decisions:** D-S3-01, D-S3-02, D-S3-04, ADDITIONAL D-S3-14.

### K-3 Time-based memory (metrics)
- **Purpose:** summarise behaviour over windows with recency.
- **Implementation:** `lib/metrics.ts` `computeAndUpsert` (windows, ratios, consistency, streaks, recovery, three decays, predictability, class); nightly `runMetricsPipeline`; history triggers.
- **Tables:** `behavioral_metrics` (+`_history`).
- **Defects:** F-07, F-08, F-12 (30-day memory).
- **Missing:** obligation-level memory.
- **Decisions:** D-S3-05, D-S3-09.

### K-4 Financial capacity
- **Implementation:** `lib/capacity.ts`; nightly `runCapacityPipeline`.
- **Tables:** `capacity_metrics` (+history).
- **Defects:** F-09, F-21, F-42 (dormant outputs), F-44 (no owed/committed/available), F-45 (unpaged fetch, frozen accounts skipped).
- **Missing:** source awareness, counterparties, obligations, business/personal.
- **Decisions:** D-S3-03, D-S3-05, ADDITIONAL D-S3-16.

### K-5 Capital Intelligence
- **Implementation:** RPC `process_capital_intelligence_ingestion`, `lib/capitalIntelligence.ts`, jobs `capital_intelligence_reconciliation`, `capital_retention_rollup`.
- **Tables:** `capital_lots, capital_deployments, capital_intelligence_cursor, capital_retention_metrics`.
- **Tests:** `tests/capitalIntelligence/*` (ingestion RPC incl. split/idempotent/concurrent/reversal-at-ingestion, retention, backstop, wrapper) — they verify the **allocation mechanics**, not the meaning of dwell time.
- **Defects:** F-22. **Missing:** definition (F-23), provenance, ownership, consumer.
- **Decisions:** D-S3-06, D-S3-03, ADDITIONAL D-S3-16.

### K-6 Group Behaviour
- **Implementation:** `lib/groupBehavior.ts`, `lib/rotationCredit.ts`, `lib/migrationTrustBoundary.ts`.
- **Tables:** `group_behavior_metrics` (+history).
- **Tests:** none on formula correctness.
- **Defects:** F-14, F-15, F-16, F-17. **Missing:** recovery, participation, leadership conduct, per-cycle history.
- **Decisions:** D-S3-10, D-S3-11, D-S3-01.

### K-7 Trust Engine
- **Implementation:** `lib/trust.ts`.
- **Tables:** `trust_engine` (+history; 85 columns per prior audit).
- **Defects:** F-09 (input), F-10, F-11, F-12, F-13. **Verified correct:** arithmetic, caps, confidence.
- **Missing:** group-obligation dimension; time-bound rate limits; working recovery/severe mechanisms.
- **Decisions:** D-S3-01, D-S3-05, D-S3-09, D-S3-12.

### K-8 Group Health
- **Implementation:** `lib/groupHealth.ts`.
- **Tables:** `groups.group_health_score, ef_risk_band`, `group_health_snapshots`.
- **Defects:** F-18 (age-bound composition, unknown = high risk, permanent counters). **Missing:** recent-window health, current-obligation view.
- **Decisions:** D-S3-10.

### K-9 KYC and verified identity
- **Implementation:** `routes/auth.ts`, `lib/kyc/*`, `lib/deviceBinding.ts`, `lib/sanctionsScreening.ts`, `lib/fraud.ts`.
- **Tables:** `identity_verification, kyc_profiles, bvn_checks, nin_checks, profiles, devices, fraud_flags`.
- **Tests:** auth/OTP/device tests; none connect KYC to intelligence.
- **Defects:** F-24 (not in Identity), F-29, F-30, F-31, F-35. **Missing:** keyed hash, uniqueness, correction history, match-score retention.
- **Decisions:** D-S3-07, D-S3-08, ADDITIONAL D-S3-15.

### K-10 Financial Identity
- **Implementation:** `lib/financialIdentity.ts`; nightly.
- **Tables:** `financial_identities, financial_identity_history, financial_identity_evidence, financial_identity_traits, financial_identity_snapshots`.
- **Tests:** `tests/financialIdentity/*` (evidence references, snapshot parity), `tests/systemIntegration/full-chain-trace.test.ts` — **plumbing only**.
- **Defects:** F-24…F-28 (F-28 is a protection: no decision consumer).
- **Decisions:** D-S3-08, D-S3-05.

### K-11 Eligibility and ranking decisions
- **Implementation:** `lib/rules.ts` (`enforceRules`, `rankPayoutOrder`), `lib/payoutRanking.ts`, `lib/payoutEngine.ts`, `lib/decisionSnapshots.ts`.
- **Defects:** F-19, F-39, F-40. **Verified correct:** evidence-based rotation completion (F-41).
- **Decisions:** D-S3-11, D-S3-10, D-S3-13.

## 14.2 Master findings register

*IDs F-01 … F-32 are those of the Stage 3 audit (unchanged). F-33 … F-45 are new in this document. "Prior" = earlier internal report reference (`ARCH` = `CHIUBA_CORE_INTELLIGENCE_ARCHITECTURE_AUDIT.md`, `INT` = `CHIUBA_CORE_INTELLIGENCE_INTEGRITY_REVIEW.md`). Class codes: VC, DEF, INT, INC, INS, DOC, DEC.*

| ID | Class | Finding | Source (file · function) | Database objects | Tests | Prior | Decision |
|---|---|---|---|---|---|---|---|
| F-01 | DEF/INC | Missed contribution emits no behavioural signal | `signals.ts RULES`; `groupCycles.ts` | `group_cycle_contributions`, `events`, `group_members` | none asserts it | ARCH §2.2, §4, §14; register D-S2-11 | D-S3-01 |
| F-02 | DEF/DOC | Late/recovered = on-time; timeliness/amount absent; mislabelled consistency rate | `routes/groups.ts` ≈ L880–905; `signals.ts` | `behavioral_signals.contribution_*` | none | ARCH §2.1, §4 | D-S3-01 |
| F-03 | INT | Payout is positive behaviour, cross-context bonus, and income | `payoutEngine.ts` ≈ L768; `trust.ts` L189–207; `capacity.ts` | `behavioral_signals`, `ledger_entries`, `capacity_metrics` | none | ARCH §6, §7, L-1 | D-S3-02, D-S3-03 |
| F-04 | INC | No monetary magnitude in signals | `signals.ts` | `behavioral_signals` | none | ARCH §4 | D-S3-05 |
| F-05 | INT | Admin dissolve, provider reversals, KYC approval scored as member behaviour | `routes/admin.ts` ≈ L1473, L561; `outwardPayments.ts`; `withdrawalRelease.ts` | `behavioral_signals` | none | ARCH L-11 | D-S3-04 |
| F-06 | INT | "Default" counts failed payment attempts; recovery rate inflated | `signals.ts computeUserDefaultMetrics` | `transactions`, `behavioral_signals.user_default_*` | none | INT | D-S3-01 |
| F-07 | INT | Consistency = 1 − stdev of signal values | `metrics.ts` L167–172 | `behavioral_metrics.consistency_score` | none | ARCH §4 | D-S3-05 |
| F-08 | INT | Recovery = next signal positive, any product | `metrics.ts` L243–268; `trust.ts` L223 | `behavioral_metrics.recovery_*` | none | ARCH §4 | D-S3-01 |
| F-09 | DEF | Small samples score perfect (stability, rhythm) | `capacity.ts` L165–174 | `capacity_metrics` | none | new | D-S3-05 |
| F-10 | DEF/DOC/DEC | Rise/fall caps per computation; `max_rise_*` not enforced | `trust.ts` L14–17, L320–328, L436–439 | `trust_engine.max_rise_*` | none | corrects ARCH §7 | D-S3-09 |
| F-11 | INC | Recovery mode and severe violation never set | `trust.ts` L285–340; `rules.ts` L563–585 | `trust_engine.in_recovery_mode/severe_violation` | `scripts/verify_defect2_partB_investigation.ts` reads default | new | D-S3-09 |
| F-12 | DEC | Trust reads 30 days only | `trust.ts` L144–150 | `behavioral_metrics` | none | ARCH §5 | D-S3-09 |
| F-13 | INC/DEC | Dormant `emergency_loan_limit` / `emergency_access` | `trust.ts limitsForBand` | `trust_engine.emergency_loan_limit` | none | new | D-S3-12 |
| F-14 | DEF | GBM consistency = 1.0 for no data / one group / uniform failure | `groupBehavior.ts` L225–237 | `group_behavior_metrics.consistency_across_groups` | none | new | D-S3-05 |
| F-15 | DEF | "30-day" GBM row = lifetime counters | `groupBehavior.ts` L90–106, L143–144 | `group_behavior_metrics` | none | new | D-S3-10 |
| F-16 | DOC | Mislabelled GBM/Identity fields | `groupBehavior.ts` L183, L219; `financialIdentity.ts` (evidence array) | `recovery_events`, `renewal_rate`, evidence `payout_behavior` | none | ARCH §8 | — |
| F-17 | INT/DEC | Peer trust, assigned position, creator/leader points in a behaviour score | `groupBehavior.ts` L200–214, L244–246, L278 | `group_behavior_metrics` | none | ARCH §8, L-3, L-4 | D-S3-11 |
| F-18 | INT/DEC | Health composition = account age; unknown = high risk; counters permanent | `groupHealth.ts` L60–63, L99–102 | `groups`, `group_health_snapshots` | `group-health-renewal.isolated.test.ts` (renewal only) | ARCH §9 (refined) | D-S3-10 |
| F-19 | INT/DEC | Early payout: "on-time" counts all; `missed>0` permanent | `rules.ts` ≈ L611–625 | `group_members.total_contributions_*` | none | ARCH §11; D-S2-08b | D-S3-11 |
| F-20 | INC | Obligation overwritten; counters read-modify-write | `routes/groups.ts` ≈ L688–715; `groupCycles.ts` | `group_cycle_contributions`, `group_members` | none | ARCH §3 E-1, E-2, L-9 | D-S3-13 |
| F-21 | INT | Capacity cannot tell income from movement | `capacity.ts` L134–141, L359–363 | `ledger_entries`, `capacity_metrics` | none | ARCH §6 | D-S3-03 |
| F-22 | INC/DOC | Capital Dwell: FIFO convention; reversal tag at ingestion; no consumer | RPC `process_capital_intelligence_ingestion`; `capitalIntelligence.ts` | `capital_*` | `tests/capitalIntelligence/*` | ARCH §6 | D-S3-06 |
| F-23 | DEC | Original Capital Dwell Time definition not in the repository | — | — | — | new | D-S3-06 |
| F-24 | INC | Identity has no verified-identity input | `financialIdentity.ts` L149–226 | `financial_identities` | `tests/financialIdentity/*` | ARCH §10 | D-S3-08 |
| F-25 | DEF | Identity double counts (0.445/0.355/0.20) | `financialIdentity.ts` L31–36, L304–309; `trust.ts` | `financial_identities` | none | ARCH L-5 | D-S3-08 |
| F-26 | DEF | Identity confidence = row presence | `financialIdentity.ts` L82–104, L312–319 | `financial_identities.confidence_level` | none | ARCH §10 | D-S3-05 |
| F-27 | INC | Identity history partial | `financialIdentity.ts` L383–400 | `financial_identity_history` | `reputation-strength-snapshot.test.ts` | ARCH §10 | D-S3-08 |
| F-28 | VC | No decision consumes Identity today | search | — | — | ARCH §10 | — |
| F-29 | DOC/INT | BVN/NIN hash unsalted SHA-256 over 10¹¹ values | `routes/auth.ts` ≈ L378–386 | `bvn_checks`, `nin_checks`, `profiles.*_hash` | none | new | D-S3-07 |
| F-30 | INC | No uniqueness check/constraint on BVN/NIN hash; BVN-or-NIN suffices | `routes/auth.ts` | same | none | ARCH §12 | D-S3-07 |
| F-31 | INS | Person-to-account link rests on the provider; match score discarded | `routes/auth.ts` L514–540; `lib/kyc/types.ts` | `identity_verification` | none | ARCH §12 | D-S3-07; D-S1-08 |
| F-32 | INF | Profile fields self-declared; no income/source of funds | `routes/auth.ts` L1172–1200 | `profiles` | none | new | D-S3-08 |
| F-33 | DEF/INS | Events best-effort; hash non-reproducible; linkage-only verification; chain can fork | `lib/events.ts` L137–195, L284–312 | `events` | none | ARCH E-3 | D-S3-13 |
| F-34 | INC | 30 unreferenced signal columns, 17 parameters never passed, 2 rules never emitted | `signals.ts`; schema | `behavioral_signals` | none | new | D-S3-14 |
| F-35 | DEF/INC | Verified name and DOB editable without history | `routes/auth.ts` L1172–1200 | `profiles.full_name/date_of_birth` | none | new | D-S3-15 |
| F-36 | INS | Inbound deposit payer not recorded | `routes/webhooks.ts handleInboundCredit`; `PaymentProvider.ts` L40–52 | `transactions.metadata` | `webhook-inbound-credit.test.ts` (flow) | new | D-S3-16; D-S1-08 |
| F-37 | INT/INC | Free-rider enrichment mutates one signal row; any payout + zero contributions = 100 | `signals.ts enrichUserSignals` | `behavioral_signals.free_rider_score` | none | new | D-S3-04 |
| F-38 | INT/INS | Groups with no schedule row classify every payment as on time | `groupCalendar.ts classifyContributionTiming` L108–110 | `group_cycles` | none located | new | D-S3-05 |
| F-39 | DEC | Promotion on default uses the lifetime counter | `payoutEngine.ts` ≈ L1296–1330 | `group_cycles`, `group_members` | `migrated-promotion.isolated.test.ts` | ARCH §11 | D-S3-11 |
| F-40 | INC/DEC | Leadership eligibility checks only EF debt and leadership cap | `rules.ts` L698–727 | `group_members`, EF debts | `leadership-cap.*`, `leader-succession.test.ts` | ARCH §11 | D-S3-11 |
| F-41 | VC | Rotation completion is evidence-based (verified vs attested turns) | `rotationCompletion.ts evaluateRotationCompletion` | `group_rotations`, `group_rotation_members`, ledger | `rotation-completion.isolated.test.ts` | ARCH §2.7 | — |
| F-42 | INC | Dormant capacity outputs (percentile, safe contribution, sustainable repayment, financial load; `repayment_pressure_ratio` null) | `capacity.ts` L229–246, L319 | `capacity_metrics` | none | new | D-S3-03 |
| F-43 | DEF | Tests prove plumbing, not business correctness of any score | `tests/**` | — | `full-chain-trace`, `tests/financialIdentity/*` | new | — |
| F-44 | INC | No per-person owed / committed / available view | `capacity.ts` | — | none | new | D-S3-03 |
| F-45 | INS/DEF | Capacity fetches the whole ledger unpaged; skips frozen accounts | `capacity.ts` L348–365 | `ledger_entries` | none | new | D-S3-03 |

## 14.3 Founder decisions

### The thirteen existing decisions (preserved, unchanged, all OPEN)

| ID | Decision |
|---|---|
| **D-S3-01** | Should missed, late and recovered contributions become behavioural evidence in their own group-obligation dimension (not blended into "combined")? How should they weigh, and does a recovery add evidence while the original miss stays permanently visible? |
| **D-S3-02** | Payout receipt: neutral (no signal) and excluded from capacity income? What evidence of conduct *after* a payout should count instead? |
| **D-S3-03** | Capacity: filter inflow by source using the existing Capital Intelligence classification? How should third-party credits (`external_deposit`) be treated, given they cannot be proven to be the holder's own? |
| **D-S3-04** | Who bears an admin group dissolve and provider-caused reversals: nobody (no member signal)? KYC approval: an identity fact, not behaviour? |
| **D-S3-05** | Unknown versus good: for too little data, should metrics return "unknown" (not 1.0) and should Identity confidence reflect data quality, volume and recency? |
| **D-S3-06** | Capital Dwell Time: what was the original product definition and intended use (trust, capacity, lending)? Should it remain observer-only? |
| **D-S3-07** | BVN/NIN hash: adopt a keyed hash for new records and a uniqueness rule (and a plan for the existing unsalted hashes and shared hashes)? Is one verified identity per person a hard requirement before any behaviour-based privilege? |
| **D-S3-08** | Financial Identity: keep one composite, or expose verified facts, observed patterns, calculated assessments and unknowns as separate, versioned domains with KYC evidence included? |
| **D-S3-09** | Memory: should Trust keep reading only 30 days, or also lifetime behaviour? Are rise and fall limits per time (as the stored columns imply) or per computation? |
| **D-S3-10** | Group Health: should composition depend on account age and peers' Trust, should unknown be "unknown", and should it keep gating early payout? (links D-S2-08, prior audit decision 8) |
| **D-S3-11** | Early payout and ranking: the permanent `missed > 0` block and the payout-priority terms inside Group Behaviour (links D-S2-08b). |
| **D-S3-12** | Remove or keep dormant the Trust `emergency_loan_limit` and `emergency_access` outputs until a lending policy exists? |
| **D-S3-13** | Immutability of obligation history, events and signals (prior audit decisions 10–13). |

### Additional decisions (genuinely new; proposed; NOT merged into the above)

| ID | Why it is needed | Decision |
|---|---|---|
| **D-S3-14 (ADDITIONAL)** | 30 designed signal columns and 17 parameters have no implementation (F-34); several (post-payout outflow, reinvestment, seasonal dip, income–contribution correlation) are exactly the evidence the founder's principles call for | Which of these designed-but-unbuilt signals belong in the intended product, which should be retired, and in what order should any be built? |
| **D-S3-15 (ADDITIONAL)** | Verified name and date of birth can be edited with no history (F-35), so the verified original is lost | What is the identity-correction policy: are verified fields locked after KYC, corrected only through a re-verification, and must the original and every change be retained? |
| **D-S3-16 (ADDITIONAL)** | Traders' wallets carry customers' and suppliers' money; inbound deposits record no payer (F-36); inventory/working-capital lending is impossible without separating business, personal and third-party money | Will Chiuba separate business from personal money (separate wallets or tags), and will it capture the payer/payee identity and purpose of flows, to the extent the provider supplies it (depends on D-S1-08)? |

## 14.4 Prioritised remediation roadmap (no work started)

*Order follows the founder's principle: protect and preserve evidence → capture the right evidence → interpret it correctly → decide with it → audit it. Each step is its own impact analysis and approval; frozen areas need explicit authorisation. Nothing recomputes or backfills history; new capture is prospective, versioned and shadow-tested before it affects anyone.*

| Priority | Step | Findings | Depends on | Notes |
|---|---|---|---|---|
| **P0-a** | "Too little data" returns **unknown**, not 1.0 (capacity stability and rhythm, GBM consistency, Identity confidence, default rate) | F-09, F-14, F-26, F-38 | D-S3-05 | small, local, high value; remove perfect-on-one-point |
| **P0-b** | Missed, late and recovered contributions captured as group-obligation evidence, additively, as a new model version | F-01, F-02, F-06, F-08 | D-S3-01 | shadow first; no history rewritten |
| **P0-c** | Payout receipt neutral; capacity ignores payouts/refunds/rewards (via source classification) | F-03, F-21 | D-S3-02, D-S3-03 | |
| **P0-d** | Financial Identity stops implying verified identity: relabel classes, add a **verified-facts block** from KYC, show domains separately | F-24, F-25, F-26 | D-S3-08 | |
| **P0-e** | Keyed hashing for new BVN/NIN values, uniqueness rule, and no further overwrite of verified fields | F-29, F-30, F-35 | D-S3-07, D-S3-15 | existing unsalted hashes cannot be re-keyed |
| **P1-a** | "30-day" GBM window truly 30 days (or renamed); rename mislabelled fields | F-15, F-16 | D-S3-10 | |
| **P1-b** | Rate limits per time, not per computation (or document) | F-10, F-11 | D-S3-09 | |
| **P1-c** | Stop attributing admin dissolve and provider reversals to members; free-rider enrichment rule | F-05, F-37 | D-S3-04 | |
| **P1-d** | Documentation corrections (BVN/NIN "never recoverable", Capital reversal tagging, "on-time" early-payout wording, register "audit" status) | F-22, F-29, F-19 | — | text only |
| **P1-e** | Group Health: unknown instead of 0; decide on age coupling | F-18 | D-S3-10 | |
| **P1-f** | Business-correctness tests for every formula (e.g. a miss lowers the dimension; a payout does not raise it; one point is unknown) | F-43 | prior steps | the missing safety net |
| **P2-a** | Append-only obligation log; immutable events and signals; reproducible event hash | F-20, F-33 | D-S3-13 | the evidence foundation lenders will need |
| **P2-b** | Capital Intelligence: define the intelligence, retag later reversals, amount-weighted metrics, counterparty/purpose evidence | F-22, F-23, F-36 | D-S3-06, D-S3-16, D-S1-08 | before any use in capacity |
| **P2-c** | Retire or build the unpopulated signals | F-34 | D-S3-14 | |
| **P2-d** | Early-payout/ranking/leadership eligibility rebuilt on the verified view | F-19, F-39, F-40 | D-S3-11, P0, P2-a | highest financial exposure |
| **P3** | Underwriting data readiness: exposure view, outcome labels, external data, calibration | Part 12 | everything above | no lending before this |

---

# Appendix A — Method, coverage and limits

- **Read in full or in substance:** `lib/signals.ts`, `lib/metrics.ts` (windows, ratios, recovery, decay, entry points), `lib/capacity.ts`, `lib/trust.ts`, `lib/groupBehavior.ts`, `lib/groupHealth.ts`, `lib/financialIdentity.ts` (computation and evidence), `lib/capitalIntelligence.ts`, the Capital Intelligence SQL (three migrations), `lib/events.ts`, `lib/deviceBinding.ts` (header), `lib/rotationCompletion.ts` (header and types), `routes/auth.ts` (verification, liveness, profile), `routes/webhooks.ts` (inbound credit), `routes/groups.ts` (contribution path), `lib/groupCycles.ts` (missed detection), `lib/groupCalendar.ts`, `lib/payoutEngine.ts` (payout signal, promotion), `lib/rules.ts` (early payout, leadership, ranking entry), `lib/decisionSnapshots.ts`.
- **Executed (real code, synthetic data):** the harness described in the Stage 3 audit §4, plus age-cap, velocity, recovery, consistency, Group Health and window runs. Harness files are not in the repository.
- **Not executed / not read:** the Capital Intelligence SQL (read only); the EF-debt RPC bodies; `lib/sanctionsScreening.ts`, `lib/fraud.ts` internals; hosted-database properties; anything requiring real data.
- **Prior reports reconciled:** `CHIUBA_CORE_INTELLIGENCE_ARCHITECTURE_AUDIT.md` (2026-10-30), the Stage 3 audit (2026-11-02), `FOUNDER_DECISION_REGISTER.md` (D-S2-11, D-S2-08 and Stage 3 section E), the Stage 2 documents. Where this document differs from them it says so: the velocity cap is per computation (corrects ARCH §7); Group Health age effect is bounded and a perfect 100-day group still scored 81 (refines ARCH §9).
- **Unknowns, stated:** the founder's definition of Capital Dwell Time; the real VFD inbound payload; live row-cap behaviour; hosted triggers/functions outside tracked migrations; real distributions of any metric; calibration against outcomes (none exist).

# Appendix B — Safety confirmation

Documentation and read-only investigation only. Executed runs used an in-memory fake database from the job's temporary folder. No file in `backend/`, `src/`, `supabase/` changed; no migration, switch, attestation, score or policy change; no PostgreSQL started; no connection to production or Chiuba-dev; `VFD_MOCK_MODE` untouched; nothing committed, pushed or deployed. The only repository files added or changed in this task are this document and (earlier, on request) the register's Stage 3 status.


---

## Update 2026-11-05 (eighth pass): what changed in the architecture
* **Trust (write path):** the stored capabilities derived from the band (early payout, emergency access, emergency loan limit) are granted only when every Trust input was measured; otherwise they are stored as not granted and the snapshot says why. Score, weights, confidence factors and band lines are unchanged. All 3,033 Chiuba-dev Trust rows now carry recorded input states (recomputed once, 2026-11-05). `TRUST_THREE_STATE_ENFORCEMENT` is still OFF.
* **Decision Snapshot (explainability layer):** unchanged in purpose (append-only, atomic, idempotent, immutable). New in the stored snapshot: `inputs.intelligence_components` (block v2) naming which components contributed or did not, their kind (fact / observation / assessment / unknown), per-subject states, the **confidence** and **observation window** of the Trust record where the engine recorded them (unknown otherwise, never defaulted), the evidence sufficiency as far as it was captured, and any contradictory captured values. The ranking-inputs database function (migration `20261105110000`, applied to Chiuba-dev) now returns those fields. `explainDecision` reads the stored snapshot only.
* **Separation preserved:** Financial Capacity, Capital Intelligence, Group Health, KYC and Financial Identity are listed as *not contributing* to ranking and eligibility decisions; no component's output is attributed to another.


---

## Update 2026-11-06 (final closure pass): structural facts added
* **Schema reproducibility:** the repository now carries a generated, proven schema baseline (`supabase/baseline/`); the tracked migrations remain history and are not sufficient alone to rebuild the database (49 files are untrackable by the CLI; some describe columns later changed out of band).
* **Privilege model (finding B-SEC-01):** the backend is the only database client and uses the service role; the API roles currently hold broad table privileges that nothing legitimate uses. The architecture intent (backend-only access, RLS as a second layer) is only fully true once the proposed revoke is applied.
* **Statement periods** are Lagos calendar days everywhere, including the future-date check (`lib/lagosDate.ts`).
* **Database triggers write Decision Snapshots** for any Trust band or maturity change independently of the application switch.
