# Questions for VFD — Bills Payment (DEV sandbox)

**Update 2026-10-08:** answered verbally on a VFD call. See `docs/VFD_BILLS_ANSWERS.md`. **Still open, not blocking implementation:** Q2 (exact plan `paymentItem`/`amount`), Q5 (a way to force `09` in DEV), Q8 (duplicate reference, in writing), Q9 (whether `108` after a timeout can mean the payment went through), Q11 (token field name in the `/pay` response). They are production-validation items.

**New open questions after Step 0 (2026-10-08, DEV probes; implementation parked pending VFD's updated DEV environment):**
- **N1. TSQ after a reversal:** what does `/transactionStatus` return after VFD automatically reverses a pending/failed payment, both quickly (seconds or minutes) and later (after 48 h, or after an escalation)? Is it `99`, or another code? CHiUBA refunds its customer only on a definitive `99`.
- **N2. Valid DEV test meter:** please provide a valid DEV meter number (and biller/payment item) that returns a successful `/customervalidate`.
- **N3. Validation errors in DEV:** `/customervalidate` returned `responseCode 96` "Customer Enquiry Error: SIGNATURE ERROR" for Enugu, and HTTP 400 `99` "Failed validation" for AEDC. Is that expected DEV instability, and when will it be fixed?
- **N4. DEV catalog update:** when will the DEV catalog include MTN/Airtel/9mobile airtime and data items and a data-plan list? (Still 47 billers, same empties, as of 2026-10-08.)

**Status:** DRAFT, not yet sent. Every question below comes from something we actually observed in DEV on 2026-10-03 (evidence: `docs/VFD_BILLS_DEV_CATALOG_EVIDENCE.md`) or from a gap in `docs/VFD_BILLS_API_REFERENCE.md`. Ready to paste into email or support chat.

---

**Subject:** CHiUBA — Bills Payment API (DEV): catalog gaps, test scenarios and a few integration questions

Hello VFD team,

CHiUBA has Bills Payment access working on our DEV credentials (`/billercategory`, `/billerlist` and `/billerItems` all return `00`). Before we integrate `/pay`, we need answers to the points below. They are grouped by what blocks us most.

**A. Catalog gaps in DEV**
1. `/billerItems` returns **zero items** for MTN, 9MOBILE and AIRTEL airtime (`MTN_NIGERIA`, `9mobile`, `AIRTEL_VBANK`), MTN and AIRTEL data (`MTN_NIGERIA_DATA`, `AIRTEL_VBANK_DATA`), JAMB, WAEC, and most betting billers. Only GLO airtime/data and MTN internet return items. Are these billers not provisioned for our DEV account? Can they be enabled, or is this expected DEV behavior?
2. **Data bundles:** the only data item we can see (`GLO_VBANK_DATA`) has `amount: "0"` and `isAmountFixed: "false"`, with no plan list. How do we list and purchase specific data plans (e.g. "1GB / 30 days")? What goes in `paymentItem` and `amount`?
3. Billers we would like to offer but don't see: **GOtv, Startimes, PHED (Port Harcourt), Spectranet, Smile**. Are they available in PROD? Is there a water-utility biller? (We found none and have removed it from our app.)
4. Category text is inconsistent (`Airtime` vs `AIRTIME`, `BETTING…` vs `BETTTING…`, and JAMB/WAEC have no category). Is the `id` the stable key we should rely on?

**B. Testing failure and pending outcomes (our biggest blocker)**
5. How can we deliberately trigger a **pending (`09`)** and a **failed (`99`)** outcome in DEV? Are there special test customer IDs, amounts or billers?
6. What other `status` codes can `/pay` and `/transactionStatus` return beyond `00`, `09`, `99` and `108`? Which mean "retry later" vs "definitely not processed"?
7. How long can a payment stay `09` before it resolves? Is there a maximum?

**C. Retries, duplicates and timeouts**
8. If we call `/pay` twice with the **same `reference`** (for example after a network timeout), does VFD reject the duplicate, return the original result, or risk processing it twice?
9. If `/pay` times out on our side, is `/transactionStatus?transactionId=<our reference>` guaranteed to reflect the real state? When does it return `108 No Transaction!`: only if the request never reached VFD?

**D. Confirmation and delivery**
10. Does VFD send a **webhook/callback** for bill payments (especially pending → success/failed), or is polling `/transactionStatus` the only way?
11. For electricity, where is the **token** returned: in the `/pay` response, in `/transactionStatus` (`data.token`), or both? What do the first-time-payment KCT tokens (AEDC) look like in the response?
12. `/customervalidate` returns `"data": {}` in your sample. Does it return the **customer name/address** anywhere, so we can show the user who they are paying? Does it work in DEV?

**E. Money, fees and settlement**
13. Which wallet does `/pay` debit: our pool wallet tied to our credentials? How is it funded in DEV?
14. Fees: electricity items show `itemFee: 100` and some billers show `convenienceFee: 30.00`. Are these **added on top of** `amount`, deducted from it, or charged to us separately? Who is expected to pass them to the end customer?
15. Is there commission or discount on airtime/data that we should expect, and how is it settled?
16. Minimum/maximum amounts per biller (we know IBEDC Band A has a ₦5,000 minimum). Is this exposed in the catalog?

**F. Go-live**
17. What changes between DEV and PROD for Bills (credentials, base URL, subscription)? Any compliance or volume requirements?
18. Rate limits on the Bills endpoints?

Thank you. Short answers to A1–A2 and B5 would unblock us fastest.

CHiUBA team
