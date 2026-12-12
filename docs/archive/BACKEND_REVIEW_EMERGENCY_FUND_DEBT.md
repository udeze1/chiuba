# Backend Architecture Review — Emergency Fund Debt Attribution & Recovery (2026-08-01)

Full build record for the CLAUDE.md §17 frozen-baseline entry of the same
name. This is the detailed evidence trail behind that one-paragraph summary —
what was built, the real bugs found and fixed during implementation and test
validation, and what's explicitly carried forward, not living guidance itself
(see CLAUDE.md for the current Change Policy).

Preceded by a pure architectural audit (no code changes) of the existing
Emergency Fund shortfall-cover mechanism, which found it production-grade for
money movement but missing member-level attribution and a debt concept
entirely — this feature is the direct implementation of that audit's
recommendation, approved via a full implementation plan before any code was
written.

---

* **Schema** — two new tables: `group_emergency_fund_debts` (the parent
  obligation record — not money, an obligation referencing real
  ledger-backed transactions; `remaining_amount` is a `GENERATED` column so
  the original/repaid/remaining identity can never drift by construction;
  `UNIQUE(group_cycle_contribution_id)` is the idempotency key for debt
  creation) and `group_emergency_fund_debt_repayments` (a child log of every
  distinct repayment application, `UNIQUE(transaction_id, debt_id)`). Plus
  additive-only scoring columns on `trust_engine`, `group_behavior_metrics`,
  `group_health_snapshots`, `groups.ef_risk_band`; one new
  `transaction_type` value (`emergency_fund_repayment`); one new
  `operation_type_enum` value for `operational_outcomes` reuse; two new
  `rule_definitions` rows (`EMERGENCY_FUND_DEBT_BLOCK`, `EF_RELIANCE_FLAG`);
  one new `rule_decision` enum value (`flag_as_ef_reliant`). All purely
  additive — no existing table, column, or row touched.

* **New RPCs** — `process_group_payout_with_debt_repayment` (pool debits the
  full gross payout; splits the credit between the recipient and this
  group's EF account based on outstanding debt, recomputed from
  freshly-locked rows inside the same transaction, never a value the caller
  read before acquiring the lock; updates the debt row(s) atomically) and
  `process_emergency_fund_debt_voluntary_repayment` (member wallet → EF
  account, same atomic debt-row update). Both follow the exact locking/hash
  pattern already established by `process_wallet_transfer`/
  `process_group_contribution_split` — real bug found and fixed during test
  validation: the first draft combined `FOR UPDATE` with `SUM(...)` in one
  `SELECT`, which Postgres rejects outright (`FOR UPDATE is not allowed with
  aggregate functions`) — fixed by locking the rows first (`PERFORM ...
  FOR UPDATE`, no aggregate) and summing in a separate statement afterward.

* **Attribution & debt creation** (`backend/src/lib/emergencyFundDebt.ts`,
  new file) — `reconcileEmergencyFundDebtsForCycle()` runs inside
  `executeGroupPayout()` (frozen shortfall-cover block untouched, only
  called *after* it) on every payout attempt for a cycle, deriving whether
  debt needs creating from durable transaction state (does a real
  `emergency_fund_disbursement` transaction already exist for this cycle)
  rather than an in-memory flag — this closes a real self-healing gap: a
  crash between the frozen top-up transfer committing and debt-creation
  running would otherwise never retry correctly, since the pool might no
  longer look short on the next attempt. Debt amount is fixed
  (`groups.contribution_amount` per missed cycle, not a proportional share
  of the actual top-up transfer) — a user-confirmed decision, with the
  resulting pool-running-balance variance captured verbatim in
  `reconciliation_note`, never silently absorbed.

* **Recovery** — default repayment is automatic, atomic, FIFO-ordered
  deduction from the member's next payout in the *same* group (Emergency
  Fund belongs to the group that covered it); voluntary early repayment is
  member-initiated only via `POST /groups/:groupId/emergency-fund/repay`,
  never triggered automatically by money entering a wallet.

* **Trust / Behaviour / Group Health** — three deliberately different
  treatments, confirmed with the user before implementation: Trust
  (`trust.ts`) applies a one-time, permanent penalty per debt event —
  `ef_debt_penalty_total` only ever grows, so repayment can never restore
  it. Group Behaviour (`groupBehavior.ts`) applies a window-scoped penalty
  (30-day and lifetime computed independently) — permanent behavioral
  history once a window is computed. Group Health (`groupHealth.ts`) is the
  one exception: its penalty is re-derived fresh every run from *currently*
  outstanding debt only, so it lifts once a debt is actually repaid — a
  live snapshot of the group's present risk exposure, not personal history.
  A new GS-48 signal (Emergency Fund reserve running low) uses the same
  old-band-vs-new-band crossing pattern GS-14 already established, on its
  own persisted `groups.ef_risk_band` column.

* **Eligibility** — `enforceRules()` gains one shared debt check used by
  three call sites: `group_create`, `group_join` (both entry points), and a
  new `group_lead_transfer` action wired into `POST
  /:groupId/transfer-leadership` (which previously called `enforceRules`
  nowhere at all). Pre-flight only, by confirmed decision — blocks
  *becoming* a leader/member/creator while debt is outstanding; does not
  retroactively demote a sitting leader who separately defaults elsewhere
  (no such mechanism exists anywhere in this codebase, and building one was
  explicitly out of scope for this pass).

* **Abuse/risk scope boundary** — researched first, not assumed: this
  codebase has no cross-account/coordinated-default detection anywhere
  today (the only "network intelligence" surface, `fraud.ts`'s
  `NetworkContext`, is an explicitly unimplemented stub). What shipped
  instead, because it reuses existing, proven patterns exactly:
  `checkAndFlagEfReliantMembers()` (`rules.ts`), the same
  flag-and-notify-the-leader-only shape as the existing
  `checkAndFlagFreeRiders()`, for a user with 3+ lifetime EF-debt events.
  EF debt deliberately does **not** feed `risk_profiles`/AML risk state
  (a different risk dimension — conflating group-savings reliability with
  AML risk would be a real product/ethical error) or Treasury's liquidity
  metrics (a receivable isn't custodied cash).

* **Notifications** — 5 new canonical events, GS-44 through GS-48
  (`emergency_fund_debt_created`, `emergency_fund_covered_default`,
  `emergency_fund_debt_outstanding_reminder`, `emergency_fund_debt_repaid`,
  `emergency_fund_reserve_low`). `eventRegistry.ts`/`notificationTemplates.ts`
  counts bumped in lockstep (137/123) specifically to not repeat the exact
  drift this codebase already caught once with GS-43. No changes needed to
  `notificationDecisionEngine.ts`/`notificationQueue.ts` — the new events
  flow through the existing generic pipeline unchanged.

* **Analytics / Admin / Reconciliation** — `getEmergencyFundDebtSummary()`
  added to Layer 15 following the exact `getGroupHealthKPIs()` pattern (pure
  read-only query, no new metric table), folded into `getPlatformKPIs()`/
  `getGroupKPIs()`; `GET /admin/groups/:groupId` extended with per-member
  debt data; debt repayments reuse the existing `operational_outcomes`
  mechanism (`recoveryType: "self_recovered"` for both voluntary and
  auto-deducted, since the distinction is already fully captured by
  `repayment_type` on the child log table). A new 7th reconciliation check,
  `checkEmergencyFundDebt()`, added to the existing pipeline's `allChecks`
  array. **Real bug found and fixed in already-frozen code**: `checkGroupPools()`'s
  existing Emergency Fund balance formula (`efExpected = efInTotal −
  efDisbursedOut`) didn't know about the two new money flows this feature
  adds into the EF account (voluntary repayments, and the deduction portion
  of a payout transaction) — left as-is, it would have started firing false
  reconciliation mismatches the moment any real repayment happened. Fixed by
  extending the formula to include both new inflow sources, a direct
  consequence of this feature per CLAUDE.md §17's "a new feature that
  explicitly depends on it" exception to the frozen-work policy.

* **Frontend** — `EmergencyFundScreen.tsx` extended with an "Outstanding
  Balances" section, a "you owe" banner + Repay modal for the caller's own
  debt; `GroupDashboardScreen.tsx` extended with a per-cycle EF-covered
  badge and per-member debt indicator. No changes needed to
  `ActivityScreen.tsx` — it renders entirely off `category` + free-text
  `description`, and a repayment transaction lands in the existing
  `category=group_savings` feed automatically.

* **Live-verified** — a dedicated 10-scenario test suite
  (`backend/tests/groupSavings/emergency-fund-debt.test.ts`), same
  real-Supabase/no-mocking style as the rest of this test suite, covering:
  single/multiple/consecutive defaults, voluntary/deduction/partial
  repayment, member removal with outstanding debt, worker-retry
  self-healing, scheduler replay, and concurrent-repayment-race safety.
  10/10 passing. Two more real test-fixture bugs found and fixed along the
  way (not production bugs): a test account-number generator that truncated
  `Date.now()` down to a value that collided across groups created within
  the same ~10-second window, and a test contribution-status insert that
  needed to be an upsert since `executeGroupPayout()`'s own `openCycle()`
  call already pre-creates `'pending'` rows for the next cycle.
  Cross-checked against the existing Group Savings regression surface
  (GS-07/GS-34 missed-contribution, GS-38 payout-delay) — no assertion
  regressions found. One unrelated, pre-existing GS-38 test run hit its own
  120-second timeout during this pass, caused by `runAutomaticGroupPayouts()`
  now iterating over the ~15-20 additional permanently-`active` test groups
  this new suite creates (on top of this database's already-accumulated
  test-fixture backlog) — a test-infrastructure side effect of this
  database's test-fixture-retention convention, not a logic error in this
  feature or the pre-existing job.

## Final production-readiness audit (2026-08-01, before freeze)

A dedicated pass specifically investigating whether the GS-38 timeout noted
above was test-only or a real production risk, plus a full edge-case sweep
across payouts, repayment ordering, concurrent jobs, leader/member removal,
cycle rollover, refunds, partial repayments, reconciliation, ledger
consistency, idempotency, notification duplication, fraud vectors, and
analytics/reporting accuracy. Two more real, previously-undiscovered
performance bugs found and fixed — both in code from this feature, not
pre-existing frozen work:

* **Missing index, real production risk (not test-only)** — `transactions`
  had no index on `transaction_type` (confirmed live via `pg_indexes`).
  `reconcileEmergencyFundDebtsForCycle()`'s lookup
  (`transaction_type='emergency_fund_disbursement'` + a metadata containment
  filter) ran as a full sequential scan of the *entire* `transactions`
  table — every contribution/transfer/deposit/withdrawal/utility/payout
  platform-wide — once per active group, every day, on the real payout
  path (not a tolerant background job). This scales with total platform
  transaction volume, not group count, and would have gotten
  measurably worse in real production as the platform grows. Fixed with
  `idx_transactions_type` (`20260911_transactions_type_index.sql`), which
  also benefits the two pre-existing consumers of this same filter shape
  (`reconciliation.ts`'s `checkGroupPools()`, `admin.ts`'s dashboard reads).
  Verified via `EXPLAIN`: the planner now uses a Bitmap Index Scan against
  only the `emergency_fund_disbursement`-typed subset, not the full table.
  A further hot-path restructuring (passing the disbursement info
  `executeGroupPayout()` already computed in-memory, to skip the query
  entirely in the common case) was considered and deliberately not built —
  the index alone converts the query to the correct scaling class, and the
  restructuring's only benefit would have been trading away simplicity
  (and introducing a subtle multi-attempt variance-accounting tradeoff) for
  a gain the index already delivers.
* **N+1 query pattern in the new reconciliation check, found via the test
  suite's own accumulated data** — `checkEmergencyFundDebt()`'s original
  version awaited 2 separate queries *inside* its per-debt-row loop
  (referential-integrity lookups against `transactions` and
  `group_cycle_contributions`), an O(N) round-trip pattern scaling with
  total platform debt-row count. Surfaced concretely: scenario 13
  (live-run the reconciliation check) timed out at 90s once the test
  suite's own accumulated debt rows grew large enough, despite the actual
  logic being correct. Fixed by batch-fetching every referenced transaction
  and contribution row once, up front (3 total round-trips regardless of
  row count), then checking referential integrity in-memory. Verified:
  the same test went from a 90-second timeout to ~29 seconds.

No further gaps found across the full requested sweep — see the
architectural-assessment message accompanying this pass for the complete
category-by-category evidence trail (payouts, repayment ordering,
concurrent jobs, leader/member removal, cycle rollover, refunds, partial
repayments, reconciliation, ledger consistency, idempotency, notification
duplication, fraud vectors, analytics/reporting accuracy). Test suite grew
from 10 to 15 scenarios during this pass; all 15 independently verified
passing.

## Carry-forwards

- **No coordinated/collusion detection across accounts** — deliberately out
  of scope; no existing pattern anywhere in this codebase to extend, and
  building one is a distinct, much larger feature than debt tracking.
- **A sitting leader who defaults in a different group isn't retroactively
  demoted** — the eligibility gate only covers becoming a leader
  (create/join/transfer-leadership-in); no mechanism for involuntary leader
  removal exists anywhere in this codebase, and building one was explicitly
  confirmed out of scope for this pass.
- **Admin notifications for GS-44–48 are deferred, not built** — no
  existing admin-alert bridge exists anywhere in this codebase's
  notification pipeline (it's entirely user-facing); documented as an
  optional future item rather than forcing a new channel into this pass.
- **Test-fixture accumulation** — this feature's test suite adds
  permanently-`active` groups/users to the shared test database, following
  this codebase's own established "never delete test fixtures" convention
  (ledger/notification immutability guarantees). As with the earlier
  ZZ_TEST cleanup precedent, a future test-fixture cleanup pass may be
  worth considering if job-iteration test timeouts recur, but that's a
  database-hygiene decision for the user, not something performed here.


---

## Deferred Emergency Fund findings recorded 2026-11-18 (Day 9; founder instruction: Emergency Fund work is DEFERRED until Money Movement & Financial Integrity is closed)

**Status: DEFERRED. Not investigated further, not implemented, not scheduled in the Money Movement queue.** Recorded here so the evidence is preserved and the items are not re-opened in the Money Movement work. They remain in the launch register (section 13 of `docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md`) with their priority; deferral is not removal.

| Item | Finding (evidence as recorded on Day 8) | Where the evidence is |
|---|---|---|
| **OW-78 / FI-025 / LR-055** | The mobile screen `src/screens/groupsavings/EmergencyFundScreen.tsx` (around line 112) builds the repayment idempotency key as `efr-<debtId>-<Date.now()>` at call time, so a double tap or a timeout retry carries a different key and is not deduplicated by key. The server route `POST /groups/:groupId/emergency-fund/repay` resolves keys through the shared `resolveIdempotencyKey`, which substitutes a random `srv-<uuid>` when a client sends none. What limits a double repayment is the remaining-debt logic in `voluntarilyRepayDebt` (to be proven by a test). | `docs/evidence/money_movement_closure/ow60_followup_2026-11-17/DAY8_IDEMPOTENCY_ROUTE_MATRIX_OW77.md`; Outstanding Work Register OW-78; Finding Register FI-025 |
| Required later (not authorised now) | A stable key per repayment attempt in the screen; a decision on the server's missing-key policy; a duplicate-tap and timeout-retry test on a disposable database. | LR-055 |

Nothing in the frozen Emergency Fund implementation (debt tables, ledger RPCs, scheduler ordering, scoring) was touched. No Emergency Fund route, screen, test or data was changed on Day 9.
