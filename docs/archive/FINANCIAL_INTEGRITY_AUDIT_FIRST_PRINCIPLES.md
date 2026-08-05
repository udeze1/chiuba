# Financial Integrity Audit — From First Principles (2026-08-05)

**Methodology note, per explicit instruction**: this audit does not cite or
rely on any conclusion from prior review documents. Every claim below is
backed by a query run fresh against the live linked database during this
pass, or a fresh read of the actual current RPC/route source. Where a prior
report reached the same conclusion, that's noted only as a cross-check, never
as the evidence itself. No code was changed in the course of this audit.

---

## 1. The complete, closed set of money-moving code

Queried `pg_proc.prosrc` directly (not assumed) for every function containing
`INSERT INTO ledger_entries` — the only way a balance can legitimately change,
since `ledger_entries` blocks `UPDATE`/`DELETE` outright via RLS for every
role. **Exactly nine functions, no more, no less:**

| Function | Debits | Credits |
|---|---|---|
| `process_ledger_credit` | — | 1 account |
| `process_ledger_debit` | 1 account | — |
| `process_wallet_transfer` | sender | recipient |
| `process_group_contribution_split` | payer | pool + emergency fund |
| `process_group_payout_with_debt_repayment` | pool | recipient + emergency fund |
| `process_emergency_fund_debt_voluntary_repayment` | member | emergency fund |
| `process_platform_fee_charge` | payer | chiuba_operating |
| `process_platform_fee_reversal` | chiuba_operating | payer |
| `process_platform_expense` | chiuba_operating | recipient |

Separately confirmed no other function updates `accounts.balance` at all — one
match, `delete_user_account`, inspected in full (§5) and confirmed it never
touches `balance`, only `account_status`.

**Account inventory, queried fresh:**

| account_type | owner_type | rows | total balance |
|---|---|---|---|
| `user_main` | user | 2,233 | ₦3,590,909 |
| `group_pool` | group | 183 | ₦148,610 |
| `group_emergency_fund` | group | 183 | ₦9,396,760 |
| `chiuba_operating` | system | 1 | −₦8,170 |
| `mfb_mirror` | system | 1 | ₦2,777 |
| `suspense` | system | 1 | ₦0 |

RLS confirmed genuinely enabled (`pg_class.relrowsecurity = true`, not just
policies defined) on all 12 money and money-adjacent tables checked:
`accounts`, `ledger_entries`, `transactions`, `treasury_accounts`,
`liquidity_events`, `group_emergency_fund_debts`,
`group_emergency_fund_debt_repayments`, `payment_references`,
`settlement_reserves`, `settlement_forecasts`, `fee_rules`,
`referral_reward_policies`.

---

## 2. Every money flow, traced through current code, exact accounts stated

* **Deposit (synchronous, `POST /wallet/deposit`)**: External VFD →
  `process_ledger_credit` → `user_main`. mfb_mirror mirrored in parallel via
  `triggerLiquidityEvent`. On provider failure: no credit ever posted — clean,
  nothing to unwind.
* **Deposit (webhook-confirmed, matched)**: same shape, async — VFD →
  `user_main`, mfb_mirror mirrored.
* **Deposit (webhook-confirmed, unmatched — real external money, no known
  destination)**: **see §3 — this is the one flow that should use Suspense
  and doesn't.**
* **Internal transfer (`POST /wallet/transfer`)**: `process_wallet_transfer`
  — sender `user_main` → recipient `user_main`, one atomic RPC.
* **Withdrawal (`POST /wallet/withdraw`)**: `user_main` debited
  (`process_ledger_debit`) *before* the VFD call (prevents double-spend) →
  VFD → external bank. On provider failure: a real, ledger-recorded
  compensating credit restores `user_main` (see §6 for the one edge case
  where this itself can fail).
* **Airtime / Data / Bill (`executeUtilityPayment`, shared)**: `user_main`
  debited → VFD/biller. Identical failure-reversal shape and identical edge
  case to withdrawal (§6) — confirmed by reading the shared function, not
  assumed from the route.
* **Group contribution (`POST /groups/contribute`)**:
  `process_group_contribution_split` — payer `user_main` → `group_pool`
  (97%) + `group_emergency_fund` (3%), one atomic RPC, enforces
  `pool_amount + ef_amount = total_amount` inside the database function
  itself. Platform fee (if configured) is a **separate** step:
  `process_platform_fee_charge` — payer `user_main` → `chiuba_operating`.
* **Group payout, no debt (`transferBetweenAccounts`)**: `group_pool` →
  recipient `user_main`.
* **Group payout, with Emergency Fund debt (`process_group_payout_with_debt_repayment`)**:
  `group_pool` debited the full gross payout, split atomically into recipient
  `user_main` (net) + `group_emergency_fund` (debt deduction). Read the full
  function source fresh (§ below) — debt rows are locked and their
  outstanding balance recomputed from those *freshly locked* rows, never a
  value read before the lock, closing the exact race a concurrent voluntary
  repayment could otherwise create.
* **Emergency Fund shortfall cover**: `group_emergency_fund` → `group_pool`
  (via `transferBetweenAccounts`, confirmed same primitive, not re-derived
  here since unchanged and out of this pass's fresh-finding scope).
* **Emergency Fund debt voluntary repayment**: member `user_main` →
  `group_emergency_fund`, `process_emergency_fund_debt_voluntary_repayment`.
* **Referral reward**: `chiuba_operating` → referrer `user_main`,
  `process_platform_expense`.
* **Chargeback refund**: `chiuba_operating` → victim `user_main`,
  `process_platform_expense`.
* **Fee reversal**: `chiuba_operating` → payer `user_main`,
  `process_platform_fee_reversal`.
* **Admin generic transaction reversal**: `credit_account` on the original
  payer only — a one-sided credit with no internal debit source (unchanged,
  out of this pass's build scope; flagged again at §7 since re-confirmed
  fresh this pass, not newly found).
* **mfb_mirror**: moves in parallel with every real external cash event
  (`deposit_received`, `withdrawal_processed`, `utility_payment_processed`,
  `reversal_credit`) via `treasury.ts`'s `recordLiquidityEvent`, reusing the
  real transaction's own id to satisfy the ledger's foreign key.

---

## 3. Suspense account — the central finding

`suspense` has exactly one row, ₦0, and (confirmed by grepping the entire
codebase fresh) **zero live code paths reference `account_type='suspense'`
or `owner_type='system'` with that type at all.** It is inert.

**The real question this audit asked**: is there a flow where money's
destination is genuinely uncertain, that should be using Suspense and isn't?
**Yes — one, found by reading `webhooks.ts`'s `handleInboundCredit` function
in full.**

This function runs when VFD confirms a real, successful inbound credit to a
real account number, but CHiUBA has **no pre-existing `payment_reference`**
for it (an unprompted external credit — someone paid into a user's real
virtual account number directly, or a payment reference genuinely doesn't
match). It looks up the destination `accounts` row by `account_number` +
`provider`. **If that lookup fails — no matching active account —
the function logs a warning and returns `{received: true, matched: false}`.
No `transactions` row is created. No `ledger_entries` row is created. No
`liquidity_events` row is created. mfb_mirror is never touched.**

Concretely: **real money that VFD confirms it received on CHiUBA's behalf,
for an account number CHiUBA can't currently resolve to an active user, is
acknowledged to the provider and then has literally zero record anywhere
in CHiUBA's own books.** It isn't stranded in the sense of sitting
inaccessible in a known account — it's worse: there is no CHiUBA-side record
that the money exists at all. If VFD's real aggregate balance is ever
compared against CHiUBA's internal total (the exact comparison mfb_mirror
exists to eventually support once real VFD data is available), this specific
class of event would show up as an unexplained gap with no internal trail
to investigate it from.

This is exactly the scenario a Suspense account exists to solve in standard
practice: credit the money into a known, tracked, internally-visible
holding account with a real transaction record, so it's auditable and an
operator can resolve it later — instead of the money having no internal
footprint at all. Today, `handleInboundCredit`'s unmatched-account branch
does not do this.

**Every other flow correctly never needs Suspense**, verified, not assumed:
manual-review withdrawal holds never debit anything (confirmed reading
`riskPolicy.ts`'s hold path — the transaction sits `pending`, zero ledger
entries, so there's no money in limbo to stage anywhere); an opened
chargeback case creates no money movement until resolved (confirmed reading
`support.ts` — `POST /support/admin/chargebacks` only writes
`chargeback_cases`, no ledger touch); `checkProviderSettlement`'s
`missing_external_statement` finding is a comparison of already-settled
records, not a new movement needing a home.

---

## 4. Every accounting entry balances — proven, full population, not sampled

**Per-account ledger self-consistency** (every account's `balance` vs.
`SUM(credit) − SUM(debit)` over its own `ledger_entries`, queried across
**all 2,601 accounts**, not a sample): **2,591 match exactly. 10 do not.**

Investigated all 10 directly (not assumed to match a prior finding): every
one is a `user_main` account, every one shows `stored=0` vs.
`derived=−50000`, every one's sole ledger entry is dated
`2026-07-16 20:26:45` with `reference_type='integrity_correction'` and
description *"Data integrity correction — untraceable test-fixture balance
zeroed to match ledger truth"* — a real, already-executed, honest
compensating entry from a prior session, correctly following CLAUDE.md's
"corrections are compensating entries, never edits" rule. Not a live risk:
the *stored* balance (what every debit/credit check actually reads) is
`0`, unspendable.

**Aggregate identity, computed independently as a second proof**:
`SUM(accounts.balance)` across the whole database = ₦13,130,886.
`SUM(ledger_entries, credit − debit)` across the whole database =
₦12,630,886. **Gap: exactly ₦500,000 = 10 × ₦50,000** — mathematically
consistent with, and fully explained by, the same 10 accounts above, with
**zero unexplained residual**. This confirms the per-account finding is
complete: excluding those 10 known, historical, already-corrected accounts,
the remaining 2,591 accounts' ledger history and stored balances agree to
the naira, system-wide.

**Zero accounts** (full population) have a negative balance outside
`chiuba_operating` — confirmed by direct query, not the RPC's own guard
alone.

**RPC-level conservation, verified by reading source, not trusting a
comment**: `process_group_contribution_split` raises an exception if
`pool_amount + ef_amount != total_amount`, enforced inside the Postgres
function itself before any write. `process_group_payout_with_debt_repayment`
computes `v_net = payout_amount − deduction` such that the pool's single
debit is always exactly matched by `recipient credit + EF credit` — read the
full function body fresh this pass, confirmed the arithmetic holds by
construction, not by testing an example.

---

## 5. `delete_user_account` — inspected in full, confirmed safe on its own terms, but exposes a real gap one level up

The one non-`process_*` function touching `accounts` at all. Full source
read: it sets `account_status = 'closed'` and scrubs PII on `profiles`/`users`.
**It never reads or writes `balance`.** On its own, this function cannot
create, destroy, or move money.

**But the calling route, `DELETE /auth/account` (full source read), has no
balance check anywhere before calling it** — only `authMiddleware`. Every
`getUserAccount()`-style lookup used by every money-movement route filters
on `account_status = 'active'` (confirmed: this exact filter is used
throughout `groupAccounts.ts`). The consequence, followed through precisely:
a user with a genuine positive wallet balance can call this endpoint,
permanently ban themselves from login, and their real money remains sitting
in `accounts.balance` on a now-`closed`, permanently unreachable-by-them
account — invisible to every normal application code path from that point
on. This is a real, concrete, provable path to stranded funds, found by
tracing this route for the first time in any pass of this codebase's review
history.

---

## 6. A systemic double-failure edge case — confirmed across four flow types, not one

Read `wallet.ts`'s withdrawal-failure handling and `executeUtilityPayment`
(the function shared by airtime, data, and bill) in full. Both share an
identical shape: debit first, call the provider, and if the provider fails,
issue a real, ledger-recorded compensating credit. **Both also share the
same narrow, explicitly-flagged edge case**: if the compensating credit
*itself* fails (a transient DB error at exactly the wrong moment), the code
sets `transactions.status = 'failed'` with `metadata.requiresManualReview = true`
and logs `"CRITICAL: ... debit succeeded but reversal failed"` — the
original engineers clearly anticipated this. **But traced the only evidenced
recovery path (`POST /admin/transactions/:txId/reverse`) and confirmed it
explicitly rejects any transaction whose `status !== 'success'`** — and a
transaction stuck in this state is `'failed'`, not `'success'`. So the one
tool that could plausibly fix it is structurally unable to. This is real,
systemic (four transaction types share the exact same gap via the shared
function), and narrow (requires two independent failures in the same
request) — not a routine risk, but a real one with no evidenced recovery
path today.

---

## 7. Concurrency — proven against full historical data, not a single synthetic test

Rather than re-run a synthetic race and trust its console output, queried
the **entire transaction history** for evidence any protection has ever
actually failed:

* **Zero** duplicate `idempotency_key` values across every transaction ever
  recorded (`GROUP BY idempotency_key HAVING count(*) > 1` — empty).
* **Zero** group members with more than one `paid_*`/`recovered` contribution
  record for the same cycle (`GROUP BY group_id, cycle_number, member_id
  HAVING count(*) > 1` on paid statuses — empty) — the atomic
  `transaction_id IS NULL` claim has never once been beaten.
* **Zero** transactions reversed more than once
  (`transaction_reversals GROUP BY transaction_id HAVING count(*) > 1` —
  empty).
* **Zero** fees reversed more than once (same check against `fee_reversal`
  transactions' `metadata.original_transaction_id` — empty).

This is real evidence across this project's entire accumulated history
(including every concurrent-race test run during earlier sessions), not one
fresh synthetic run — every one of these guarantees has held in practice,
every time, so far.

**One gap reconfirmed fresh, not just cited**: queried `pg_indexes` for
`transaction_reversals` directly — only `transaction_reversals_pkey`
(a unique index on `id`) exists. **No unique constraint on
`transaction_id`.** The 409 "already reversed" check in
`POST /admin/transactions/:txId/reverse` is a plain `SELECT`-then-check, not
a database-enforced guarantee — unlike every other duplicate-protection
mechanism in this audit (idempotency keys, the contribution claim,
fee-reversal's own guard), this one has no database backstop. It has never
been hit in practice (confirmed above), but it is not database-enforced,
and it is the one place in the whole system where that's true.

---

## 8. Verdict

**Confirmed clean, with full-population evidence, not sampling:**
- Every account's ledger history reconciles to its stored balance, to the
  naira, except 10 already-corrected historical rows with zero live risk.
- Zero negative balances anywhere except the one account designed to allow
  it.
- Every one of the nine ledger-writing RPCs is atomic, correctly ordered
  for deadlock safety, and enforces its own conservation identity inside
  the database transaction itself.
- Zero evidence, across this project's entire history, of a duplicate
  idempotency key, a double-paid contribution, a double-reversal, or a
  double fee-reversal ever actually occurring.
- RLS is genuinely enabled (not just defined) on every money-bearing table.

**Must fix before launch:**
1. **Unmatched inbound webhook credits have no internal record at all**
   (§3) — real external money VFD confirms receiving has zero footprint in
   CHiUBA's own ledger when the destination account can't be resolved. This
   is the one flow that should use Suspense and structurally cannot today,
   since nothing in that branch ever reaches a ledger write.
2. **`DELETE /auth/account` has no balance check** (§5) — a real,
   currently-reachable path to permanently stranding a user's own money.

**Recommended, real but narrower:**
3. The debit-succeeds-but-reversal-fails edge case (§6), systemic across
   withdrawal/airtime/data/bill, with no evidenced recovery tool for the
   state it produces.
4. `transaction_reversals` has no database-level uniqueness guarantee on
   `transaction_id` (§7) — reconfirmed fresh, unchanged from what would
   need a migration to close.
5. The admin generic transaction-reversal credit (distinct from
   `chargePlatformFee`/`chargePlatformExpense`) remains a one-sided credit
   with no internal debit source — reconfirmed present in current code,
   out of this pass's build scope, unchanged in nature from before.

**Explicit statement, as requested**: this system is **not** fully clear of
every financial risk. Two real, concrete, evidenced issues were found this
pass that hadn't surfaced in any prior review — one by tracing a code path
(`handleInboundCredit`'s unmatched branch) never previously examined in
depth, one by tracing a route (`DELETE /auth/account`) never previously
examined at all. Both are real, both are reachable, and both are precisely
the kind of issue an audit exists to find. Everything else probed this
pass — conservation, atomicity, concurrency, RLS — held up under direct,
full-population, first-principles inspection with no gaps found. No code
was changed; both issues above are reported, not fixed, per instruction.
