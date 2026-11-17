# Treasury and `transactions` permissions: risk assessment and recommended correction (separate from migration 20261116120000)

Date 2026-11-16. **Assessment only. No permission, trigger or data was changed.** These two items were deliberately kept out of the privilege-boundary migration. Evidence: read-only catalog queries on Chiuba-dev (`results/DEV_tx_treasury.json`, query `scripts/dev_tx_treasury.sql`) and a code search of `backend/src` (`scripts/scan_tx_writes.js`).

## A. `treasury_accounts.balance`

**What it is.** CHiUBA's internal float / reserve / settlement position, kept by the backend as a running balance. On Chiuba-dev: 3 rows: reserve ₦0, settlement ₦0, **float −₦573,079** (a negative provider float is itself a symptom that this running balance is a tracking number, not a ledger: see the documented N6 mirror finding).

**Every backend write path (code search; 2026-11-16).**
| Path | Detail |
|---|---|
| `lib/treasury.ts:41` | `insert` of the default accounts (`ensureTreasuryAccounts`) |
| `lib/treasury.ts:105` | `update({ balance })` inside `applyTreasuryDelta` (compare-and-set: only lands if the balance is still what was read; up to 25 retries) |
| callers | `applyTreasuryDelta` is reached only through `recordLiquidityEvent`, which `triggerLiquidityEvent` (fire-and-forget) invokes from `routes/wallet.ts`, `utilities.ts`, `admin.ts`, `webhooks.ts`, `lib/payoutEngine.ts`, `lib/outwardPayments.ts`, `lib/withdrawalRelease.ts`, and directly from `routes/adminOperatingFunds.ts` |
| database functions | **none** write `treasury_accounts` (catalog search on Chiuba-dev) |
Other treasury tables are written only by `treasury.ts` (`settlement_reserves`: insert and release; `settlement_forecasts`: status updates; `liquidity_events`: inserts).

**Does it influence customer money? No evidence that it does.** Readers of the balance or the derived position are reporting, alerting and AI: `computePosition` / the hourly `liquidity_health_snapshots`, the admin dashboard (`routes/adminOps.ts`), `index.ts` health, `jobAlerting`, the RT-08 notification, and the AI evidence resolver. No wallet, transfer, payout, withdrawal or utility decision reads a treasury balance (code search; this is a code-level finding, not a runtime proof). `lib/mirrorControls.ts` reads only the float account's id.

**Actual permissions (Chiuba-dev).** `service_role` holds ALL privileges (`arwdDxtm`) on `treasury_accounts`, `liquidity_events`, `settlement_reserves`, `settlement_forecasts`, `liquidity_health_snapshots`; `anon` and `authenticated` none; RLS on (service role bypasses it); **no triggers on any of them**.

**Risk: medium-low, an integrity-of-reporting risk, not a customer-fund risk.** The backend credential (or anyone holding it) can overwrite, delete or truncate the liquidity position and its event history. That could mislead operations, alerts, the AI evidence and treasury decisions, and could hide a real shortfall. It cannot move a customer balance, and the ledger-backed `mfb_mirror` plus reconciliation remain the independent check.

**Recommended correction (separate migration, not done; needs your approval).**
1. Privileges: `service_role` keeps SELECT, INSERT and column-limited UPDATE on `treasury_accounts` (`balance`, and whichever of `status`/`metadata` the code changes), loses DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN; on `liquidity_events` SELECT and INSERT only (the code only inserts) plus a TRUNCATE guard trigger.
2. Stronger, optional: derive the position instead of storing it: a SECURITY DEFINER function `apply_treasury_delta(account, delta, event_id)` that inserts the event and updates the balance in one transaction, and a commit-time check that the float equals the sum of its events, mirroring what the privilege-boundary migration does for customer accounts. This changes the frozen treasury layer, so it needs its own impact analysis.
3. Detective: a nightly reconciliation check that the stored float equals the net of `liquidity_events` (the current −₦573,079 shows why).
Do not combine this with the customer-money migration.

## B. `transactions`

**Actual permissions (Chiuba-dev; about 15,518 rows).** `service_role`: ALL privileges (including DELETE and TRUNCATE) with no column-level restriction; `anon` and `authenticated` none; RLS on. Triggers: `transactions_new_device_outflow_cap` (BEFORE INSERT, outward types), `trg_guard_success_requires_ledger` (BEFORE UPDATE OF status: refuses `success` for ten money-moving types with no ledger entry), `trg_transaction_test_origin` (INSERT/UPDATE). One database function writes it: `reconcile_fail_transaction_if_no_ledger(uuid)` (SECURITY DEFINER, sets a status).

**Application paths that depend on it (code search, ~40 call sites).**
* **INSERT:** `lib/idempotency.ts` (the single claim path, payload), `lib/payoutEngine.ts` (EFD), `lib/withdrawalRelease.ts` (REV and FEE), `routes/admin.ts` (REV), `routes/groups.ts` (FEE), `lib/devEdition/simulation.ts`.
* **UPDATE, only these columns:** `status` (success / failed / reversed), `updated_at`, `metadata`, `reference`, `settlement_batch_id`.
* **No `.delete()` and no TRUNCATE anywhere in `backend/src`.**
* Tests: some tests delete transactions they created.

**Risk: medium.**
1. **DELETE / TRUNCATE:** a transaction with ledger entries cannot be deleted (the ledger's foreign key), but one **without** an entry can, and `TRUNCATE … CASCADE` is stopped only incidentally by the ledger and events guards. Deleting evidence of a failed or pending attempt is the same class of silent loss as the G7 deletion.
2. **Fact edits:** `total_amount`, `transaction_type`, `currency` and `initiated_by` can be changed after the fact; no trigger protects them.
3. **Status flips on types the status guard does not cover** (fee, reversal, refund, reward, suspense credit, utility payment) can mark money as complete with no ledger entry (these are the types the guard's own header leaves to detection).

**Recommended correction (separate migration, not done; needs approval).**
1. `service_role`: SELECT, INSERT and **UPDATE of only (status, updated_at, metadata, reference, settlement_batch_id)**; no DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN.
2. A trigger that makes the facts immutable after insert (type, amount, currency, initiator, idempotency key, `created_at`), allowing status to move only along the existing lifecycle, and a TRUNCATE guard.
3. Before applying: update the tests that delete transactions to use owner-side fixture cleanup (as was done for accounts), and re-run the transaction, withdrawal, utility and group suites.
Dependencies to preserve: every call site above, the idempotency claim, the status guard, and the reconciliation and stranded-transaction recovery jobs (they only update `status`/`metadata`).

## Order of work I recommend
1. Apply the customer-money privilege boundary to Chiuba-dev (already prepared).
2. Then the `transactions` correction (higher value than treasury, smaller blast radius).
3. Then the treasury correction, with its own impact analysis because it touches a frozen layer.
