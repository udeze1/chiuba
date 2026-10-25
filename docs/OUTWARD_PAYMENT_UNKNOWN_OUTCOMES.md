# Outward payments with an unknown provider outcome (D2) and fractional inbound transfers (D8)

Implemented 2026-10-25. Tests: `backend/tests/transactions/outward-payments.test.ts` (26),
`webhook-inbound-credit.test.ts` (28), `suspense-release.isolated.test.ts`, `transfer-outcome.test.ts`.
`VFD_MOCK_MODE` is unchanged and nothing here was run against a real provider.

## The rule

A withdrawal, airtime, data or bill payment debits the customer first, then asks the provider to pay.
The provider's answer is one of three things and they are never confused:

| Provider result | Transaction | Money | Retry |
|---|---|---|---|
| **Paid** | `success` | fee (withdrawals), events, reserve released | n/a |
| **Definitely not paid** (explicit decline, or an error thrown before anything was sent: `ProviderNotSentError`) | `reversed` | one compensating credit | a *never-sent* call may be retried |
| **Unknown** (timeout, dropped connection, 5xx, unreadable answer, `pending`) | stays `pending`; `metadata.providerOutcome = "unknown"` | **debit stands. No refund, no fee** | **never** |

An unknown outcome is settled only by an authoritative answer, then exactly once:
success -> complete; definite failure -> reverse. Anything unverified stays pending. It is never auto-reversed.

## Paths changed

| File | Change |
|---|---|
| `lib/outwardPayments.ts` (new) | classification, `markOutwardPaymentUnknown`, atomic claim, `resolveOutwardPayment`, the resolver job, escalation, operator action |
| `lib/payments/PaymentProvider.ts` | `ProviderNotSentError`, `ProviderOutcomeUnknownError` |
| `lib/payments/VFDPaymentProvider.ts` | the unwired live stubs throw `ProviderNotSentError` (behaviour unchanged: they were refunded before and still are) |
| `lib/transactionAttempts.ts` | retries only a never-sent call. An ambiguous error is not retried; a `pending` result is recorded as `unknown` |
| `routes/wallet.ts` `/withdraw`, `lib/withdrawalRelease.ts` | three-way outcome; unknown -> `202 {status:"processing"}`. A release can no longer re-send an already-sent withdrawal |
| `routes/utilities.ts` `executeUtilityPayment` + airtime/data/bill routes | same; the shared function returns `{pending:true}` and the routes answer `202` |
| `lib/scheduledPayments.ts` | an unknown scheduled purchase is marked done (it can never run twice) and follows the provider's answer |
| `routes/webhooks.ts` | a verified webhook settles an unknown outward payment (a late `failed` used to only set status `failed` and never refund) |
| `lib/scheduler.ts`, `lib/jobAlerting.ts` | job `outward_payment_resolution` every 2 minutes; listed as an essential job |
| `routes/adminOps.ts` | `GET /admin/ops/payments/unresolved`, `POST /admin/ops/payments/:id/resolve` |
| `src/lib/transferOutcome.ts`, `src/screens/TransferReviewScreen.tsx` | the app no longer shows "Transfer Successful!" for a processing, held, failed or replayed request |

## How "exactly once" is enforced

1. **One resolver at a time.** A compare-and-set on `updated_at` (`WHERE status='pending' AND updated_at = value read`)
   also stamps `metadata.resolutionClaimedAt`, a 60-second lease. The poller, a webhook and an operator contend for it.
2. **Keyed rows.** The reversal is `outward-reversal-<txId>` and the fee `outward-fee-<txId>` (UNIQUE idempotency keys).
3. **Ledger checked before posting.** If the reversal or fee already reached the ledger it is not posted again.
4. **Status flips are guarded** (`WHERE status='pending'`) and the side effects (events, reserve release) run only for the resolver that flipped it.

## Operations

* `GET /admin/ops/payments/unresolved` lists them (age, reason, escalation). Permission: `reverse_transactions`.
* `POST /admin/ops/payments/:id/resolve {reason}`: **the operator does not choose the outcome.** CHiUBA asks the
  provider for the status and acts only on a definite answer. If the provider has none, nothing changes and the
  operator is told so. Clicking twice, or racing the poller, cannot complete or refund twice. Recorded in
  `admin_actions` (`outward_payment_resolve`) and the audit log.
* Escalation: unresolved for 30 minutes -> one operational-outcome row (`provider_outcome_unverified`), a high-severity
  system event and an audit entry. Polling continues indefinitely. The escalation deliberately does **not** set
  `requiresManualReview` (the flag that marks a withdrawal held *before* any debit), so it can never be "released".

## Customer-facing behaviour

`202 {status:"processing"}` -> the app shows "Transfer processing ... Please do not try again ... Check History ...
your money will be returned" and returns home. Airtime/data/bills already had a matching "pending" state.

## Not done / needs VFD / known limits

* **`VFDPaymentProvider.checkStatus` is a stub.** Until it is implemented against VFD, the job can only answer
  "unverified", so every unknown payment would escalate after 30 minutes. Implementing it (code mapping `00` paid,
  `99` failed, `09` / `108` / unknown -> pending) is part of wiring VFD. A live provider must throw
  `ProviderNotSentError` only when it is certain nothing was sent.
* **Retries stay off for ambiguous errors** until VFD confirms it de-duplicates on our reference (question Q8).
* The settlement reserve for a withdrawal expires after 2 hours; an unknown withdrawal older than that no longer
  reduces reported available liquidity, although its debit stands.
* The poller's real PostgREST compare-and-set is exercised only against an in-memory model here.
* No notification is sent for "processing" (the event registry is frozen); the customer sees it in the app and History.

## D8: a transfer with kobo

The ledger columns are whole-naira `bigint`. An inbound transfer such as ₦1,000.50 is therefore routed **entirely to
Suspense**: the whole-naira part (₦1,000) is posted to the Suspense account and mirrored in treasury; the exact
amount (as the provider sent it), the provider reference and the unledgered kobo are kept on the transaction
(`metadata.exactAmount`, `unledgeredKobo`). **Nothing is credited to the customer.** An amount under ₦1 cannot be
posted at all; it is recorded as a `pending` transaction with the exact amount and reported as *not* staged.
Staging itself now needs a claim, so overlapping deliveries stage once.

Open policy decision: the sub-naira remainder is held in CHiUBA's custody un-ledgered. It is not revenue and is not
credited to anyone; whether to keep it, credit it later, or move the ledger to kobo precision is for the founder.
Releasing the staged amount to the customer uses the existing Suspense resolve action (the whole-naira part).
