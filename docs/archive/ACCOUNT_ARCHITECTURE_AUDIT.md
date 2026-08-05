# CHiUBA Account Architecture — Full Audit (2026-08-04)

Investigation-only, no code changed. Every claim below is backed by a direct
query against the live linked database's real schema (enum definitions,
`information_schema`, live row counts/balances) or the actual application
code — not assumed from prior notes.

---

## How the architecture is actually shaped

CHiUBA has exactly **two balance-bearing tables**: `accounts` (the
customer/group-facing ledger) and `treasury_accounts` (CHiUBA's own internal
liquidity-observability layer). Everything else that sounds like an
"account" — `settlement_reserves`, `settlement_forecasts`,
`settlement_batches`, `payment_references`, `external_statements` — is
supporting metadata with **no balance column of its own**; confirmed by
querying `information_schema.columns` for every table with a `balance` or
`account_number` field across the entire public schema. Only `accounts` and
`treasury_accounts` have one.

The `accounts` table's `account_type` enum is defined with **six** values.
Only **four** have ever been used. This single fact turns out to be the
architecture's most important finding — see §2.

---

## 1. `accounts` table — account types in active use

### 1a. `user_main` (owner_type = `user`)

* **Purpose**: the customer wallet — the one account every user has.
* **Owner**: an individual user (`owner_id` = their `auth.users.id`).
* **Real or internal**: **hybrid, and this is worth being precise about.**
  For an identity-verified user, `accounts.account_number` is set to the
  **real** VFD-issued virtual account number (`createVirtualAccount()`,
  `auth.ts`), and `provider`/`provider_reference` record the real VFD
  linkage. For an unverified/mock user, it's a synthetic locally-generated
  number. Either way, `accounts.balance` itself is **CHiUBA's own internal
  belief** about the user's spendable balance — not a live mirror of
  whatever VFD's own systems record. The two are kept in sync only through
  the deposit/withdrawal/webhook flow, never by directly reading VFD's
  balance.
* **Money in**: deposits (webhook-confirmed real inflow), transfers received,
  admin reversals, referral rewards, chargeback refunds, EF payout net
  amounts.
* **Money out**: transfers sent, withdrawals, airtime/data/bill payments,
  group contributions (+ the new platform fee), EF debt voluntary repayment.
* **Reconciliation**: the `ledger_balance` check (recomputes from
  `ledger_entries` history — confirmed this pass, 2,556 of 2,562 real
  accounts match exactly; the 6 that don't are an already-explained,
  correctly-handled historical correction, see the prior verification pass).
  `provider_settlement` compares specific webhook-confirmed transactions
  against imported VFD statements — **per-transaction**, not an aggregate
  check against the user's real VFD balance (see §2).
* **Live count**: 2,205 accounts, ₦3,355,723 total.

### 1b. `group_pool` (owner_type = `group`)

* **Purpose**: the group's collective savings pool — what actually funds a
  member's payout.
* **Owner**: a group (`owner_id` = `groups.id`).
* **Real or internal**: purely internal. No `provider`/`provider_reference`
  is ever set for group accounts — confirmed no group virtual-account
  concept exists anywhere in the code (consistent with the earlier session's
  finding that group virtual accounts are deliberately not built: members
  fund the pool by contributing from their own wallet, not by an external
  transfer into a group-owned bank account).
* **Money in**: 97% of every contribution (`process_group_contribution_split`,
  enforces `pool_amount + ef_amount = total_amount` at the database level).
* **Money out**: payouts (`transferBetweenAccounts` /
  `processGroupPayoutWithDebtRepayment`).
* **Reconciliation**: a dedicated `group_pool` check independently
  recomputes every group's pool balance from ledger history, plus the
  general `ledger_balance` check.
* **Live count**: 178 accounts, ₦129,210 total.

### 1c. `group_emergency_fund` (owner_type = `group`)

* **Purpose**: the group's automatic shortfall-cover fund (3% skim on every
  contribution), and — per the frozen Emergency Fund Debt Attribution
  feature — the destination for both automatic (payout-deducted) and
  voluntary member debt repayment.
* **Owner**: a group.
* **Real or internal**: purely internal, same as the pool.
* **Money in**: 3% skim of contributions; debt repayments.
* **Money out**: shortfall-cover disbursements when a defaulting member's
  contribution leaves the pool short.
* **Reconciliation**: covered by `ledger_balance`, plus a dedicated
  `emergency_fund_debt` check (the frozen 6th pipeline check, added with
  that feature) that verifies debt conservation identities specifically.
* **Live count**: 178 accounts, ₦9,396,160 total. *(Flagged, not
  investigated further as out of this audit's scope: this total is ~73× the
  pool total, which does not match the expected 3%-of-contributions ratio.
  Almost certainly accumulated test-fixture funding — `emergency-fund-debt.test.ts`'s
  own `setupCycle()` helper deliberately over-funds each test group's EF by
  a flat ₦50,000 "so it can always cover a test shortfall," and this
  pattern has run many times across the project's history. Worth a
  dedicated look if an accurate real-vs-test balance figure is ever needed,
  but it doesn't change any conclusion in this report.)*

### 1d. `suspense` (owner_type = `system`)

* **Purpose**: per its own `label` column — *"Ledger Integrity Test Suspense
  Account"*. Test scaffolding from an earlier ledger-hardening pass.
* **Owner**: none (`owner_id` is `NULL`).
* **Real or internal**: internal; not linked to any provider.
* **Money in/out**: none — grepped the entire codebase for any reference to
  `account_type='suspense'` or `owner_type='system'` in application code:
  **no live code path ever reads or writes this account.** It exists only
  as a single, permanently-zero database row.
* **Reconciliation**: not excluded from the `ledger_balance` check (which
  scans every account), but has nothing to check against since it has zero
  ledger entries.
* **Live count**: 1 account, ₦0.
* **This is not, today, a real production suspense/clearing account** — see
  §2 for what a real one would need to do.

---

## 2. `accounts` table — declared but never instantiated

**This is the audit's central finding.** The `account_type` enum was
defined with six values from the very start of the project — confirmed no
tracked migration ever created this enum at all (it predates migration
tracking entirely, part of the original untracked baseline). Two of those
six values have **zero rows, ever**:

### 2a. `chiuba_operating` — never created, never credited, never debited

By name, this is unmistakably meant to be **CHiUBA's own operating/revenue
account** — the internal home for money that is genuinely the company's, not
owed to any user or group. Its absence is not a hypothetical gap; it's the
direct cause of two real, opposite-direction problems this pass confirmed by
reading the actual Postgres source and every real call site:

* **Every platform fee is a debit into nothing.** Read `process_ledger_debit`'s
  real function body directly: it is genuinely single-sided — it debits the
  payer and writes exactly one ledger row. Confirmed no fee (withdrawal fee,
  or this pass's new contribution fee) ever calls `creditAccount()` on
  anything, and no fee ever calls `triggerLiquidityEvent()` either (grepped
  every call site). The value is real — it was never disbursed externally,
  so it's still safely sitting in CHiUBA's real settlement custody — but
  **no ledger account anywhere represents "this is now genuinely ours."**
  (First identified in the prior verification pass; re-confirmed here at the
  account-architecture level, with the schema evidence that a home for it
  was already designed and simply never built.)
* **Every referral reward and chargeback refund is a credit from nothing —
  the exact mirror image.** Read `referrals.ts` and `support.ts`'s refund
  code directly: both call `creditAccount()` on the recipient and **nothing
  else** — no matching debit anywhere in the system. In the real world, a
  reward or refund has to be funded from CHiUBA's own real capital (a
  genuine business expense); today, the internal ledger has no way to
  represent that funding source, so these credits increase the sum of all
  account balances (`totalFloat`) with zero offsetting internal decrease.
  **Worth noting as a genuinely well-designed contrast**: `admin.ts`'s
  transaction-reversal code already reasons about this exact class of
  problem correctly — its own comment explicitly avoids calling
  `triggerLiquidityEvent()` for reversing an internal-only transaction type,
  "since crediting it here would be a phantom credit with no matching
  debit." That discipline exists in one place in the codebase and simply
  wasn't applied to referral rewards or chargeback refunds.
* A single `chiuba_operating` account, once created, would resolve **both**
  directions symmetrically: fee debits gain a real destination, and
  reward/refund credits gain a real, ledger-visible funding source — the
  same account, used both ways, exactly like a standard revenue/expense
  control account in double-entry bookkeeping.

### 2b. `mfb_mirror` — never created; no aggregate bank-balance reconciliation exists because of it

By name ("MFB" = Microfinance Bank — VFD is referred to as "VFD MFB"
throughout this project's own docs), this is clearly meant to be an internal
ledger account that **mirrors CHiUBA's real aggregate balance at VFD** — the
one thing an internal ledger needs in order to answer "does what we believe
we hold match what the bank says we actually hold."

Read `reconciliation.ts`'s real `checkProviderSettlement()` function
directly to confirm exactly what it does and doesn't check: it compares
**individual `payment_references` rows against imported `external_statements`
rows** — a real, working, per-transaction check (did this specific
transaction settle the way we think it did). It does **not**, anywhere,
compare the sum of CHiUBA's internal accounts (`totalFloat`) against a
single real number representing "VFD's own statement of our total balance."
That aggregate check is exactly what an `mfb_mirror` account would exist to
support — and it doesn't exist today, in either the schema (unprovisioned)
or the reconciliation logic (no such check).

### 2c. A related, adjacent finding: fee-reversal capability is currently unreachable

`ledger_entries.fee_amount` is a real column, and `feeReversal.ts` is real,
tested-looking code built specifically to reverse a fee by finding a ledger
entry with `fee_amount > 0`. But neither the pre-existing withdrawal fee nor
this pass's new contribution fee ever populates that column — both post the
fee as an entirely separate `fee`-type transaction/ledger entry via
`debitAccount()`, which has no `feeAmount` parameter at all.
`feeReversal.ts`'s own comment already says this plainly: *"No feature
charges a real fee yet (fee_amount is 0/unset everywhere today)... built so
the engine handles it correctly the moment fees exist."* That moment has now
arrived (withdrawal fees, and this pass's contribution fee), but the two
fee-charging code paths and the one fee-*reversal* code path were built
against two different representations of what a fee even is. As it stands,
there is no way to reverse a real, already-charged fee through the existing
`reverseFee()` function — it will never find a matching row.

---

## 3. `treasury_accounts` — CHiUBA's own liquidity-observability layer

Three rows, one per type, all `org`-level singletons (not per-user or
per-group):

### 3a. `float`

* **Purpose**: a running counter of real external cash movement, updated by
  `triggerLiquidityEvent()` on deposits, withdrawals, and utility payments.
* **Real or internal**: internal — meant to *approximate* CHiUBA's real cash
  position, but never itself checked against a real external number (there's
  no `mfb_mirror` to compare it to, per §2b).
* **Important architectural note, confirmed by reading `computePosition()`
  directly**: this is a **second, independent** notion of "float" from the
  one actually used for real liquidity health snapshots. The real
  `totalFloat` figure reported in `liquidity_health_snapshots` is computed
  **fresh each time by summing `accounts.balance` directly** — it does not
  read this `treasury_accounts.float` row at all. So this row functions
  purely as a supplementary audit-trail counter (backed by the
  `liquidity_events` log), not a live-consulted balance.
* Currently ₦20,250 — and per §2a, this number is **never decremented by
  fees**, since fees don't call `triggerLiquidityEvent()` either.

### 3b. `reserve`

* **Purpose**: intended for regulatory/risk-buffer funds set aside and
  locked (`reserve_funded`/`reserve_released` liquidity event types exist in
  the type system for this).
* **Real or internal**: internal, and — confirmed by its live ₦0 balance
  plus no application code found calling either event type — **entirely
  unfunded and unused today.** No CBN or regulatory reserve-requirement
  feature exists yet to populate it.

### 3c. `settlement`

* **Purpose**: intended to track funds in transit with the payment provider
  (`settlement_received`/`settlement_sent` event types exist for this).
* **Real or internal**: internal; ₦0 live, and the real settlement-in-transit
  tracking that actually exists (`settlement_reserves`, `settlement_forecasts`,
  `payment_references`, `settlement_batches`) operates through an entirely
  separate mechanism that never touches this row either. Same conclusion as
  `reserve`: declared, not wired to anything live.

---

## 4. Supporting tables that look like accounts but aren't (no balance column)

* **`settlement_reserves`** — not an account; a table of individual *locked
  amounts* (e.g., a pending withdrawal's hold), each tied to a `purpose` and
  optional expiry. Feeds `lockedReservesTotal`, subtracted from
  `availableFunds` in every treasury snapshot. The underlying money never
  physically moves to a separate account for this — the user's own
  `user_main` balance is already debited (withdrawal debits the ledger
  before calling VFD); this table exists purely so treasury's liquidity math
  knows how much of `totalFloat` is already spoken for.
* **`settlement_forecasts`** — expected-but-not-yet-received inflows
  (deposits in transit from VFD). Feeds `pendingInflows`.
* **`settlement_batches`** — daily aggregate metadata (transaction count,
  total amount) for provider settlement batching/reporting. No owner, no
  balance.
* **`payment_references`** — per-transaction linkage to the real external
  provider reference and status. The bridge `checkProviderSettlement` uses
  to compare CHiUBA's internal view against imported provider data.
* **`external_statements`** — imported real VFD transaction records; the
  closest thing to "real bank data" the system ingests, but used only for
  per-transaction matching, never an aggregate balance comparison (see §2b).
* **The real, external VFD virtual bank accounts themselves** — not a table
  in CHiUBA's own database at all. One per identity-verified user, issued by
  VFD Microfinance Bank, referenced only via `accounts.account_number` /
  `provider` / `provider_reference`. This is where the actual, physical
  naira custody lives — CHiUBA's own `accounts.balance` is its internal
  shadow of what each user should have, kept in sync only through the
  deposit/withdrawal/webhook flow, never read live from VFD.

---

## 5. Missing account types a production fintech accounting architecture would normally have

Synthesizing everything above against standard fintech/ledger practice:

1. **A real operating/revenue account** (`chiuba_operating` — already
   declared in the schema, simply never instantiated or wired in). The
   single highest-priority gap: without it, neither fee revenue nor
   reward/refund expense has a ledger home, in either direction.
2. **A real bank-mirror account for aggregate reconciliation**
   (`mfb_mirror` — also already declared, never instantiated). Without it,
   reconciliation can verify individual transactions against VFD but can
   never answer "does our total internal float match what VFD actually
   holds for us" as a single, checked number.
3. **A funded regulatory/risk reserve** — the `reserve` treasury type exists
   as a placeholder but has no real feature computing what should be held
   back (e.g., a CBN-mandated minimum, or an internal risk buffer sized to
   pending-outflow volatility).
4. **A real, live suspense/clearing account** — the one that exists is
   test-only and unreachable from any code path. A production system
   typically needs a genuine suspense account to temporarily hold funds
   during an active dispute/investigation window (distinct from a
   transaction merely sitting `pending`), so a disputed amount has a
   concrete ledger home instead of remaining inside the original account.
5. **Explicit segregation of customer-funds liability from CHiUBA's own
   capital.** Today, `totalFloat` (the figure treasury health is judged
   against) is the sum of *every* account — `user_main` + `group_pool` +
   `group_emergency_fund` + `suspense`. In accounting terms, that entire sum
   is a **liability** (money CHiUBA owes to customers and groups), not an
   asset CHiUBA can freely use. There is currently no separate figure for
   "CHiUBA's own capital, genuinely free to operate the business with" —
   which is exactly what a real `chiuba_operating` account (item 1) would
   also need to represent, alongside the fee/reward flows. This is a
   conceptual gap as much as a missing row: the architecture doesn't yet
   distinguish liability-side custody from the company's own equity.
6. **A working fee-reversal path** (§2c) — not a missing account type, but a
   real gap adjacent to this audit: the schema anticipated fee reversal
   (`ledger_entries.fee_amount`) but the actual fee-charging code (both the
   pre-existing withdrawal fee and this pass's contribution fee) never
   populates it, leaving `reverseFee()` permanently unreachable against real
   data.

None of items 1–6 represent money that is currently unsafe or at risk of
loss — every gap here is about **traceability and internal accounting
completeness**, not custody of real naira. But for a system whose own
stated non-negotiable is *"if it affects money, it must be permanently
recorded, traceable, explainable, and auditable"* (CLAUDE.md §14), items 1
and 2 in particular are exactly the kind of gap that principle exists to
catch — and, notably, the schema's own original designer already agreed,
years before this audit, by reserving the enum values for them.

No code was changed in the course of this audit.
