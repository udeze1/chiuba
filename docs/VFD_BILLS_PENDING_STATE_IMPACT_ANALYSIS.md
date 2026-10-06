# Impact Analysis — Pending-State Handling for Utility Payments

**Status:** PROPOSAL for approval. No code has been written. Required by CLAUDE.md §17 because it changes `executeUtilityPayment()` in `backend/src/routes/utilities.ts`, part of the frozen Transaction Engine, and touches frozen reconciliation/scheduler behavior. Nothing here is implemented until the user approves it explicitly.

Drafted 2026-10-03 from reading `utilities.ts`, `transactionAttempts.ts`, `webhooks.ts`, `strandedTransactionRecovery.ts`, `reconciliation.ts`, `VFDPaymentProvider.ts`, and `docs/VFD_BILLS_API_REFERENCE.md`.

---

## 1. The problem

VFD's Bills status table: `00` success (no reversal), **`09` pending (no reversal)**, `99` failed (reverse).

Today (`executeUtilityPayment`):

| Provider outcome | Current behavior | Correct per VFD |
|---|---|---|
| success | mark success, write `payment_references` | same |
| `success:false` of **any** kind (including `status:"pending"`) | **reverse immediately** | only `99` reverses |
| thrown error (timeout/network), after 1 retry | **reverse immediately** | outcome is *unknown*, not failed |

Consequences if left as-is once real VFD is wired:
- A `09` payment that later succeeds gives the user the airtime/token **and** a refund, so CHiUBA loses the money.
- A timeout where VFD actually processed the payment does the same.
- The retry on a thrown error re-sends `/pay`. Whether VFD de-duplicates on `reference` is **unconfirmed** (question C8 in `VFD_BILLS_QUESTIONS_FOR_VFD.md`).
- `payment_references` is written only on immediate success, so a pending utility has no row for any webhook to match.
- A late "failed" webhook on a pending non-deposit transaction only sets status `failed`; it never reverses the wallet (money stuck).

`ProviderResult.status` already allows `"pending"`, and mock mode never produces it, so none of this has ever been exercised.

## 2. Proposed change (smallest additive shape)

1. **Adapter mapping** (`VFDPaymentProvider.ts`, utility methods, the file's explicitly provided-for TODOs): `00 → status:"success"`; `09 → status:"pending"`; `99 → status:"failed"`; **any unknown code → "pending"**, never "failed". A thrown error stays a throw.
2. **`executeUtilityPayment`:** add a third branch.
   - `status:"pending"` (or an ambiguous thrown error, in live mode only): **do not reverse**. Insert `payment_references` with `status:"pending"`, leave the transaction `pending`, record outcome `pending`, and return a distinct pending result.
   - Explicit `failed` (`99`) keeps the existing reversal path unchanged.
   - Success path unchanged. Mock mode returns success today, so mock behavior is byte-for-byte unchanged.
3. **Routes** (airtime/data/bill) and `scheduledPayments.ts`: handle the pending result by returning **HTTP 202** `{ status:"processing" }` instead of 201 success/500. No `utility_confirmed` event or positive signal is emitted until resolution.
4. **New job** `utility_pending_resolution` (new file `lib/utilityPendingResolution.ts`, one new scheduler entry): for utility transactions still `pending` with a pending `payment_references` row, poll `checkStatus` (`/transactionStatus?transactionId=<reference>`):
   - `00` → mark success, then run the same post-success work the route does today (event, signal, treasury liquidity event, outcome). Idempotent.
   - `99` → reverse through the **same ledger primitives** the existing reversal uses, guarded so it can only happen once (status-guarded update + the `transaction_reversals.transaction_id UNIQUE` claim pattern, "let the database be the referee").
   - `09` → leave pending.
   - `108` / unknown / repeated polling error → **never auto-reverse**; escalate to manual review after a grace period.
   - Pending beyond a threshold → flag `requiresManualReview` and reuse the existing `utility_manual_review_required` event (no new canonical event).
5. **Webhook route:** untouched. If VFD turns out to send bills webhooks (question D10), the existing handler already updates payment_reference/status; polling stays the safety net either way.

## 3. What this touches

| Area | Change | Frozen? |
|---|---|---|
| `executeUtilityPayment` (`utilities.ts`) | new pending branch | **Yes: Transaction Engine, needs approval** |
| `VFDPaymentProvider.ts` | live-mode bodies for `buyAirtime/buyData/payBill/checkStatus` | Provided-for TODOs; `VFD_MOCK_MODE` stays `true` until a separate go |
| `vfdHttpClient.ts` | new Bills functions (catalog, validate, pay, status) | Additive |
| New `utilityPendingResolution.ts` + one `scheduler.ts` entry | new | Additive |
| `scheduledPayments.ts` | handle pending return | Additive branch |
| Frontend (airtime/data/electricity/TV/bills/betting screens) | a "Processing" result state + history badge | Additive UI |
| Ledger RPCs, idempotency, rules, reconciliation checks, stranded-recovery job | **none** | untouched |

## 4. What could break / risks

- **Money held while pending:** the wallet is already debited, so the user sees reduced balance with a "Processing" status. That is correct accounting but needs clear UX. Resolution latency is unknown (question B7).
- **Reversal races** (poll vs. webhook vs. admin reversal vs. stranded-recovery job): mitigated by status-guarded updates plus the existing `UNIQUE` reversal claim; each path must check ledger existence before writing, as the 2026-08-05 replay-safety pass established.
- **Double delivery from the retry:** `callProviderWithAttempts` retries once on a thrown error. If VFD does not de-duplicate `reference`, that retry could double-vend. Needs question C8 answered; until then the safe live-mode choice is `maxAttempts = 1` for `/pay` and resolve ambiguity via status polling instead.
- **Reconciliation:** `checkTransactionStates` flags stuck-pending >30 min as critical. That is desirable if the new job fails to resolve; it should not fire for payments the job resolves normally. To be confirmed in testing.
- **Reference format:** VFD requires a unique, prefixed `reference`. Existing `AIR-/DAT-/BIL-` prefixes may need a VFD-specific prefix; decision needed before live wiring.
- **Notifications:** no new canonical events (registry is frozen). A pending payment is in-app only until resolution; the existing events cover success, reversal, and manual review.

## 5. Out of scope here

Transfers, deposits, group payouts, the ledger RPCs, the catalog/validation routes, data-plan modelling, and flipping `VFD_MOCK_MODE`. Each is a separate step.

## 6. Verification plan (sandbox)

1. Mock mode regression: airtime/data/bill happy path unchanged (balance = ledger).
2. Adapter unit checks: `00/09/99/unknown` map correctly; unknown never maps to failed.
3. Forced `99` → exactly one reversal, balance net zero. Needs VFD's failure-simulation answer (question B5).
4. Forced `09` → debit held, no reversal, 202 returned, job later resolves to success *and* separately to failed, each once.
5. Timeout where VFD processed: no double delivery, no wrongful refund.
6. Concurrent resolution (poll + webhook + admin reversal) → exactly one reversal.
7. Same idempotency key replay while pending → reports "processing", not success.
8. Scheduled airtime hits pending → same behavior.
9. Reconciliation run after the above → no new discrepancies.
10. Typecheck clean; frozen notification suite untouched.

## 7. Decisions needed from the user

1. Approve the pending branch in `executeUtilityPayment` (the only frozen-code edit).
2. Polling interval and manual-review threshold (proposal: poll every 2 minutes, escalate to manual review after 30 minutes pending, matching reconciliation's existing stuck-pending threshold).
3. Live-mode retry: set `/pay` to a single attempt until VFD confirms reference de-duplication?
4. Confirm no new canonical notification event for "payment processing".

## 8. Blocked on VFD

Failure/pending simulation, reference de-duplication, whether bills webhooks exist, status-code completeness, and pending duration. See `docs/VFD_BILLS_QUESTIONS_FOR_VFD.md`.
