# Bills Payment — implementation and DEV-testing plan (PROPOSAL)

> ## ⏸ WAITING FOR VFD DEV ENVIRONMENT — IMPLEMENTATION PARKED (2026-10-08)
> **Do not start Step 1 or write any Bills payment code.** Step 0 is complete; the plan below is approved but paused until VFD updates the DEV environment. Docs commit: `743e871`. No app/backend code was changed for Bills. `VFD_MOCK_MODE` unchanged.
>
> **Where to resume:** when VFD confirms the DEV catalog is fixed and supplies a valid DEV test meter, re-run `backend/scripts/verify_vfd_bills_readonly.ts` (GET only; at the time of writing it is an uncommitted file; run `npx ts-node --transpile-only scripts/verify_vfd_bills_readonly.ts <out.json>` from `backend/`). Compare against the Step 0 results below. If MTN/Airtel items appear and validation succeeds, ask the user for a go, then begin Step 1.
>
> ### Step 0 results (read-only, 28 GET requests, no `/pay`, no payment initiated)
> - **Verified:** Bills DEV auth with the existing token and `AccessToken` header; `/billercategory` (8 categories), `/billerlist` (47 billers), `/billerItems`, the `108` "No Transaction!" status response (HTTP 404), and `199` "Transaction Id Is Mandatory" for an empty id.
> - **DEV catalog is incomplete/stale:** same 47 billers as on 2026-10-03. MTN, Airtel and 9mobile airtime and data return 0 items. The only data item is GLO at amount 0 with no plan list. Items exist for GLO airtime/data, MTN internet, DSTV (4), Showmax (15), Enugu (2) and AEDC (2) electricity, and Bet9ja (1).
> - **Customer validation could NOT be successfully verified.** A bad id and VFD's own sample meter on Enugu both returned HTTP 200, outer `status "00"`, `data.error: true`, `responseCode "96"`, "Customer Enquiry Error: SIGNATURE ERROR". The sample meter on AEDC returned HTTP 400, `status "99"`, "Failed validation" (cause unexplained). No successful validation shape has been seen. We have no valid DEV test meter.
> - **Validation parsing rule (from the evidence):** the outer `status` is `"00"` even on failure. A customer is valid only if `data.error` is false and `data.responseCode` is `"00"`.
>
> ### Decisions recorded (user-approved)
> 1. **`108` (and a timeout, or any unknown code) is UNKNOWN, never failed.** Mark pending and poll TSQ.
> 2. **`99` is the only definitive VFD failure condition.** On a confirmed `99`, CHiUBA may refund the customer's wallet through the existing ledger reversal path, exactly once. This is subject to confirming VFD's TSQ behaviour (what TSQ returns after a reversal; see the open questions).
> 3. **No automatic refund for `09`, `108`, a timeout, or an unknown status.**
> 4. **Fast and delayed VFD reversals must eventually be reconciled automatically.** Polling never gives up: after the 8-hour escalation flag it continues at a slower rate (hourly, then every 6 hours), including past 48 hours. Whenever TSQ gives definitive reversal evidence (`99`), the customer is refunded automatically, once. If VFD says it reversed but TSQ still shows `09` or success, that cannot be detected automatically; it goes to ops and the existing admin reversal path.
> 5. The Step 1–7 sequence below stands unchanged, plus the validation parsing rule above and mapping HTTP 404/`108` to "unknown".
>
> ### Outstanding for VFD (also in `VFD_BILLS_QUESTIONS_FOR_VFD.md`)
> - **What does TSQ return after an automatic or delayed VFD reversal** (fast, seconds/minutes, and after 48 h or an escalation)? Does a reversed `09` become `99`, or something else?
> - **A valid DEV test meter number** (and a test customer for a successful validation).
> - Why validation returns "SIGNATURE ERROR" (DEV) and why AEDC returns "Failed validation" HTTP 400.
> - When the DEV catalog (MTN/Airtel/9mobile airtime and data, data plans) will be updated.
> - The open items from before: data-plan `paymentItem`/`amount` (Q2), forcing `09` in DEV (Q5), duplicate reference in writing (Q8), `108` after a timeout (Q9), token field in `/pay` (Q11).

**Status:** PROPOSAL, approved but PARKED (see the banner above). No Bills payment code has been written or changed. Drafted 2026-10-08 from `VFD_BILLS_API_REFERENCE.md`, `VFD_BILLS_ANSWERS.md`, `VFD_BILLS_DEV_CATALOG_EVIDENCE.md`, `VFD_BILLS_PENDING_STATE_IMPACT_ANALYSIS.md`, and a read of `utilities.ts`, `transactionAttempts.ts`, `VFDPaymentProvider.ts`, `vfdHttpClient.ts` and the app's bills screens.
**Evidence tags:** DOCUMENTED (API reference) · VERBAL (said by VFD on a call) · UNCONFIRMED.
**Rule:** `VFD_MOCK_MODE` stays `true` in the app until a separate, explicit go. Live calls in this plan run only from isolated `backend/scripts/verify_vfd_bills_*.ts` scripts, the same method used for Transfers.

## Interpretation of the open VFD points (as instructed)
- **Duplicate references:** VFD tracks reference IDs (VERBAL). Our own idempotency stays mandatory. Provider-side rejection is not relied on.
- **`99`:** VFD handles/reverses failed transactions on its side; if unresolved after 4–8 h, CHiUBA escalates to VFD (VERBAL). CHiUBA never reverses or manufactures a provider transaction.
- **Electricity token:** VFD/biller supplies it. CHiUBA displays/delivers what the API returns and shows an honest status flow.
- **`09`:** no known way to force it in DEV. It will not be faked as a VFD test; it stays a production validation item.
- **Five open questions** (Q2 plan values, Q5 forcing `09`, Q8 duplicate in writing, Q9 `108` after timeout, Q11 token field in `/pay`) stay in the questions doc as open items and do not block work.

## One decision I need from you (money, not provider)
There are two different "reversals":
1. **VFD's money** (the bill-payment sub-account). VFD handles that. We do nothing.
2. **The customer's wallet debit** (our ledger). We debit the customer before calling VFD. If VFD says a definitive `99`, the customer got nothing, so the debit must go back to them.

Today's code already refunds the customer on provider failure. My plan keeps that **only for a definitive `99`** (or a validation-type rejection), never for `09`, `108` or a timeout. **Do you approve: a definitive `99` refunds the customer's wallet from our ledger immediately, using the existing reversal path?** The alternative (keep the customer debited until VFD's reversal is confirmed) leaves a customer without money for up to 8 hours and we have no event to detect VFD's reversal other than TSQ.

## What exists today (verified in code)
| Area | State |
|---|---|
| Provider adapter | `buyAirtime/buyData/payBill/checkStatus` in `VFDPaymentProvider.ts` are mock-only and throw in live mode. Their signatures carry no `billerId`/`division`/`productId`/`paymentItem`. |
| `executeUtilityPayment` | Treats any `success:false` or throw as failure and **refunds immediately**. No pending state. |
| Retry | `callProviderWithAttempts` retries a thrown error once (default 2 attempts). For `/pay`, a retry after a timeout could double-vend if VFD does not de-duplicate. |
| Routes | `POST /utilities/bill` takes `billType` + `customerId` + `amount`; the bill, TV, betting and electricity screens use hardcoded lists. No catalog, validate or status routes. |
| Response | A bill success always returns HTTP 201 with no token field. |
| HTTP client | `vfdHttpClient.ts` has token auth and Wallets helpers; no Bills helpers. |
| Recovery | `strandedTransactionRecovery.ts` handles "debit succeeded, provider failed, reversal also failed". It does not know about pending. |

## Proposed sequence
Each step is a separate commit, and each gets your approval before the next. Steps 1–2 touch no frozen code.

### Step 0 — Read-only DEV probes (no code in the app)
Scripts only: list billers/items, validate a customer, call `/transactionStatus` with an unknown id. No payment. Records exact response shapes and codes.

### Step 1 — Bills HTTP client + catalog/discovery (additive)
- New Bills functions in `vfdHttpClient.ts` (`AccessToken` header, `/vtech-bills/api/v2/billspaymentstore` base): categories, billers, items, validate, pay, status.
- New route `GET /utilities/billers` and `GET /utilities/billers/:id/items`, served from a short-lived in-memory cache (VFD says items are dynamic; do not persist or hardcode). In mock mode the routes return a clearly labelled mock catalog.
- Key everything on biller `id`, `division`, `product` and item `paymentCode`. Never on category text.

### Step 2 — Biller/item selection and customer validation (additive)
- `POST /utilities/validate-customer` → returns name, address, `minimumVend`, `canVend`. A failed validation is shown to the user.
- App: bills screens read billers/items from the new routes instead of hardcoded lists. Only the data-plan screen waits for a real plan shape (see "cannot verify").

### Step 3 — Payment initiation and idempotency (touches the frozen Transaction Engine — needs your approval)
- Extend `payBill` (optional new params, mock unchanged) to carry `billerId`, `division`, `productId`, `paymentItem`, `customerId`, `amount`, `reference`.
- Our reference format: a VFD-safe prefix (`AIR-/DAT-/BIL-` today; confirm VFD's rule from the first live call).
- Live `/pay` uses **one attempt** (`maxAttempts = 1`). A timeout is never retried blindly; it becomes "unknown" and goes to TSQ (Step 4).
- Our idempotency (existing `insertIdempotentTransaction` + `describeIdempotentReplay`) stays in front of every call. Provider reference de-duplication is treated as a bonus, not a guarantee.

### Step 4 — Status handling and TSQ polling (frozen code + new job — needs approval)
Outcome mapping (as in the earlier impact analysis, updated with the answers):

| Provider answer | CHiUBA action |
|---|---|
| `00` | success; record `payment_references`; token (if any) stored and shown |
| `09` | **no refund**, transaction stays `pending`, HTTP 202 "processing" |
| `99` (definitive) | refund the customer's wallet through the existing reversal path (once, guarded by the `UNIQUE` reversal claim) |
| `108` / timeout / unknown code | **unknown, not failed**: no refund, mark pending, poll TSQ |
| validation-type error before any debit | rejected before debit (no money moves) |

New job `utility_pending_resolution` (every ~2 min, additive): for pending utility transactions, call `/transactionStatus?transactionId=<our reference>`:
- `00` → finish success (idempotent), `99` → refund once, `09` → keep waiting, `108`/error → keep waiting.
- Past 30 min: flag manual review (existing `utility_manual_review_required` event, no new canonical event).
- Past 8 h (VFD's stated window) still unresolved: flag "escalate to VFD" for ops with the reference. CHiUBA never reverses on its own after that; it only raises a flag.

### Step 5 — Electricity token handling
- Show the token when `/pay` or TSQ returns one; store it on the transaction (owner-only read) and surface it in the receipt/history.
- If paid but no token yet: status "Payment received, token pending — we'll show it here", resolved by the TSQ job. AEDC first-time payments return KCT1/KCT2 plus the energy token (DOCUMENTED): display all returned tokens.
- Do not log the token in plain text; it is a credit for money.

### Step 6 — Reconciliation and failure recovery
- Confirm `checkTransactionStates` and `strandedTransactionRecovery` behave correctly with real pending rows (no false criticals; the stranded job must not touch a pending/unknown row).
- Add nothing to the reconciliation checks unless testing shows a gap.
- Treasury: record the liquidity event only on confirmed success; watch the bill-payment sub-account balance (funding is required before go-live, VERBAL).

### Step 7 — App states
- "Processing" result state (yellow, not success) for 202; failed state for `99`; success with token. Reuse the `describePurchaseOutcome` pattern from Airtime/Data so a held or pending bill never opens "Payment Successful".
- History badge "Processing"; detail screen shows the token.

## DEV testing: what can and cannot be verified

**Can be verified in DEV now (genuinely against VFD DEV):**
1. Catalog and item listing shapes, and dynamic handling (items change; zero-item billers handled).
2. Customer validation: success shape and the failure response for a wrong ID (needs test meter numbers; the sample on the call is an example, not a number to assume works).
3. A real `/pay` success on the billers that have DEV items (GLO airtime `glong`, GLO data, MTN internet `mtnng`, DSTV/Showmax, DISCO items such as Enugu `ENUGU_PREPAID`). DEV returns success by design.
4. `/transactionStatus` for a payment we just made (success path) and the `108` "No Transaction!" response for an unknown id.
5. A failed outcome from a deliberately wrong parameter (12–13 digit phone). We record which code and shape it really returns before relying on it; it may be a validation error rather than `99`.
6. Our own logic end to end with the mock/simulated provider: the pending/unknown/failed state machine, refund-once, no refund on `09`/`108`, replay of the same idempotency key while pending, concurrent resolution, stranded-recovery and reconciliation interaction. **These are tests of CHiUBA's logic with a simulated provider answer. They are labelled "simulated" and are not counted as VFD verification.**
7. Whether DEV debits our bill-payment account on pay, and what balance/transaction view appears on the BaaS portal (observed, then recorded).

**Cannot be verified in DEV (stay open, marked in the real-device/production checklist):**
1. A genuine VFD `09` (no known way to trigger it).
2. VFD's own 4–8 hour auto-reversal of pending/failed payments.
3. A genuine `99` reversal money flow into our sub-account.
4. Duplicate-reference behaviour (verbal only).
5. Data plans/prices: the DEV catalog has no MTN/Airtel data items; the real `paymentItem`/`amount` shape for a plan is unconfirmed. The data screen keeps its fixed list until production shows the real items.
6. MTN/Airtel/9mobile airtime, JAMB, WAEC, most betting billers (zero DEV items), Startimes, Smile, PHED, Spectranet, GOtv availability.
7. A real electricity token delivered to a real meter, and the token field name in `/pay` (Q11).
8. Whether `108` after a timeout can still mean the payment went through (Q9).
9. Real timeout behaviour (we can simulate our own timeout, not VFD's).
10. Production funding mechanics and real commission figures.
11. Anything on a physical phone.

## Risks to approve knowingly
- Steps 3–4 edit `executeUtilityPayment` and the retry setting, which are frozen Transaction Engine code. Each needs your explicit approval (CLAUDE.md §17).
- Until the five open questions are answered, a payment that ends as `108` or a timeout will sit pending for manual review rather than auto-resolve if TSQ also answers `108`. That is the safe direction (no wrongful refund, no double delivery).
- The existing known bug (BillsScreen sends `billType: "others"`, rejected by the backend) is fixed in Step 2 when that screen moves to the real catalog.

## Suggested order and checkpoints
Step 0 → Step 1 → Step 2 (stop, review) → Step 3 + 4 together with simulated tests (stop, review, needs approval) → Step 5 → Step 6 → Step 7 → device checklist. I will not start any step without your go for that step.
