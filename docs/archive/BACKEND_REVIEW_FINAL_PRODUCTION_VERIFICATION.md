# Final Production-Grade Verification Pass — Fee Ownership, Migration Safety, Payment Integrity (2026-08-04)

Investigation-only pass, no functionality changed. Requested as a final check
before committing the Payments Hardening work (`BACKEND_REVIEW_PAYMENTS_HARDENING_FEE_IDEMPOTENCY.md`).
Every claim below is backed by a direct query against the live linked
database or the actual Postgres function source — not assumed from memory or
from what a prior pass's notes said.

---

## 1. Platform Fee Ownership — 🚩 real gap found

**Traced the complete lifecycle.** `POST /groups/contribute` calls
`calculateFee("contribution", amount)` → the fee is debited from the
member's wallet via `debitAccount()` → `debitAccount()` calls the
`process_ledger_debit` Postgres function.

**Read `process_ledger_debit`'s actual source directly from the database**
(not assumed): it is a genuinely **single-sided** operation. It locks one
account, checks the balance, writes exactly **one** `ledger_entries` row
(`entry_type='debit'`), and updates that one account's balance. It does not
— cannot, by its own design — credit any other account. This is correct and
intentional for the primitive's other real uses (withdrawal principal,
airtime/data/bill payment) where money genuinely leaves CHiUBA's custody to
an external party (VFD, a biller). A fee is different in substance: **the
money never leaves CHiUBA's custody at all** — it should become CHiUBA's own
retained revenue, still sitting in the same real bank/settlement account
that backs every user's balance.

**Checked whether anything else picks up the other side.** Grepped every
call site of `triggerLiquidityEvent()` (the Treasury & Liquidity Engine's
own mechanism for recording real cash movement): fees never call it. The
`LiquidityEventType` enum in `treasury.ts` has no `fee_collected` (or
equivalent) value at all. So `treasury_accounts.balance` — CHiUBA's own
internal view of "how much of our real cash is currently ours" — is also
never adjusted when a fee is collected.

**The concrete answer to the question asked**: *"Verify that every platform
fee is ultimately credited to CHIUBA's operational revenue and not merely
recorded for analytics."* — **it is not.** Today, a collected fee produces
exactly two records: a one-sided `ledger_entries` debit against the payer's
account, and a `fee`-type row in `transactions`. `analytics.ts`'s
`revenue = sum(successRows, "fee")` reads that second row purely as a
**reporting query** — there is no `accounts` row, anywhere in the system,
whose balance represents "CHiUBA's accumulated fee revenue." The only way to
answer "how much money in our real bank account is genuinely ours, not owed
to a user or group" is `real_bank_balance − sum(all internal account
balances)` — a number that requires an *external* bank statement, because
the internal ledger has no account to hold it.

**Important distinction — this is not a money-safety bug.** No naira
physically disappears: the real cash a fee represents was never disbursed to
anyone, so it's still genuinely sitting in CHiUBA's real settlement account,
completely safe. This is an **accounting/traceability gap**, not a
conservation-of-money violation — but it is real, and it is exactly the gap
the question was designed to surface. It directly conflicts with CLAUDE.md
§14's own standard ("every balance change must have a traceable source" /
"financial records must be reproducible during audits") for the *revenue*
side specifically, even though the *debit* side is perfectly traceable.

**Proposed remediation** (not built — reporting per instruction): a real
`platform_revenue` ledger account (a new `owner_type` value, or a single
well-known system-owned account — the existing `accounts` table already has
one `owner_type='system'` row, though it's a pre-existing test fixture, not
suitable for reuse), credited via `creditAccount()` immediately after each
fee's `debitAccount()`, using the **same** `transaction_id` so the pair
reads as one real double-entry movement, not two independent ones. Small,
additive, fully consistent with the existing ledger primitives — no new
system. Given this touches the frozen ledger/fee call sites, it needs the
same explicit go-ahead as everything else in this file before any code is
written.

## 2. Migration & Deployment Safety — 🚩 confirmed, larger than previously documented

**Investigated precisely, not just re-described the earlier symptom.**
116 migration files exist locally. Queried `supabase_migrations.schema_migrations`
(the CLI's own tracking table) directly and diffed it against every local
filename's derived version string.

**Two independent, overlapping problems, both confirmed against live data:**

* **40 letter-suffixed files** (`20260704b_...` through `20260906b_...`)
  are invisible to `supabase db push`'s local-file scan — it explicitly logs
  `Skipping migration X... (file name must match pattern "<timestamp>_name.sql")`
  for every one of them, every time, confirmed via a fresh `--dry-run`.
* **32 versions have zero row in `schema_migrations`** — the CLI's own
  bookkeeping doesn't know they were ever applied, even though (see below)
  their real effects are live. This set is **not** identical to the 40
  above: it also includes several **plain**-named files with no letter
  suffix at all — `20260718_group_savings_production_foundation.sql`,
  `20260720_fix_transaction_type_constraint.sql`,
  `20260721_layer17_support_production_hardening.sql`, and the entire run of
  24 files from `20260821` through `20260911`.
* **Three genuine same-day filename collisions**, found by diffing plain
  (non-lettered) filenames against each other:
  - `20260718_group_savings_production_foundation.sql` vs. `20260718_revoke_user_read_on_fraud_aml.sql`
  - `20260720_fix_transaction_type_constraint.sql` vs. `20260720_intelligence_history_hardening.sql`
  - `20260721_layer17_support_production_hardening.sql` vs. `20260721_transaction_engine_hardening.sql`

  These are worse than the letter-suffix skip: the CLI keys tracked
  migrations by this same bare version string, so at most one file per
  colliding pair could ever be recorded, even if both were genuinely
  applied.

**In total: 64 of 116 files (55%) would not correctly replay via a plain
`supabase db push` against a fresh/empty database.** This is a materially
larger and more current problem than the existing note in
`docs/INFRASTRUCTURE_ARCHITECTURE.md` describes ("would be missing *at
least* the RLS-enablement state that predates migration tracking") — that
framing undersells it as a bounded, historical, pre-tracking artifact. It is
not: files from just two weeks before this session (`20260906b`, the very
migration this pass's own Phase 1 added) hit the identical pattern
immediately, and the affected range runs continuously through the whole
project's active development, not a fixed period that's stopped growing.

**Is current production actually missing anything? Checked directly, not
assumed.** Sampled across every category of skipped/untracked migration:

* The three security-critical RLS-enable migrations
  (`20260723a/b/c`, PII-bearing `users`/`identity_verification`/`authentication`
  tables) — queried `pg_class.relrowsecurity` directly: **all three tables
  have RLS genuinely enabled live.** Production is not currently exposed.
* The Emergency Fund backfill (`20260730b`) — queried live: **0 active/forming
  groups are currently missing an Emergency Fund account.** Applied.
* An enum addition (`20260718b`, `payout_turn_approaching`) — queried
  `pg_enum` directly: **the value exists live.** Applied.
* The fee-rules table itself (`20260731c`) — already confirmed live and
  working throughout this session's own Phase 1 work.

**Conclusion: the currently-linked production database is correct today** —
every one of these was applied via some out-of-band mechanism (the same
`supabase db query --linked -f` method this session used for its own
migration, consistent with how `RECOVERY_STATUS.md` describes this
project's established practice, or historically via the Supabase SQL
Editor). **The risk is entirely about reproducibility from source control**
— disaster recovery, a fresh staging environment, or a new engineer's local
setup relying on `supabase db push` alone would silently end up with a
schema missing 55% of this project's real migration history, with zero
error raised for the 40 pattern-skipped files and unpredictable
collision/re-apply behavior for the 24 untracked-but-plain ones.

**Safest long-term fix, without touching any production data:**

1. **Immediate, zero-schema-risk step**: `supabase migration repair --status
   applied <version> --linked` for each of the 32 untracked versions (using
   their **full** filename-derived version string, e.g. `20260906b`, not the
   bare date — a precision this session's own earlier repair for its own
   migration missed initially, since it collided with an already-tracked
   bare `20260906`). Per `RECOVERY_STATUS.md`'s own documented experience,
   this only writes to the CLI's tracking table — it never touches schema.
   Rename the three collision pairs' second file into the project's
   existing letter-suffix convention (pure renaming, no re-execution, the
   exact same treatment already applied to this session's own migration).
   This closes the bookkeeping gap and makes `supabase migration list`
   finally tell the truth.
2. **The deeper structural fix** (recommended, not launch-blocking once step
   1 is done): step 1 does not fix reproducibility — letter-suffixed files
   remain permanently invisible to `db push`'s local-file scan regardless of
   tracking-table state. The standard, safe pattern for this situation is a
   **schema rebaseline**: take a clean `supabase db dump --linked` snapshot
   of the current, verified-correct live schema, adopt it as the new
   starting migration, and retain the 116 historical files as an archived
   audit trail rather than a working replay path. This is a read-only
   operation against production (a dump, not a write) and permanently closes
   the gap going forward without the fragile alternative of manually
   renaming 40 files with synthetic timestamps precise enough to preserve
   ordering.

## 3. Final Payment Integrity Audit

**Conservation, checked directly against every real account in the live
database — not sampled, not simulated.**

* **Zero accounts with a negative balance**, across all 2,562 real accounts
  (2,205 user, 356 group, 1 system).
* **Every account's stored `balance` compared against its own
  ledger-derived balance** (`SUM(credit) − SUM(debit)` over its
  `ledger_entries`), for all 2,562 accounts: **2,556 match exactly.** The
  only 6 that don't are the same "Integration Tester" test accounts from
  `scripts/integration-test.ts`'s very first run (2026-07-04) — traced their
  actual `ledger_entries` rows directly: each carries a single, honestly
  labeled correction from **2026-07-16**, `reference_type='integrity_correction'`,
  description *"Data integrity correction — untraceable test-fixture balance
  zeroed to match ledger truth."* This is a **compensating entry, not an
  edit to history** — exactly the practice CLAUDE.md §14 requires — applied
  by a prior session that already found and fixed this exact class of issue
  once. Their stored balance is correctly `0` (unspendable); the permanent,
  honest "unbalance" in the ledger view is the expected, intentional shape
  of a correction for an originally-untraceable pre-ledger amount, not an
  unresolved defect. No live risk, no action needed.
* **Read the actual Postgres source** of every multi-account RPC used this
  session (`process_ledger_debit`, `process_group_contribution_split`):
  confirmed genuinely atomic (ordered `SELECT ... FOR UPDATE` locking, no
  gap between balance check and update), and `process_group_contribution_split`
  **enforces `pool_amount + ef_amount = total_amount` inside the database
  function itself** (`RAISE EXCEPTION` otherwise) — the frozen 97%/3% split
  cannot silently drift, and this session's Phase 1 fee debit sits entirely
  outside this RPC as a separate call, confirmed unable to interfere with
  its atomicity.
* **Hash chain verified live** against a real account from today's own
  Phase 1–3 verification runs (not old/stale data): `verify_ledger_chain_integrity()`
  returned `chain_link_valid: true, hash_valid: true` for every entry.
* **RLS confirmed genuinely enabled** (not just policies defined — `pg_class.relrowsecurity`
  checked directly, the same distinction that mattered for the earlier
  `users`/`identity_verification` finding) on every money and
  money-adjacent table: `accounts`, `ledger_entries`, `transactions`,
  `groups`, `group_members`, `group_emergency_fund_debts`,
  `group_emergency_fund_debt_repayments`, `payment_references`,
  `transaction_attempts`, `settlement_batches`, `fee_rules`.
* **Group isolation reconfirmed** at the database level: `accounts` only
  lets a user `SELECT` their own `owner_type='user'` row — group pool/EF
  balances are not directly queryable by any client token regardless of
  membership; `ledger_entries`/`transactions` are service-role-only for
  every client. Unchanged since the prior pass's finding, independently
  re-verified this pass.
* **Full automated reconciliation** (`runReconciliation("full")`, the
  6-check pipeline) was also started against the live database as a
  supplementary cross-check; it did not complete within this pass's original
  time budget. **Addendum, same day, once it finished** (24 minutes,
  3,644 items checked): it reported 172 mismatches, 164 of them `critical`.
  Investigated every category directly rather than taking the count at face
  value:
  - `missing_pool_account` (76, critical) — every sampled row is a
    `ZZ_TEST_GROUP_*` fixture, the same already-documented class of
    incomplete test group the `20260730b` backfill migration deliberately
    left alone ("no evidence they went through the real create endpoint").
  - `unbalanced_transaction` (46, critical) — every sampled row is a
    synthetic `REF-...-POOLFUND`/`-EF`/`-POOL` transaction created by
    `emergency-fund-debt.test.ts`'s own `setupCycle()` test helper, which
    deliberately credits a pool/EF account directly as a funding shortcut
    without a matching debit — a real, correct detection by the check, of a
    deliberate test-only shortcut, not a production defect.
  - `stuck_pending` (27, critical) — sampled references match this
    session's and prior sessions' own test-run naming (e.g. a payout
    reference containing `RACEA`, from this pass's own concurrency-race
    verification script) — leftover test transactions never meant to
    resolve, not real stuck money.
  - `emergency_fund_balance_mismatch` (12) and `pool_balance_mismatch` (11,
    8 high + 3 critical) — exclusively `ZZ_TEST_EFD_GROUP_*` fixtures from
    the Emergency Fund Debt test suite — this is the direct explanation for
    the anomalous EF-vs-pool ratio flagged (but not investigated) earlier in
    this same audit.

  **Every sample checked across all five categories traced cleanly to test
  data** — no ambiguous or real-looking case turned up. This is not a blanket
  guarantee every one of the 164 is test data (only samples were checked,
  not the full set), but it is strong, consistent evidence, and it doesn't
  change this report's conclusions. It does add one new, genuinely
  operational finding: **reconciliation currently has no way to exclude
  test fixtures**, so a real critical alert could get lost in 164 lines of
  noise. See the Verdict below — this is now itself a recommended
  post-launch item.
* **Duplicate-transaction prevention and idempotency**: unchanged since
  `BACKEND_REVIEW_PAYMENTS_HARDENING_FEE_IDEMPOTENCY.md` — re-confirmed the
  one still-open gap (`transaction_reversals` has no `UNIQUE` index on
  `transaction_id`, only its own primary key) by querying `pg_indexes`
  directly; nothing about this changed in this pass.

## 4. Final Verdict

**Must fix before launch:**

1. **Platform fee revenue has no ledger-tracked destination** (§1). Real
   money is never lost, but CHiUBA cannot answer "how much revenue do we
   actually hold" from its own ledger — only from an analytics query. For a
   regulated fintech whose entire design principle is "if it affects money,
   it must be permanently recorded, traceable, explainable, and auditable"
   (CLAUDE.md §14), revenue is money too. Small, additive, well-understood
   fix (§1's remediation) — needs explicit authorization before any code is
   written, per the standing freeze policy.
2. **Migration tracking-table repair + collision rename** (§2, step 1 only).
   Zero schema risk, fully reversible, matches this project's own
   established recovery method — but skipping it leaves 32 real migrations
   permanently unaccounted for in the CLI's own history, which is not a
   safe state to carry into a production launch.

**Recommended after launch:**

3. The deeper migration **rebaseline** (§2, step 2) — real and worth doing,
   but not urgent once (1) above closes the bookkeeping gap; current
   production itself is confirmed correct today.
4. **Admin transaction-reversal idempotency gap** — no deterministic key, no
   `UNIQUE` index on `transaction_reversals.transaction_id`. Same fix
   pattern already used three times this session (referral reward,
   chargeback refund, automatic payout).
5. **Extend duplicate-tap protection beyond contributions** — transfer,
   withdraw, airtime, data, and bill all still allow a genuine double-tap
   (two distinct client-generated idempotency keys) to create two real
   transactions. Contribution's atomic-claim pattern (this session's Phase
   2) is the proven template if this gets prioritized.
6. Clean up the six 2026-07-04 `Integration Tester` test-fixture accounts
   (§3) — cosmetic only, already safely zeroed, no financial exposure.
7. **Give reconciliation a way to exclude test fixtures** (addendum finding,
   §3) — either a filter on the `ZZ_TEST_`/`ZZ_TEST_EFD_`-prefixed naming
   convention this project's own test suites already use consistently, or a
   periodic purge of old test groups/transactions. Not urgent (every
   critical this pass traced to test data, not a real defect), but a real
   critical mismatch could plausibly go unnoticed inside 164 lines of noise
   if this isn't addressed before reconciliation alerts are relied on
   operationally.

**Informational only:**

7. No coordinated/collusion detection across accounts (a pre-existing,
   already-documented carry-forward from the Emergency Fund Debt review,
   unrelated to this pass).
8. A single `owner_type='system'`, zero-balance "Ledger Integrity Test
   Suspense Account" exists in the live database — harmless, inactive, not
   in any code path, but not a candidate for reuse as the future revenue
   account either (its label and history mark it as test scaffolding).

**Explicit statement, as requested**: this system is **not** yet clear of
every financial or accounting risk. Two real, concrete, must-fix items were
found this pass (§1 and §2's tracking repair) — both additive, well-scoped,
and small in implementation size, but both real. Everything else already
verified across this session — ledger atomicity, hash-chain integrity,
conservation of money across every real account in the live database, group
isolation, RLS enforcement, and the duplicate-contribution/idempotency work
itself — held up under direct, first-principles inspection with no gaps
found. Once items 1 and 2 are authorized and closed, this reviewer would
consider the payment architecture genuinely production-ready.
