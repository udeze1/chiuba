# The 16 "unresolved" withdrawals (₦104,000): record-by-record disposition (2026-11-11)

Per-record table: `withdrawals_16_disposition_2026-11-11.csv` (16 rows: full transaction id, account, amount, timestamps, the debit ledger entry, the funding entry, owner profile, balance now, source test, classification, evidence, proposed action). Method: read-only queries against Chiuba-dev (never production) of the transaction row and every table that could hold evidence for it, then a search of the test code for the writer.

## Disposition of all 16: **CONFIRMED INTERNAL TEST DEBIT** (no provider operation, no customer exposure)
| Evidence | Result for all 16 |
|---|---|
| Ledger descriptions | The funding credit on each account reads "TEST fixture — TEST A" or "TEST fixture — TEST D"; the debit reads "TEST A — full debit to zero" or "TEST D — normal partial debit". |
| Owner | All 16 belong to `ZZ_TEST_FIXTURE` profiles; 16 different accounts (one test user each). |
| Writer found | `tests/systemIntegration/nonnegative-balance-constraint.test.ts`: TEST A funds ₦10,000 and debits ₦10,000; TEST D funds ₦10,000 and debits ₦3,000. Each test inserts a **bare** pending `withdrawal` row and calls the ledger debit directly, and never closes the row. |
| Pattern | 8 runs × (A + D) = 16, on 2026-08-20 (×3), 09-26, 10-04 (×2), 10-05, 10-08; each ₦10,000 / ₦3,000 pair 3-4 seconds apart on separate accounts. |
| What a real withdrawal always has, and these lack | A `WDR-…` reference, an idempotency key, bank metadata (bank code/account), a settlement reserve, a provider attempt row, a payment reference, an audit record, an operational outcome and a `withdrawal_*` event. All 16 have none of them (checked table by table). |
| Provider operation possible? | No: the test calls no provider; there is no code path from it to one. |
| Account whole? | Not applicable (the debit is the test's intended effect). Each balance equals ₦10,000 minus the debit (₦0 or ₦7,000) with 2 ledger entries each; no later credit exists. |

**Why the earlier report could not say this:** it looked only for "an attempt record" and found none. That absence was never evidence either way (see below). The decisive evidence is the writer, the ledger descriptions and the owner profile.

## The 316 later withdrawals without an attempt record (comparison)
| Count | What they are |
|---|---|
| 4 | Created by the real route (`WDR-…` reference with bank metadata): 3 `reversed` with a ledger movement (2026-08-05), 1 `failed` (07-19). **All terminal; none unresolved.** |
| 312 | Direct fixtures (no bank metadata, no idempotency key, no reference or a test reference): `success` 122 (90 with a ledger entry: 47 with a reference and 43 without; 32 with none), `reversed` 35, `failed` 15, `pending` 140 (**16 are the debited ones above**; the other 124 have no ledger entry, so no money moved). |
**No route-created withdrawal on Chiuba-dev is in an unresolved state.**

## Can the architecture tell "never submitted" from "outcome unknown"? It could not, and that was a real gap: now fixed
`callProviderWithAttempts` was **fail-open**: if the attempt row could not be written, it still called the provider, unlogged. So "debited, no attempt row" could mean either "never submitted" or "submitted but unlogged", and recovery (`classifyAttempts`) correctly treated it as UNKNOWN and left the debit standing.
**Correction (2026-11-11, `src/lib/transactionAttempts.ts`):** fail CLOSED. A money-moving call is made only after its attempt row is durably written; if it cannot be written the provider is **not** called and a `ProviderNotSentError` is raised, which the outward-payment path treats as a definite "not sent" (the debit is reversed through the existing failure path; the customer can try again). From now on **no attempt row means the provider was provably never called.** Rows created before this change keep the old ambiguity and stay classified UNKNOWN by recovery.
Tests: `tests/transactions/attempt-fail-closed.isolated.test.ts` (4): the provider is never called when the attempt cannot be recorded; the normal path is unchanged (attempt recorded first, one call, attempt completed); an uncertain provider answer is still recorded as unknown and never retried; `callOutwardProvider` reports the unrecorded attempt as a definite not-sent failure. The live withdrawal files were rerun after the change (see `test_execution_status.md`).

## Cleanup decision
**No cleanup executed.** The 16 rows are confirmed disposable test artefacts, but each is referenced by an immutable ledger entry, so they cannot be deleted; changing their status to `success`/`failed` would edit financial history to make a report cleaner and teaches nothing the classification does not already record. They are retained, classified, and excluded from nothing: the integrity measures keep listing them. Owner: engineering (test hygiene). Preventive step taken: none needed beyond the test fixture, which should close its rows (open item, low).
