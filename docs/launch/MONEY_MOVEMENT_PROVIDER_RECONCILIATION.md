# Provider-to-internal reconciliation: what exists, what was built, what VFD still has to tell us (2026-11-10)

## 1. The gap that was found
Before this work Chiuba could only ask the provider about each reference **it already held** (`provider_settlement` calls `checkStatus` per `payment_references` row). It could not find money the provider recorded that Chiuba never did, or a Chiuba payout that the provider never made, and in mock mode every check returned a synthetic success. That is one-directional reconciliation.

## 2. What was built (local disposable PostgreSQL; **not yet on Chiuba-dev: decision D-MF-13**)
Migration `20261111130000_provider_reconciliation.sql` (rollback `supabase/proposed/20261111130000_provider_reconciliation.down.sql`), `lib/providerStatements.ts`, `routes/adminProviderReconciliation.ts` at `/admin/provider-reconciliation`.

* **Evidence tables (append-only for every role):** `provider_statement_batches` (provider, source, `mode` mock / live, account, period, content hash, totals) and `provider_statement_lines` (exactly as received, kept in `raw`; normalised to direction, amount, time, reference, status class). The same statement can never be stored twice (hash), and an exact duplicate line is ignored.
* **Matching function** `reconcile_provider_statement(batch)` reports, and never forces a match or creates an adjustment:

| Finding | Meaning | Severity |
|---|---|---|
| `provider_only_inflow` | the provider credited money we have no record of | critical |
| `provider_only_outflow` | the provider shows a payout we have no record of | high |
| `provider_amount_mismatch` | both know it, amounts differ (inflow compared with what we actually credited) | critical |
| `provider_status_mismatch` | provider paid and we reversed / failed it, or provider failed and we say success | critical |
| `provider_confirmed_internal_pending` | provider has settled it and we still say pending (late evidence not yet applied) | high |
| `provider_not_final` | we say success, provider shows pending / unknown | medium |
| `provider_direction_mismatch` | an inflow matches one of our outflows or the reverse | high |
| `provider_duplicate_line` | the provider shows the same reference twice in one direction | high |
| `internal_only_no_provider_evidence` | we recorded a provider-settled movement that no statement shows (only inside the period the statement covers and after a 2-hour grace window; never for a mock batch) | high |

* **Repeatable and safe:** one open finding per (type, subject, direction, reference) ever (a resolved exception does not re-fire); one run per batch at a time (advisory lock); each run is recorded in `reconciliation_runs` with per-line items in `reconciliation_items`; the same statement ingested twice is recognised. **Resolution stays with the existing audited `resolveMismatch` path.**
* **Operator queue:** `GET /admin/provider-reconciliation/unmatched` lists open provider findings with age in days and counts by kind; `POST /statements` ingests (readable VFD rows are kept, **unreadable rows are rejected and reported, never silently dropped**); `POST /statements/:id/reconcile` re-runs. Every write is a required audit record, writes need `manage_finance_inputs`, reading needs `view_money_integrity` or `view_financial_trace`.
* **Mock cannot masquerade as live:** `mode='live'` evidence is refused while `VFD_MOCK_MODE` is not `false`.
* **Verified:** SQL suite `tests/transactions/sql/provider_reconciliation.sql` (every finding type, idempotent re-run, resolved exception not re-raised, grace window, mock batch, duplicate lines, append-only, no balance change, API roles locked out); 7 isolated tests for the adapter; 4 real-HTTP route tests (the route file now has 26 tests). **All on a local disposable PostgreSQL with fixture data in the documented shape. None of it is evidence about the real VFD API.**

## 3. What is documented and used
VFD's account-transactions row, from the project's verified API reference (`docs/VFD_API_REFERENCE.md` section 3.7, `lib/payments/vfdHttpClient.ts`): `time`, `transactionType` (`INFLOW` / `OUTFLOW`), `transactionId`, `amount` (numeric string), `toAccountNo` / `fromAccountNo`, `transactionResponse`, `sessionId`. The adapter maps exactly these.

## 4. What is NOT known and must come from VFD (nothing was invented)
1. **Which field equals OUR reference.** Our transfers send `reference`; is `transactionId` VFD's own id or our reference echoed back? Is `sessionId` the same as in the webhook? The matcher tries payment reference, our transaction reference, `metadata.providerReference`, then `sessionId`, and records which key matched, but the correct key must be confirmed.
2. **Vocabulary of `transactionResponse`** in statement rows (a documented transfer code such as `00`, or text such as `SUCCESSFUL`). Today only a documented code is classified; any other text is `unknown`.
3. **Time:** the time zone and exact format of `time`.
4. **Reversals, fees and charges:** do they appear as separate rows (and with which `transactionType`)? A reversal that is not recognised would show as `provider_only_inflow`.
5. **Which accounts to reconcile:** the pool / settlement account, each virtual account, or both (`/account/transactions` and `/virtualaccount/transactions` both exist).
6. **Completeness guarantees:** pagination order, maximum page size, whether a late settlement can appear in an earlier date range, settlement cut-off times.
7. **Amount precision:** whether statement amounts can contain kobo (the ledger holds whole naira; kobo is staged in Suspense).
8. Real **webhook** behaviour for repush and duplicates (`POST /transactions/repush`).
9. A **sandbox** that returns real statement rows, so the adapter can be run against real shapes.

## 5. Dependency
Real provider evidence needs VFD sandbox access and the written answers above (**D-S1-08, BLOCKED BY EXTERNAL DEPENDENCY**). Until then this capability is fixture-verified only; the pilot must not be described as provider-reconciled.
