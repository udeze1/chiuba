# Ledger integrity guards — review pack (D4 / D5)

**Status: PROPOSED. Not applied to any database.** Prepared 2026-10-25 for founder review.
Files: `supabase/proposed/20261026000000_ledger_integrity_guards.sql` (up) and `…down.sql` (rollback).
They live outside `supabase/migrations/` on purpose, so no tool can apply them by accident.
Tests: `backend/tests/transactions/ledger-guards.proposed.test.ts`, and the whole of
`ledger-rpc.isolated.test.ts` re-run with `LEDGER_GUARDS=1`.

## Why

| Finding | Evidence |
|---|---|
| **D4a** The 9 money-movement functions accept fractional amounts. A 1.5 transfer turned ₦2,000 into ₦2,001 in isolation, because each side is rounded separately when assigned to the `bigint` columns. | Isolated test. Today the routes stop fractions only incidentally: the `transactions.total_amount` column is `bigint`, so the claim row's insert fails first. |
| **D4b** `ledger_entries` accepts a directly inserted row with inconsistent balances. 15 such rows exist (the ₦777 fixtures of 2026-09-21). | Live read-only query; isolated test. |
| **D4c** The same transaction can post the same entry type to the same account twice. 3 such groups exist (test data, 2026-08-05). | Live read-only query; isolated test. |
| **D5** None of the core money tables (`accounts`, `ledger_entries`, `transactions`, `payment_references`, `transaction_attempts`, `settlement_batches`) is created by any tracked migration, and 9 constraints on them exist live but in no tracked migration. A database built from the migrations folder alone would not work. | Migration grep; catalog comparison. |

## What the migration changes

0. **Fingerprint check.** Aborts, changing nothing, unless all 9 functions match the live versions it was written
   against (md5 of `pg_get_functiondef`). Run against the live catalog on 2026-10-25 (a read-only `DO` block):
   passed. It also means the file cannot be applied twice, or over a function someone has since changed.
2. **D5 constraint recorder.** `ADD CONSTRAINT` only if missing, for 9 constraints. **On the current database every
   step is a no-op** (all 9 exist live).
3. **D4a.** Each of the 9 functions gains one to three lines at the top: a whole, positive number of naira or an
   exception (`22023`). Every original line is preserved (checked by the generator). Zero, negative, fractional and
   `NULL` amounts are refused. For the contribution split, all three parts must be positive (the minimum
   contribution is ₦500, so the Emergency Fund share is always at least ₦15).
4. **D4b.** A `BEFORE INSERT` trigger on `ledger_entries`: the entry's arithmetic must hold (`after = before ± amount`)
   and `balance_before` must equal the account's current balance. The money functions already satisfy this (they hold
   a row lock and insert before they update the balance); all 32 isolated tests, including 200 randomized transfers,
   pass with the trigger on.
5. **D4c.** `UNIQUE (transaction_id, account_id, entry_type) WHERE created_at >= 2026-08-06`. Partial, because the
   3 existing duplicate groups are test data from 2026-08-05 and ledger rows can never be changed or deleted.
   There have been no duplicates since 2026-08-05.
6. **Optional (4b).** `UNIQUE (provider, provider_reference)` on `payment_references` (0 duplicates among 193 rows).
   Every route that inserts a payment reference ignores the insert's error, so a violation can only drop a duplicate
   reference; it cannot fail a payment. Delete this section if you do not want it.

## Impact

- **No data is changed, deleted or re-validated.** Existing rows, including the 15 fixture rows and the duplicates, are untouched.
- **Locks.** `CREATE TRIGGER` and `CREATE INDEX` take a short write lock on `ledger_entries` (19,044 rows, 11 MB:
  milliseconds). On a much larger table, build the indexes with `CREATE INDEX CONCURRENTLY` outside a transaction.
- **Behavior change.** Anything that today relies on silent rounding will start failing loudly. I found none in the
  code: all 39 ledger call sites pass whole numbers (fees and rewards are `Math.round`ed, amounts come from `bigint`
  columns), and no fractional values exist in the numeric debt tables. **One exception that is a separate problem:
  inbound webhook amounts are not rounded** (see D8 in the report); those already fail today.
- **Failure mode if something unexpected trips a guard:** the money movement is refused and rolled back whole
  (no partial posting), the caller gets an error, and the transaction is left `pending`/`failed` as it would be for
  any ledger failure. No balance changes.

## Rollback and its limits

`…down.sql` drops the trigger, both indexes and the helper, and restores the 9 original function bodies. The tests
prove the 9 fingerprints return to exactly their pre-migration values and that data written while the guards were
active is untouched. Limits:

- The constraints recorded in step 2 are **not** dropped (they already existed live).
- Rolling back **reopens** D4a/b/c; it does not undo anything the guards prevented.
- Rolling back is itself a `CREATE OR REPLACE` of 9 financial functions: do it in a quiet window, and re-run the
  isolated suite against the result.
- If a function is changed after this migration is applied, the down file would overwrite that change; regenerate it first.

## Known limits of the guards (honest)

- The trigger cannot see the requested amount, only the stored one, so the function-level check (D4a) is what
  stops fractions. The trigger catches inconsistent rows, not every possible bad row: a directly inserted entry that
  is internally consistent and starts from the real balance is accepted, but the account balance would then disagree
  with the ledger and reconciliation reports it (tested and recorded as `KNOWN LIMIT`).
- The service-role key can still disable the guards (drop the trigger). They stop mistakes and bugs, not a
  compromised key. Rotating that key remains a separate launch item.
- Row-lock concurrency was not exercised (the test database is single-connection).

## What this does NOT fix (D5)

The missing base schema. The right fix is a baseline dump of the schema (`supabase db dump`), which needs `pg_dump`
(Docker or a direct database connection); neither is available on this machine. Until then a production database
cannot be created from the repository. This is an external-tooling dependency for the production-database task.

## Decisions needed

1. Approve adopting the migration (`git mv` into `supabase/migrations/`, apply to the dev database first, re-run the
   isolated suite and a read-only reconciliation).
2. Keep or drop the optional `payment_references` uniqueness.
3. Approve the partial-index start date (2026-08-06).

## Staging plan (nothing has been staged yet)

No separate staging database exists: the only Supabase project is the dev one. The tests below prove the SQL on the
live function definitions in an isolated Postgres; they do not replace trying it on a real database. Recommended order:

1. Create a throwaway Supabase project (or restore a backup of dev into one). Do **not** use the dev project first.
2. Run the Part 0 fingerprint check; it must pass (it already passes against dev as of 2026-10-25).
3. Apply the migration. Re-run `backend/tests/transactions/ledger-guards.proposed.test.ts` and
   `LEDGER_GUARDS=1 npx vitest run tests/transactions/ledger-rpc.isolated.test.ts`.
4. Drive real traffic through every function on that project (deposit, transfer, withdrawal, fee, contribution,
   payout with and without Emergency Fund debt, voluntary repayment) and run a full reconciliation.
5. Apply the rollback, confirm the 9 function fingerprints equal the pre-migration values, re-run the reconciliation.
6. Only then consider the dev project, and then production.

## Production-schema reconstruction (blocks any production database, independent of this migration)

`accounts`, `ledger_entries`, `transactions`, `payment_references`, `transaction_attempts` and `settlement_batches`
are created by no tracked migration. A production database cannot be built from `supabase/migrations/`. The fix is a
schema baseline taken from the live database (`supabase db dump --schema public`, or `pg_dump`), reviewed, and
committed as the first migration, with the later migrations replayed on top. That needs `pg_dump` (Docker or a direct
database connection), which this machine does not have. This migration's step 1 is written to be safe on either
a baseline-built or an existing database, but it cannot create tables that do not exist.

## Rollback risks (summary)

* Rolling back rewrites 9 financial functions: do it in a quiet window and re-run the isolated suite on the result.
* It reopens fractional amounts, duplicate postings and inconsistent direct inserts. It does not undo anything the
  guards prevented.
* If any of the 9 functions changes after the migration is applied, the down file would overwrite that change.
* If a guard rejects a movement the code did not anticipate, that movement fails whole and is rolled back (no partial
  posting, no balance change); the remedy is the rollback, and customers cannot move that money until it is applied.

## Interaction with D2 and D8

D8 keeps fractional amounts away from the ledger at the webhook, so the amount guard does not change any inbound
behaviour. D2's reversal and fee postings use whole-naira amounts under keyed transaction ids, so the duplicate-posting
index is consistent with them (a second posting for the same keyed transaction would be refused rather than posted).

## Step 3b: fund segregation (added 2026-10-26, still NOT applied)

A second BEFORE INSERT trigger, `trg_enforce_ledger_fund_segregation`, checks the KIND of account on each side of the
transaction types whose sides are fixed. The money functions never looked at account types, so a wrong account id (a fee
credited to a wallet, a reward paid out of a group pool, a payout drawn from a wallet) would have gone through.

| Transaction type | Money leaves | Money arrives |
|---|---|---|
| fee | user_main | chiuba_operating |
| fee_reversal, reward | chiuba_operating | user_main |
| refund | chiuba_operating or suspense | user_main |
| contribution | user_main | group_pool, group_emergency_fund |
| payout | group_pool | user_main, group_emergency_fund (debt repayment) |
| emergency_fund_disbursement | group_emergency_fund | group_pool |
| emergency_fund_repayment | user_main | group_emergency_fund |

Deliberately NOT constrained: deposit, withdrawal, transfer, reversal, bill, airtime, data, suspense_credit (their sides
legitimately vary). The matrix was checked against all 19,044 live entries (read-only): every legitimate flow in use is
allowed. Only new entries are checked; history is not re-validated (live history contains a few test-time oddities such as
a fee on a Suspense account). Rollback drops the trigger and function (the `.down.sql` does it).

Tests: `ledger-guards.proposed.test.ts` (30 pass, 7 new: all legitimate flows still work, each wrong-account case refused
with nothing written, unconstrained types untouched, rollback removes it); `LEDGER_GUARDS=1` re-runs
`ledger-rpc.isolated` and `funds-segregation.isolated` with the migration applied (43/43; the 3 KNOWN GAP tests now pass).

## Adoption gate (all must be true before this leaves `supabase/proposed/`)
1. Production-schema reconstruction done (see the section above): a `pg_dump` of the real schema replayed into an empty database matches the live catalog, so migrations are reproducible.
2. Applied on a STAGING copy of production data, then `ledger-guards.proposed.test.ts`, `ledger-rpc.isolated.test.ts` and `funds-segregation.isolated.test.ts` re-run there with `LEDGER_GUARDS=1`, and every money flow exercised through the app (deposit, transfer, withdrawal, bills, contribution, payout, fee and reversal, Suspense resolve and refund, Emergency Fund cover and repayment).
3. The step-0 fingerprint check passes on staging and on production (it refuses to run over any function it has not seen).
4. Written rollback rehearsal on staging using the `.down.sql`.
5. Explicit sign-off. Until then it stays unapplied and nothing in the application depends on it.
