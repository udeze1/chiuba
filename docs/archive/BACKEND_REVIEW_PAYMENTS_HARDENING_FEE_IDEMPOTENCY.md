# Backend Architecture Review — Payments Hardening: Platform Fee, Duplicate-Contribution Protection & Idempotency (2026-08-04)

Full build record for the CLAUDE.md §17 frozen-baseline entry of the same
name. Preceded by a pure architectural audit (no code changes) answering four
questions the user posed about the payment system — group virtual accounts,
internal ledger sufficiency, double-contribution risk, and idempotency
coverage across every money-movement route. This document is the build record
for the three phases explicitly authorized on top of that audit, plus the
audit report requested as Phase 4. Every phase was built on the existing
architecture only — Fee Engine, ledger, transaction/idempotency framework —
with zero new systems introduced, per explicit instruction.

---

## Phase 1 — Platform Contribution Fee

* **Change**: `POST /groups/contribute` now calls the existing `calculateFee()`
  (`backend/src/lib/fees.ts`, frozen with the Transfers & Payments build) with
  `appliesTo: "contribution"` — the exact pattern `/wallet/withdraw` already
  uses for `external_transfer`. No fee logic was written; this call site is
  the only new code in the fee decision path.
* **Money shape preserved exactly as specified**: the full contribution
  amount (e.g. ₦5,000) still flows through the untouched, frozen
  `creditAccountsSplit()` 97%/3% pool/EF split — the fee is charged as a
  **separate** debit, on top, after the split succeeds. A member paying
  ₦5,000 with a ₦100 fee is charged ₦5,100 total; the pool receives exactly
  ₦4,850 and the Emergency Fund exactly ₦150, identical to what they'd
  receive with no fee at all.
* **Fee posting** mirrors the withdrawal-fee pattern verbatim: a separate
  `fee`-type transaction + ledger debit, posted only after the contribution
  itself is confirmed successful, and a fee-posting failure never rolls back
  the already-successful contribution (same fail-open behavior withdrawal
  fees already have, logged for follow-up rather than blocking the user).
* **Revenue**: no new ledger mechanism. `fee`-type transactions already flow
  into `analytics.ts`'s existing `revenue = sum(successRows, "fee")`
  calculation — a contribution fee is revenue the moment it posts, with zero
  analytics code changes required, per explicit instruction not to introduce
  a separate revenue ledger.
* **Configurability**: the ₦100 amount is pure data, not code — one row in
  the pre-existing `fee_rules` table (`applies_to='contribution'`, flat,
  ₦100, seeded via `supabase/migrations/20260906b_contribution_platform_fee_rule.sql`,
  applied directly to the linked database and confirmed live). Changing the
  amount, switching to tiered/percentage, or disabling the fee entirely (which
  reverts `/groups/contribute` to today's exact behavior) is all done through
  the existing `/admin/fees` endpoints — never a deploy.
* **Transparency**: a new `GET /groups/contribution-fee?amount=` preview
  endpoint reads the same `calculateFee()` the charge uses, so the frontend
  can never show a number that drifts from what's actually charged. Wired
  into `AddMoneyGroupScreen.tsx` — the member sees a contribution/fee/total
  breakdown and confirms the exact total before paying (CLAUDE.md §13: no
  hidden financial behavior).
* **Verified live** (`scripts/verify_contribution_fee_and_duplicate_protection.ts`,
  scenario A, real Supabase + real HTTP): wallet debited by exactly
  amount+fee; pool credited by exactly 97% of the contribution amount
  (unchanged); Emergency Fund credited by exactly 3% (unchanged); pool+EF
  credits sum to exactly the full contribution amount with zero fee leakage
  into the split; a separate `fee` transaction and ledger entry exist for
  exactly the fee amount.

## Phase 2 — Duplicate Contribution Protection

Two layers, exactly as recommended in the preceding audit — a friendly
rejection first, an atomic database claim as the real backstop:

* **Friendly rejection**: before any money moves, `/contribute` now checks
  the member's `group_cycle_contributions` row for the current cycle. Already
  paid (`paid_early`/`paid_on_time`/`paid_late`/`recovered`) → `409` with a
  clear message. Another attempt already in flight (`transaction_id` set,
  transaction not `failed`) → `409` asking the member to wait. A stale claim
  left behind by a crashed prior attempt is detected (linked transaction is
  `failed`) and released so the member isn't locked out of retrying.
* **Atomic claim**: `group_cycle_contributions.transaction_id` is `NULL`
  until someone pays. The real protection is one conditional `UPDATE ...
  WHERE id = ? AND transaction_id IS NULL AND status IN ('pending','missed')`
  — Postgres guarantees only one concurrent request's `UPDATE` can match a
  `NULL` column at a time. The loser matches zero rows, is rejected before
  any ledger write, and the transaction it half-created is marked `failed`.
  This is the database itself acting as the referee, the same principle the
  pre-existing idempotency-key UNIQUE constraint already uses.
* **Never an advance payment**: a duplicate is always rejected outright,
  never silently reinterpreted as a payment toward a future cycle — per
  explicit instruction and the audit's own reasoning (an advance payment is a
  deliberate financial choice; inventing one from an accidental duplicate
  request would be hidden financial behavior).
* **Claim release on failure**: if the split-transfer itself fails after the
  claim is taken (a genuine ledger/provider failure, not a duplicate), the
  claim is released (conditional on still being this transaction's own claim)
  so the member can retry cleanly.
* **Verified live** (same script, scenarios B and C): a sequential duplicate
  is rejected with `409` and moves zero money, confirming it is not treated
  as an advance payment (pool balance unchanged). Two **genuinely
  simultaneous** requests (`Promise.all`, same user, same cycle) resolved to
  exactly one `201` and one `409` — real concurrency, not simulated — with
  the wallet debited exactly once.

## Phase 3 — Idempotency Improvements

**Deterministic keys**, added to the three system-triggered money movements
the audit flagged as genuinely unprotected (none of these are client
requests with a body-supplied key — each is triggered by a specific
real-world event, so a *deterministic*, computed key is the correct
mechanism, not a client-supplied one):

* **Referral rewards** (`referrals.ts`) — `referral-reward-{referralId}`.
  One referral can only ever pay one reward; the referral's own id is the
  natural key. The `insertIdempotentTransaction()` result is now checked —
  a replay skips `creditAccount()` entirely rather than assuming success and
  crediting again.
* **Chargeback refunds** (`support.ts`) — `chargeback-refund-{caseId}`. Same
  treatment: a replay skips the credit and the `chargeback_resolved` event,
  but — a real correctness point found during implementation — does **not**
  short-circuit the rest of the route, since the ticket-linking logic further
  down still needs to run normally for that request.
* **Automatic payouts** (`payoutEngine.ts`) —
  `group-payout-{groupId}-cycle-{currentCycle}`, passed into the one and only
  call site of `executeGroupPayout()` (confirmed via a full-codebase grep —
  the leader-triggered `POST /groups/payout` route is a permanent stub that
  always returns 400; payouts are 100% system-driven, so this scheduled job
  is genuinely the only caller). Group+cycle uniquely identifies "this
  payout" regardless of which member ends up as the effective recipient
  (early-access/default promotion can change the recipient without changing
  which payout it is).
* **Verified live** (`scripts/verify_idempotency_hardening.ts`, scenarios
  A–C, real concurrent calls via `Promise.all` against real Supabase/HTTP):
  two simultaneous referral-reward triggers for the same referral credited
  the referrer exactly once; two simultaneous chargeback-resolve HTTP calls
  for the same case refunded the victim exactly once; two simultaneous
  `executeGroupPayout()` calls with the same deterministic key produced
  exactly one real execution and one replay, crediting the recipient exactly
  once.

**Rollout plumbing for a future mandatory-idempotency requirement**
(`lib/idempotency.ts`'s new `resolveIdempotencyKey()`), wired into every
client-facing money-movement route (`wallet.ts`'s deposit/transfer/withdraw,
`utilities.ts`'s airtime/data/bill, `groups.ts`'s contribute and Emergency
Fund voluntary repay):

* A client-supplied key is accepted and used completely unchanged — identical
  behavior to before this pass.
* A missing key is **not** rejected. One is generated server-side
  (`srv-`-prefixed, so a future audit can always tell a client-originated key
  apart from a generated one) and the gap is logged with the route and user
  id — the exact evidence needed before ever making this mandatory.
* This does **not** make idempotency mandatory today, per explicit
  instruction. It should only become a hard requirement once a
  versioned/public API surface exists — at that point, `resolveIdempotencyKey`
  is the one place to change (reject instead of generate), not a rewrite of
  every route.
* **Verified live** (same script, scenario D): a deposit with no
  `idempotencyKey` in the request body still succeeds exactly as before and
  now stores a `srv-`-prefixed key instead of `null`; a deposit that does
  supply a key stores that exact key, completely unchanged.

**Migration bookkeeping note**: applying the fee-rule seed via
`supabase db push` surfaced a pre-existing filename collision — a new
`20260906_contribution_platform_fee_rule.sql` collided with the already-live,
frozen `20260906_emergency_fund_debt_rpcs.sql` (both share the bare
`20260906` version the CLI's tracking table keys on). The new file was
applied directly via `supabase db query --linked -f` (this project's own
documented recovery-safe method, per `RECOVERY_STATUS.md`) and then renamed
to `20260906b_...` to follow the project's existing letter-suffix convention
for same-day migrations — pure bookkeeping, no re-execution, no schema
change from the rename itself.

---

## Phase 4 — Full Payment Architecture Audit

### 1. Every place money enters the system

| Entry point | Route/mechanism | Ledger primitive |
|---|---|---|
| Wallet deposit | `POST /wallet/deposit` (mock-synchronous) / `POST /webhooks/:provider` (real VFD, webhook-confirmed) | `creditAccount()` |
| Referral reward | `creditReferralRewardIfEligible()`, fired from first-contribution/KYC/first-payout call sites | `creditAccount()`, now idempotency-keyed |
| Chargeback refund | `PATCH /support/admin/chargebacks/:caseId/resolve` (resolution=refunded) | `creditAccount()`, now idempotency-keyed |
| Emergency Fund debt repayment | `POST /groups/:groupId/emergency-fund/repay` (voluntary) / automatic payout-deduction | `processVoluntaryDebtRepayment()` / `processGroupPayoutWithDebtRepayment()` RPCs |
| Group payout | `executeGroupPayout()`, scheduler-only | `transferBetweenAccounts()` / `processGroupPayoutWithDebtRepayment()` |
| Admin transaction reversal | `POST /admin/transactions/:txId/reverse` | `creditAccount()` |
| Chargeback→refund is the only *inbound* admin-driven credit; reversal is a correction, not new money | — | — |

Every entry point above goes through `creditAccount()` or an atomic RPC —
there is no code path anywhere in the backend that writes directly to
`accounts.balance`.

### 2. Every place money leaves the system

| Exit point | Route | Ledger primitive |
|---|---|---|
| Wallet transfer (internal) | `POST /wallet/transfer` | `debitAccount()` + `creditAccount()` pair (atomic) |
| Wallet withdrawal (external) | `POST /wallet/withdraw` | `debitAccount()`, VFD call, fee `debitAccount()` |
| Airtime / Data / Bill | `POST /utilities/{airtime,data,bill}` | `debitAccount()` |
| Group contribution | `POST /groups/contribute` | `creditAccountsSplit()` (pool+EF) + fee `debitAccount()` |
| Contribution platform fee | same route, new this pass | `debitAccount()` |
| External-transfer fee | `POST /wallet/withdraw` | `debitAccount()` |
| Scheduled airtime | `scheduledPayments.ts`'s 15-min job | `debitAccount()` |

### 3. Every ledger movement

All of the above funnel through exactly three primitives in `lib/ledger.ts`
(`creditAccount`, `debitAccount`, `creditAccountsSplit`) plus a small number
of named Postgres RPCs for genuinely multi-account atomic operations
(`process_wallet_transfer`, `process_group_contribution_split`,
`process_group_payout_with_debt_repayment`,
`process_emergency_fund_debt_voluntary_repayment`). Every one of these is
row-locked, single-transaction, hash-chained (`entry_hash`/`previous_hash`),
and writes to `ledger_entries`, which is immutable at the database level
(`ledger_no_update`/`ledger_no_delete` RLS policies both hard-`false`, plus
the frozen `BEFORE UPDATE OR DELETE` trigger enforced for every role,
including service role). No code anywhere — including everything built this
pass — bypasses this; the fee-posting additions in Phases 1 and 3 reuse
`debitAccount()`/`creditAccount()` exactly as every other fee already did.

### 4. How group funds are tracked

Each group has exactly two ledger accounts (`accounts` table,
`owner_type='group'`, `owner_id=<group.id>`): `group_pool` and
`group_emergency_fund`. Their balances are only ever touched by the
row-locked RPCs above — never by an application-level `UPDATE`. Per-member
attribution lives in `group_cycle_contributions` (one row per member per
cycle, `UNIQUE(group_id, cycle_number, member_id)` — now also the atomic
claim Phase 2 added) and `group_members`' running totals. Nightly
reconciliation independently recomputes every group's pool and Emergency
Fund balance from ledger history and flags any drift — this is not a
theoretical guarantee, it's actively checked every night.

### 5. How Emergency Funds are tracked

3% of every contribution is skimmed automatically (`EMERGENCY_FUND_CONTRIBUTION_RATE`,
untouched by this pass — verified byte-for-byte identical before and after
Phase 1) into the group's `group_emergency_fund` account. Shortfall cover is
a real, ledger-backed `emergency_fund_disbursement` transaction. Member-level
debt attribution (frozen 2026-08-01) tracks who caused a shortfall via
`group_emergency_fund_debts`, with `remaining_amount` as a `GENERATED` column
so the original/repaid/remaining identity can never drift by construction.
None of this was touched by the current pass — Phase 1 explicitly verified
the EF math is bit-for-bit identical with the fee in place.

### 6. How platform revenue is tracked

Every fee (contribution, external-transfer) posts as its own `fee`-type
transaction, which `analytics.ts`'s existing `revenue = sum(successRows,
"fee")` already sums — unchanged by this pass, since fees were already a
recognized revenue mechanism for withdrawals. There is no separate "CHiUBA
revenue" ledger account today — revenue is the aggregate of `fee` transaction
rows, not a balance anywhere. This matches explicit instruction not to
introduce a separate revenue ledger. (If a literal running revenue balance is
ever wanted, see Recommendations below — not built, by design, this pass.)

### 7. How user balances are tracked

One `accounts` row per user (`owner_type='user'`), balance derivable at any
time from `SUM` over that account's `ledger_entries` — the same reconciliation
check that verifies group pools verifies every user account too. RLS
restricts a user to reading only their own account row directly; every write
path is a service-role-only RPC gated by the Express layer's own auth
middleware and business-rule checks (`enforceRules()`).

### 8. How every group is isolated from every other group

Confirmed directly against the live database's RLS policies, not just
application code:

* `group_members_select_same_group`: a user can only see `group_members` rows
  for groups they themselves belong to.
* `groups_select_member_or_service`: a user can only see a `groups` row if
  they're a member, or it's explicitly `public` in visibility.
* `accounts`: a user can `SELECT` **only** their own `owner_type='user'`
  account — group pool/EF accounts (`owner_type='group'`) are **not**
  directly queryable by any authenticated client at all, at the database
  level, regardless of membership. The only way to ever see a group's
  balance is through a backend route, which independently re-checks
  membership before returning anything.
* `ledger_entries` and `transactions`: service-role-only `SELECT` — no client
  can query these tables directly under any circumstance; every read a user
  gets is mediated by a backend route.
* Every write to money tables is `INSERT`/`UPDATE`/`DELETE` blocked outright
  for non-service roles (`Block inserts`/`Block updates`/`Block deletes` on
  `accounts`; equivalent `_no_delete`/`_service_only` policies elsewhere).

This is defense in depth: even if a route-level membership check were ever
missed, the database itself refuses to hand back another group's financial
data to a client token that isn't a member.

### 9. How duplicate transactions are prevented

Two independent mechanisms, deliberately different because they solve
different problems:

* **Idempotency keys** (this pass, Phase 3 + the pre-existing framework)
  prevent the *same logical request* from executing twice — a retried
  network call, a crashed job resumed, a double-tap with the same client key.
* **The Phase 2 atomic claim** prevents a *new, distinct* request (a second,
  deliberate or accidental contribution) from succeeding when one for the
  same cycle already has — a different problem idempotency keys can't solve,
  since two duplicate taps naturally generate two different client-side keys.

Both are now real for contributions; idempotency alone was already real for
every other money-movement route before this pass (Transaction Engine,
frozen 2026-07-16).

### 10. How idempotency works across the system

The shared mechanism (`lib/idempotency.ts`, unchanged in shape by this pass):
`transactions.idempotency_key` carries a UNIQUE constraint;
`findIdempotentReplay()` checks for an existing transaction under that key
before any work begins; `insertIdempotentTransaction()` inserts through that
same check, and on a `23505` unique-violation (the loser of a genuine race)
returns the *winner's* transaction as a graceful replay instead of a raw
500. This is real database-level protection, not an application-level
best-effort check — two truly simultaneous identical requests cannot both
create a transaction under the same key.

Coverage as of this pass, confirmed by direct inspection of every
money-movement code path:

| Flow | Key type | Status |
|---|---|---|
| Deposit / Transfer / Withdrawal | Client-supplied, now generated-if-missing | ✅ |
| Airtime / Data / Bill | Client-supplied, now generated-if-missing | ✅ |
| Group contribution | Client-supplied, now generated-if-missing | ✅ |
| Emergency Fund voluntary repay | Client-supplied, now generated-if-missing | ✅ |
| Scheduled payments | Deterministic (`scheduled-payment-{id}`), pre-existing | ✅ |
| Referral reward | Deterministic (`referral-reward-{referralId}`), **new this pass** | ✅ |
| Chargeback refund | Deterministic (`chargeback-refund-{caseId}`), **new this pass** | ✅ |
| Automatic group payout | Deterministic (`group-payout-{groupId}-cycle-{N}`), **new this pass** | ✅ |
| Admin transaction reversal | None — guarded by a `transaction_reversals` read-check only | ⚠️ see Risks |

### 11. Remaining risks

* **Admin transaction reversal has no idempotency key and no confirmed
  UNIQUE constraint on `transaction_reversals.transaction_id`** — flagged in
  the preceding audit, not in this pass's explicit scope (referral/chargeback/
  payout only), so left untouched. Two truly simultaneous admin double-clicks
  could theoretically both reverse the same transaction. Low likelihood
  (requires two admins or one admin double-submitting within the same
  race window) but a real, still-open gap.
* **Idempotency is not yet mandatory anywhere.** By design, per explicit
  instruction — the mobile app doesn't guarantee a key on every call today.
  This means a client that genuinely sends two *different* requests (not a
  retry — two real taps with two different generated keys) for the same
  intent is still only protected by route-specific guards like Phase 2's
  atomic claim, not by idempotency broadly. Contribution is now covered;
  transfer/withdraw/airtime/data/bill are not (a true double-tap on those
  routes, each generating its own idempotency key, would create two real,
  separate transactions — this is a pre-existing gap, unchanged by this pass,
  and outside a strict reading of what was authorized here).
* **No coordinated/collusion detection across accounts** — noted in the
  Emergency Fund Debt review, still true; unrelated to this pass but worth
  restating since idempotency and duplicate-contribution protection are
  per-user/per-cycle, not cross-account pattern detection.
* **Revenue has no dedicated ledger account** — by explicit instruction,
  fees are tracked as transaction rows summed by analytics, not a running
  balance. This is a reporting-only limitation today, not a money-safety one
  (every fee transaction is still ledger-backed and immutable) — but it means
  "how much has CHiUBA actually earned, right now" requires a query, not a
  balance read.
* **The migration-filename collision pattern can recur** — this pass hit
  exactly the class of issue `RECOVERY_STATUS.md` already fixed once before
  (`20260906` shared by two files). It was resolved cleanly this time, but
  the underlying cause (letter-suffixed same-day migrations sorting outside
  the CLI's strict `<timestamp>_name.sql` pattern) is structural, not a
  one-off — a future `supabase db push` will keep skipping every
  letter-suffixed file in the repo (confirmed: dozens already do, going back
  to 2026-07). Not a money-safety risk, but worth the team's attention before
  it causes a real deployment surprise.

### 12. Recommendations before production

1. **Close the admin-reversal idempotency gap** (§11, first bullet) — a
   deterministic key (`admin-reversal-{transactionId}`) plus a UNIQUE index
   on `transaction_reversals.transaction_id` would fully close it, following
   the exact pattern this pass already used three times. Small, contained,
   consistent with everything just shipped.
2. **When a public/partner API surface is planned**, flip
   `resolveIdempotencyKey()` to reject a missing key instead of generating
   one — the plumbing built this pass exists specifically so that's a
   one-line change in one file, not a rewrite.
3. **Decide whether contribution's duplicate-protection pattern (Phase 2's
   atomic claim) should extend to transfer/withdraw/airtime/data/bill** — a
   genuine double-tap on those routes today creates two real transactions,
   each with its own valid idempotency key. This wasn't in this pass's
   explicit scope, but it's the same class of risk Phase 2 just fixed for
   contributions, and the fix pattern (a claimable per-intent row) is
   proven now.
4. **If a literal running revenue balance is ever wanted** (vs. today's
   query-time sum over `fee` transactions), that's a real ledger account plus
   a `creditAccount()` call alongside every existing fee debit — additive,
   not a redesign, and cleanly deferred until actually needed.
5. **Resolve the migration-filename collision pattern** structurally (either
   commit to always renaming into the letter-suffix convention going
   forward, which this pass followed, or clean up the historical files) so a
   future `db push` doesn't silently diverge further from what
   `supabase migration list` reports as tracked.
