# CHiUBA Intelligence Layer — Implementation Audit

**Scope**: investigation only, no code changes. Every claim below is sourced from reading the actual files listed and querying the live database directly (`information_schema`, `pg_indexes`, `pg_constraint` against the linked Supabase project). Where I could not verify something live, I say so explicitly.

**Stated intended pipeline** (from the audit request):
`raw events → behavioral signals → time-based behavioral memory (metrics) → finance capacity → trust engine score → group behavior intelligence → financial identity`

**Headline finding, stated up front**: the actual, running implementation does **not** match this order. The real fire-and-forget chain is:

```
emitSignal → triggerMetrics → triggerCapacity → triggerGroupBehavior → triggerTrust
```

i.e. **Group Behavior runs before Trust**, not after — the opposite of the order given in this audit request. Interestingly, this isn't a bug that drifted in unnoticed: `supabase/migrations/20260706_group_behavior_intelligence.sql`'s own header comment documents the pipeline as `...Financial Capacity → GROUP BEHAVIOR → Trust Engine → Financial Identity`, i.e. the code matches what a migration comment says was intended, but not what this audit's stated order says. Financial Identity — the stated final layer — is not part of this chain at all; see §1.7 and Gap #7.

---

## 1. Layer Inventory

### 1.1 Raw Events

- **Table**: `events` (predates the migrations folder — created directly, no `CREATE TABLE` found in any migration file).
- **Code**: `backend/src/lib/events.ts`.
  - `emitEvent(params)` — the only writer. Inserts one row per call: `event_type` (a large Postgres enum, currently ~90 values, see `EventType` union at `events.ts:7-60`), `aggregate_id`, `aggregate_type`, `payload` (jsonb), `amount`, `transaction_id`, `initiated_by`, `hash`, `previous_hash`, `status: "pending"`. Hash-chained per `aggregate_id` (SHA-256 over `eventType:aggregateId:payload:previousHash:timestamp`), genesis value `"GENESIS"`.
  - Idempotency: if `transactionId` is provided, checks for an existing row with the same `(transaction_id, event_type)` before inserting — real idempotency, not just a DB constraint.
  - `markEventProcessed(eventId)` — advances `pending → processed`, never backward.
  - `verifyChainIntegrity(aggregateId)` — walks the hash chain for tamper detection.
- **Inputs**: called directly from ~40+ call sites across `wallet.ts`, `webhooks.ts`, `groups.ts`, `utilities.ts`, `admin.ts`, `trust.ts`, `metrics.ts`.
- **Outputs**: rows in `events`. **Not** signals, metrics, or anything else automatically — see Gap #2.
- **Status**: fully built, real, live-verified (this session independently confirmed real event rows landing for deposit/transfer/withdrawal/webhook-credit paths).

### 1.2 Behavioral Signals

- **Table**: `behavioral_signals`.
- **Code**: `backend/src/lib/signals.ts`.
  - `emitSignal(params)` — the only writer. Requires a real `eventId` (returns early with a warning if null — i.e. a signal can never exist without a corresponding event row, but the reverse is not true, see Gap #2). Computes `context_multiplier`/`adjusted_signal` via a same-day saturation check (`checkSaturation`, `signals.ts:158-197`) capped per `signal_core` at `SATURATION_DAILY_LIMITS` (`signals.ts:23-32`) with diminishing-returns multipliers (1.0/0.5/0.25/0.1) to make gaming unprofitable, not impossible. Also auto-computes `user_default_count/rate/recovery_rate` (from `transactions` where `transaction_type='contribution'`) and `utility_attempt/failure_count` (from `transactions` where type in airtime/data/bill) at write time, so every row carries this context even if the caller didn't supply it.
  - `enrichUserSignals(userId)` — a **separate, later** write path that back-fills `free_rider_score`, `churn_risk_score`, `debt_interference_detected` onto the *most recent* signal row with `free_rider_score IS NULL`, via `runSignalEnrichmentPipeline()` (scheduled 1am WAT). These three fields cannot be computed at emission time — they require cross-user/cross-time comparison.
  - `runSignalDecayPipeline()` (scheduled Sunday midnight WAT) — **mutates existing rows in place**: `signal_weight` stepped down (1.0 → 0.7 → 0.5 → 0.2) by age bracket. This is the only place a `behavioral_signals` row's content changes after insert. See Gap #5 for why this matters for reproducibility.
- **Inputs**: called from the same ~10 money-movement call sites that call `emitEvent`, always passing the just-created event's `id`.
- **Outputs**: rows in `behavioral_signals`, each carrying `signal_core` (reliability/consistency/recovery/streaks/stability/ratios/engagement/social), `signal_direction` (positive/negative/neutral), `raw_signal`/`adjusted_signal`, plus ~30 optional contribution/payout/utility/social/group columns most of which are only populated for group-savings events (`groups.ts` call sites, not audited line-by-line this pass — see §2 note).
- **Status**: built and live-verified for the money-movement paths this session touched. **Live bug found** (not yet triggered in production, see Gap #1): `RULES.DEPOSIT_FAILED`/`RULES.TRANSFER_FAILED` (`signals.ts:16-17`) are not seeded in `rule_definitions`, and `behavioral_signals.rule_id` has an enforced FK to it.

### 1.3 Behavioral Metrics (time-based behavioral memory)

- **Table**: `behavioral_metrics`.
- **Code**: `backend/src/lib/metrics.ts`.
  - `computeAndUpsert(userId, productContext, windowType, signals, ...)` — the core computation. Reads `behavioral_signals` (filtered by `product_type` unless `productContext==="combined"`) for one of 4 rolling windows (`7_day`/`30_day`/`90_day`/`lifetime`) and computes ~25 derived statistics from scratch every time: success/failure ratio + trend, consistency (stdDev of adjusted_signal), timing variance (coefficient of variation of inter-signal gaps), stability score, streak (current/longest), recovery score/velocity, stepped decay score (separate from `signal_weight` decay — a second, independent decay calculation done at read time using the same bracket boundaries), predictability (monthly-bucket variance), activity frequency, recency-weighted score (exponential half-life). One row per `(user_id, window_type, product_context)` — **upserted in place**, no history.
  - `triggerMetrics(userId, productType)` — called fire-and-forget from `emitSignal`. Recomputes `[productType, "combined"]` contexts, then calls `triggerCapacity(userId)`.
  - `runMetricsPipeline()` — nightly batch (1:30am WAT) recomputing all 3 contexts × 4 windows for every user with an account.
  - Emits `streak_milestone` event (IG-10) directly from inside `computeAndUpsert` when a lifetime group-savings streak crosses a new multiple of 5 — the only place this file calls `emitEvent` itself.
- **Inputs**: `behavioral_signals` only (plus a self-read of the existing `behavioral_metrics` row, to preserve `cold_start_cleared_at`).
- **Outputs**: `behavioral_metrics` rows; read downstream by `trust.ts` and `financialIdentity.ts`.
- **Status**: fully built, live-verified this session (real `behavioral_signals` → real `behavioral_metrics` recompute observed indirectly via the trust/capacity chain firing without error on every tested transaction).

### 1.4 Financial Capacity

- **Table**: `capacity_metrics`.
- **Code**: `backend/src/lib/capacity.ts`.
  - `computeWindowCapacity(...)` — reads `ledger_entries` **directly** (not `behavioral_metrics`, not `behavioral_signals`) for the user's active account, across the same 4 windows. Computes inflow/outflow totals, cashflow ratio, income rhythm (coefficient of variation of credit gap timing), balance volatility, peak/floor balance, `max_lump_sum_capacity` (`peakBalanceHeld * 0.7`), `safe_contribution_estimate`, `sustainable_repayment_size`, `capacity_score` (weighted composite: 35% cashflow stability + 25% income rhythm + 20% outflow consistency + 20% cashflow-ratio bonus).
  - `triggerCapacity(userId)` — called fire-and-forget from `metrics.ts`'s `triggerMetrics`. Computes capacity, then calls `triggerGroupBehavior(userId)`.
  - `runCapacityPipeline()` — nightly batch (1:45am WAT), also computes `capacity_percentile` (cross-user rank on the 30-day window) after all users' scores are fresh.
- **Inputs**: `accounts`, `ledger_entries` — **not** the output of Behavioral Metrics, despite being called sequentially after it. See §2 note — this is a call-order dependency, not a data dependency.
- **Outputs**: `capacity_metrics` rows; read downstream by `trust.ts` and `financialIdentity.ts`.
- **Status**: fully built. Not independently live-verified this pass beyond "the chain didn't error."

### 1.5 Group Behavior Intelligence

- **Table**: `group_behavior_metrics` (the one intelligence table with a real, complete `CREATE TABLE` migration — `supabase/migrations/20260706_group_behavior_intelligence.sql`).
- **Code**: `backend/src/lib/groupBehavior.ts`.
  - `computeForWindow(...)` — reads `group_members` (joined against `groups` for `payout_order_type`/`max_members`) for `lifetime` and `30_day` windows. Computes commitment score (contribution timing + cycle completion + renewal rate), consistency across groups (stdDev of per-group success rates), social capital (leadership roles held × 0.10 + groups organized × 0.15 — vouching is a hardcoded `0` pending Phase 2 schema), payout-seeking flag (renewal rate < 0.40 AND no post-payout continuation AND more abandoned than completed cycles), and `cycle_multiplier` (diminishing-returns dampener: 1.00 → 0.80 → 0.60 → 0.50 as `cyclesCompleted` crosses 6/16/31).
  - Also reads `trust_engine.chiuba_trust_score` for the user's **peers** in shared groups (`avg_peer_trust_score`, `high_trust_peer_count`) — a real cross-user read, worth flagging in §2 as a lateral dependency outside the strict per-user chain.
  - `triggerGroupBehavior(userId)` — called fire-and-forget from `capacity.ts`. Computes group behavior, then calls `triggerTrust(userId)`.
  - `runGroupBehaviorPipeline()` — nightly batch (1:50am WAT).
- **Inputs**: `group_members`, `groups`, `trust_engine` (peers only). **Not** `capacity_metrics` or `behavioral_metrics`, despite running after both in the chain.
- **Outputs**: `group_behavior_metrics`; read downstream by `trust.ts` (as `cycle_multiplier`, a dampener — see §1.6) and by `financialIdentity.ts` (as a directly-weighted 20% component — a different consumption pattern for the same table, see Gap #7 note).
- **Status**: fully built. `vouching_events` and full recovery-speed tracking (`avg_recovery_speed_days` etc.) are explicitly hardcoded to `0` pending per-contribution timestamp data not yet in schema (`groupBehavior.ts:167,178-182`) — a documented partial layer, not silently missing.

### 1.6 Trust Engine

- **Table**: `trust_engine`.
- **Code**: `backend/src/lib/trust.ts`.
  - `triggerTrust(userId)` — reads `behavioral_metrics` (30-day, combined context), `capacity_metrics` (30-day), `group_behavior_metrics` (lifetime, for `cycle_multiplier`), account age, and a cross-context stability check (is the user stable in group_savings AND daily_utilities AND income rhythm?). Computes `behavioralScore` (weighted sum of 6 inputs, dampened by `cycle_multiplier`) and `capacityScore` (weighted sum of 4 inputs), combines 65/35, adds a cross-context bonus (0/0.05/0.10), then applies — in this exact order — a confidence dampener (multiplies raw score by a 0.15–0.90 factor based on signal count + account age, so a brand-new user's perfect-but-thin history can't reach a high score), a velocity cap (max +0.10 per computation), a max-drop cap (max −0.08 per computation), a maturity cap (hard ceiling by account age: 0.12 at <30d rising to 1.00 at 2+ years — **time cannot be shortcut regardless of behavior**), and a recovery cap (if `in_recovery_mode`).
  - Writes a full `inputs_snapshot` jsonb (the exact numeric inputs used) alongside the row — this is the closest thing to lineage this layer has; see §4.
  - Emits `trust_band_changed` / `trust_score_declining` events directly (only on a real crossing, never on a user's first computation, never repeating daily through a sustained decline).
  - **Does not** call `triggerGroupBehavior` (correctly — it already ran before Trust in this chain) and **does not** call anything for Financial Identity — the function ends after writing `trust_engine` and emitting its own two events. A commented-out call (`trust.ts:519-523`) shows where a Group-Behavior trigger was once expected, now stale since Group Behavior runs *before* Trust, not after.
  - `runTrustPipeline()` — nightly batch (1:55am WAT).
- **Inputs**: `behavioral_metrics`, `capacity_metrics`, `group_behavior_metrics`, `accounts` (age), its own previous row (for velocity/drop caps and recovery state).
- **Outputs**: `trust_engine`; read downstream by `financialIdentity.ts` and laterally by `groupBehavior.ts` (peer trust scores).
- **Status**: fully built, most mathematically sophisticated layer in the codebase (real velocity/maturity/recovery caps, not just a weighted average). `COMPUTATION_VERSION = 1` (`trust.ts:17`) exists but no evidence anywhere in the codebase or migrations that it has ever been bumped — versioning infrastructure present, not yet exercised.

### 1.7 Group Behavior vs. Trust Engine — order note

Restating clearly since it's the headline divergence: the intended pipeline in this audit's request has Trust *before* Group Behavior; the actual call chain (`capacity.ts:355` → `groupBehavior.ts:436`) has Group Behavior *before* Trust, matching `20260706_group_behavior_intelligence.sql`'s own documented design instead. Trust Engine's own read of `group_behavior_metrics.cycle_multiplier` as an input (`trust.ts:155-165`) is only fresh because Group Behavior genuinely does run first in the live chain — if the order were reversed to match this audit's stated intent, Trust would need to read *last cycle's* group behavior data or the dependency would break.

### 1.8 Financial Identity (final fusion layer)

- **Tables**: `financial_identities` (current state, one row per user), `financial_identity_history` (append-only, written only when `identity_class` or `trajectory` actually changes), `financial_identity_evidence` (append-only, one batch of explainability rows per computation), `financial_identity_traits` (11 named dimensions, upserted), `financial_identity_snapshots` (one row per user per day, idempotent via `(user_id, snapshot_date)` unique constraint).
- **Code**: `backend/src/lib/financialIdentity.ts`.
  - `computeFinancialIdentity(userId, trigger)` — reads `behavioral_metrics`, `behavioral_signals` (last 100 rows, latest-non-null extraction per field via `latestValue()`), `capacity_metrics`, `trust_engine`, `group_behavior_metrics` (both lifetime and 30-day), the existing `financial_identities` row, and `fraud_flags` (open count). Computes a 4-component weighted composite (`trust 30% + behavioral 25% + capacity 25% + group 20%`), where the behavioral component itself gets a signals-derived penalty subtracted (default rate, utility failure rate, free-rider score) before weighting — a second, independent scoring pass over inputs that were already scored once by Behavioral Metrics and Trust Engine.
  - Classifies into 5 identity classes (emerging/developing/established/trusted/institutional) by composite-score threshold, and a trajectory (ascending/stable/declining/recovering/unknown) by comparing to the previous class position, falling back to trust-score delta within the same class.
  - **This is the only layer in the audit's stated pipeline where "history" genuinely means an append-only, versioned log** — `financial_identity_history` records every real class/trajectory change with before/after values; `financial_identity_snapshots` gives a daily point-in-time series.
- **Inputs**: all 5 upstream layers, read directly (not through any intermediate "fusion" table) plus `fraud_flags`.
- **Outputs**: the 5 tables above.
- **Trigger**: **only** `runFinancialIdentityPipeline()` (nightly batch, 2am WAT) or two admin-triggered HTTP endpoints (`backend/src/index.ts:1104` — all users; `:1114` — one user). **Never** called from the real-time `emitSignal → ... → triggerTrust` chain. See Gap #7 — this is the single most consequential divergence for the product's own stated value proposition ("trust engine that builds financial identity from behavior" implies real-time, but Financial Identity itself is batch-only).

---

## 2. Data Flow Map

```mermaid
flowchart TD
  RH["Route handler<br/>wallet.ts / webhooks.ts / groups.ts / admin.ts / utilities.ts"]

  RH -->|"emitEvent()"| EV[("events<br/>hash-chained, immutable")]
  RH -->|"emitSignal()<br/>SEPARATE call, same call site"| BS[("behavioral_signals")]
  RH -->|"recordOutcome()<br/>SEPARATE call, same call site"| OO[("operational_outcomes")]

  EV -.->|"processPendingEvents()<br/>admin-triggered ONLY —<br/>not in scheduler.ts JOBS"| NOTIF["notification pipeline<br/>mapEventToNotification()"]

  BS -->|"triggerMetrics()<br/>fire-and-forget"| BM[("behavioral_metrics")]
  BM -->|"triggerCapacity()<br/>fire-and-forget"| CAPCODE{{"capacity.ts"}}
  LE[("ledger_entries<br/>read directly, NOT via behavioral_metrics")] --> CAPCODE
  CAPCODE --> CM[("capacity_metrics")]
  CM -->|"triggerGroupBehavior()<br/>fire-and-forget"| GBMCODE{{"groupBehavior.ts"}}
  GM[("group_members / groups")] --> GBMCODE
  TEPEER[("trust_engine — PEERS' scores<br/>lateral read, not the user's own")] --> GBMCODE
  GBMCODE --> GBM[("group_behavior_metrics")]
  GBM -->|"triggerTrust()<br/>fire-and-forget"| TRUSTCODE{{"trust.ts"}}
  TRUSTCODE --> TE[("trust_engine")]

  TE -.->|"NOT called from here —<br/>chain stops at Trust"| GAP["⚠ no real-time trigger"]

  FIDCODE{{"financialIdentity.ts"}}
  BM --> FIDCODE
  BS --> FIDCODE
  CM --> FIDCODE
  TE --> FIDCODE
  GBM --> FIDCODE
  FF[("fraud_flags")] --> FIDCODE
  SCHED["scheduler.ts:<br/>runFinancialIdentityPipeline()<br/>2am WAT, OR admin-triggered HTTP"] -->|"only trigger"| FIDCODE
  FIDCODE --> FID[("financial_identities +<br/>4 related tables")]

  OO -.->|"read by NOTHING<br/>in application code"| VOID["✗ no consumer, anywhere"]
```

**Reads that fall outside the intended linear chain** (flagged per the audit request):

1. **Capacity reads `ledger_entries` directly**, not `behavioral_metrics`'s output — despite running immediately after Metrics in the call chain, there is no data dependency between them. Capacity is really a sibling consumer of raw transaction data, chained procedurally, not a downstream consumer of Metrics.
2. **Group Behavior reads `trust_engine` for the user's peers** (other members of shared groups) — a genuine lateral, cross-user read that has nothing to do with the linear per-user pipeline.
3. **Financial Identity re-reads `behavioral_signals` directly** (last 100 raw rows, not just the aggregated `behavioral_metrics`), applying its *own* second penalty calculation over default rate / utility failure rate / free-rider score — meaning the same raw signal data gets scored twice, once inside Behavioral Metrics' `consistency_score` etc., and again inside Financial Identity's `signalsPenalty`, using different formulas.
4. **Financial Identity reads `fraud_flags` directly** — a Compliance/Fraud layer table, outside all 6 named intelligence layers, feeding `fraud_risk_score`.
5. **`operational_outcomes` connects to nothing** — see §3.

---

## 3. `operational_outcomes` Boundary

**Writers** — exactly one function, `recordOutcome()` in `backend/src/lib/outcomes.ts:33`, called from 20 call sites across:

| File | Call sites |
|---|---|
| `backend/src/routes/wallet.ts` | 8 |
| `backend/src/routes/webhooks.ts` | 3 |
| `backend/src/routes/utilities.ts` | 3 |
| `backend/src/routes/groups.ts` | 2 |
| `backend/src/lib/withdrawalRelease.ts` | 3 |

**Readers** — **none**. A repo-wide search for `"operational_outcomes"` across `backend/src/` returns exactly one file: `outcomes.ts` itself. No intelligence-layer file (`signals.ts`, `metrics.ts`, `capacity.ts`, `trust.ts`, `groupBehavior.ts`, `financialIdentity.ts`) references it. No admin or analytics route reads it either — there isn't even an ops-dashboard view over it. It is a pure write sink today.

**The four fields asked about specifically**:

| Field | Populated? | Consumed anywhere? |
|---|---|---|
| `friction_type` | **Yes** — 10 of the 20 call sites pass `"reversal"`, `"retry"`, or `"manual_review"` | No |
| `recovery_type` | **No** — zero call sites pass this parameter, despite the type (`self_recovered \| admin_assisted \| system_reversed \| emergency_fund \| peer_assisted \| written_off`) being fully defined at `outcomes.ts:10` | N/A — always NULL |
| `socially_resolved` | **No** — zero call sites | N/A — always NULL |
| `social_resolution_type` | **No** — zero call sites (type defined at `outcomes.ts:11`: `leader_waived \| peer_covered \| emergency_fund \| group_vote`) | N/A — always NULL |

**Are peer-recovery / social-resolution facts emitted as domain events instead?** No. The `event_type` enum (`events.ts:7-60`) has no value resembling "contribution waived," "peer covered," "leader forgave," or similar — I checked the full ~90-value union. These facts don't exist anywhere in the system today, live or dead-column: not as an event, not as a populated `operational_outcomes` row, not as a `group_behavior_metrics` field (that layer's own "recovery" section is explicitly hardcoded to 0 pending schema — see §1.5). This is a fully-designed-but-entirely-unbuilt concept, one level more absent than most of the other gaps in this audit, which at least have populated-but-unread data.

---

## 4. Lineage & Reproducibility

**Can a trust score be traced to the exact raw events that produced it?** Partially. `trust_engine.inputs_snapshot` (jsonb, `trust.ts:344-360`) records the exact *numeric* inputs used (`input_ratios`, `input_consistency`, etc.) at computation time — this tells you *what aggregate values* fed the score. It does **not** store which `behavioral_signals.id` rows (or `events.id` rows) those aggregates were computed from. To trace further back, you'd have to re-run `behavioral_metrics`' windowing logic against `behavioral_signals` filtered by `created_at` in `[window_start, window_end]` — but see the next point for why that reconstruction wouldn't necessarily match.

**Are signal and score definitions versioned?** Inconsistently.
- `trust_engine.computation_version` / `trust_model_version` exist (`trust.ts:17`, `COMPUTATION_VERSION = 1`) — but I found no evidence the constant has ever been incremented (no migration, no git history reference, no branch in the code keyed on version number). Present, not yet exercised.
- `financial_identities.identity_version` exists but is a **per-user monotonic counter** (`existing.identity_version + 1`), not an algorithm-version marker — every recomputation bumps it regardless of whether the scoring formula changed.
- `behavioral_metrics`, `capacity_metrics`, `group_behavior_metrics` have **no version field at all**.

**Is history append-only or overwritten in place?**
- Append-only, real: `events` (immutable, hash-chained), `financial_identity_history`, `financial_identity_evidence`, `financial_identity_snapshots`.
- **Overwritten in place, no history table**: `behavioral_metrics`, `capacity_metrics`, `group_behavior_metrics`, `trust_engine`. Each is a single upserted row per `(user_id, window_type[, product_context])` — confirmed via live index inspection (`idx_metrics_unique`, `idx_capacity_unique`, `idx_gbm_unique`, `idx_trust_unique` are all UNIQUE indexes enforcing exactly one current row). `trust_engine.previous_trust_score`/`score_delta` give one step of backward visibility; nothing gives two.
- `behavioral_signals` rows themselves are close to immutable but not quite: `signal_weight` and `last_decayed_at` are mutated in place by the weekly decay job (`runSignalDecayPipeline`, `signals.ts:496-535`). The row's *content* (raw_signal, adjusted_signal, signal_core, etc.) never changes — only its decay weight.

**Could yesterday's score be recomputed exactly today?** No, for two independent reasons:
1. The four intermediate layers don't retain yesterday's row at all — there's nothing to compare a recomputation against.
2. Even reconstructing "the signals that existed as of yesterday" and re-running `behavioral_metrics`' logic would **not** reproduce yesterday's numbers, because `signal_weight` (used nowhere in `behavioral_metrics`' own math today — that file does its own independent age-bracket decay calculation, `metrics.ts:270-294` — but *is* implicitly a marker of "how the platform currently regards this signal's age") continues to change after the fact, and more concretely: `behavioral_metrics` itself recomputes from `adjusted_signal` (fixed at signal-emission time) using window boundaries relative to **now**, so "yesterday's 30-day window" and "today's 30-day window queried as-of-yesterday" are simply different windows — there is no `as_of` parameter anywhere in `metrics.ts`, `capacity.ts`, `groupBehavior.ts`, or `trust.ts`. All four compute strictly relative to `new Date()` at call time. Reproducing a past score would require re-implementing each function with a historical "now," which none of the current signatures support.

---

## 5. Schema Health

**Enum / naming drift — the standout finding**: `risk_state` exists as a column on two unrelated tables with completely different meanings and different enforcement:

| Table | Column type | Values | Meaning | Read by |
|---|---|---|---|---|
| `trust_engine.risk_state` | real enum `risk_state_type` | `new / stable / volatile / recovering / trusted` | behavioral classification, written by `trust.ts:327` | nothing outside `trust_engine` reads it today (grep found no other reader) |
| `risk_profiles.risk_state` | plain `text`, no enum | `normal / watch / review / restricted` | AML/compliance state | `rules.ts`'s `enforceRules()` — the money-movement gate — reads this one |

Both are live-verified via `information_schema.columns` (`udt_name`: `risk_state_type` vs `text`). A future reader who queries the wrong table for "risk state" gets a plausible-looking but semantically wrong answer — `trust_engine.risk_state = 'volatile'` and `risk_profiles.risk_state = 'restricted'` are not comparable and don't imply each other.

**Migrations that don't match a single tracked history**: this repo has **two** migrations directories — `supabase/migrations/` (root, the one `npx supabase migration list` tracks) and `backend/supabase/migrations/`, which contains exactly one file: `20260704_behavioral_signals_complete.sql`. That file's own header says "Run this in Supabase SQL Editor" — it is the seed for `rule_definitions` rows `a1b2c3d4-0001` through `-0009`, which `behavioral_signals.rule_id`'s FK constraint depends on. Anyone reconstructing schema/seed history from the tracked `supabase/migrations/` folder alone would never find it.

**New columns lacking constraints / stale seeds**: `RULES.DEPOSIT_FAILED` (`a1b2c3d4-0010-...`) and `RULES.TRANSFER_FAILED` (`a1b2c3d4-0011-...`) were added to `signals.ts` in this session's earlier work but never added to the `rule_definitions` seed — live-verified via `SELECT id FROM rule_definitions WHERE id::text LIKE 'a1b2c3d4-%'`, which returns only 0001–0009. See Gap #1.

**Derivable columns stored redundantly**: extensive, and mostly by design (this is a "materialize everything for fast reads" architecture, not an accident) — `behavioral_metrics` alone stores ~25 derived statistics per row, several of which are simple transformations of others already in the same row (e.g. `volatility_index` is literally `(volatility_score + (1 - consistency_score)) / 2`, both of which are also stored columns; `financial_load_capacity` and `safe_contribution_estimate` in `capacity_metrics` are both simple multiples of `net_cashflow`, also stored). Not flagging this as a defect — it's a deliberate precompute-for-read-speed pattern consistent across every layer — but noting it because true row-level consistency (does `volatility_index` actually equal that formula applied to this row's own `volatility_score`/`consistency_score` right now) is not database-enforced anywhere; it only holds if the JS computation that wrote them was correct and atomic, which it is (single upsert), so this is currently safe but fragile to a future partial-write bug.

**Missing FKs/indexes**: none found missing on the core pipeline tables — every one of `behavioral_signals`, `behavioral_metrics`, `capacity_metrics`, `trust_engine`, `group_behavior_metrics`, `financial_identities` (+4 related) has a `user_id` FK to `auth.users`, a primary key, and a `window_type`-scoped unique constraint preventing duplicate current rows. If anything, the opposite problem exists:

**Redundant/duplicate indexes on `behavioral_signals`** (live-verified via `pg_indexes`): at minimum,
- `idx_signal_direction` and `idx_behavioral_signals_direction` — both `(user_id, signal_direction, created_at DESC)`, identical.
- `idx_signal_core` `(user_id, signal_core)` is a strict subset of `idx_behavioral_signals_user_core` and `idx_signal_user_core_time`, both `(user_id, signal_core, created_at DESC)`.
- `idx_signal_user` `(user_id)` is a strict prefix of `idx_behavioral_signals_user_created` `(user_id, created_at DESC)`.

This table has 19 indexes total for one logical table — consistent with the two-migration-directory finding above (the same design applied more than once, from two different SQL sources, without reconciling overlaps).

**Dead constraint**: `operational_outcomes_event_id_fkey` and `uq_outcomes_event_attempt` (`UNIQUE (event_id, attempt_number)`) are both live, enforced constraints on a column (`event_id`) that `recordOutcome()` never sets — confirmed via code read, `outcomes.ts`'s insert has no `event_id:` key at all. Since Postgres unique constraints treat `NULL` as distinct from every other `NULL`, this constraint currently provides zero deduplication protection in practice, despite looking like it should prevent a duplicate outcome record for the same event+attempt.

---

## 6. Top 10 Gaps (ranked by severity)

1. **Silent signal-write failure for the two newest signal types.** `behavioral_signals.rule_id` FK → `rule_definitions.id`; `signals.ts:16-17`'s `RULES.DEPOSIT_FAILED`/`RULES.TRANSFER_FAILED` were never added to the seed (`backend/supabase/migrations/20260704_behavioral_signals_complete.sql` only has 0001–0009, live-confirmed). Any real deposit/transfer failure today attempts an insert that violates this FK; `emitSignal()` catches the DB error internally and only `console.error`s — no throw, no alert. **Fix**: add two `INSERT ... ON CONFLICT DO NOTHING` rows for `a1b2c3d4-0010`/`-0011`, same pattern as the existing seed.

2. **`events → behavioral_signals` is enforced by developer memory, not by any mechanism.** No DB trigger, no queue, no consumer derives a signal from an event — every call site must independently remember to call both `emitEvent()` and `emitSignal()`. Real, evidenced consequence: 6 call sites across this codebase's history had these silently drift apart (a deposit-failure event with no matching signal; a transfer-recipient who never got signaled; an admin-initiated reversal invisible to Trust). **Fix direction**: either a scheduled job that derives missing signals from unmatched `processed` events, or a test asserting 1:1 coverage between `emitEvent` and `emitSignal` call sites for money-moving event types.

3. **`processPendingEvents()` — the only thing that turns an event into a notification — is not scheduled anywhere.** `backend/src/lib/eventProcessor.ts`'s own comment says it's "called from the admin endpoint or a scheduled job"; `backend/src/lib/scheduler.ts`'s `JOBS` array (20 registered jobs, confirmed via live startup log) contains no such entry. Events accumulate `status='pending'` indefinitely absent a manual `POST /events/process`. **Fix**: add a job.

4. **`operational_outcomes` has zero consumers.** Fully write-only (§3) — `friction_type` populated but unread; `recovery_type`/`socially_resolved`/`social_resolution_type` never populated by any of 20 call sites. Peer-recovery facts don't exist as events either. **Fix direction**: either wire a real reader or explicitly retire the unused columns/document the table as audit-log-only.

5. **Financial Identity — the pipeline's stated end product — is not part of the real-time chain.** The event-driven chain stops at Trust (`trust.ts` has no onward trigger). `computeFinancialIdentity` only runs via the 2am nightly batch or an admin HTTP call (`index.ts:1104,1114`). A user's Trust score updates within seconds of a transaction; Financial Identity can be up to 24h stale. **Fix direction**: wire `triggerTrust`'s success path to also call `computeFinancialIdentity`, or explicitly document Financial Identity as intentionally batch-only.

6. **No history for 4 of 5 intelligence layers.** `behavioral_metrics`/`capacity_metrics`/`group_behavior_metrics`/`trust_engine` are all upserted in place with no history table — confirmed via live unique-index inspection. Only Financial Identity has real append-only history. Combined with `signal_weight` mutating in place on `behavioral_signals` and no `as_of` parameter anywhere in the computation functions, **no score in this system can be exactly reproduced after the fact**. **Fix direction**: accept and document as intentional (rolling-window-only design), or add snapshot tables matching the Financial Identity pattern.

7. **`risk_state` column-name collision across `trust_engine` and `risk_profiles`**, different vocabularies, different enforcement (real enum vs. free text), one gates real money movement (`rules.ts`) and the other doesn't. **Fix**: rename one, most naturally `trust_engine.risk_state` → `trust_engine.behavioral_risk_state`.

8. **19 indexes on `behavioral_signals`, several exact duplicates** (`idx_signal_direction`/`idx_behavioral_signals_direction`, etc.) — write-amplifying, no query benefit. Root cause traces to the two-migration-directory split (Gap #9). **Fix**: drop the redundant set.

9. **Two untracked-together migration sources** — `supabase/migrations/` vs. `backend/supabase/migrations/` (one file, contains the signals rule seed, applied out-of-band per its own header). **Fix**: consolidate into one folder.

10. **Dead FK + dead unique constraint on `operational_outcomes.event_id`** — enforced, but the only writer never sets the column, so the "unique per event+attempt" guarantee is currently a no-op (NULLs never conflict). **Fix**: either wire `event_id` through from `recordOutcome()`'s callers (which would also help Gap #2/#4) or drop the constraint.
