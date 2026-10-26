# Bills and statements: focused check (Day 1)

Run 2026-10-26. Isolated: mock provider only, no live-database writes, no real provider calls, no migrations,
`VFD_MOCK_MODE` unchanged. Tests: `backend/tests/utilities/bills-journey.test.ts` (43) and `statements.test.ts` (39), over the
real routes, the real outward-payment resolution, the real reconciliation checks and the real statement code.

## Bills: what is proven

For electricity, cable TV, internet and betting, with the ledger, balance, status and reconciliation checked together:

| Outcome | Result |
|---|---|
| Paid | 201, status success, exactly one debit, balance down by the amount, one provider call, one confirmation |
| Definite decline / provider not configured | refunded once: status reversed, a separate reversal transaction with its own credit entry, balance restored, ledger nets to zero |
| Timeout, "pending", 502, dropped connection, or a contradictory answer | 202 processing, status pending, **debit stands, no refund, no retry, no confirmation**, one provider call |
| Repeat with the same key | after an ambiguous result: "pending", no second debit or call; after success or refund: no second debit or call; five simultaneous taps: one payment |
| Rejections (bad type, under ₦100, non-number, no funds, no wallet, rule block, manual-review hold) | before any money moves |
| Refund itself fails after a decline | status failed, flagged for manual review, account id kept so recovery can find it |
| Delayed outcome | poller / webhook: paid -> success once (never resent); failed -> refunded once even with simultaneous runs; no answer or failing status check -> nothing changes; after 30 minutes escalated once, never auto-refunded; a late "paid" after a refund cannot flip it back |
| Reconciliation | paid and refunded bills reconcile cleanly; an old pending bill is flagged `stuck_pending` and the customer told once; a bill with no ledger entry, a wrong amount or a double debit is caught |

## Bills: confirmed defects

1. **A bill whose debit fails is left `pending` for ever** (also airtime and data: one shared function,
   `executeUtilityPayment`). Nothing moved, but the transaction row is never closed, so it shows as Pending in history and
   is flagged `stuck_pending` (and the customer notified) after 30 minutes. *Not fixed: it is the frozen payment path.*
   Proposed fix: if the debit throws, check the ledger for that transaction; if there is no entry, mark it `failed`
   before rethrowing; if an entry exists, continue as debited. Test pinned as KNOWN GAP.
2. **Repeating a request whose payment was refunded answers `success: true`, "already processed"** (status field says
   `reversed`). `describeIdempotentReplay` (14 call sites). *Not fixed.* Proposed: `success: false` for `reversed`.
   Test pinned as KNOWN GAP.

Observation (policy, not changed): bills carry no CHiUBA fee; airtime and data do not either. Only contributions and
withdrawals are charged.

## Statements: what is proven

* History reconciles to the ledger: every line's balance follows from the one before; the newest balance equals the
  wallet; money in minus money out equals closing minus opening; every ledger entry appears once; other users' entries never.
* Month boundaries (first instant in, last millisecond in, neighbours out), category and status filters, an empty month,
  an out-of-range month, no wallet.
* 2,500 entries in one month under a 1,000-row cap: all returned once, newest first, totals right.
* Downloads: request -> generate -> encrypt -> fetch. The CSV equals the history line for line (debit and credit totals,
  statuses, running balances, last balance = wallet). Stored bytes are encrypted; a tampered file is refused (500).
  PDF is valid and multi-page. Empty period gives valid files. Failed generation is recorded with a reason, offers no
  download, and the customer can ask again. Unreadable file: 500 with a message. Expired: 410, cleanup removes the file
  and keeps the request row. Other users get 404. In-flight duplicate returns the same request. Bad requests: 400.

## Statements: confirmed defects, FIXED (read-side only, no money touched)

1. **A refunded bill or withdrawal's debit read "Successful"** (only airtime and data had been handled). Now Reversed.
2. **An unresolved payment was listed twice and as Successful**: the ledger debit read "Successful" and the attempt row
   listed the same payment again as "Pending". Now one line, "Pending", found by the Pending filter and not the
   Successful one; when the provider answers it becomes Successful or Reversed. The same applies to a refund that failed
   and is held for review. This was a side effect of the new "debit stands while the outcome is unknown" rule.
3. **A request stuck in `processing` blocked the customer for ever** (no recovery if the server stopped mid-generation).
   Now a request still processing 30 minutes after it was requested is picked up again; generation is safe to repeat.
4. **CSV formula injection**: a description or reference beginning with `=`, `+`, `-` or `@` (text can come from other
   users, e.g. a transfer note) ran as a formula in Excel. Now prefixed with an apostrophe.
5. **PDF dates used the server's time zone.** Now explicitly Nigerian time.

Files: `statementData.ts`, `statementGenerator.ts`.

## Statements: gaps NOT fixed (need your decision)

1. **No opening or closing balance.** Lines carry a running balance and the PDF can show "Current Balance" as of
   generation, which for a past period is not the period's closing balance. Both figures are derivable from the ledger.
   Proposed: add `openingBalance` / `closingBalance` to the summary, the PDF and the CSV. Changes the app screen and files.
2. **Months are cut at UTC midnight, not Nigerian midnight.** A payment at 00:30 WAT on the 1st is listed in the
   previous month. Proposed: cut at Africa/Lagos midnight (also for download date ranges). It moves some boundary
   transactions between statements, so it is your call. Test pinned as KNOWN GAP.
3. **The history endpoint returns the whole month in one response** (no client pagination). Correct and complete, but a
   very active trader's month is a large payload. Optional improvement.
4. **Fee column is always 0.00**: fees are separate ledger lines (category "charges_fees"), which is accurate, but the
   per-line Fee column reads from a field nothing fills.

## Not covered

* Real push, SMS or e-mail delivery; the app screens (backend only).
* PDF text content (the file is checked structurally; the figures come from the same data as the CSV).
* The live statement journey test (`tests/utilities/airtime-data-journey.test.ts`) needs a real project and was not run.

## Update 2026-10-26 (approved corrections)

### Bills
* **A failed debit is now decided by the ledger** (`executeUtilityPayment`, shared by bills, airtime, data, scheduled airtime): no debit entry for the transaction -> status `failed` (reason `debit_failed_nothing_moved`), nothing sent or refunded; an entry exists -> the payment carries on exactly as if the call had succeeded; ledger unreadable -> left pending and flagged `debit_state_unknown` for manual review. No automatic retry and no automatic refund was introduced.
* **Replay of a refunded request** answers `success: false`, `status: "reversed"`, `requiresRetry: true` (a new request is invited). Audit of all 14 call sites (groups 2, utilities 6, wallet 6): all use the one helper (a test fails if any route builds its own "already processed" answer; the only other `idempotentReplay: true` is paid-early-access, which moves no money). The admin Suspense routes have their own replay answers and already check the ledger. The app already treats `reversed` as a failure.
* **Same ledger-inspection gap, NOT changed (outside the shared helper):** `wallet.ts` marks a withdrawal `failed` when its debit call throws (line ~1160) and a transfer `failed` when the transfer call throws (~line 880), without looking at the ledger. If the database committed and the answer was lost, the transaction would read `failed` while the money moved. Proposed: the same ledger check. Needs your approval (frozen payment path).

### Statements
* Opening and closing balance come from the ledger for the selected period (`summary.openingBalance`, `closingBalance`, `balancesReconcile`). The current balance is returned apart as `currentBalance { amount, asOf }`, shown on the app screen as "Balance now ... (as of hh:mm WAT)" and in the PDF as "Current Balance (as of ...)" when requested. The CSV is bracketed by a Closing balance row (top) and an Opening balance row (bottom).
* Months and download date ranges are Nigerian calendar days (WAT, UTC+1). Tested at 23:59:59.999 and 00:00:00 WAT on month edges, 00:30 WAT on the 1st, and the December / January turn.
* **Fee Charged** (renamed from Fee): the fee charged on that payment, read from the fee lines in the ledger; the fee is also its own line, so it is already inside the Debit total and is not added twice. A pending withdrawal shows no fee until it settles.
* Correction to the earlier note: the app already loads history one month at a time (it appends earlier months as the customer scrolls); the endpoint itself returns a whole month. Payload risk: about 390 bytes per line, so 2,500 lines is about 1 MB and 10,000 lines about 3.7 MB. A guard test keeps 2,500 lines under 2 MB. No performance problem was shown at any realistic size, so server-side pagination is deferred.
* One boundary caveat: a payment near a month end whose fee line falls in the next month shows Fee Charged 0 in its own month (the fee still appears as its own line in the month it was charged).
