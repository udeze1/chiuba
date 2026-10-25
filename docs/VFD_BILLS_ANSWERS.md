# VFD answers — Bills Payment (from the Teams session)

**Source:** the user's notes from a Microsoft Teams session with a VFD representative (2026-10-08), plus a clarification from a follow-up VFD call the same day. Everything marked **VERBAL** below is what a VFD representative said on a call, relayed through the user's notes. It is **not** VFD documentation and not a formal guarantee. Everything marked **DOCUMENTED** is stated in `docs/VFD_BILLS_API_REFERENCE.md`.
**Questions:** `docs/VFD_BILLS_QUESTIONS_FOR_VFD.md` (the original 18, kept unchanged).
**Status:** recorded only. No code was changed. The bills hold (`VFD_MOCK_MODE`, `VFDPaymentProvider.ts`) stays until the user says go.

**Step 0 follow-up (2026-10-08):** read-only DEV probes are complete and are recorded in `docs/VFD_BILLS_IMPLEMENTATION_PLAN.md` (docs commit `743e871`). Implementation is **parked pending VFD's updated DEV environment**. The answers below are unchanged and remain verbal unless marked DOCUMENTED. What Step 0 added: the DEV catalog is still incomplete; customer validation could not be verified (DEV returned "SIGNATURE ERROR" / "Failed validation"); `108` arrives as HTTP 404 with "No Transaction!" and must be treated as unknown, not failed. Q12's sample validation response above is VERBAL only: **it was not reproduced in DEV**.

Legend: **VERBAL** = said on a call · **DOCUMENTED** = in the API reference · **UNCONFIRMED** = nobody has said it either way.

## Answers, matched to the original questions

| Q | Question | VFD's answer | Source | Gap / confirm |
|---|---|---|---|---|
| 1 | Empty DEV catalogs (MTN/Airtel/9mobile airtime+data, JAMB, WAEC, betting) | The DEV catalog is limited and being updated, which is why we saw incomplete airtime/data items. Full airtime and data offerings are available in production. DEV bills are "slightly unstable". | VERBAL | No DEV fix date. MTN/Airtel airtime and data cannot be tested in DEV for now. |
| 2 | How to list/buy data plans | The production flow is dynamic: **Category → Biller → Biller Item → Customer Number → Amount**. The **Biller Item is the specific data bundle/plan** the customer buys. | VERBAL (the reference doc only says plans "presumably" come from `/billerItems`) | Exact `paymentItem`/`amount` values for a plan still need to be seen in a real production-shaped response. Build the data screen from the returned items, not a fixed list. |
| 3 | Missing billers | Production offering includes **Startimes and Smile**, plus PHED, Spectranet, GOtv, DStv and betting. The full production catalog is available. **There is no water biller.** | VERBAL | DEV only has a limited list of these. |
| 4 | Inconsistent category text; is `id` the stable key? | Spelling does not matter. Build logic dynamically so whatever is returned is what the system uses; rely on the ID/parameter returned. | VERBAL | Key on `id`, never on category text. |
| 5 | Trigger pending (`09`) / failed (`99`) in DEV | DEV is designed to return success only. To force a failure, send an incorrect parameter (e.g. a 12- or 13-digit phone number). VFD did not restrict test data, so correct-length customer IDs are accepted. **No method was given for deliberately triggering `09` in DEV.** | VERBAL | **`09` in DEV: UNCONFIRMED / DEV limitation.** A bad parameter may return a validation error instead of `99`; record the exact code before relying on it. |
| 6 | Other status codes | `00` successful, `09` pending, `99` failed, `108` request did not reach VFD. | DOCUMENTED for `00/09/99/108` (the code table and not-found sample); VERBAL for the meaning of `108` | No other codes given. |
| 7 | How long can `09` last | VFD says pending transactions are automatically handled/reversed within **4–8 hours**. If the amount has not been reversed after that window, contact VFD for escalation. | VERBAL | Not in the reference doc. The doc's code table says `09` = **"No Reversal"** (do not reverse yourself) and `99` = **"Reversal"**. See the note below. |
| 8 | Same `reference` twice | VFD's system automatically tracks the reference ID, and duplicate-reference issues should not normally occur. | VERBAL only | **Not a documented guarantee.** Does not say whether a duplicate returns the original result. Keep our own idempotency regardless. |
| 9 | `/pay` timeout | A timeout surfaces as `108`. | VERBAL | Whether `108` after a timeout means "never reached VFD" or "unknown" needs written confirmation. Treat as unknown and check TSQ. |
| 10 | Webhook for bills? | **No webhook.** Use the transaction status (TSQ) endpoint, which can be queried after initiation, even long after. Transactions are also traceable on the BaaS portal. | VERBAL; DOCUMENTED that `/transactionStatus` is the way to resolve pending (the doc describes no bills webhook) | Pending bills need a scheduled poller. |
| 11 | Electricity token location | TSQ checks the status/update of a utility transaction. For electricity, if the customer does not get the token from the initial payment response, TSQ retrieves it and CHiUBA can deliver it to the customer. | VERBAL; DOCUMENTED that the status response has `data.token` and that AEDC first-time payments return KCT1 and KCT2 | Exact token field in the `/pay` response is still unconfirmed. Check in DEV. |
| 12 | Customer validation response | Returns `customerName`, `meterNumber`, `accountNumber`, `address`, `customerType`, `canVend`, `minimumVend`, `tariffDescription`. A wrong ID returns a failed validation. | VERBAL (sample shown on the call) | See sample below. The reference doc's sample showed `data: {}`. |
| 13 | Which wallet `/pay` debits | One corporate account with sub-accounts: bill payment, disbursement and billing. Balances and transactions are visible per account. | VERBAL | Bill payments debit the **bill-payment sub-account**. |
| 14 | Fees | The convenience fee is CHiUBA's commission. Billers charge fixed amounts, not percentages. The customer pays nothing extra and CHiUBA pays nothing extra. VFD deducts the amount less the commission, e.g. ₦1,000 at 1% costs ₦990 and leaves ₦10; a ₦15 fee costs ₦985. | VERBAL | Does not say who sets the customer price. Confirm what our wallet should debit. |
| 15 | Commission on airtime/data | Same model as Q14: commission stays in the bill-payment account, no separate settlement. | VERBAL | Per-biller rates not given. |
| 16 | Minimum/maximum per biller | No catalog for it. Electricity billers publish their own minimum; below it the purchase fails. Baseline is about ₦500 (her recollection). `minimumVend` appears in validation. | VERBAL; DOCUMENTED that IBEDC Band A has a ₦5,000 minimum | Not a firm rule. Use `minimumVend` from validation. |
| 17 | DEV → PROD, compliance | Base URLs for DEV and live are in the documentation. Tell VFD when ready; they approve. Access is for life, no subscription. Tell them which services you use. Fund the settlement account before go-live. | VERBAL | — |
| 18 | Rate limits | None. Only the tier limits, which are not specific to bills. | VERBAL | — |

## Pending (`09`) and reversal: two sources, read together

- **DOCUMENTED:** `09` pending = "No Reversal"; `99` failed = "Reversal"; resolve pending by polling `/transactionStatus`.
- **VERBAL:** pending transactions are automatically handled/reversed by VFD within 4–8 hours; if not reversed after that, escalate to VFD.
- These do not contradict each other, but neither says what happens to a `99` that VFD does not reverse for us, and the verbal answer groups `09` and `99` together. Ask VFD in writing which side performs the reversal for `99`, and whether a `09` that VFD later reverses shows up as `99` in TSQ.
- Practical consequence (design, not yet built): a `09` must not be reversed by CHiUBA right away. The stuck-transaction recovery job should check TSQ first and wait out VFD's window.

## Customer validation sample (electricity), VERBAL

```json
{
  "status": "00",
  "message": "Customer details retrieved successfully.",
  "data": {
    "error": false, "status": "success",
    "message": "Successfully fetched customer account details.",
    "responseCode": "00",
    "responseData": { "customer": {
      "firstName": "JIMMY", "lastName": "OLA SHOP OLA SHOP",
      "customerName": "JIMMY OLA SHOP OLA SHOP",
      "meterNumber": "0201001949373", "accountNumber": "0102777145",
      "customerType": "NMD", "canVend": true,
      "address": "1 AMOJOBI STREET OFF EST RD IKORODU LAGOS",
      "minimumVend": "3.37",
      "tariffDescription": "D-Non MD 11-OdogunyanINJ-T1-Industrial" } }
  }
}
```

## What this changes for testing

1. **Can be built/tested in DEV:** customer validation (Q12), status polling via TSQ (Q10/Q11), the `00`/`09`/`99`/`108` handling (Q6), keying on biller `id` (Q4).
2. **Failure test:** send a wrong-length number to get a non-success reply. Record the exact code it returns before relying on it as `99`.
3. **Pending test:** `09` cannot be triggered in DEV (UNCONFIRMED / DEV limitation). Pending handling can only be tested with the mock provider or a simulated `09` until VFD offers a way.
4. **Data screen:** build it from the returned Biller Items. This is also the path to close the data-price trust gap in `docs/AIRTIME_DATA_AUDIT.md`, but only once a real catalog is reachable (production).
5. **No webhook:** pending bills need a scheduled poller using TSQ. The stuck-transaction recovery job should check TSQ before reversing, and respect VFD's 4–8 hour window.
6. **Before go-live:** the bill-payment sub-account must be funded, and treasury should watch its balance.

## Still to ask VFD (ideally in writing)
- A way to force `09` in DEV (Q5).
- Duplicate-reference behaviour: does a repeat return the original result? (Q8)
- Who reverses a `99`, and how a VFD-reversed `09` shows in TSQ (Q7).
- Token field name in the `/pay` response (Q11).
- Whether `108` after a timeout can still mean the payment went through (Q9).
