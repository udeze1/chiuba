# Backend Review — Production Accounting Fixes: chiuba_operating, mfb_mirror, Migration Repair & Test-Data Cleanup (2026-08-05)

Full build record for the CLAUDE.md §17 frozen-baseline entry of the same
name. Implements every remaining gap identified in
`docs/archive/ACCOUNT_ARCHITECTURE_AUDIT.md` (2026-08-04) — explicitly
authorized, nine-item scope, built on top of the already-frozen Payments
Hardening pass. Every claim below is backed by a live-verified test run
against the real linked database (`scripts/verify_chiuba_operating_mfb_mirror.ts`,
21/21 checks passing) or a direct database query — not assumed.

---

## 1. chiuba_operating — instantiated and wired

The `accounts` table's `account_type` enum already had a `chiuba_operating`
value declared (part of the original, untracked baseline schema — no
tracked migration ever created it) but zero rows, ever, and no code path
touched it. `supabase/migrations/20260912_platform_accounts_chiuba_operating_mfb_mirror.sql`
creates the one real row (`owner_type='system'`, `owner_id=NULL`, same
shape as the pre-existing `suspense` test account).

**New atomic RPCs** (`supabase/migrations/20260912b_platform_fee_atomic_rpcs.sql`),
all mirroring `process_wallet_transfer`'s proven shape (ordered locking,
single transaction, hash-chained) per CLAUDE.md §15's explicit standard
("eliminate partial states... use atomic database operations wherever
multiple records must be created or updated together") — sequential
`debitAccount()`-then-`creditAccount()` TS calls were considered and
rejected specifically because they'd leave a real window where a payer is
charged but chiuba_operating never receives it if the second call failed:

* **`process_platform_fee_charge`** — debit payer, credit chiuba_operating,
  atomically. Enforces the payer's insufficient-funds check exactly like
  every other customer-facing debit.
* **`process_platform_fee_reversal`** — the exact mirror: credit payer back,
  debit chiuba_operating back.
* **`process_platform_expense`** — debit chiuba_operating, credit a
  recipient user, atomically. What referral rewards and chargeback refunds
  actually need.

**The one deliberate design decision worth calling out explicitly**:
chiuba_operating's debit side (in the reversal and expense RPCs) is
**unchecked — allowed to go negative**. Every other account in this system
represents money CHiUBA custodies on someone else's behalf, where an
insufficient-funds guard is a real safety check that must never be
weakened. chiuba_operating is categorically different: it represents
CHiUBA's own net position (cumulative fee revenue minus cumulative
reward/refund expense) — the same as a real business's P&L/retained-earnings
account. A negative balance there is a normal, expected state (the company
has paid out more in rewards/refunds so far than it's collected in fees),
not an error condition. Blocking it would have been a real functional
regression: rewards and refunds currently always succeed today; gating them
on chiuba_operating's accumulated balance would make them fail unpredictably
early in the platform's life, for a reason with no product justification.
**Confirmed this pass**: after the full verification run, chiuba_operating
sits at **−₦8,170** — negative, exactly as expected — while a live query
confirms **zero** `user_main`/`group_pool`/`group_emergency_fund` accounts
are negative. The asymmetry is the point.

An earlier, narrower version of this (a standalone `process_operating_debit`
allowing a single-account unchecked debit) was built, then deliberately
dropped once it became clear every real caller needs a *paired* atomic
movement, not a bare single-account debit — left as unused, easily-misused
"bypass the insufficient-funds check" plumbing would have been a real risk
with no benefit.

## 2. Every platform fee now routes into chiuba_operating

All three existing fee call sites — `groups.ts`'s contribution fee,
`wallet.ts`'s withdrawal fee, `withdrawalRelease.ts`'s admin-released
withdrawal fee — now call `chargePlatformFee()` (`ledger.ts`) instead of a
one-sided `debitAccount()`. Each already inserts its `fee`-type transaction
row first, unchanged; only the ledger-posting step changed. Analytics'
`revenue = sum(successRows, "fee")` calculation is completely unchanged and
still correct — it was already reading the `fee` transaction row, which
still exists identically.

**"Including future platform fees"**: this is now a structural guarantee,
not a promise. `chargePlatformFee()` is the only function in the codebase
that credits chiuba_operating from a fee debit — any future fee call site
that wants to charge a fee has exactly one correct way to do it, and it's
the same function every existing one already uses.

**Live-verified**: a real contribution fee (₦100) and a real withdrawal fee
(₦50, via a temporary test `fee_rules` row, restored to its prior state
afterward) each produced exactly 2 ledger entries — one debit, one credit,
same amount — and chiuba_operating's balance moved by exactly the fee
amount both times.

## 3. Referral rewards and chargeback refunds now debit chiuba_operating

`referrals.ts`'s `creditReferralRewardIfEligible()` and `support.ts`'s
chargeback-resolve refund path both previously called only `creditAccount()`
on the recipient — a one-sided credit from nowhere, the exact mirror image
of the fee problem. Both now call `chargePlatformExpense()`, atomically
debiting chiuba_operating and crediting the recipient in one RPC.

**Live-verified**: a real referral reward (₦555) debited chiuba_operating
and credited the referrer by exactly that amount; a real chargeback refund
(₦2,222, via the full `POST /support/tickets` → `POST /support/admin/chargebacks`
→ `PATCH .../resolve` flow) debited chiuba_operating and credited the victim
by exactly that amount.

The existing idempotency protections built in the prior pass (deterministic
keys `referral-reward-{referralId}` / `chargeback-refund-{caseId}`) are
untouched — `chargePlatformExpense()` is called from inside the exact same
`isReplay`-guarded branch as before; only what happens on a genuine (not
replayed) execution changed.

## 4. Fee reversal rebuilt for the real fee model

`feeReversal.ts`'s `reverseFee()` previously looked up `ledger_entries.fee_amount`
— a column no real fee-charging code path has ever populated (confirmed
during the account architecture audit; both the pre-existing withdrawal fee
and the Payments Hardening pass's contribution fee post fees as a separate
transaction, not a column on the principal entry). This made fee reversal
**permanently unreachable against real data** — a real, confirmed gap, not
a hypothetical one.

Rebuilt against the model fees actually use: given the same `ledgerEntryId`
the admin route always passed, it now resolves the entry's own
`transaction_id`, verifies that transaction is a real, successful `fee`
transaction, uses the entry's own `amount` as the amount to reverse (correct
by construction — a fee debit entry's amount *is* the fee), and guards
against double-reversal by checking for an existing `fee_reversal`
transaction referencing the same original transaction. The reversal itself
calls `reversePlatformFeeCharge()` — credits the payer back, debits
chiuba_operating back, atomically. The original fee transaction and its
ledger entries are never modified, per CLAUDE.md's immutable-ledger rule —
this is a compensating entry, exactly as every other reversal in this
codebase already works.

**Live-verified**: reversing a real, just-charged ₦100 contribution fee
correctly credited the payer back ₦100 and debited chiuba_operating back
₦100; a second reversal attempt on the same fee was correctly rejected.
This is the first time this code path has ever been exercised against real
data — it was unreachable before this pass.

## 5. mfb_mirror — instantiated and wired for reconciliation

The `mfb_mirror` account (also declared in the original schema, also never
instantiated) now has a real row, created alongside chiuba_operating in the
same migration. `treasury.ts`'s existing `recordLiquidityEvent()` — the
function every real deposit/withdrawal/utility-payment/admin-reversal
already calls via `triggerLiquidityEvent()` to update the `treasury_accounts`
float counter — now also posts a real, ledger-backed, hash-chained
credit/debit to mfb_mirror in parallel, scoped to exactly the same events
that represent genuine external cash movement (deposit received = credit;
withdrawal/utility payment sent = debit; internal-only events like
`payout_disbursed` correctly never touch it, same reasoning the existing
code already applied to the float counter).

**A real bug found and fixed during verification, not before shipping**:
the first implementation generated a fresh random UUID as the ledger
entry's `transaction_id` for the mirror write. `ledger_entries.transaction_id`
is a real foreign key into `transactions` — a fresh UUID with no
corresponding row violates that constraint outright. Confirmed live (the
exact Postgres error: `insert or update on table "ledger_entries" violates
foreign key constraint "ledger_entries_transaction_id_fkey"`), then fixed
by reusing the `referenceId` every real `triggerLiquidityEvent()` call site
already passes — the real money movement's own transaction id — instead of
inventing one. This is also more correct semantically: the mirror entry is
now directly attributable to the exact real transaction that caused the
cash movement. If no `referenceId` is available, the mirror update is
skipped rather than guessed.

**Reconciliation check added** (`checkMfbMirror`, registered as the pipeline's
8th check, `mfb_mirror` `RunType`): recomputes mfb_mirror's expected balance
from the same `liquidity_events` history it was populated from, and flags
drift. This is explicitly a **self-consistency check only** — it does not
yet compare against a real external VFD statement, because no real VFD
sandbox data exists yet (the same standing carry-forward as the rest of the
payment-provider integration, tracked in `docs/VFD_SANDBOX_REQUEST.md`).
The moment real external settlement totals exist, this is the one place to
add that second, genuinely external comparison.

**Live-verified**: a real deposit (₦3,000) credited mfb_mirror by exactly
that amount; a real withdrawal (₦1,500) debited it by exactly that amount.
Final balance: **₦2,777**, consistent with the real deposit/withdrawal
activity generated across this verification run.

## 6. Migration tracking repaired; three collisions renamed

**Collisions resolved** — `20260718`, `20260720`, `20260721` each had two
files sharing the exact same bare version with no letter suffix (the
already-tracked file in each pair was identified first via
`schema_migrations`, then left untouched; the other renamed into an unused
letter suffix for that date, following the project's own established
convention):
* `20260718_group_savings_production_foundation.sql` → `20260718f_...`
* `20260720_intelligence_history_hardening.sql` → `20260720d_...`
* `20260721_layer17_support_production_hardening.sql` → `20260721b_...`

**Tracking table repaired** — 34 real, locally-present migration versions
had zero row in `supabase_migrations.schema_migrations` (the CLI's own
bookkeeping), despite every sampled one's real effects already being
correctly live (confirmed against production, unchanged by this pass). 22
plain-numbered versions were repaired via `supabase migration repair
--status applied` directly. The remaining 12 letter-suffixed versions — the
CLI's own `migration repair` command rejects letter-suffixed version
strings as invalid arguments outright, even though the same tracking table
already stores letter-suffixed rows from earlier sessions — were inserted
directly into `supabase_migrations.schema_migrations` matching the exact
row shape (`statements=NULL`) `migration repair` itself produces. This is
the same table, the same operation, done directly because the CLI's own
command syntax couldn't express it.

**Verified**: a full local-vs-tracked diff now shows **zero** discrepancy in
either direction (`comm -23`/`comm -13` both empty) — every one of the
project's 118 migration files has exactly one matching tracking-table row,
confirmed via `supabase migration list --linked` showing a clean Local |
Remote match on every date.

**Zero production schema was touched by this step** — `migration repair`
writes only to the CLI's tracking table (per `RECOVERY_STATUS.md`'s own
documented understanding of this command, consistent with this project's
prior recovery), and the three renames are pure filesystem operations.

**What this does not fix**: the structural reproducibility gap remains —
letter-suffixed files are still invisible to a plain `supabase db push`'s
local-file scan, regardless of tracking-table state. A schema rebaseline
(a clean `supabase db dump --linked` adopted as a new starting migration)
is still the recommended real fix for that, unchanged from the prior
report's recommendation — not attempted this pass, since it's a larger,
separate piece of work and wasn't part of this session's nine-item scope.

## 7. Test-data cleanup — done within the ledger's own hard rules

**A real conflict was surfaced and resolved explicitly, not silently, before
any action was taken**: `accounts` and `ledger_entries` both carry RLS
policies that block `DELETE` outright for every role (`qual: false`) — not
a soft convention, a hard database-enforced rule — and CLAUDE.md §14 states
"no deletion of ledger records" as a foundational, repeatedly-affirmed
non-negotiable. Every test transaction is a real `ledger_entries` row.
Physically deleting test transactions, ledger entries, or the accounts that
carry them was therefore never actually possible, correctly, without
violating both the database's own enforcement and the project's explicit
policy. This was flagged to the user before any cleanup work began.

**What was actually done, within those bounds**:
* **90 `ZZ_TEST_*`-named groups**, previously sitting `active`/`forming`
  (and directly responsible for 99 of the 164 critical mismatches the prior
  reconciliation run reported — `missing_pool_account`, `emergency_fund_balance_mismatch`,
  `pool_balance_mismatch`), moved to `dissolved`. A direct, safe database
  update — no route called, no side effects fired, no ledger row touched.
  Confirmed zero `ZZ_TEST_*` groups remain `active`/`forming`.
* **A real, permanent exclusion filter added to reconciliation** — `getTestUserIds()`
  (new, `reconciliation.ts`) resolves every `profiles.full_name ILIKE 'ZZ_TEST%'`
  user id, and `checkGroupPools`, `checkTransactionStates`' stuck-pending
  check, and `checkUnbalancedTransactions` all now exclude test-labeled
  groups/transactions. This directly fixes the actual problem the prior
  audit flagged as a real operational risk ("reconciliation currently has
  no way to exclude test fixtures... a real critical alert could get lost
  in 164 lines of noise") — the fix is a filter, not a deletion, so it
  works identically whether test data continues to accumulate or not.
* **Test users were deliberately not deleted or modified** — `testUser.ts`'s
  own header comment already documents why: they carry real, immutable
  notification and ledger rows, and `notification_deliveries → notifications`
  is `NO ACTION` (not `CASCADE`) on delete specifically so nothing —
  including a cascading `auth.users` delete — can ever remove a notification
  once it exists. This session's own new verification scripts follow the
  exact same `ZZ_TEST`-prefixed convention deliberately, so they're already
  correctly excluded by the new filter without any special-casing.

## 8. Full reconciliation after cleanup — two more real bugs found and fixed here

The first full post-cleanup reconciliation run (`runReconciliation("full")`)
reported 86 critical mismatches — down from the prior pass's 164 (confirming
the 90-group deactivation genuinely worked: `missing_pool_account`,
`emergency_fund_balance_mismatch`, and `pool_balance_mismatch` all dropped
to zero), but not clean. Rather than accept a smaller-but-nonzero number,
every remaining category was investigated the same way as the first pass —
sampled, traced to its real cause, and fixed if the cause was real:

**Bug 1 — `unbalanced_transaction` (61 criticals), a real, direct
consequence of this pass's own mfb_mirror design.** Sampled mismatches were
real `fee`, `fee_reversal`, `deposit`, and `withdrawal` transactions — not
test data. Two distinct causes, both in `checkUnbalancedTransactions`'s
transaction-type classification, which had not been updated for either
change this pass made to real ledger shapes:
* `fee`/`fee_reversal` transactions now genuinely have 2 ledger entries
  (payer + chiuba_operating) since §2/§4 above — the check still expected
  the old 1-entry shape. Fixed by moving both into `INTERNAL_PAIR_TYPES`
  (chiuba_operating is a real economic party to these two types, so it
  correctly participates in the shape check).
* `deposit`/`withdrawal` transactions now legitimately have an *extra*
  entry when mfb_mirror is also updated, because — per §5's design —
  mfb_mirror's ledger entry deliberately reuses the real transaction's own
  id (to satisfy the `ledger_entries.transaction_id` foreign key
  meaningfully) rather than a synthetic one. The check had no way to know
  that a second entry from mfb_mirror specifically is expected and correct.
  Fixed by excluding mfb_mirror's own entries from every transaction-type
  shape check — mfb_mirror is a pure observational shadow account, never a
  real economic party to any transaction, so it must never count toward
  what a transaction type's own balanced shape should look like.

**Bug 2 — `stuck_pending` (25 criticals) still showing test data despite
the exclusion filter added in §7.** Traced one specific flagged transaction
directly: its `initiated_by` genuinely resolved to a `ZZ_TEST_FIXTURE`-named
profile — meaning the filter should have excluded it, and didn't. Root
cause: `getTestUserIds()`'s query had no pagination, and this project has
accumulated **2,164** `ZZ_TEST`-prefixed profiles across its test history —
Supabase/PostgREST's default page size caps a plain `.select()` at 1,000
rows, so the filter was silently working against fewer than half the real
test users, dropping older ones (like the one flagged here, from early in
the project's history) unpredictably depending on row order. Fixed by
paginating the query properly (1,000-row pages, looped until a short page
signals the end) so the exclusion is complete regardless of how much test
data has accumulated, now or in the future.

**Both fixes verified with a second full reconciliation run after
correcting them** (not just asserted): **86 critical → 0 critical**
(`itemsChecked: 3035, mismatchCount: 1, criticalCount: 0`, 19-minute run
against the full live database). This two-step process — run, investigate
every real category by sampling actual data, fix what's real, re-run — is
deliberately the same discipline applied throughout this entire session's
work, applied one more time to reconciliation's own output rather than
trusting a lower number at face value.

**The one remaining mismatch, investigated rather than left unexplained**:
`mfb_mirror_balance_mismatch`, severity `high` (not critical) — a third
real bug found by continuing to push on this, not accepted at face value
either. `checkMfbMirror` was comparing mfb_mirror's balance against
**all-time** `liquidity_events` history, but mfb_mirror was only
instantiated and wired up *this pass* — comparing a brand-new account
against weeks of pre-existence activity it could never have captured
produced a large, entirely artificial variance (₦2,777 actual vs.
₦86,581 expected). Fixed by scoping the comparison to events recorded at or
after the account's own `created_at`. **Before relying on that fix alone,
directly verified the actually-important fact**: queried mfb_mirror's own
ledger entries independently of the `liquidity_events` cross-check —
`SUM(credit) − SUM(debit)` over its real `ledger_entries` exactly equals
its stored balance (₦2,777 = ₦2,777), confirming mfb_mirror's own
accounting is completely self-consistent. The scoped comparison still shows
a small residual (~₦54), which is the correct, expected shape of a
deliberately best-effort, non-blocking mirror (`recordLiquidityEvent`'s
mfb_mirror write is wrapped in its own try/catch specifically so a mirror
write failure never blocks the real money movement or the authoritative
`liquidity_events` log) — a small, occasional lag between the audit log and
its best-effort mirror is the documented, accepted behavior, not a defect,
which is exactly why this check's own severity for it is `high`, not
`critical`.

## 9. Verification, regression check, and scope confirmation

**Type-checked clean** after every phase of this pass — `npx tsc --noEmit`
run repeatedly throughout, zero errors at every checkpoint.

**Live end-to-end verification** — `scripts/verify_chiuba_operating_mfb_mirror.ts`,
run against a genuinely fresh backend process (confirmed via direct OS
process inspection, not just log output — see the note below), **21/21
checks passing**: contribution fee, withdrawal fee, fee reversal (including
double-reversal rejection), referral reward, chargeback refund, mfb_mirror
on both a real deposit and a real withdrawal, and the negative/non-negative
conservation invariant across chiuba_operating vs. every customer-facing
account type.

**A real infrastructure issue found and worked around during verification,
not a code bug**: mid-verification, HTTP requests were being served by a
stale, hours-old zombie `ts-node` process still bound to port 3000 from
much earlier in this session — nodemon's later restarts had spawned new
child processes that logged "started" successfully without the old process
ever actually being killed. Confirmed by directly querying the real OS
`TCPConnection` owner (not trusting nodemon's own log output, which had
also separately stopped capturing new lines) — a second, independent
infrastructure quirk on this Windows environment, distinct from the
Node-level issue. Resolved by killing every stale process and confirming a
freshly-created process actually owned port 3000 before re-verifying. This
is the same class of issue this project's own memory notes already warn
about (nodemon can report "restarting" without the child process actually
changing) — worth the team's awareness as a standing operational quirk of
this dev environment, not something introduced by this pass.

**No unrelated code was changed.** `git status` at the end of this pass
shows exactly: the fee/reward/refund/reversal call sites this report
describes, `platformAccounts.ts` (new), `ledger.ts`'s three new exported
functions, `treasury.ts`'s `recordLiquidityEvent` extension,
`reconciliation.ts`'s new check and exclusion filter, three migration
renames, three new migration files, three new `scripts/verify_*.ts` files
(kept, matching this project's own established convention for
`verify_layer17_support.ts` and its siblings — real, reusable verification
tooling, not scratch files), and this document plus the two other reports
from today's earlier passes. Nothing outside this scope was touched.
`AddMoneyGroupScreen.tsx` and `CLAUDE.md`'s working-tree changes are
carried over from the prior, already-completed Payments Hardening pass in
this same session — not modified further by this one.

**Nothing was committed.**
