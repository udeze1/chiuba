# Backend Review — Group 1 Intelligence Layer Reliability (Event → Ledger → Signal → Trust → Financial Identity)

**Scope.** A from-scratch, test-first reliability pass across the event-driven intelligence chain (Behavioral Signal → Behavioral Metrics → Financial Capacity → Group Behavior → Trust Engine → Financial Identity), run against the real dev Supabase instance, calling real unmodified lib functions wherever possible. No ledger, money movement, VFD integration, Trust scoring weights/bands/caps, Financial Identity weights/definitions, or Group Behavior calculations/business rules were changed anywhere in this body of work — only write/upsert plumbing in `signals.ts`, `trust.ts`, and `groupBehavior.ts`, each explicitly scoped and called out below.

---

## 1. GROUP 1 — Complete Financial Identity Flow Test (baseline record)

13 total scenarios (11 requested categories + a pre-check + an explicit negative-case check).

- **Passed: 12**
- **Failed: 0**
- **Blocked: 1** — Scenario 11 (Family/group-related financial activity). CHiUBA's architecture has no distinct "family" concept separate from "group" (confirmed by a full grep of `backend/src`, zero `family_*` tables/columns/concepts). The `group` component of Financial Identity (weight 0.20) is the closest real equivalent. This is an architectural N/A, not a defect.
- **`group_fully_funded` (GS-28/29 fan-out) remains unverified through the real production route.** The test's contribution helper called real ledger/signal/fee/trust library functions directly but did not invoke `groups.ts`'s actual route handler, which is where the GS-28/29 event fan-out block lives. This is neither confirmed working nor confirmed broken — a real follow-up test against the actual route is needed before drawing any conclusion either way.

This record should be treated as current until a future test run explicitly supersedes it.

---

## 2. Defect 1 — Recipient behavioral signal silently dropped — FIXED, VERIFIED

**Root cause:** `signals.ts`'s `emitSignal()` built `idempotency_key = ${transactionId}:${ruleId}` with no `userId`. `wallet.ts`'s transfer route emits two signals per transfer (sender + recipient) sharing the same `transactionId` and `ruleId`, so the second insert always collided on the unique constraint and was silently dropped — along with that call's downstream `triggerMetrics()`/`triggerFraudCheck()` cascade.

**Fix:** `idempotency_key` now includes `userId`: `${transactionId}:${ruleId}:${userId}` (`backend/src/lib/signals.ts`).

**Verified:** real dev DB, both sender's and recipient's signals now persist independently; re-delivery of the *same* user's *same* event still correctly dedupes (original protection preserved). Full Group 1 re-run clean afterward.

**Status: DONE.**

---

## 3. Defect 2 Part A — Trust insert-race, including its residual gap — FIXED, VERIFIED (2026-10-02)

**Original root cause:** `trust.ts`'s select-then-branch existence check queried `(user_id, window_type)`, but the only DB-level uniqueness was on the unrelated `idempotency_key` column (day-granular). Two concurrent first-time computations for the same user could both see "no existing row," both INSERT, and collide.

**First fix (earlier pass):** added a real `UNIQUE (user_id, window_type)` constraint (migration `20261002091118_trust_engine_unique_user_window.sql`) and replaced the select-then-branch with a single atomic `upsert(row, {onConflict: "user_id,window_type"})`.

**Residual gap found immediately after, during the Behavioral Metrics investigation:** a real `trust_engine_idempotency_key_key` violation still occurred, because Postgres' `INSERT ... ON CONFLICT (user_id, window_type) DO UPDATE` only suppresses a conflict on the *named* arbiter — the old `idempotency_key` column still carried its own, separate, independent `UNIQUE` constraint, still checked on every real INSERT attempt. Two concurrent upserts for a genuinely brand-new user (no existing `(user_id, window_type)` row yet) could both attempt a real INSERT, and if both computed the same day-based `idempotency_key`, the second still failed — never redirected to UPDATE.

**Residual-gap fix, implemented 2026-10-02:** migration `20261002123944_trust_engine_drop_redundant_idempotency_key_constraint.sql` drops the now-redundant `trust_engine_idempotency_key_key` constraint entirely. `(user_id, window_type)` is the real, correct natural key and already fully guarantees uniqueness — the old constraint added nothing beyond causing this exact collision. Confirmed safe before applying: `idempotency_key` is write-only everywhere in the codebase (grepped, nothing reads it back), and the column itself is kept (not dropped) for audit/explainability. No `trust.ts` code change was needed — the existing Part A upsert code was already correct; only the leftover constraint was the problem.

**Verification, real dev DB, after the migration:** 10/10 trials of concurrent first-time `triggerTrust()` calls for brand-new users — zero thrown errors, exactly one `trust_engine` row per user every time (`backend/scripts/verify_trust_and_groupbehavior_fixes.ts`). Full Group 1 suite re-run clean afterward (13 scenarios, 12 passed, 0 failed, 1 blocked — unchanged).

**Status: FIXED, VERIFIED. No Trust scoring, weights, bands, caps, or Part B serialization were touched.**

---

## 4. Follow-up items from this review

*(§4.1 remains genuinely deferred — not implemented, must not be described as fixed/resolved/closed. §4.2 was fixed on 2026-10-02 and is kept in this section only for the discovery trail; see its own status line.)*

### 4.1 Defect 2 Part B — Trust Concurrent Update Race
**STATUS: NOT IMPLEMENTED / DEFERRED — HIGH-PRIORITY FOLLOW-UP**

- Investigated 2026-10-02. The underlying read-compute-write race in `triggerTrust()`'s update path (two concurrent calls each read the same `prevRow`, compute independently, and the later unconditional write fully replaces the earlier one — no merge, no version guard) **is real at the mechanism level**, confirmed directly from source.
- Confirmed realistic, not hypothetical: `groups.ts`'s real contribute route fires two independent concurrent paths toward `triggerTrust()` for the same user on every single contribution (the `emitSignal→triggerMetrics→triggerCapacity→triggerGroupBehavior` cascade, plus a direct `triggerGroupBehavior()` call).
- **Controlled testing (5-way concurrent calls + 15 trials of deliberate mid-flight state mutation) did NOT demonstrate permanent, correctness-breaking data loss.** Most of Trust's inputs (`behavioral_metrics`, `capacity_metrics`, `group_behavior_metrics`) are freshly re-read in full on every call, not consumed — a lost computation's conclusion is discarded, but its underlying evidence is never destroyed.
- **The issue is currently bounded/self-correcting:** the only genuinely stateful part affected is `previousScore`-dependent capping (velocity/max-drop/recovery caps), which can be temporarily distorted by a stale baseline for roughly 1-2 subsequent computations, not permanently. A minor duplicate-notification risk (`trust_band_changed`/`trust_score_declining` firing twice) was also identified as a secondary, non-data-integrity consequence.
- **No serialization/locking fix has been implemented.**
- **Possible future solution:** a per-user PostgreSQL advisory lock (`pg_advisory_xact_lock(hashtext(user_id))`) wrapping the full read-compute-write sequence — the smallest option that fully closes the race, evaluated against `SELECT...FOR UPDATE` (more invasive refactor) and optimistic/version-based concurrency (more moving parts) as the alternatives. Recommended to revisit if same-user concurrent-trigger volume grows; not worth the complexity today given the bounded, self-healing impact just confirmed.

### 4.2 `group_behavior_metrics` insert-collision — FIXED, VERIFIED (2026-10-02) — moved out of deferred, kept here for the discovery trail

Discovered incidentally while concurrency-testing `metrics.ts` (2026-10-02). `groupBehavior.ts`'s write to `group_behavior_metrics` used the identical architectural pattern `trust_engine` had before its fix — a day-granular `idempotency_key` with its own unique constraint, no real `(user_id, window_type)` constraint, no atomic upsert.

**Reproduced on every single concurrent-call test run before the fix** — far more reliably than `trust_engine`'s original bug ever did (10/10 pairs of concurrent calls, 100% reproduction rate across two separate test sessions):

```
[GROUP_BEHAVIOR] group_behavior_metrics insert failed: { ... error: 'duplicate key value violates unique constraint "group_behavior_metrics_idempotency_key_key"' }
```

**Fix implemented 2026-10-02** (explicitly authorized, scoped to this defect only): migration `20261002124107_group_behavior_metrics_unique_user_window.sql` adds a real `UNIQUE (user_id, window_type)` constraint and drops the old `group_behavior_metrics_idempotency_key_key` constraint in the same migration — doing both together deliberately, learning from Trust's residual-gap mistake above, so the same two-step failure couldn't repeat here. Verified safe beforehand: a full paginated scan of all 4,042 existing rows found zero duplicate `(user_id, window_type)` pairs; `idempotency_key` confirmed write-only everywhere in the codebase. `groupBehavior.ts`'s select-then-branch (lines 378-405) was replaced with a single atomic `upsert(row, {onConflict: "user_id,window_type"})` — no change to any Group Behavior calculation, score, or business rule; only the write mechanics changed.

**Verification, real dev DB, after both the migration and code fix:** 10/10 trials of concurrent `triggerGroupBehavior()` calls for the same user — zero thrown errors, no duplicate rows per window type, and **zero** "insert failed"/"upsert failed"/"duplicate key" log lines (previously 100% of trials produced two such errors, one per window type). Full Group 1 suite re-run clean afterward.

**Status: FIXED, VERIFIED. All existing Group Behavior calculations and business rules preserved — only the write/upsert mechanics changed.**

### 4.3 Behavioral Metrics (`metrics.ts`) — investigated, risk NOT confirmed as an observable defect — no code changed
**STATUS: INVESTIGATED, NOT FIXED (per instruction: not confirmed → do not modify)**

`computeAndUpsert()` in `metrics.ts` uses the exact same select-then-branch pattern (`(user_id, product_context, window_type)` existence check, day-granular `idempotency_key`) — and is structurally *less* defensive than `trust.ts` was, since neither branch even logs the `{error}` result on failure.

**Real concurrency testing performed** (`backend/scripts/verify_metrics_concurrency_investigation.ts`), real dev DB:
- Test 1 (brand-new user, concurrent first-ever calls): no error, exactly 1 row.
- Test 2 (existing user, two different product types racing — the real pattern for two different simultaneous actions): no error, exactly 1 row, `signals_processed` correctly reflected all 3 real signals.
- Test 3 (12 trials, genuine mid-flight divergence — a new real signal inserted between two concurrent calls): **0/12 trials showed a lost update.** `signals_processed` correctly reflected both signals in every trial.

**Honest methodological caveat:** across all 12 Test 3 trials, the real network-latency gap created by awaiting the mid-flight signal insert likely let the first call finish entirely before the second one began in most or all cases — meaning genuine *overlapping* execution may not have been reliably achieved, similar to the same limitation encountered testing Trust's Part B. This result should be read as "no defect observed under this test methodology," not as a mathematical proof the race can never manifest. The architectural vulnerability (no merge, no version guard) is identical in kind to the other two tables' confirmed bugs.

**Recommendation:** leave `metrics.ts` unmodified for now, per the "not confirmed → don't touch" instruction. Revisit if this table's real production behavior is ever observed to diverge from expectations, or proactively harden it at the same time as `group_behavior_metrics` (4.2) and Trust's residual gap (§3), since all three share one root architectural pattern and a single combined fix pass would be more efficient than three separate ones.

---

## 5. Summary of code actually changed in this body of work

| File | Change | Status |
|---|---|---|
| `backend/src/lib/signals.ts` | `idempotency_key` now includes `userId` | DONE, verified |
| `backend/src/lib/trust.ts` | select-then-branch replaced with atomic upsert | DONE, verified — residual gap also closed (see §3) |
| `backend/src/lib/groupBehavior.ts` | select-then-branch replaced with atomic upsert | DONE, verified (see §4.2) |
| `supabase/migrations/20261002091118_trust_engine_unique_user_window.sql` | new additive `UNIQUE (user_id, window_type)` constraint on `trust_engine` | Applied, live |
| `supabase/migrations/20261002123944_trust_engine_drop_redundant_idempotency_key_constraint.sql` | drops the now-redundant `trust_engine_idempotency_key_key` constraint | Applied, live |
| `supabase/migrations/20261002124107_group_behavior_metrics_unique_user_window.sql` | adds `UNIQUE (user_id, window_type)` on `group_behavior_metrics`, drops its old `idempotency_key` constraint | Applied, live |
| `backend/src/lib/metrics.ts` | — | **Not modified** — risk investigated, not confirmed |

**Still genuinely open:** §4.1, Defect 2 Part B (Trust Concurrent Update Race) — NOT IMPLEMENTED / DEFERRED / HIGH-PRIORITY FOLLOW-UP.
