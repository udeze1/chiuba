# Backend Review — Production Financial Hardening: Suspense Flow, Account Deletion Protection, Double-Failure Recovery, Reversal Safety, Accounting Integrity (2026-08-05)

Full build record for the CLAUDE.md §17 frozen-baseline entry of the same
name. Implements all five items from the explicitly authorized production
financial hardening pass, closing every finding from
`docs/archive/FINANCIAL_INTEGRITY_AUDIT_FIRST_PRINCIPLES.md`. Built with the
explicit instruction that correctness matters more than speed and that
existing Trust/Financial Identity/Behaviour/notifications/reconciliation/
intelligence must never regress — every claim below is backed by a live
test run against the real linked database
(`scripts/verify_suspense_deletion_recovery_reversal.ts`, **40/40 checks
passing**) or a direct database query, not assumed. Two real bugs were
found and fixed *during* verification, not before — documented in full
below rather than smoothed over, since finding them is exactly what the
verification step was for.

---

## 1. Suspense Account Flow

**`webhooks.ts`'s `handleInboundCredit`**, the unmatched-account branch
(previously: log a warning, acknowledge, nothing recorded anywhere — the
audit's central finding) now calls a new function,
`handleUnresolvedInboundCredit()`:

* Looks up the pre-existing (previously dormant) `suspense` account via a
  new accessor, `getSuspenseAccount()` (`platformAccounts.ts`).
* Idempotency key `suspense-credit-{providerReference}` — a webhook retry
  for the same real-world event can never stage the same money twice
  (reuses the existing `insertIdempotentTransaction`/`findIdempotentReplay`
  framework directly, no new mechanism).
* Real `transactions` row (`transaction_type: 'suspense_credit'`,
  `status: 'success'`, `initiated_by: null` — there is no known user yet)
  + a real `payment_references` row (same shape every other webhook path
  already writes) + `creditAccount()` on suspense — reusing the existing
  single-account credit primitive, correct here since the money genuinely
  has no counterparty yet.
* `triggerLiquidityEvent({eventType: 'deposit_received', ...})` still
  fires — mfb_mirror and the treasury float counter track real external
  cash the moment VFD confirms it, independent of internal resolution.
* Deliberately does **not** call `emitEvent`/`emitSignal`/`recordOutcome` —
  no Trust/Financial Identity/Behavioural signal fires, because the money
  hasn't reached any user. Ops visibility instead via `writeAuditLog` +
  `ingestSystemEvent` (both pre-existing infrastructure, reused exactly as
  this file already uses them for its own system events).

**Three new admin endpoints** (`admin.ts`, `reverse_transactions`
permission — the same one fee reversal and generic reversal already use):

* **`GET /admin/suspense`** — every currently-unresolved item.
* **`POST /admin/suspense/:transactionId/resolve`** — atomically moves
  Suspense → the identified destination user via `transferBetweenAccounts()`
  (the **exact same `process_wallet_transfer` RPC** every internal transfer
  already uses — no new RPC was written for this). Only **after** that
  succeeds does the full deposit-success intelligence sequence fire
  (`transfer_completed` event, `recordOutcome`, `emitSignal` with
  `RULES.DEPOSIT_SUCCESS`, first-transaction check) — copied field-for-field
  from `handleInboundCredit`'s own matched-success block, so a late-resolved
  Suspense item produces identical downstream intelligence to one that had
  matched immediately, just later.
* **`POST /admin/suspense/:transactionId/refund`** — debits Suspense
  (`debitAccount()`, the existing single-account debit primitive) and
  attempts a real external send-back via the existing `paymentProvider`
  interface if bank details are supplied; records a `refund`-type
  transaction (already-provisioned type) either way. **Never** fires any
  deposit-success intelligence — a refund is, by definition, not resolved
  to any CHiUBA user.

**A real, necessary schema fix found live during verification**:
`transactions.transaction_type` is plain `text` (confirmed: no enum type),
but **is** governed by a real `CHECK` constraint
(`transactions_transaction_type_check`) — missed during design (only the
column's data type was checked, not a separate constraint on it), caught
immediately by the first live webhook test
(`supabase/migrations/20260914_transaction_type_suspense_credit.sql` adds
`'suspense_credit'` to the existing allowed list, every prior value
preserved verbatim, standard safe drop-and-recreate since Postgres has no
`ADD CHECK VALUE`).

**Live-verified** (scenarios A–D): an unmatched inbound credit produces a
real transaction, a real ledger entry on suspense, and a parallel real
ledger entry on mfb_mirror (both legitimately sharing the transaction's id
by the mfb_mirror design from the prior pass) — and confirmed **zero**
`transfer_completed` events for it. Resolving it to a real user moved money
atomically and the intelligence event fired **only then**, attributed to
the resolved user, with a real `recordOutcome` row. Refunding a separate
item debited suspense and confirmed **zero** deposit-success events. Two
genuinely concurrent resolve attempts on the same item: both returned 200
(the correct idempotent-replay convention this codebase's other
money-movement routes already use — not the reversal endpoint's 409
pattern, which is a *different*, equally valid concurrency-safety
convention), exactly one was the real execution, the target was credited
exactly once.

## 2. Account Deletion Protection

New `checkFinancialObligations(userId)` (`lib/accountDeletionGuard.ts`,
read-only, never mutates), wired into `DELETE /auth/account` before the
ban/PII-scrub sequence the audit found this route was entirely missing a
check in front of. Blocks deletion, with a specific reason per failing
check, on:

1. Positive wallet balance.
2. Any transaction still `pending`/`processing`.
3. Unresolved Suspense items addressed to this account's own account
   number — the exact scenario that would otherwise immediately recreate
   the stranding problem the Suspense flow was just built to solve.
4. Active membership in a live (`active`/`forming`) group, or outstanding
   Emergency Fund debt (reuses the pre-existing `getOutstandingDebtSummary()`
   helper directly — no new debt-checking logic written).
5. An open (`status='open'`) chargeback dispute on any transaction this
   user initiated.

**Live-verified**: a user with a real positive balance was correctly
blocked (409, reason names the balance); draining the balance via a real
internal transfer and retrying succeeded cleanly; a separate user with an
active group membership was blocked at **zero balance**, confirming the
check is genuinely independent per obligation, not just a balance gate.

## 3. Double-Failure Recovery

New `recoverStrandedTransactions()` (`lib/strandedTransactionRecovery.ts`),
registered as a new scheduled job (`stranded_transaction_recovery`, every
30 minutes — a rare, narrow edge case with no urgency benefit to a tighter
cadence, and running later gives a transient DB error room to have
resolved). Finds transactions at `status='failed'` with
`metadata.requiresManualReview=true` and
`metadata.manualReviewReason='reversal_failed_after_provider_failure'` —
the exact, already-existing flag both `wallet.ts`'s withdrawal-failure path
and `executeUtilityPayment` (shared by airtime/data/bill) already set when
their own automatic compensating credit itself fails, a state the audit
proved the generic admin reversal tool structurally cannot reach
(`status != 'success'`).

For each one found: reuses the exact "insert a reversal transaction +
`creditAccount()`" shape the original (untouched, frozen) code paths
already use — deliberately **not** refactored into those two existing call
sites, since they already work correctly for the normal case and "change
only what is necessary" argues against touching working code to add a
recovery path for a failure it doesn't itself hit. Deterministic
idempotency key (`recovery-reversal-{originalTxId}`) means the job can run
as many times as needed until it succeeds, with zero risk of a double
credit once it does. Matches the original code's own event/signal shape
exactly — including deliberately **not** emitting a signal for utility
recoveries, since the original `utility_reversed` path never did either
(confirmed by reading it, not assumed) — a late recovery should be exactly
as observable as an immediate one, never more.

**Live-verified**: a transaction seeded in the precise stranded shape was
found and recovered — user credited back exactly the stranded amount,
original transaction correctly flipped to `reversed`. Running the job a
second time did **not** double-credit (idempotent, confirmed by balance
comparison, not just a status code).

## 4. Transaction Reversal Safety

**Database-level**: `supabase/migrations/20260913_transaction_reversals_unique_constraint.sql`
adds a real `UNIQUE` constraint on `transaction_reversals.transaction_id` —
confirmed via the preceding audit that zero duplicates existed, so it
applied cleanly, not a cleanup migration. This was the one duplicate-
protection mechanism in the whole system that had never had a database
backstop (idempotency keys, the contribution atomic claim, and
fee-reversal's own guard all already did).

**A serious concurrency bug found and fixed live, not assumed to be
covered by the constraint alone**: the admin generic reversal endpoint's
*sequence* put the real money movement (`chargePlatformExpense`, debit
chiuba_operating + credit the user) **before** the `transaction_reversals`
insert the new constraint actually guards. Two genuinely concurrent
reversal requests for the same transaction both passed the earlier
non-atomic `SELECT`-then-check, and **both executed the real credit** —
confirmed live (both requests returned 200, and only checking the ledger
directly revealed the true state). The unique constraint only rejected the
*second reversal-record insert*, by which point the money had already
moved twice. **Fixed** by reordering: the `transaction_reversals` insert
is now the *first* write, before any money moves — a real atomic claim,
with the unique-violation (`23505`) itself treated as the definitive
"already reversed" signal, exactly the same "let the database be the
referee" principle already proven for the contribution duplicate-claim in
an earlier pass. A compensating cleanup (delete the claim row) was added
for the narrow case where a later step fails after the claim succeeds, so
a real failure can never permanently block a legitimate retry of a
reversal that never actually happened.

**Live-verified, twice** — first confirming the bug (both concurrent
requests succeeded, the money moved twice), then confirming the fix
(exactly one of two concurrent reversal attempts succeeds; exactly one
`transaction_reversals` row exists; only one real credit occurred).

## 5. Accounting Integrity — the generic admin reversal fix

`POST /admin/transactions/:txId/reverse` previously always called a
one-sided `creditAccount()` on the original payer — no corresponding
internal debit anywhere, the audit's other central finding. **Fixed for
the one case this audit could precisely and correctly determine**:
withdrawal/airtime/data/bill are real *external* outflows — the money left
CHiUBA's custody entirely when they originally succeeded — so reversing
one is a genuine business expense, exactly like a chargeback refund or
referral reward, and is now funded the same way: from `chiuba_operating`,
via the **exact same `process_platform_expense` RPC** every other platform
expense already uses (no new RPC, no new pattern). This reuses the precise
type list (`["withdrawal", "airtime", "data", "bill"]`) the pre-existing
liquidity-event logic in this same endpoint already singled out as "real
external outflows" — extending an existing, already-correct distinction
rather than inventing a new one.

For every other transaction type (transfer, contribution, payout, fee,
deposit, reward, refund, and the reversal/fee_reversal types themselves),
the endpoint now **explicitly rejects** the reversal attempt (400, naming
the type and explaining why) rather than silently execute an unproven
one-sided operation. This was a deliberate scope decision: correctly
determining each of those types' true double-entry counterparty (a
reversed transfer's is whoever received it; a reversed contribution's is
the pool/EF) would require a substantially larger, type-specific reversal
engine — out of scope for "fix the remaining generic admin reversal
accounting," and "extreme care" argues for an explicit, safe refusal over
a plausible-looking guess.

**Live-verified**: reversing a real withdrawal correctly debited
chiuba_operating and credited the user by the exact same amount (real
double-entry, confirmed on both sides of the ledger, not just the user's
balance). Attempting to reverse a transfer was correctly rejected with a
400, not silently mis-accounted.

---

## Verification summary

**`scripts/verify_suspense_deletion_recovery_reversal.ts`, 40/40 checks
passing**, against a genuinely fresh backend process (confirmed via direct
OS process inspection before running, matching this session's established
practice given this Windows environment's own nodemon quirk). Covers every
one of the five items above under real concurrency, real failure
conditions (a seeded stranded transaction, not a mocked one), and real
intelligence-gating assertions (querying the actual `events`/
`operational_outcomes` tables, not trusting a response body).

**No regression to existing intelligence, confirmed directly**: a normal,
synchronous, immediately-matched deposit (`POST /wallet/deposit`) still
fires its `transfer_completed` event exactly once, immediately — the
Suspense changes only touched the unmatched branch of a *different*
function (`handleInboundCredit`'s webhook path); this confirms the
synchronous deposit path most users' first deposit takes was never at risk
of being touched, and directly proves it wasn't.

**A third finding, observed but deliberately not fixed** (same "change
only what is necessary" reasoning as item 5's scope decision): the new
Suspense catch-block's `writeAuditLog` call initially passed a non-UUID
provider reference as `entity_id` (a real uuid column) — fixed for this
pass's own new call site. While fixing it, found the **identical** bug
already exists in this same file's pre-existing `provider_webhook_received`
audit log call (line 83) — silently swallowed by `writeAuditLog`'s own
error handling ever since it was written, never noticed because it doesn't
break anything downstream. Not fixed here, since it predates this pass and
touching it isn't necessary for anything in this authorization's five
items — flagged for a future, explicitly-scoped pass instead.

**Full reconciliation run** (`runReconciliation("full")`) was executed
against the live database after every change above:
`itemsChecked: 3053, mismatchCount: 1, criticalCount: 0`. The one remaining
item is the same already-understood, non-critical `mfb_mirror_balance_mismatch`
(severity `high`, not `critical`) from the prior pass's own baseline — the
cross-check against `liquidity_events` history, which is deliberately a
best-effort, non-blocking mirror (its own write is wrapped in a try/catch
specifically so it can never block a real money movement or the
authoritative liquidity log) — confirmed unchanged in nature, only larger
in absolute terms because this pass's verification runs generated
substantial real deposit/withdrawal activity through it. Zero new critical
or unexplained mismatches of any kind.

## No unrelated code changes

`git status` at the end of this pass shows exactly: the five items'
implementation files (`webhooks.ts`, `admin.ts`, `auth.ts`, `scheduler.ts`,
three new lib files), the migrations this section describes, one new
verification script, and this document plus the session's other reports.
`AddMoneyGroupScreen.tsx` and `CLAUDE.md`'s other working-tree changes are
carried over unmodified from earlier, already-completed passes in this
same session. Nothing was committed.
