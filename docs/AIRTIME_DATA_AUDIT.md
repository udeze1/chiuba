# Airtime & Data — product audit (2026-10-07)

Scope: Airtime + Data screens → recipient/contacts → payment → result → transaction record → history → detail/receipt → statement. Transfer was not audited or changed. `VFD_MOCK_MODE` untouched; no provider API invented.

**CODE-COMPLETE ≠ PRODUCTION-VERIFIED.** Everything below is verified by automated tests against the dev database with the *mock* provider. Nothing is verified on a physical phone (see `docs/CHiUBA_REAL_DEVICE_TESTING.md` §7B, all NOT TESTED).

## What is genuinely implemented (before this pass)
- The money path: idempotent purchase, wallet debit through the ledger, provider call with attempts, automatic reversal on provider failure, double-failure recovery, rules/limits/manual-review hold, device-signed requests.
- History/statement from the ledger + transactions (not mock data); statement download is async, encrypted, owner-scoped, 48h expiry.
- Recent numbers from real purchase history; real wallet balance on both screens.

## Findings

| # | Pri | Finding | Was | Now |
|---|---|---|---|---|
| 1 | P1 | **False success.** A purchase held for review (HTTP 202), a replay of a still-pending purchase (202), a replay of a failed one (200 `success:false`) or of a reversed one (200) all opened "Payment Successful!". | Success screen for any 2xx | `describePurchaseOutcome`: success only for a real success; held/pending → yellow banner "check History"; failed/reversed → in-sheet message + fresh key |
| 2 | P1 | **Failure invisible.** On any payment error the payment sheet stayed open and the error banner rendered on the screen *underneath* it. | Customer saw nothing happen | Error shown inside the sheet; button becomes "Try Again · Pay ₦…" |
| 3 | P1 | **Statement silently truncated** at 500 ledger rows / 200 pending rows, while exports allow 2-year ranges. | Busy accounts got an incomplete statement with no warning | Every page is read (1,000/page, stable order); a failed page fails loudly; id lookups chunked |
| 4 | P1 | **Cashback is fake.** "6% Cashback", "+₦300", "Use Cashback ₦456 available", "Cashback Earned" were hardcoded constants. No engine, no ledger entry, no history. | Customers told they would earn money they never get | Removed everywhere (banner deleted, sheet section, cards, success screen, receipt, constants, route params) |
| 5 | P2 | Server accepted **any string as a phone number**; client allowed 11 chars of anything. | Typos/garbage reached the provider | Both sides normalise (+234/234/spaces/dashes → `080…`) and reject non-mobile numbers; invalid number blocks the sheet with a red message |
| 6 | P2 | A reversed purchase's original **debit read "Successful"** in history/statement beside a "Reversed" credit. | Misleading | Both lines read Reversed (airtime/data only) |
| 7 | P2 | Pending/failed airtime/data rows were described only as **"Transaction"**, with no recipient. | Unreadable | "Airtime ₦250 → 0803… (MTN)", "Data 2GB (7 Days) → …"; recipient shown |
| 8 | P2 | **Statement PDF had no status or reference**, and wrapped descriptions overlapped the next row. | A failed row looked like a normal one; untraceable | Status (when not successful) and reference under each description; row height computed; valid multi-page PDF |
| 9 | P2 | **Contacts affordance was a dead icon.** | No picker | `expo-contacts` system picker: Android permission flow (granted / denied / don't-ask-again → Settings / changed later), iOS picker with no permission, multi-number chooser, no-number message, manual entry always available. `WRITE_CONTACTS` blocked in `app.json` |
| 10 | P2 | Airtime and Data each had a **private copy** of the network/number card and balance row; Data also had no minimum-amount check or number validation. | Drift risk | One `RecipientCard` and one `WalletBalanceRow` used by both. (The Data balance row was already identical in code to Airtime's; I could not see the screenshots, so I could not compare against them.) |
| 11 | P2 | Success screen/receipt omitted the product and payment method. | — | Service and Payment method added |
| 12 | P0 | None found. Statement list, status poll and file download are all scoped to the requesting user (404 for anyone else) — tested. | | |

## Remaining (not fixed)
- **P2 — blocked on provider:** data bundle list and prices are a fixed list in the app, and `POST /utilities/data` trusts the `amount` the app sends for a given `planCode`. A modified client could buy any bundle at any price ≥ ₦100. Needs the real provider catalog (VFD bills are on hold); a server-side price table now would only freeze mock prices.
- **P3 — scheduled airtime** (`/utilities/airtime/schedule`) does not use the new phone validation; it shares the same record path.
- **P3 — receipt from the success screen** is built from the app's own values + local clock; the History detail screen is the record built from the transaction. Opening the success-screen receipt from the server record would need a "get transaction by id" route.
- **P3 — receipt HTML** (`TransactionDetailsScreen`) interpolates values unescaped into the PDF HTML; the values are the customer's own data, so the risk is cosmetic.
- **P3 — CSV** does not neutralise a leading `=`/`+`; descriptions are system-written so not currently exploitable.
- **P3 — network and plan** appear inside the narration rather than as separate Detail rows.
- A debited purchase still in flight appears twice for a moment (debit line + pending row).
- Real provider delivery, real PDF opening/sharing on a phone, and the native contact picker/permission dialogs are unverified.

## Tests
`backend/tests/utilities/airtime-data-logic.test.ts` (39, pure) and `airtime-data-journey.test.ts` (12, real HTTP + dev database, mock provider) — see the completion report for exact results.
