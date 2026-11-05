# Provider-backed transactions (VFD): protection gap assessment and minimal design (2026-10-31)

Status: **assessment and design only. Nothing was implemented, no provider was called, `VFD_MOCK_MODE=true`.** Sources: `docs/VFD_API_REFERENCE.md` (copied from VFD's docs), `docs/VFD_BILLS_ANSWERS.md` (verbal answers from VFD, 2026-10-08), `backend/src/lib/outwardPayments.ts`, `transactionAttempts.ts`, `payments/PaymentProvider.ts`, `payments/VFDPaymentProvider.ts` (every real call is still a `TODO`; only auth is built, in `vfdHttpClient.ts`). Bills/VFD code remains on hold until VFD replies and the founder says go (docs/VFD_BILLS_*).

## 1. What VFD actually supports (and how sure we are)
| Capability | Transfers / wallets | Bills (airtime, data, utilities, betting) | Evidence |
|---|---|---|---|
| Status query by our reference | `GET /transactions?reference=` or `?sessionId=` (TSQ) | `/transactionStatus`, "can be queried after initiation, even long after" | DOCUMENTED (transfers); VERBAL (bills) |
| Status codes | table in API reference section 4: `00`/`26` success; `01,02,09,25,94,96,500` pending (TSQ required); failed codes with/without reversal; `97` timeout = failed with reversal | `00` success, `09` pending, `99` failed, `108` request did not reach VFD | DOCUMENTED (`00/09/99/108` and the transfer table); the meaning of `108` is VERBAL |
| Duplicate reference | transfer code `94` "Duplicate transaction" (pending, TSQ) and `98` "Transaction exists" (failed, no debit, TSQ) | "VFD tracks the reference automatically", NOT a documented guarantee; whether a repeat returns the original result is UNCONFIRMED | DOCUMENTED (codes); VERBAL (bills) |
| Asynchronous notification | transfer webhooks `payout.success` / `payout.failed`; inbound credit webhook; repush endpoint `POST /transactions/repush` | **none** (poll TSQ) | DOCUMENTED / VERBAL |
| Webhook authentication | static dashboard-configured header, no signature | n/a | DOCUMENTED |
| Reversal status query | `GET /transactions/reversal?reference=` (TRSQ) | who reverses a `99`, and how a VFD-reversed `09` appears in TSQ: UNCONFIRMED | DOCUMENTED / UNCONFIRMED |
| Pending duration | pending after 24 h: escalate to VFD | VFD says pending bills are handled/reversed within 4 to 8 hours (VERBAL) | DOCUMENTED / VERBAL |
| Forcing `09` in DEV | n/a | impossible in DEV (DEV returns success only) | VERBAL |

## 2. How the current code handles each concern (verified in code)
- **Debit first, provider second, one claim at a time** for withdrawal, airtime, data and bill (`outwardPayments.ts`): the customer is debited, then the provider is asked. The provider answer is classified `success` / `failed` / `unknown` (`classifyProviderResult`); anything not clearly paid or clearly declined is unknown.
- **Delayed responses and timeouts after the provider may have acted:** a thrown or ambiguous call is `ProviderOutcomeUnknownError`; the transaction stays pending with `providerOutcome: unknown` and the debit stands. **No refund and no resend** (`transactionAttempts.ts` retries only a `ProviderNotSentError`, i.e. proof that nothing left CHiUBA).
- **Resolution of unknown outcomes:** `runOutwardPaymentResolution` (scheduled) calls `verifyAndResolve` which asks `paymentProvider.checkStatus(providerReference or reference)` and acts only on a definite answer; "still unknown" is escalated to operations after 30 minutes (`provider_outcome_unverified`) and never auto-reversed. Completion and reversal are exactly-once through a lease claim, deterministic idempotency keys on the reversal and fee rows, and a ledger check before any money is posted.
- **Duplicate requests:** client idempotency keys on the routes (a replay returns the stored state; `describeIdempotentReplay`), plus the Stage 1 double-failure recovery job for the debit-succeeded, provider-failed, reversal-failed case.
- **Reconciliation:** the provider-settlement check calls `checkStatus` and treats a failure to ask as "unverified".
- **Late debit after Chiuba marked a transaction failed:** today nothing marks a *pending outward* transaction failed before its debit has been proven, so the exposure is narrow, but there is **no database-level guard**: `process_ledger_debit` does not read `transactions`, so a request delayed in flight could debit after an operator or job closed the transaction.

## 3. Gaps and what is blocked
| # | Gap | Can be closed now (without VFD)? | Blocker |
|---|---|---|---|
| G1 | Late debit after the transaction was closed (the withdrawal / airtime / data / bill debit is unguarded) | **Yes**: guard the FIRST debit (design in section 4) | none |
| G2 | The real `VFDPaymentProvider` methods are `TODO`; `checkStatus` returns a synthetic success in mock mode | No | live code is on hold (founder decision 2026-10-02 and 2026-10-04) |
| G3 | Our reference is sent to VFD, but whether a repeated reference returns the original result (bills) is unconfirmed | No | VFD written answer (Q8) |
| G4 | `108` after a timeout: "never reached VFD" vs "unknown" | Partly: treat as unknown (already the rule) | VFD written answer (Q9) |
| G5 | `09` cannot be provoked in DEV; pending handling for bills is untestable against the sandbox | No (use the mock provider / simulated `09`) | VFD DEV limitation (Q5) |
| G6 | Who reverses a `99`, and how a VFD-reversed `09` shows in TSQ: our reversal of a failed bill could double-return money if VFD also reverses | No | VFD written answer (Q7) |
| G7 | The real TSQ response shape and `transactionStatus` mapping for transfers (field names) is documented only as an API reference, never exercised through `VFDPaymentProvider` | No | sandbox access wired to the provider (on hold) |
| G8 | Real webhook field names for deposits/transfers; repush is documented but unused | No | sandbox access |
| G9 | Electricity token retrieval through TSQ when the pay response lacks it | No | sandbox + VFD answer (Q11) |

## 4. Smallest safe implementation design (not built)
1. **Guard the first debit (closes G1), additive, same pattern as the movement guards.** A new function `guarded_process_ledger_debit_first(...)` with the same arguments as `process_ledger_debit`: lock the transaction row, require `pending`/`processing`, not `requiresManualReview`, and **no ledger entry yet** (a withdrawal/bill's first debit is by definition the first entry), then call the frozen `process_ledger_debit` in the same transaction. A replayed or delayed debit is refused (CG004) instead of debiting twice; a closed transaction cannot debit (CG002). The backend switches only the debit call in the four outward routes; the reversal credit and fee are untouched (they legitimately follow existing entries). Failure marking on those routes must use `closeAsFailedUnlessMoved` (already built). Needs its own approval because it touches the frozen Transaction Engine call sites.
2. **Send our deterministic transaction reference as VFD's `reference` on every call and every retry** (it already is `reference`), and never invent a new one for a retry. Combined with the documented transfer codes `94` / `98` this lets a repeated transfer be recognised and resolved by TSQ. For bills, until G3 is answered, a retry after an ambiguous result is **not** allowed: resolve by TSQ only (current rule).
3. **Map VFD codes to our three outcomes in one function** (`classifyVfdTransferStatus`, `classifyVfdBillStatus`), from the documented tables: `00`/`26` success; the PENDING codes `01,02,09,25,94,96,500` unknown (poll TSQ); `97` and the "FAILED with reversal" codes failed only after a TSQ confirmation (VFD's own guidance); `98` and `null` unknown. `108` unknown. This replaces nothing now; it is the first piece of real-mode code and is unit-testable without any provider.
4. **Pending window:** a bill in `09` is never reversed by CHiUBA before TSQ says failed, and the poller waits out VFD's stated 4 to 8 hours before escalating (already: 30 minutes to escalate to a human, never auto-reversing).
5. **Inbound deposits and credits** remain webhook-driven: authenticate by the static header, de-duplicate by VFD's reference (existing), fall back to the documented repush for a missed webhook, and stage unmatched credits in `suspense` (built).
No new endpoint is assumed: only `/transactions?reference=`, `/transactions/reversal?reference=`, `/transactions/repush`, `/transactionStatus` as documented above.

## 5. What would prove the remaining behaviour, and the exact blockers
Required before launch with real money: (a) VFD written answers to Q5, Q7, Q8, Q9, Q11 (`docs/VFD_BILLS_QUESTIONS_FOR_VFD.md`); (b) sandbox access wired through `VFDPaymentProvider` so TSQ shapes and a duplicate-reference transfer (`94`/`98`) can be exercised; (c) a way to produce a pending transfer/bill in DEV or VFD agreeing a simulation. **The requirement stays OPEN.** Items G1 and the classification functions in design points 1 and 3 can be built without VFD once the founder approves touching the frozen Transaction Engine call sites.
